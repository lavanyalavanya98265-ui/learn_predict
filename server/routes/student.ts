import { Router } from 'express';
import { db, getAnalyticsConfig, logActivity } from '../db.ts';
import { requireAuth, requireRole, getStudentByUserId, type AuthenticatedRequest } from '../auth.ts';
import { predictLocalMLSafe } from '../ml/classifier.ts';
import {
  computeAllStudentRiskProfiles,
  generateStudentInsights,
  getRankedRecommendationsForStudent,
  labelPerformanceScore,
} from '../ml/engine.ts';
import { calculateStudentCOAttainment } from '../analytics.ts';
import { createNotification } from '../notifications.ts';
import { emitAcademicSyncEvent } from '../realtime.ts';
import {
  findAssignedFacultyForSubject,
  getAssessmentMaxMark,
  getMarkFromAcademicSummaryRow,
  getMarkFromAssessmentRow,
  type RevaluationAssessmentType,
} from '../revaluationHelper.ts';

const router = Router();
router.use(requireAuth, requireRole('student'));

function getStudentAccessibleSubjectIds(student: { id: number; department_id: number; semester_id: number }): number[] {
  const rows = db.prepare(`
    SELECT DISTINCT id FROM (
      SELECT subject_id as id FROM student_enrollments WHERE student_id = ? AND status IN ('active', 'completed', 'backlog')
      UNION
      SELECT subject_id as id FROM academic_records WHERE student_id = ?
      UNION
      SELECT id FROM subjects WHERE department_id = ? AND semester_id = ?
    )
  `).all(student.id, student.id, student.department_id, student.semester_id) as Array<{ id: number }>;
  return rows.map((r) => r.id);
}

function getStudentAcademicContext(studentId: number) {
  const academicProfile = db.prepare(`
    SELECT st.*, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label, ay.year_number as academic_year_number
    FROM students st
    JOIN departments d ON d.id = st.department_id
    JOIN semesters sem ON sem.id = st.semester_id
    JOIN academic_years ay ON ay.id = st.academic_year_id
    WHERE st.id = ?
  `).get(studentId) as Record<string, unknown> | undefined;

  const semesterHistory = db.prepare(`
    SELECT ssh.*, sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label, d.code as department_code
    FROM student_semester_history ssh
    JOIN semesters sem ON sem.id = ssh.semester_id
    LEFT JOIN academic_years ay ON ay.id = ssh.academic_year_id
    JOIN departments d ON d.id = ssh.department_id
    WHERE ssh.student_id = ?
    ORDER BY sem.number DESC, ssh.id DESC
  `).all(studentId) as Array<{
    id: number;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    academic_session: string;
    regulation: string;
    status: string;
    overall_average: number | null;
  } & Record<string, unknown>>;

  const availableSemesters = db.prepare(`
    SELECT DISTINCT sem.id, sem.number, sem.name,
           CASE WHEN sem.id = ? THEN 1 ELSE 0 END as is_current
    FROM (
      SELECT semester_id FROM students WHERE id = ?
      UNION
      SELECT semester_id FROM student_semester_history WHERE student_id = ?
      UNION
      SELECT semester_id FROM student_enrollments WHERE student_id = ? AND status IN ('active', 'completed', 'backlog')
      UNION
      SELECT semester_id FROM academic_records WHERE student_id = ?
    ) u
    JOIN semesters sem ON sem.id = u.semester_id
    ORDER BY sem.number DESC
  `).all(
    Number(academicProfile?.semester_id || 0),
    studentId,
    studentId,
    studentId,
    studentId
  ) as Array<{ id: number; number: number; name: string; is_current: number }>;

  return { academicProfile, semesterHistory, availableSemesters };
}

function resolveRequestedSemesterId(
  queryVal: unknown,
  currentSemesterId: number
): number | null {
  const raw = String(queryVal || '').trim().toLowerCase();
  if (!raw || raw === 'all') return null;
  if (raw === 'current') return currentSemesterId;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : null;
}

// A. Student Overview (with ML prediction, risk support indicator, and explainable insights)
router.get('/overview', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const cfg = getAnalyticsConfig();
  const { academicProfile, semesterHistory, availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);

  const semWhere = selectedSemesterId ? ' AND ar.semester_id = ?' : '';
  const arParams: number[] = selectedSemesterId ? [student.id, selectedSemesterId] : [student.id];

  const subjectRecords = db.prepare(`
    SELECT ar.*, sub.code as subject_code, sub.name as subject_name, sub.subject_category, sub.subject_type,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type,
           COALESCE(se.status, CASE WHEN ar.semester_id = ? THEN 'active' ELSE 'completed' END) as enrollment_status
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    LEFT JOIN student_enrollments se
      ON se.student_id = ar.student_id AND se.subject_id = ar.subject_id AND se.semester_id = ar.semester_id AND se.attempt_number = ar.attempt_number
    WHERE ar.student_id = ? ${semWhere}
    ORDER BY CASE WHEN ar.semester_id = ? THEN 0 ELSE 1 END ASC, sem.number DESC, sub.code ASC
  `).all(student.semester_id, ...arParams, student.semester_id) as Array<{
    subject_id: number;
    semester_id: number;
    semester_number: number;
    subject_code: string;
    subject_name: string;
    subject_category: string;
    subject_type: string;
    department_code: string;
    semester_name: string;
    enrollment_type: string;
    enrollment_status: string;
    attempt_number: number;
    record_status: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
    performance_category: string;
    risk_level: string;
  }>;

  const ungradedEnrollments = (!selectedSemesterId || selectedSemesterId === student.semester_id)
    ? (db.prepare(`
        SELECT se.subject_id, se.semester_id, sem.number as semester_number,
               sub.code as subject_code, sub.name as subject_name, sub.subject_category, sub.subject_type,
               d.code as department_code, sem.name as semester_name,
               se.enrollment_type, se.status as enrollment_status, se.attempt_number
        FROM student_enrollments se
        JOIN subjects sub ON sub.id = se.subject_id
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = se.semester_id
        WHERE se.student_id = ? AND se.status IN ('active', 'backlog')
          ${selectedSemesterId ? 'AND se.semester_id = ?' : ''}
          AND NOT EXISTS (
            SELECT 1 FROM academic_records ar
            WHERE ar.student_id = se.student_id AND ar.subject_id = se.subject_id AND ar.semester_id = se.semester_id AND ar.attempt_number = se.attempt_number
          )
        ORDER BY sem.number DESC, sub.code ASC
      `).all(...(selectedSemesterId ? [student.id, selectedSemesterId] : [student.id])) as Array<{
        subject_id: number;
        semester_id: number;
        semester_number: number;
        subject_code: string;
        subject_name: string;
        subject_category: string;
        subject_type: string;
        department_code: string;
        semester_name: string;
        enrollment_type: string;
        enrollment_status: string;
        attempt_number: number;
      }>).map((u) => ({
        ...u,
        record_status: 'Active',
        ia1_avg: 0,
        ia2_avg: 0,
        quiz_avg: 0,
        assignment_avg: 0,
        topic_test_avg: 0,
        overall_average: 0,
        performance_category: 'Not Assessed',
        risk_level: 'Low Risk',
      }))
    : [];

  const currentSemesterSubjects = [
    ...subjectRecords.filter((r) => r.semester_id === student.semester_id || r.enrollment_status === 'backlog'),
    ...ungradedEnrollments,
  ];
  const completedSemesterSubjects = subjectRecords.filter((r) => r.semester_id !== student.semester_id && r.enrollment_status !== 'backlog');

  const n = subjectRecords.length;
  const totalDisplayedSubjects = subjectRecords.length + ungradedEnrollments.length;
  const overallAverage = n > 0
    ? Number((subjectRecords.reduce((s, r) => s + r.overall_average, 0) / n).toFixed(1))
    : 0;

  let mlPrediction = null;
  if (n > 0) {
    const ia1 = Number((subjectRecords.reduce((s, r) => s + r.ia1_avg, 0) / n).toFixed(1));
    const ia2 = Number((subjectRecords.reduce((s, r) => s + r.ia2_avg, 0) / n).toFixed(1));
    const quiz = Number((subjectRecords.reduce((s, r) => s + r.quiz_avg, 0) / n).toFixed(1));
    const assignment = Number((subjectRecords.reduce((s, r) => s + r.assignment_avg, 0) / n).toFixed(1));
    const topicTest = Number((subjectRecords.reduce((s, r) => s + r.topic_test_avg, 0) / n).toFixed(1));
    mlPrediction = predictLocalMLSafe(
      {
        IA1: ia1,
        IA2: ia2,
        Quiz: quiz,
        Assignment: assignment,
        Topic_Test: topicTest,
      },
      { assessment_schema_mode: cfg.assessment_schema_mode }
    );
  }

  const riskProfile =
    computeAllStudentRiskProfiles(selectedSemesterId ? { semesterId: selectedSemesterId } : undefined).find(
      (p) => p.student_id === student.id
    ) ?? null;

  const insights = generateStudentInsights(
    student.id,
    selectedSemesterId ? { semesterId: selectedSemesterId } : undefined
  );

  const strongSubjectsCount = subjectRecords.filter((s) => s.overall_average >= cfg.moderate_threshold).length;
  const weakSubjectsCount = subjectRecords.filter((s) => s.overall_average < cfg.moderate_threshold).length;

  const componentAverages = n > 0
    ? [
        { component: 'IA 1', score: Number((subjectRecords.reduce((s, r) => s + r.ia1_avg, 0) / n).toFixed(1)) },
        { component: 'IA 2', score: Number((subjectRecords.reduce((s, r) => s + r.ia2_avg, 0) / n).toFixed(1)) },
        { component: 'Quiz', score: Number((subjectRecords.reduce((s, r) => s + r.quiz_avg, 0) / n).toFixed(1)) },
        { component: 'Assignment', score: Number((subjectRecords.reduce((s, r) => s + r.assignment_avg, 0) / n).toFixed(1)) },
        { component: 'Topic Test', score: Number((subjectRecords.reduce((s, r) => s + r.topic_test_avg, 0) / n).toFixed(1)) },
      ]
    : [];

  const accessibleSubjectIds = getStudentAccessibleSubjectIds(student);
  let recentAnnouncements: Array<Record<string, unknown>> = [];
  if (accessibleSubjectIds.length > 0) {
    const placeholders = accessibleSubjectIds.map(() => '?').join(',');
    const rawAnn = db.prepare(`
      SELECT a.*, sub.code as subject_code, sub.name as subject_name, u.name as author_name
      FROM announcements a
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN users u ON u.id = a.author_user_id
      WHERE a.subject_id IN (${placeholders})
      ORDER BY a.id DESC
      LIMIT 12
    `).all(...accessibleSubjectIds) as Array<{
      id: number;
      target_mode: string;
      target_section: string;
      target_student_ids_json: string;
    } & Record<string, unknown>>;

    recentAnnouncements = rawAnn
      .filter((a) => {
        if (a.target_mode === 'all') return true;
        if (a.target_mode === 'section') return a.target_section.toUpperCase() === student.section.toUpperCase();
        if (a.target_mode === 'selected') {
          try {
            const ids = JSON.parse(String(a.target_student_ids_json || '[]')) as number[];
            return ids.includes(student.id);
          } catch {
            return false;
          }
        }
        return false;
      })
      .slice(0, 3);
  }

  const currentEnrolledCount = (
    db.prepare("SELECT COUNT(*) as c FROM student_enrollments WHERE student_id = ? AND status IN ('active', 'backlog')").get(student.id) as { c: number }
  ).c;

  res.json({
    student: academicProfile || student,
    semesterHistory,
    availableSemesters,
    selectedSemesterId,
    currentSemesterSubjects,
    completedSemesterSubjects,
    metrics: {
      overallAverage,
      performanceCategory: mlPrediction?.predicted_category ?? 'No Records',
      mlConfidence: mlPrediction ? Number((mlPrediction.confidence * 100).toFixed(1)) : 0,
      riskLevel: riskProfile?.risk_category ?? 'Low Risk',
      strongSubjectsCount,
      weakSubjectsCount,
      totalSubjects: selectedSemesterId ? totalDisplayedSubjects : Math.max(totalDisplayedSubjects, accessibleSubjectIds.length),
      currentEnrolledCount,
    },
    mlPrediction,
    riskProfile,
    insights,
    recentAnnouncements,
    subjectChart: subjectRecords.map((r) => ({
      code: r.subject_code,
      subject: r.subject_name,
      semester_name: r.semester_name,
      semester_number: r.semester_number,
      average: r.overall_average,
      category: r.performance_category,
      statusLabel: labelPerformanceScore(r.overall_average, cfg),
    })),
    componentAverages,
  });
});

// B. My Academic Performance
router.get('/performance', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { academicProfile, semesterHistory, availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);
  const semArWhere = selectedSemesterId ? ' AND ar.semester_id = ?' : '';
  const semAWhere = selectedSemesterId ? ' AND a.semester_id = ?' : '';
  const params = selectedSemesterId ? [student.id, selectedSemesterId] : [student.id];

  const subjectSummaries = db.prepare(`
    SELECT ar.*, sub.code as subject_code, sub.name as subject_name, sub.subject_category,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    LEFT JOIN student_enrollments se
      ON se.student_id = ar.student_id AND se.subject_id = ar.subject_id AND se.semester_id = ar.semester_id AND se.attempt_number = ar.attempt_number
    WHERE ar.student_id = ? ${semArWhere}
    ORDER BY sem.number DESC, sub.code ASC
  `).all(...params);

  const assessmentRecords = db.prepare(`
    SELECT a.*, sub.code as subject_code, sub.name as subject_name, sem.number as semester_number, sem.name as semester_name,
           t.name as topic_name, t.unit_number
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN semesters sem ON sem.id = a.semester_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.term_phase = 'Current' ${semAWhere}
    ORDER BY sem.number DESC, sub.code ASC, t.unit_number ASC
  `).all(...params);

  const historicalComparison = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, sem.name as semester_name,
           ROUND(AVG(CASE WHEN a.term_phase = 'Previous' THEN a.average_score END), 1) as previous_avg,
           ROUND(AVG(CASE WHEN a.term_phase = 'Current' THEN a.average_score END), 1) as current_avg
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN semesters sem ON sem.id = a.semester_id
    WHERE a.student_id = ? ${semAWhere}
    GROUP BY sub.id, a.semester_id
    ORDER BY sem.number DESC, sub.code ASC
  `).all(...params);

  res.json({
    student: academicProfile || student,
    semesterHistory,
    availableSemesters,
    selectedSemesterId,
    subjectSummaries,
    assessmentRecords,
    historicalComparison,
  });
});

// C. Subject & Topic Analysis (configurable Strong / Moderate / Weak labels)
router.get('/subjects', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const cfg = getAnalyticsConfig();
  const { academicProfile, semesterHistory, availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);
  const semWhere = selectedSemesterId ? ' AND ar.semester_id = ?' : '';
  const params = selectedSemesterId ? [student.id, selectedSemesterId] : [student.id];

  const records = db.prepare(`
    SELECT ar.*, sub.code as subject_code, sub.name as subject_name, sub.credits,
           sub.subject_category, sub.subject_type, sub.regulation,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type,
           COALESCE(se.status, CASE WHEN ar.semester_id = ? THEN 'active' ELSE 'completed' END) as enrollment_status
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    LEFT JOIN student_enrollments se
      ON se.student_id = ar.student_id AND se.subject_id = ar.subject_id AND se.semester_id = ar.semester_id AND se.attempt_number = ar.attempt_number
    WHERE ar.student_id = ? ${semWhere}
    ORDER BY CASE WHEN ar.semester_id = ? THEN 0 ELSE 1 END ASC, sem.number DESC, sub.code ASC
  `).all(student.semester_id, ...params, student.semester_id) as Array<{
    subject_id: number;
    semester_id: number;
    semester_number: number;
    subject_code: string;
    subject_name: string;
    credits: number;
    subject_category: string;
    subject_type: string;
    regulation: string;
    department_code: string;
    semester_name: string;
    enrollment_type: string;
    enrollment_status: string;
    attempt_number: number;
    record_status: string;
    overall_average: number;
    performance_category: string;
    risk_level: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
  }>;

  // Also include currently enrolled subjects that may not have assessment_records yet
  const ungradedEnrolled = (!selectedSemesterId || selectedSemesterId === student.semester_id)
    ? (db.prepare(`
        SELECT sub.id as subject_id, se.semester_id, sem.number as semester_number,
               sub.code as subject_code, sub.name as subject_name, sub.credits,
               sub.subject_category, sub.subject_type, sub.regulation,
               d.code as department_code, sem.name as semester_name,
               se.enrollment_type, se.status as enrollment_status, se.attempt_number
        FROM student_enrollments se
        JOIN subjects sub ON sub.id = se.subject_id
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = se.semester_id
        WHERE se.student_id = ? AND se.status IN ('active', 'backlog')
          ${selectedSemesterId ? 'AND se.semester_id = ?' : ''}
          AND NOT EXISTS (
            SELECT 1 FROM academic_records ar
            WHERE ar.student_id = se.student_id AND ar.subject_id = se.subject_id AND ar.semester_id = se.semester_id AND ar.attempt_number = se.attempt_number
          )
        ORDER BY sem.number DESC, sub.code ASC
      `).all(...(selectedSemesterId ? [student.id, selectedSemesterId] : [student.id])) as Array<{
        subject_id: number;
        semester_id: number;
        semester_number: number;
        subject_code: string;
        subject_name: string;
        credits: number;
        subject_category: string;
        subject_type: string;
        regulation: string;
        department_code: string;
        semester_name: string;
        enrollment_type: string;
        enrollment_status: string;
        attempt_number: number;
      }>)
    : [];

  const getTopics = db.prepare(`
    SELECT t.id as topic_id, t.name as topic_name, t.unit_number, t.description,
           a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test, a.average_score
    FROM assessment_records a
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.subject_id = ? AND a.semester_id = ? AND a.term_phase = 'Current'
    ORDER BY t.unit_number ASC
  `);

  const subjectsWithScores = records.map((r) => {
    const rawTopics = getTopics.all(student.id, r.subject_id, r.semester_id) as Array<{
      topic_id: number;
      topic_name: string;
      unit_number: number;
      description: string;
      ia1: number;
      ia2: number;
      quiz: number;
      assignment: number;
      topic_test: number;
      average_score: number;
    }>;

    const topics = rawTopics.map((t) => ({
      ...t,
      label: labelPerformanceScore(t.average_score, cfg),
    }));

    const strongTopics = topics.filter((t) => t.label === 'Strong');
    const moderateTopics = topics.filter((t) => t.label === 'Moderate');
    const weakTopics = topics.filter((t) => t.label === 'Weak');

    return {
      ...r,
      is_current_semester: r.semester_id === student.semester_id || r.enrollment_status === 'backlog',
      status: labelPerformanceScore(r.overall_average, cfg),
      strongTopics,
      moderateTopics,
      weakTopics,
      topics,
    };
  });

  const getSubjectCatalogTopics = db.prepare(`
    SELECT id as topic_id, name as topic_name, unit_number, description
    FROM topics
    WHERE subject_id = ?
    ORDER BY unit_number ASC
  `);

  const ungradedSubjects = ungradedEnrolled.map((u) => {
    const syllabusTopics = (
      getSubjectCatalogTopics.all(u.subject_id) as Array<{
        topic_id: number;
        topic_name: string;
        unit_number: number;
        description: string;
      }>
    ).map((t) => ({
      ...t,
      ia1: 0,
      ia2: 0,
      quiz: 0,
      assignment: 0,
      topic_test: 0,
      average_score: 0,
      label: 'Pending' as const,
    }));

    return {
      ...u,
      record_status: 'Active',
      overall_average: 0,
      performance_category: 'Not Assessed',
      risk_level: 'Low Risk',
      ia1_avg: 0,
      ia2_avg: 0,
      quiz_avg: 0,
      assignment_avg: 0,
      topic_test_avg: 0,
      is_current_semester: true,
      status: 'Pending' as const,
      strongTopics: [],
      moderateTopics: [],
      weakTopics: [],
      topics: syllabusTopics,
    };
  });

  const subjects = [...subjectsWithScores, ...ungradedSubjects];

  res.json({
    student: academicProfile || student,
    semesterHistory,
    availableSemesters,
    selectedSemesterId,
    subjects,
    currentSubjects: subjects.filter((s) => s.is_current_semester),
    completedSubjects: subjects.filter((s) => !s.is_current_semester),
    thresholds: {
      strong_threshold: cfg.strong_threshold,
      moderate_threshold: cfg.moderate_threshold,
    },
  });
});

// D. My Learning Recommendations & Enrolled Course Materials
router.get('/recommendations', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);
  const recommendations = getRankedRecommendationsForStudent(
    student.id,
    selectedSemesterId ? { semesterId: selectedSemesterId } : undefined
  );
  const accessibleSubjectIds = getStudentAccessibleSubjectIds(student);

  let enrolledResources: Array<Record<string, unknown>> = [];
  if (accessibleSubjectIds.length > 0) {
    const placeholders = accessibleSubjectIds.map(() => '?').join(',');
    const semFilter = selectedSemesterId ? ' AND sub.semester_id = ?' : '';
    const qParams: Array<number> = selectedSemesterId
      ? [student.id, ...accessibleSubjectIds, selectedSemesterId]
      : [student.id, ...accessibleSubjectIds];
    enrolledResources = db.prepare(`
      SELECT lr.id, lr.title, lr.resource_type, lr.description, lr.external_url, lr.created_at,
             sub.id as subject_id, sub.code as subject_code, sub.name as subject_name, sub.semester_id,
             sem.name as semester_name,
             t.id as topic_id, t.name as topic_name,
             COALESCE(u.name, 'Faculty') as author_name,
             COALESCE(lp.status, 'pending') as progress_status
      FROM learning_resources lr
      JOIN subjects sub ON sub.id = lr.subject_id
      JOIN semesters sem ON sem.id = sub.semester_id
      JOIN topics t ON t.id = lr.topic_id
      LEFT JOIN users u ON u.id = lr.created_by
      LEFT JOIN learning_progress lp ON lp.resource_id = lr.id AND lp.student_id = ?
      WHERE lr.subject_id IN (${placeholders}) ${semFilter}
      ORDER BY lr.id DESC
    `).all(...qParams) as Array<Record<string, unknown>>;
  }

  const allCompleted = db.prepare(`
    SELECT lp.resource_id, lr.title, lr.resource_type, sub.code as subject_code, t.name as topic_name, lp.completed_at
    FROM learning_progress lp
    JOIN learning_resources lr ON lr.id = lp.resource_id
    JOIN subjects sub ON sub.id = lr.subject_id
    JOIN topics t ON t.id = lr.topic_id
    WHERE lp.student_id = ? AND lp.status = 'completed'
    ORDER BY lp.completed_at DESC
  `).all(student.id);

  res.json({
    availableSemesters,
    selectedSemesterId,
    recommendations,
    enrolledResources,
    completedResources: allCompleted,
  });
});

// D2. Student Announcements Feed
router.get('/announcements', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const accessibleSubjectIds = getStudentAccessibleSubjectIds(student);
  if (accessibleSubjectIds.length === 0) {
    res.json({ announcements: [] });
    return;
  }

  const placeholders = accessibleSubjectIds.map(() => '?').join(',');
  const rawAnn = db.prepare(`
    SELECT a.*, sub.code as subject_code, sub.name as subject_name, u.name as author_name
    FROM announcements a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN users u ON u.id = a.author_user_id
    WHERE a.subject_id IN (${placeholders})
    ORDER BY a.id DESC
  `).all(...accessibleSubjectIds) as Array<{
    target_mode: string;
    target_section: string;
    target_student_ids_json: string;
  } & Record<string, unknown>>;

  const announcements = rawAnn.filter((a) => {
    if (a.target_mode === 'all') return true;
    if (a.target_mode === 'section') return a.target_section.toUpperCase() === student.section.toUpperCase();
    if (a.target_mode === 'selected') {
      try {
        const ids = JSON.parse(String(a.target_student_ids_json || '[]')) as number[];
        return ids.includes(student.id);
      } catch {
        return false;
      }
    }
    return false;
  });

  res.json({ announcements });
});

// Toggle resource completion
router.post('/progress/toggle', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { resource_id } = req.body as { resource_id?: number };
  if (!resource_id) {
    res.status(400).json({ error: 'resource_id is required.' });
    return;
  }

  const resource = db.prepare('SELECT id, title FROM learning_resources WHERE id = ?').get(Number(resource_id)) as {
    id: number; title: string;
  } | undefined;
  if (!resource) {
    res.status(404).json({ error: 'Learning resource not found.' });
    return;
  }

  const existing = db.prepare('SELECT id, status FROM learning_progress WHERE student_id = ? AND resource_id = ?')
    .get(student.id, resource.id) as { id: number; status: string } | undefined;

  let nextStatus: 'completed' | 'pending' = 'completed';
  if (existing) {
    nextStatus = existing.status === 'completed' ? 'pending' : 'completed';
    db.prepare(`UPDATE learning_progress SET status = ?, completed_at = datetime('now') WHERE id = ?`)
      .run(nextStatus, existing.id);
  } else {
    db.prepare(`INSERT INTO learning_progress (student_id, resource_id, status) VALUES (?, ?, 'completed')`)
      .run(student.id, resource.id);
  }

  logActivity(
    req.user!.id,
    student.name,
    'student',
    nextStatus === 'completed' ? 'Completed Learning Resource' : 'Reopened Learning Resource',
    resource.title
  );

  res.json({ status: nextStatus, resource_id: resource.id });
});

// E. My Progress (both completed and pending resources + historical comparison)
router.get('/progress', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { semesterHistory, availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);
  const semClause = selectedSemesterId ? ' AND a.semester_id = ?' : '';
  const p = selectedSemesterId ? [student.id, selectedSemesterId] : [student.id];

  const subjectProgress = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, sem.name as semester_name, sem.number as semester_number,
           ROUND(COALESCE(AVG(CASE WHEN a.term_phase = 'Previous' THEN a.average_score END), 0), 1) as previous_avg,
           ROUND(COALESCE(AVG(CASE WHEN a.term_phase = 'Current' THEN a.average_score END), 0), 1) as current_avg
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN semesters sem ON sem.id = a.semester_id
    WHERE a.student_id = ? ${semClause}
    GROUP BY sub.id, a.semester_id
    ORDER BY sem.number DESC, sub.code ASC
  `).all(...p) as Array<{
    subject_code: string;
    subject_name: string;
    semester_name: string;
    semester_number: number;
    previous_avg: number;
    current_avg: number;
  }>;

  const validProgress = subjectProgress.filter((s) => s.previous_avg > 0 && s.current_avg > 0);
  const overallPrevious = validProgress.length > 0
    ? Number((validProgress.reduce((s, r) => s + r.previous_avg, 0) / validProgress.length).toFixed(1))
    : 0;
  const overallCurrent = validProgress.length > 0
    ? Number((validProgress.reduce((s, r) => s + r.current_avg, 0) / validProgress.length).toFixed(1))
    : 0;

  const improvementPct = overallPrevious > 0
    ? Number((((overallCurrent - overallPrevious) / overallPrevious) * 100).toFixed(1))
    : 0;

  const completedResources = db.prepare(`
    SELECT lp.id, lp.resource_id, lp.completed_at, lr.title, lr.resource_type, lr.external_url,
           sub.code as subject_code, sub.name as subject_name, t.name as topic_name
    FROM learning_progress lp
    JOIN learning_resources lr ON lr.id = lp.resource_id
    JOIN subjects sub ON sub.id = lr.subject_id
    JOIN topics t ON t.id = lr.topic_id
    WHERE lp.student_id = ? AND lp.status = 'completed'
    ORDER BY lp.completed_at DESC
  `).all(student.id);

  // Pending resources across enrolled/accessible subjects (weak topics prioritized first)
  const accessibleSubjectIds = getStudentAccessibleSubjectIds(student);
  let pendingResources: Array<Record<string, unknown>> = [];
  if (accessibleSubjectIds.length > 0) {
    const placeholders = accessibleSubjectIds.map(() => '?').join(',');
    pendingResources = db.prepare(`
      SELECT lr.id as resource_id, lr.title, lr.resource_type, lr.description, lr.external_url,
             sub.code as subject_code, sub.name as subject_name, t.name as topic_name,
             ROUND(COALESCE(a.average_score, 0), 1) as topic_score
      FROM learning_resources lr
      JOIN subjects sub ON sub.id = lr.subject_id
      JOIN topics t ON t.id = lr.topic_id
      LEFT JOIN (
        SELECT subject_id, topic_id, AVG(average_score) as average_score
        FROM assessment_records
        WHERE student_id = ? AND term_phase = 'Current'
        GROUP BY subject_id, topic_id
      ) a ON a.subject_id = lr.subject_id AND a.topic_id = lr.topic_id
      LEFT JOIN learning_progress lp ON lp.resource_id = lr.id AND lp.student_id = ?
      WHERE lr.subject_id IN (${placeholders}) AND COALESCE(lp.status, 'pending') != 'completed'
      ORDER BY CASE WHEN a.average_score IS NULL THEN 1 ELSE 0 END ASC, a.average_score ASC, lr.id DESC
    `).all(student.id, student.id, ...accessibleSubjectIds) as Array<Record<string, unknown>>;
  }

  const activityHistory = db.prepare(`
    SELECT id, action, details, created_at
    FROM activity_logs
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 15
  `).all(req.user!.id);

  res.json({
    availableSemesters,
    selectedSemesterId,
    semesterHistory,
    summary: {
      overallPrevious,
      overallCurrent,
      improvementPct,
      completedCount: completedResources.length,
      pendingCount: pendingResources.length,
    },
    subjectProgress: subjectProgress.map((s) => ({
      ...s,
      delta: Number((s.current_avg - s.previous_avg).toFixed(1)),
    })),
    completedResources,
    pendingResources,
    activityHistory,
  });
});

// F. Personal Course Outcome (CO) Attainment (Direct Assessment)
router.get('/co-attainment', (req: AuthenticatedRequest, res) => {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const { availableSemesters } = getStudentAcademicContext(student.id);
  const selectedSemesterId = resolveRequestedSemesterId(req.query.semesterId, student.semester_id);
  const studentAttainment = calculateStudentCOAttainment({
    studentId: student.id,
    semesterId: selectedSemesterId || undefined,
  });
  const totalCount = studentAttainment.length;
  const attainedCount = studentAttainment.filter((r) => r.status === 'Attained').length;
  const avgAttainmentPct = totalCount > 0
    ? Number((studentAttainment.reduce((s, r) => s + r.attainment_pct, 0) / totalCount).toFixed(1))
    : 0;

  res.json({
    methodology: 'Direct Assessment',
    availableSemesters,
    selectedSemesterId,
    summary: {
      totalCount,
      attainedCount,
      notAttainedCount: totalCount - attainedCount,
      avgAttainmentPct,
    },
    studentAttainment,
  });
});

// G. Student Revaluation Applications (routed strictly to assigned subject faculty; students cannot edit marks directly)
function handleGetRevaluations(req: AuthenticatedRequest, res: import('express').Response) {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const profileRow = db
    .prepare(`
      SELECT st.id, st.usn, st.name, st.email, COALESCE(NULLIF(st.section, ''), 'A') as section,
             st.department_id, d.code as department_code, d.name as department_name,
             st.semester_id, sem.number as semester_number, sem.name as semester_name,
             st.academic_year_id
      FROM students st
      JOIN departments d ON d.id = st.department_id
      JOIN semesters sem ON sem.id = st.semester_id
      WHERE st.id = ?
    `)
    .get(student.id) as {
    id: number;
    usn: string;
    name: string;
    email: string;
    section: string;
    department_id: number;
    department_code: string;
    department_name: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    academic_year_id: number;
  };

  // Only include subjects where this student actually has existing awarded marks
  const markedSubjectRows = db
    .prepare(`
      SELECT DISTINCT sub.id, sub.code, sub.name, sub.semester_id, sem.name as semester_name, sem.number as semester_number
      FROM subjects sub
      JOIN semesters sem ON sem.id = sub.semester_id
      WHERE sub.id IN (
        SELECT DISTINCT subject_id FROM assessment_records WHERE student_id = ? AND term_phase = 'Current'
        UNION
        SELECT DISTINCT subject_id FROM academic_records WHERE student_id = ?
      )
      ORDER BY sem.number DESC, sub.code ASC
    `)
    .all(student.id, student.id) as Array<{
    id: number;
    code: string;
    name: string;
    semester_id: number;
    semester_name: string;
    semester_number: number;
  }>;

  const subjects = markedSubjectRows.map((sub) => {
    const assignedFac = findAssignedFacultyForSubject(sub.id, profileRow.section, null);
    return {
      ...sub,
      assigned_faculty_id: assignedFac?.faculty_id ?? null,
      assigned_faculty_name: assignedFac?.name ?? null,
      assigned_faculty_employee_id: assignedFac?.employee_id ?? null,
      has_assigned_faculty: Boolean(assignedFac),
    };
  });

  const assessmentRecords = db
    .prepare(`
      SELECT a.id, a.subject_id, a.semester_id, a.topic_id, a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test, a.average_score,
             sub.code as subject_code, sub.name as subject_name, t.name as topic_name, t.unit_number, sem.name as semester_name
      FROM assessment_records a
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN topics t ON t.id = a.topic_id
      JOIN semesters sem ON sem.id = a.semester_id
      WHERE a.student_id = ? AND a.term_phase = 'Current'
      ORDER BY sem.number DESC, sub.code ASC, t.unit_number ASC
    `)
    .all(student.id) as Array<{
    id: number;
    subject_id: number;
    semester_id: number;
    topic_id: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
    subject_code: string;
    subject_name: string;
    topic_name: string;
    unit_number: number;
    semester_name: string;
  }>;

  const subjectSummaries = db
    .prepare(`
      SELECT ar.subject_id, ar.semester_id, ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg,
             ar.topic_test_avg, ar.overall_average
      FROM academic_records ar
      WHERE ar.student_id = ?
    `)
    .all(student.id);

  const requests = db
    .prepare(`
      SELECT cr.*,
             sub.code as subject_code, sub.name as subject_name,
             sem.name as semester_name,
             t.name as topic_name,
             af.name as assigned_faculty_name,
             af.employee_id as assigned_faculty_employee_id,
             reviewer.name as reviewer_name,
             COALESCE(NULLIF(cr.faculty_response, ''), cr.admin_comment, '') as faculty_response
      FROM marks_correction_requests cr
      JOIN subjects sub ON sub.id = cr.subject_id
      JOIN semesters sem ON sem.id = cr.semester_id
      LEFT JOIN topics t ON t.id = cr.topic_id
      LEFT JOIN faculty af ON af.id = cr.assigned_faculty_id
      LEFT JOIN users reviewer ON reviewer.id = cr.reviewed_by
      WHERE cr.student_id = ?
      ORDER BY CASE cr.status WHEN 'PENDING' THEN 0 ELSE 1 END ASC, cr.id DESC
    `)
    .all(student.id);

  const cfg = getAnalyticsConfig();

  res.json({
    studentProfile: profileRow,
    requests,
    subjects,
    assessmentRecords,
    subjectSummaries,
    maxMarks: {
      ia1_max: cfg.ia1_max,
      ia2_max: cfg.ia2_max,
      quiz_max: cfg.quiz_max,
      assignment_max: cfg.assignment_max,
      topic_test_max: cfg.topic_test_max,
    },
  });
}

function handleCreateRevaluation(req: AuthenticatedRequest, res: import('express').Response) {
  const student = getStudentByUserId(req.user!.id);
  if (!student) {
    res.status(404).json({ error: 'Student profile not found.' });
    return;
  }

  const studentMeta = db
    .prepare(`
      SELECT id, usn, name, section, department_id, semester_id, academic_year_id
      FROM students
      WHERE id = ?
    `)
    .get(student.id) as {
    id: number;
    usn: string;
    name: string;
    section: string;
    department_id: number;
    semester_id: number;
    academic_year_id: number;
  };

  const b = (req.body || {}) as Record<string, unknown>;
  const subjectId = Number(b.subject_id);
  const topicId = b.topic_id ? Number(b.topic_id) : null;
  const assessmentRecordId = b.assessment_record_id ? Number(b.assessment_record_id) : null;
  const assessmentType = String(b.assessment_type || '').trim() as RevaluationAssessmentType;
  const explanation = String(b.reason ?? b.explanation ?? '').trim();

  const validTypes = new Set<RevaluationAssessmentType>(['IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test', 'Overall']);
  if (!Number.isFinite(subjectId) || subjectId <= 0 || !validTypes.has(assessmentType)) {
    res.status(400).json({ error: 'Please select a valid subject and assessment type.' });
    return;
  }
  if (explanation.length < 5) {
    res.status(400).json({ error: 'Please provide a clear reason for requesting revaluation (at least 5 characters).' });
    return;
  }

  const subject = db
    .prepare(`
      SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id, co.id as offering_id
      FROM subjects sub
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      WHERE sub.id = ?
    `)
    .get(subjectId) as
    | { id: number; code: string; name: string; department_id: number; semester_id: number; offering_id: number | null }
    | undefined;
  if (!subject) {
    res.status(404).json({ error: 'Selected subject was not found.' });
    return;
  }

  // Strictly verify student has existing awarded marks in this subject
  let resolvedRecord = assessmentRecordId
    ? (db
        .prepare(`
          SELECT * FROM assessment_records
          WHERE id = ? AND student_id = ? AND subject_id = ? AND term_phase = 'Current'
        `)
        .get(assessmentRecordId, student.id, subject.id) as
        | {
            id: number;
            topic_id: number;
            semester_id: number;
            attempt_number: number | null;
            ia1: number;
            ia2: number;
            quiz: number;
            assignment: number;
            topic_test: number;
            average_score: number;
          }
        | undefined)
    : undefined;

  if (assessmentRecordId && !resolvedRecord) {
    res.status(400).json({ error: 'Selected assessment record does not belong to your account or subject.' });
    return;
  }

  if (!resolvedRecord && topicId) {
    resolvedRecord = db
      .prepare(`
        SELECT * FROM assessment_records
        WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND term_phase = 'Current'
        LIMIT 1
      `)
      .get(student.id, subject.id, topicId) as typeof resolvedRecord;
  }

  const academicSummary = db
    .prepare(`
      SELECT * FROM academic_records
      WHERE student_id = ? AND subject_id = ?
      ORDER BY semester_id DESC, id DESC
      LIMIT 1
    `)
    .get(student.id, subject.id) as
    | {
        semester_id: number;
        attempt_number: number | null;
        ia1_avg: number;
        ia2_avg: number;
        quiz_avg: number;
        assignment_avg: number;
        topic_test_avg: number;
        overall_average: number;
      }
    | undefined;

  if (!resolvedRecord && !academicSummary) {
    // Fallback check for any current assessment record under this subject
    resolvedRecord = db
      .prepare(`
        SELECT * FROM assessment_records
        WHERE student_id = ? AND subject_id = ? AND term_phase = 'Current'
        ORDER BY id ASC
        LIMIT 1
      `)
      .get(student.id, subject.id) as typeof resolvedRecord;
  }

  if (!resolvedRecord && !academicSummary) {
    res.status(400).json({
      error: `You can only apply for revaluation in subjects where marks have already been awarded. No marks found for ${subject.code}.`,
    });
    return;
  }

  // Always auto-fetch currently awarded marks and max marks strictly on the server
  const cfg = getAnalyticsConfig();
  const maxMarks = getAssessmentMaxMark(assessmentType, cfg);
  const displayedMarks = resolvedRecord
    ? getMarkFromAssessmentRow(resolvedRecord, assessmentType)
    : getMarkFromAcademicSummaryRow(academicSummary!, assessmentType);

  const targetSemesterId = resolvedRecord?.semester_id || academicSummary?.semester_id || subject.semester_id || student.semester_id;
  const targetTopicId = resolvedRecord?.topic_id ?? null;
  const targetAttempt = resolvedRecord?.attempt_number || academicSummary?.attempt_number || 1;

  // Prevent duplicate pending applications for the same student, subject, and assessment (and topic record if specified)
  const dupQuery = targetTopicId !== null
    ? db
        .prepare(`
          SELECT id FROM marks_correction_requests
          WHERE student_id = ? AND subject_id = ? AND assessment_type = ?
            AND COALESCE(topic_id, -1) = ?
            AND status = 'PENDING'
          LIMIT 1
        `)
        .get(student.id, subject.id, assessmentType, targetTopicId)
    : db
        .prepare(`
          SELECT id FROM marks_correction_requests
          WHERE student_id = ? AND subject_id = ? AND assessment_type = ?
            AND topic_id IS NULL
            AND status = 'PENDING'
          LIMIT 1
        `)
        .get(student.id, subject.id, assessmentType);

  if (dupQuery) {
    res.status(409).json({
      error: `You already have a pending revaluation application for ${subject.code} (${assessmentType.replace('_', ' ')}). Please wait for faculty review before applying again.`,
    });
    return;
  }

  // Route strictly to the faculty member assigned to this subject in Admin Faculty Subject Assignments
  const assignedFaculty = findAssignedFacultyForSubject(subject.id, studentMeta.section, targetTopicId);
  if (!assignedFaculty) {
    res.status(400).json({
      error: `No faculty member is currently assigned to ${subject.code} (${subject.name}). Your application was not submitted. Please contact the department administrator to assign a faculty member first.`,
    });
    return;
  }

  const info = db
    .prepare(`
      INSERT INTO marks_correction_requests (
        student_id, requested_by_user_id, subject_id, semester_id, topic_id, assessment_record_id,
        department_id, offering_id, attempt_number,
        assigned_faculty_id, assigned_faculty_user_id,
        assessment_type, displayed_marks, max_marks, requested_marks, requested_details,
        explanation, status, request_kind, faculty_response
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, '', ?, 'PENDING', 'revaluation', '')
    `)
    .run(
      student.id,
      req.user!.id,
      subject.id,
      targetSemesterId,
      targetTopicId,
      resolvedRecord?.id ?? null,
      subject.department_id,
      subject.offering_id,
      targetAttempt,
      assignedFaculty.faculty_id,
      assignedFaculty.user_id,
      assessmentType,
      Number(Number(displayedMarks || 0).toFixed(1)),
      maxMarks,
      explanation
    );

  const newRequestId = Number(info.lastInsertRowid);

  // Notify ONLY the assigned faculty member (NOT Admin)
  if (assignedFaculty.user_id) {
    createNotification({
      recipientUserId: assignedFaculty.user_id,
      recipientRole: 'faculty',
      title: `Revaluation Request: ${subject.code}`,
      message: `${studentMeta.name} (${studentMeta.usn}) submitted a revaluation application for ${subject.code} (${assessmentType.replace('_', ' ')}). Current marks: ${Number(displayedMarks).toFixed(1)}/${maxMarks}.`,
      category: 'revaluation',
      relatedSubjectId: subject.id,
      actionUrl: 'revaluations',
    });
  }

  logActivity(
    req.user!.id,
    studentMeta.name,
    'student',
    'Submitted Revaluation Application',
    `Application #${newRequestId} for ${subject.code} (${assessmentType.replace('_', ' ')}) routed to ${assignedFaculty.name} (${assignedFaculty.employee_id}).`
  );

  emitAcademicSyncEvent({
    studentId: student.id,
    studentUserId: req.user!.id,
    subjectId: subject.id,
    semesterId: targetSemesterId,
    action: 'revaluation_submitted',
    message: `New revaluation request for ${subject.code}`,
    notifyAdmins: false,
  });

  res.status(201).json({
    id: newRequestId,
    status: 'PENDING',
    displayedMarks: Number(Number(displayedMarks || 0).toFixed(1)),
    maxMarks,
    assignedFaculty: {
      id: assignedFaculty.faculty_id,
      name: assignedFaculty.name,
      employee_id: assignedFaculty.employee_id,
    },
    message: `Revaluation application #${newRequestId} submitted and routed to ${assignedFaculty.name} (${subject.code}).`,
  });
}

router.get('/marks-corrections', handleGetRevaluations);
router.post('/marks-corrections', handleCreateRevaluation);
router.get('/revaluation-applications', handleGetRevaluations);
router.post('/revaluation-applications', handleCreateRevaluation);

export default router;

