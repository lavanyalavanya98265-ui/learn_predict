import { Router } from 'express';
import { db, recalculateAcademicRecord, logActivity, getAnalyticsConfig } from '../db.ts';
import { requireAuth, requireRole, getFacultyByUserId, type AuthenticatedRequest } from '../auth.ts';
import { calculateCOAttainment, calculateStudentCOAttainment } from '../analytics.ts';
import { getTrainedModel, predictLocalMLSafe, predictWithOptionalFastAPI } from '../ml/classifier.ts';
import { computeAllStudentRiskProfiles } from '../ml/engine.ts';
import {
  createNotification,
  getEnrolledStudentsForSubject,
  notifyAllAdmins,
  notifyEnrolledStudentsForSubject,
} from '../notifications.ts';
import { validateMarksValues } from '../marksService.ts';
import { emitAcademicSyncEvent, emitGlobalAcademicRefresh } from '../realtime.ts';
import { createFacultyMarksRouter } from './facultyMarks.ts';
import { createFacultyRevaluationsRouter } from './facultyRevaluations.ts';

const router = Router();
router.use(requireAuth, requireRole('faculty', 'admin'));

interface FacultyAssignmentScope {
  subject_id: number;
  department_id: number;
  department_code: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  offering_id: number | null;
  academic_session: string;
  section: string;
  topic_ids: number[];
}

function parseTopicIdsJson(raw: unknown): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
  } catch {
    return [];
  }
}

function getFacultyScope(userId: number, role: string) {
  let assignments: FacultyAssignmentScope[] = [];
  if (role === 'admin') {
    assignments = (
      db.prepare(`
        SELECT sub.id as subject_id, sub.department_id, d.code as department_code,
               sub.semester_id, sem.number as semester_number, sem.name as semester_name,
               co.id as offering_id, COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
        FROM subjects sub
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = sub.semester_id
        LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      `).all() as Array<Omit<FacultyAssignmentScope, 'section' | 'topic_ids'>>
    ).map((r) => ({ ...r, section: 'ALL', topic_ids: [] }));
  } else {
    const fac = getFacultyByUserId(userId);
    if (fac) {
      const rows = db.prepare(`
        SELECT fs.subject_id,
               COALESCE(fs.department_id, sub.department_id) as department_id,
               d.code as department_code,
               COALESCE(fs.semester_id, sub.semester_id) as semester_id,
               sem.number as semester_number,
               sem.name as semester_name,
               COALESCE(fs.offering_id, co.id) as offering_id,
               COALESCE(NULLIF(fs.academic_session, ''), NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
               UPPER(COALESCE(NULLIF(fs.section, ''), 'ALL')) as section,
               fs.topic_ids_json
        FROM faculty_subjects fs
        JOIN subjects sub ON sub.id = fs.subject_id
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = COALESCE(fs.semester_id, sub.semester_id)
        LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
        WHERE fs.faculty_id = ? AND COALESCE(fs.status, 'Active') = 'Active'
      `).all(fac.id) as Array<Omit<FacultyAssignmentScope, 'topic_ids'> & { topic_ids_json: string | null }>;

      assignments = rows.map((r) => ({
        subject_id: r.subject_id,
        department_id: r.department_id,
        department_code: r.department_code,
        semester_id: r.semester_id,
        semester_number: r.semester_number,
        semester_name: r.semester_name,
        offering_id: r.offering_id,
        academic_session: r.academic_session,
        section: r.section || 'ALL',
        topic_ids: parseTopicIdsJson(r.topic_ids_json),
      }));
    }
  }

  const bySubject = new Map<number, FacultyAssignmentScope[]>();
  for (const a of assignments) {
    const arr = bySubject.get(a.subject_id) || [];
    arr.push(a);
    bySubject.set(a.subject_id, arr);
  }
  const subjectIds = Array.from(bySubject.keys());

  const canAccessSubject = (subjectId: number, studentSection?: string | null, topicId?: number | null): boolean => {
    const list = bySubject.get(subjectId);
    if (!list || list.length === 0) return false;
    const normSec = studentSection ? studentSection.trim().toUpperCase() : null;
    return list.some((a) => {
      const secOk = !normSec || a.section === 'ALL' || a.section === normSec;
      const topicOk = !topicId || a.topic_ids.length === 0 || a.topic_ids.includes(topicId);
      return secOk && topicOk;
    });
  };

  const isStudentInAssignedScope = (subjectId: number, studentSection?: string | null): boolean => {
    return canAccessSubject(subjectId, studentSection, null);
  };

  const filterSubjectIds = (opts: { subjectId?: number | null; semesterId?: number | null; offeringId?: number | null }): number[] => {
    let ids = subjectIds;
    if (opts.semesterId) {
      ids = ids.filter((id) => (bySubject.get(id) || []).some((a) => a.semester_id === opts.semesterId));
    }
    if (opts.offeringId) {
      ids = ids.filter((id) => (bySubject.get(id) || []).some((a) => a.offering_id === opts.offeringId));
    }
    if (opts.subjectId) {
      ids = ids.includes(opts.subjectId) ? [opts.subjectId] : [];
    }
    return ids;
  };

  const getSectionLabelForSubject = (subjectId: number): string => {
    const list = bySubject.get(subjectId) || [];
    const secs = Array.from(new Set(list.map((a) => a.section)));
    return secs.includes('ALL') ? 'ALL' : secs.join(', ');
  };

  const getTopicIdsForSubject = (subjectId: number): number[] => {
    const list = bySubject.get(subjectId) || [];
    if (list.some((a) => a.topic_ids.length === 0)) return [];
    return Array.from(new Set(list.flatMap((a) => a.topic_ids)));
  };

  return {
    assignments,
    bySubject,
    subjectIds,
    canAccessSubject,
    isStudentInAssignedScope,
    filterSubjectIds,
    getSectionLabelForSubject,
    getTopicIdsForSubject,
  };
}

function getAssignedSubjectIds(userId: number, role: string): number[] {
  return getFacultyScope(userId, role).subjectIds;
}

// A. Faculty Overview
router.get('/overview', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const facultyProfile = user.role === 'faculty' ? getFacultyByUserId(user.id) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const subjectIds = scope.filterSubjectIds({ semesterId, offeringId });

  if (scope.subjectIds.length === 0) {
    res.json({
      profile: facultyProfile,
      assignedSubjects: [],
      semesters: [],
      metrics: {
        totalStudents: 0,
        totalSubjects: 0,
        avgPerformance: 0,
        excellentCount: 0,
        needsImprovementCount: 0,
        highRiskCount: 0,
      },
      subjectChart: [],
      classificationDistribution: [],
      recentActivities: [],
    });
    return;
  }

  const allAssignedPlaceholders = scope.subjectIds.map(() => '?').join(',');
  const semesters = db.prepare(`
    SELECT DISTINCT sem.id, sem.number, sem.name
    FROM subjects sub
    JOIN semesters sem ON sem.id = sub.semester_id
    WHERE sub.id IN (${allAssignedPlaceholders})
    ORDER BY sem.number ASC
  `).all(...scope.subjectIds);

  if (subjectIds.length === 0) {
    res.json({
      profile: facultyProfile,
      assignedSubjects: [],
      semesters,
      metrics: {
        totalStudents: 0,
        totalSubjects: 0,
        avgPerformance: 0,
        excellentCount: 0,
        needsImprovementCount: 0,
        highRiskCount: 0,
      },
      subjectChart: [],
      classificationDistribution: [],
      recentActivities: [],
    });
    return;
  }

  const placeholders = subjectIds.map(() => '?').join(',');
  const assignedSubjectsRaw = db.prepare(`
    SELECT sub.*, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label,
           co.id as offering_id,
           COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
           COALESCE(NULLIF(sub.regulation, ''), 'R2022') as regulation
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    WHERE sub.id IN (${placeholders})
    ORDER BY sem.number ASC, sub.code ASC
  `).all(...subjectIds) as Array<Record<string, unknown>>;

  const assignedSubjects = assignedSubjectsRaw.map((sub) => ({
    ...sub,
    assigned_section: scope.getSectionLabelForSubject(Number(sub.id)),
    assigned_topic_ids: scope.getTopicIdsForSubject(Number(sub.id)),
  }));

  const rawRecords = db.prepare(`
    SELECT ar.student_id, ar.subject_id, s.section as student_section,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg, ar.overall_average
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    WHERE ar.subject_id IN (${placeholders})
      ${semesterId ? 'AND ar.semester_id = ?' : ''}
  `).all(...subjectIds, ...(semesterId ? [semesterId] : [])) as Array<{
    student_id: number;
    subject_id: number;
    student_section: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
  }>;

  const scopedRecords = rawRecords.filter((r) => scope.isStudentInAssignedScope(r.subject_id, r.student_section));
  const studentAggMap = new Map<number, { count: number; ia1: number; ia2: number; quiz: number; assignment: number; topic_test: number; avg: number }>();
  for (const r of scopedRecords) {
    const cur = studentAggMap.get(r.student_id) || { count: 0, ia1: 0, ia2: 0, quiz: 0, assignment: 0, topic_test: 0, avg: 0 };
    cur.count += 1;
    cur.ia1 += r.ia1_avg;
    cur.ia2 += r.ia2_avg;
    cur.quiz += r.quiz_avg;
    cur.assignment += r.assignment_avg;
    cur.topic_test += r.topic_test_avg;
    cur.avg += r.overall_average;
    studentAggMap.set(r.student_id, cur);
  }

  const studentAgg = Array.from(studentAggMap.entries()).map(([student_id, cur]) => ({
    student_id,
    ia1: cur.ia1 / cur.count,
    ia2: cur.ia2 / cur.count,
    quiz: cur.quiz / cur.count,
    assignment: cur.assignment / cur.count,
    topic_test: cur.topic_test / cur.count,
    avg_score: cur.avg / cur.count,
  }));

  let excellentCount = 0;
  let goodCount = 0;
  let averageCount = 0;
  let needsImprovementCount = 0;

  const ovCfg = getAnalyticsConfig();
  for (const row of studentAgg) {
    const ml = predictLocalMLSafe(
      {
        IA1: row.ia1,
        IA2: row.ia2,
        Quiz: row.quiz,
        Assignment: row.assignment,
        Topic_Test: row.topic_test,
      },
      { assessment_schema_mode: ovCfg.assessment_schema_mode }
    );
    if (!ml) continue;
    if (ml.predicted_category === 'Excellent') excellentCount++;
    else if (ml.predicted_category === 'Good') goodCount++;
    else if (ml.predicted_category === 'Average') averageCount++;
    else needsImprovementCount++;
  }

  const riskProfiles = computeAllStudentRiskProfiles({
    subjectIds,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
  });
  const highRiskCount = riskProfiles.filter((r) => r.risk_category === 'High Risk').length;
  const mediumRiskCount = riskProfiles.filter((r) => r.risk_category === 'Medium Risk').length;

  const avgPerformance = studentAgg.length > 0
    ? Number((studentAgg.reduce((s, r) => s + r.avg_score, 0) / studentAgg.length).toFixed(1))
    : 0;

  const subjectChart = db.prepare(`
    SELECT sub.code, sub.name as subject, d.code as department_code, sem.number as semester_number,
           ROUND(COALESCE(AVG(ar.overall_average), 0), 1) as average,
           ROUND(COALESCE(AVG(ar.ia1_avg), 0), 1) as ia1,
           ROUND(COALESCE(AVG(ar.ia2_avg), 0), 1) as ia2,
           COUNT(DISTINCT ar.student_id) as students
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN academic_records ar ON ar.subject_id = sub.id
    WHERE sub.id IN (${placeholders})
    GROUP BY sub.id
    ORDER BY sem.number ASC, sub.code ASC
  `).all(...subjectIds);

  const classificationDistribution = [
    { name: 'Excellent', count: excellentCount, color: '#059669' },
    { name: 'Good', count: goodCount, color: '#2563EB' },
    { name: 'Average', count: averageCount, color: '#7C3AED' },
    { name: 'Needs Improvement', count: needsImprovementCount, color: '#DC2626' },
  ];

  const recentActivities = db.prepare(`
    SELECT id, actor_name, actor_role, action, details, created_at
    FROM activity_logs
    WHERE actor_role IN ('faculty', 'admin')
    ORDER BY id DESC
    LIMIT 10
  `).all();

  const enrolledRoster = db.prepare(`
    SELECT roster.student_id, roster.subject_id, s.section as student_section
    FROM (
      SELECT student_id, subject_id FROM academic_records WHERE subject_id IN (${placeholders})
      UNION
      SELECT student_id, subject_id FROM student_enrollments WHERE subject_id IN (${placeholders}) AND status IN ('active', 'backlog')
    ) roster
    JOIN students s ON s.id = roster.student_id
  `).all(...subjectIds, ...subjectIds) as Array<{ student_id: number; subject_id: number; student_section: string }>;

  const scopedStudentIds = new Set(
    enrolledRoster.filter((r) => scope.isStudentInAssignedScope(r.subject_id, r.student_section)).map((r) => r.student_id)
  );

  res.json({
    profile: facultyProfile,
    assignedSubjects,
    semesters,
    metrics: {
      totalStudents: Math.max(studentAgg.length, scopedStudentIds.size),
      totalSubjects: subjectIds.length,
      avgPerformance,
      excellentCount,
      needsImprovementCount: needsImprovementCount + mediumRiskCount,
      highRiskCount,
    },
    subjectChart,
    classificationDistribution,
    recentActivities,
  });
});

// B. Submit Academic Marks for Admin Approval (CSV / XLSX validated rows -> PENDING queue)
router.post('/upload-assessments', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const facultyProfile = user.role === 'faculty' ? getFacultyByUserId(user.id) : null;
  const { rows, reason } = req.body as {
    reason?: string;
    rows?: Array<{
      student_id?: string | number;
      student_name?: string;
      usn?: string;
      department?: string;
      semester?: string | number;
      subject?: string;
      topic?: string;
      IA1?: string | number;
      IA2?: string | number;
      Quiz?: string | number;
      Assignment?: string | number;
      Topic_Test?: string | number;
    }>;
  };

  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'No assessment rows provided for submission.' });
    return;
  }

  const getStudentByUsn = db.prepare(`
    SELECT s.*, d.code as department_code
    FROM students s
    JOIN departments d ON d.id = s.department_id
    WHERE upper(s.usn) = ?
  `);
  const getStudentById = db.prepare(`
    SELECT s.*, d.code as department_code
    FROM students s
    JOIN departments d ON d.id = s.department_id
    WHERE s.id = ?
  `);
  const getTopicByName = db.prepare('SELECT * FROM topics WHERE subject_id = ? AND lower(name) = ?');
  const getExistingAssessment = db.prepare(`
    SELECT id, ia1, ia2, quiz, assignment, topic_test
    FROM assessment_records
    WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND term_phase = 'Current'
  `);

  let submittedCount = 0;
  let updateRequestsCount = 0;
  let skippedCount = 0;
  const errors: Array<{ row: number; reason: string }> = [];
  const submittedSubjects = new Set<string>();
  const cleanReason = String(reason || 'Faculty marks upload awaiting admin approval').trim();

  const tx = db.transaction(() => {
    rows.forEach((raw, idx) => {
      const rowNum = idx + 1;
      const usn = String(raw.usn || raw.student_id || '').trim().toUpperCase();
      const subjInput = String(raw.subject || '').trim();
      const topicInput = String(raw.topic || '').trim();

      if (!usn || !subjInput || !topicInput) {
        skippedCount++;
        errors.push({ row: rowNum, reason: 'Missing required identifier (usn/student_id), subject, or topic.' });
        return;
      }

      const check = validateMarksValues({
        ia1: raw.IA1,
        ia2: raw.IA2,
        quiz: raw.Quiz,
        assignment: raw.Assignment,
        topic_test: raw.Topic_Test,
      });
      if (!check.valid || !check.values) {
        skippedCount++;
        errors.push({ row: rowNum, reason: check.error || 'Invalid marks values.' });
        return;
      }

      const student = (getStudentByUsn.get(usn) ||
        (/^\d+$/.test(String(raw.student_id || '')) ? getStudentById.get(Number(raw.student_id)) : undefined)) as
        | {
            id: number;
            user_id: number | null;
            department_id: number;
            department_code: string;
            semester_id: number;
            academic_year_id: number;
            section: string;
            academic_session?: string;
          }
        | undefined;
      if (!student) {
        skippedCount++;
        errors.push({ row: rowNum, reason: `Student "${usn || raw.student_id}" not found in database.` });
        return;
      }

      const rawDept = String(raw.department || '').trim().toUpperCase();
      const semMatch = raw.semester !== undefined && String(raw.semester).trim() !== ''
        ? String(raw.semester).match(/(\d+)/)
        : null;
      const rawSemNum = semMatch ? Number(semMatch[1]) : null;
      if (raw.semester !== undefined && String(raw.semester).trim() !== '' && (!rawSemNum || !Number.isFinite(rawSemNum))) {
        skippedCount++;
        errors.push({ row: rowNum, reason: `Invalid semester "${raw.semester}".` });
        return;
      }

      const candidateSubjects = db.prepare(`
        SELECT sub.*, d.code as department_code, sem.number as semester_number, sem.academic_year_id as sem_academic_year_id,
               co.id as offering_id, COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
        FROM subjects sub
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = sub.semester_id
        LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
        WHERE upper(sub.code) = ? OR lower(sub.name) = ?
      `).all(subjInput.toUpperCase(), subjInput.toLowerCase()) as Array<{
        id: number;
        code: string;
        name: string;
        department_id: number;
        department_code: string;
        semester_id: number;
        semester_number: number;
        sem_academic_year_id: number | null;
        offering_id: number | null;
        academic_session: string;
      }>;

      if (candidateSubjects.length === 0) {
        skippedCount++;
        errors.push({ row: rowNum, reason: `Subject "${subjInput}" not found.` });
        return;
      }

      let filtered = candidateSubjects;
      if (rawDept) {
        filtered = filtered.filter((s) => s.department_code.toUpperCase() === rawDept);
        if (filtered.length === 0) {
          skippedCount++;
          errors.push({ row: rowNum, reason: `Subject "${subjInput}" is not offered in department "${rawDept}".` });
          return;
        }
      }
      if (rawSemNum !== null) {
        filtered = filtered.filter((s) => s.semester_number === rawSemNum);
        if (filtered.length === 0) {
          skippedCount++;
          errors.push({ row: rowNum, reason: `Subject "${subjInput}" is not offered in Semester ${rawSemNum}.` });
          return;
        }
      }

      const assignedMatches = filtered.filter((s) => scope.canAccessSubject(s.id, student.section));
      let subject = assignedMatches.find((s) => s.department_id === student.department_id) || assignedMatches[0];
      if (!subject) {
        const deptAssigned = filtered.filter((s) => scope.subjectIds.includes(s.id));
        if (deptAssigned.length > 0) {
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Unauthorized section: Student ${usn} belongs to Section ${student.section}, outside your assigned section for ${deptAssigned[0].code}.`,
          });
          return;
        }
        skippedCount++;
        errors.push({ row: rowNum, reason: `Unauthorized subject: you are not assigned to teach "${subjInput}" for ${rawDept || student.department_code}.` });
        return;
      }

      if (rawDept && rawDept !== subject.department_code.toUpperCase()) {
        skippedCount++;
        errors.push({ row: rowNum, reason: `Department mismatch: ${subject.code} belongs to ${subject.department_code}, not ${rawDept}.` });
        return;
      }

      // Verify student is enrolled (active or backlog) or matches department & semester
      const enrollment = db.prepare(`
        SELECT id, enrollment_type, attempt_number, status
        FROM student_enrollments
        WHERE student_id = ? AND subject_id = ? AND status IN ('active', 'backlog')
        ORDER BY attempt_number DESC LIMIT 1
      `).get(student.id, subject.id) as
        | { id: number; enrollment_type: string; attempt_number: number; status: string }
        | undefined;

      const cohortMatch = student.department_id === subject.department_id && student.semester_id === subject.semester_id;
      if (!enrollment && !cohortMatch) {
        skippedCount++;
        errors.push({
          row: rowNum,
          reason: `Student ${usn} (${student.department_code}) is not enrolled in ${subject.code} (${subject.department_code} Sem ${subject.semester_number}).`,
        });
        return;
      }

      let topic = getTopicByName.get(subject.id, topicInput.toLowerCase()) as { id: number } | undefined;
      if (!topic) {
        const count = (db.prepare('SELECT COUNT(*) as c FROM topics WHERE subject_id = ?').get(subject.id) as { c: number }).c;
        const newTopicId = Number(
          db.prepare('INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(subject.id, topicInput, count + 1, 'Added via faculty marks submission', subject.offering_id, subject.department_id, subject.semester_id).lastInsertRowid
        );
        topic = { id: newTopicId };
      }

      if (!scope.canAccessSubject(subject.id, student.section, topic.id)) {
        skippedCount++;
        errors.push({ row: rowNum, reason: `Unauthorized topic/section scope for ${subject.code} (${topicInput}).` });
        return;
      }

      const existing = getExistingAssessment.get(student.id, subject.id, topic.id, subject.semester_id) as
        | { id: number; ia1: number; ia2: number; quiz: number; assignment: number; topic_test: number }
        | undefined;

      const targetYearId = subject.sem_academic_year_id || student.academic_year_id;
      const attemptNum = enrollment?.attempt_number || 1;

      db.prepare(`
        INSERT INTO marks_submission_requests (
          faculty_id, submitted_by_user_id, student_id, subject_id, topic_id, semester_id, academic_year_id,
          department_id, offering_id, academic_session, attempt_number,
          target_assessment_id, submission_type, term_phase,
          prev_ia1, prev_ia2, prev_quiz, prev_assignment, prev_topic_test,
          proposed_ia1, proposed_ia2, proposed_quiz, proposed_assignment, proposed_topic_test, proposed_average,
          faculty_reason, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Current', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
      `).run(
        facultyProfile?.id ?? null,
        user.id,
        student.id,
        subject.id,
        topic.id,
        subject.semester_id,
        targetYearId,
        subject.department_id,
        subject.offering_id,
        subject.academic_session,
        attemptNum,
        existing?.id ?? null,
        existing ? 'update' : 'upload',
        existing?.ia1 ?? null,
        existing?.ia2 ?? null,
        existing?.quiz ?? null,
        existing?.assignment ?? null,
        existing?.topic_test ?? null,
        check.values.ia1,
        check.values.ia2,
        check.values.quiz,
        check.values.assignment,
        check.values.topic_test,
        check.normalizedAverage || 0,
        cleanReason
      );

      submittedSubjects.add(`${subject.code} (${subject.department_code})`);
      submittedCount++;
      if (existing) updateRequestsCount++;
    });

    if (submittedCount > 0) {
      const subSummary = Array.from(submittedSubjects).join(', ');
      notifyAllAdmins({
        title: 'Pending Marks Approval Request',
        message: `${user.name} submitted ${submittedCount} marks record(s) for ${subSummary} awaiting administrator approval.`,
        category: 'marks_approval',
        actionUrl: 'marks-approvals',
      });

      logActivity(
        user.id,
        user.name,
        user.role,
        'Submitted Marks for Approval',
        `Queued ${submittedCount} pending marks submissions (${updateRequestsCount} updates) for ${subSummary}; ${skippedCount} skipped.`
      );
    }
  });

  tx();
  if (submittedCount > 0) {
    emitGlobalAcademicRefresh('faculty_marks_submitted');
  }
  res.json({
    status: 'PENDING',
    submittedCount,
    updateRequestsCount,
    importedCount: 0,
    updatedCount: 0,
    skippedCount,
    errors,
    message:
      submittedCount > 0
        ? `${submittedCount} marks submission(s) saved as PENDING and sent to the Administrator for approval. Official marks will update upon approval.`
        : 'No valid marks rows were queued for approval.',
  });
});

// B2. Faculty Marks Submissions Tracking & Targeted Single-Record Submission
router.get('/marks-submissions', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const assignedSubjectIds = scope.subjectIds;
  const cfg = getAnalyticsConfig();

  if (assignedSubjectIds.length === 0) {
    res.json({
      submissions: [],
      officialRecords: [],
      assignedSubjects: [],
      topics: [],
      enrolledStudents: [],
      maxMarks: {
        ia1_max: cfg.ia1_max,
        ia2_max: cfg.ia2_max,
        quiz_max: cfg.quiz_max,
        assignment_max: cfg.assignment_max,
        topic_test_max: cfg.topic_test_max,
      },
    });
    return;
  }

  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const submissions = db
    .prepare(`
      SELECT r.*,
             s.name as student_name, s.usn, s.section,
             d.code as department_code,
             sem.name as semester_name, sem.number as semester_number,
             sub.code as subject_code, sub.name as subject_name,
             COALESCE(NULLIF(r.academic_session, ''), sub.academic_session, '2026-27') as academic_session,
             t.name as topic_name,
             reviewer.name as reviewer_name
      FROM marks_submission_requests r
      JOIN students s ON s.id = r.student_id
      JOIN departments d ON d.id = COALESCE(r.department_id, s.department_id)
      JOIN semesters sem ON sem.id = r.semester_id
      JOIN subjects sub ON sub.id = r.subject_id
      JOIN topics t ON t.id = r.topic_id
      LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
      WHERE r.submitted_by_user_id = ? OR r.subject_id IN (${placeholders})
      ORDER BY CASE r.status WHEN 'PENDING' THEN 0 ELSE 1 END ASC, r.id DESC
      LIMIT 120
    `)
    .all(user.id, ...assignedSubjectIds);

  const officialRecordsRaw = db
    .prepare(`
      SELECT a.id, a.student_id, a.subject_id, a.topic_id, a.semester_id,
             a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test, a.average_score, a.recorded_at,
             s.name as student_name, s.usn, s.section,
             d.code as department_code,
             sub.code as subject_code, sub.name as subject_name,
             t.name as topic_name, sem.name as semester_name
      FROM assessment_records a
      JOIN students s ON s.id = a.student_id
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN departments d ON d.id = sub.department_id
      JOIN topics t ON t.id = a.topic_id
      JOIN semesters sem ON sem.id = a.semester_id
      WHERE a.subject_id IN (${placeholders}) AND a.term_phase = 'Current'
      ORDER BY sub.code ASC, s.usn ASC, t.unit_number ASC
    `)
    .all(...assignedSubjectIds) as Array<Record<string, unknown>>;

  const officialRecords = officialRecordsRaw.filter((r) =>
    scope.canAccessSubject(Number(r.subject_id), String(r.section || ''), Number(r.topic_id))
  );

  const assignedSubjectsRaw = db
    .prepare(`
      SELECT sub.id, sub.code, sub.name, sub.semester_id, sub.department_id,
             d.code as department_code, sem.number as semester_number, sem.name as semester_name,
             co.id as offering_id,
             COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
             COALESCE(NULLIF(sub.regulation, ''), 'R2022') as regulation
      FROM subjects sub
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      WHERE sub.id IN (${placeholders})
      ORDER BY sem.number ASC, sub.code ASC
    `)
    .all(...assignedSubjectIds) as Array<Record<string, unknown>>;

  const assignedSubjects = assignedSubjectsRaw.map((sub) => ({
    ...sub,
    section: scope.getSectionLabelForSubject(Number(sub.id)),
  }));

  const topicsRaw = db
    .prepare(`SELECT id, subject_id, name, unit_number FROM topics WHERE subject_id IN (${placeholders}) ORDER BY unit_number ASC`)
    .all(...assignedSubjectIds) as Array<{ id: number; subject_id: number; name: string; unit_number: number }>;

  const topics = topicsRaw.filter((t) => {
    const allowed = scope.getTopicIdsForSubject(t.subject_id);
    return allowed.length === 0 || allowed.includes(t.id);
  });

  const enrolledStudentsRaw = db
    .prepare(`
      SELECT DISTINCT s.id, s.name, s.usn, s.semester_id, s.section, sem.number as semester_number,
             roster.subject_id, roster.enrollment_type
      FROM (
        SELECT student_id, subject_id, enrollment_type FROM student_enrollments WHERE subject_id IN (${placeholders}) AND status IN ('active', 'backlog')
        UNION
        SELECT student_id, subject_id, 'Regular' as enrollment_type FROM academic_records WHERE subject_id IN (${placeholders})
      ) roster
      JOIN students s ON s.id = roster.student_id
      JOIN semesters sem ON sem.id = s.semester_id
      ORDER BY s.usn ASC
    `)
    .all(...assignedSubjectIds, ...assignedSubjectIds) as Array<Record<string, unknown>>;

  const enrolledStudents = enrolledStudentsRaw.filter((st) =>
    scope.isStudentInAssignedScope(Number(st.subject_id), String(st.section || ''))
  );

  res.json({
    submissions,
    officialRecords,
    assignedSubjects,
    topics,
    enrolledStudents,
    maxMarks: {
      ia1_max: cfg.ia1_max,
      ia2_max: cfg.ia2_max,
      quiz_max: cfg.quiz_max,
      assignment_max: cfg.assignment_max,
      topic_test_max: cfg.topic_test_max,
    },
  });
});

router.post('/marks-submissions', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const facultyProfile = user.role === 'faculty' ? getFacultyByUserId(user.id) : null;
  const b = req.body as Record<string, unknown>;

  const studentId = Number(b.student_id);
  const subjectId = Number(b.subject_id);
  const explicitTopicId = b.topic_id ? Number(b.topic_id) : null;
  const topicName = String(b.topic_name || '').trim();
  const explicitSemesterId = b.semester_id ? Number(b.semester_id) : null;
  const reason = String(b.reason || 'Faculty marks update proposal').trim();

  if (!studentId || !subjectId || (!explicitTopicId && !topicName)) {
    res.status(400).json({ error: 'Student, subject, and topic are required.' });
    return;
  }

  if (!scope.subjectIds.includes(subjectId)) {
    res.status(403).json({ error: 'You can only submit marks for your assigned subjects.' });
    return;
  }

  const subject = db
    .prepare(`
      SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
             sem.academic_year_id as sem_academic_year_id,
             co.id as offering_id,
             COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
      FROM subjects sub
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      WHERE sub.id = ?
    `)
    .get(subjectId) as
    | {
        id: number;
        code: string;
        name: string;
        department_id: number;
        semester_id: number;
        sem_academic_year_id: number | null;
        offering_id: number | null;
        academic_session: string;
      }
    | undefined;
  const student = db
    .prepare('SELECT id, name, usn, department_id, semester_id, academic_year_id, section FROM students WHERE id = ?')
    .get(studentId) as
    | { id: number; name: string; usn: string; department_id: number; semester_id: number; academic_year_id: number; section: string }
    | undefined;

  if (!subject || !student) {
    res.status(404).json({ error: 'Subject or student not found.' });
    return;
  }
  if (!scope.canAccessSubject(subject.id, student.section, explicitTopicId)) {
    res.status(403).json({ error: `Student ${student.usn} (Section ${student.section}) or selected topic is outside your assigned teaching scope.` });
    return;
  }
  if (explicitSemesterId && explicitSemesterId !== subject.semester_id) {
    res.status(403).json({ error: 'Selected semester does not match this subject’s authorized semester.' });
    return;
  }

  const enrollment = db.prepare(`
    SELECT id, attempt_number
    FROM student_enrollments
    WHERE student_id = ? AND subject_id = ? AND status IN ('active', 'backlog')
    ORDER BY attempt_number DESC LIMIT 1
  `).get(student.id, subject.id) as { id: number; attempt_number: number } | undefined;

  const cohortMatch = student.department_id === subject.department_id && student.semester_id === subject.semester_id;
  if (!enrollment && !cohortMatch) {
    res.status(403).json({ error: `Student ${student.usn} is not enrolled in this subject offering.` });
    return;
  }

  const check = validateMarksValues({
    ia1: b.ia1,
    ia2: b.ia2,
    quiz: b.quiz,
    assignment: b.assignment,
    topic_test: b.topic_test,
  });
  if (!check.valid || !check.values) {
    res.status(400).json({ error: check.error || 'Invalid marks values.' });
    return;
  }

  let topicId = explicitTopicId;
  if (topicId) {
    const validTopic = db
      .prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ?')
      .get(topicId, subject.id) as { id: number } | undefined;
    if (!validTopic) {
      res.status(400).json({ error: 'Selected topic does not belong to this subject.' });
      return;
    }
  } else {
    const existingTopic = db
      .prepare('SELECT id FROM topics WHERE subject_id = ? AND lower(name) = ?')
      .get(subject.id, topicName.toLowerCase()) as { id: number } | undefined;
    if (existingTopic) {
      topicId = existingTopic.id;
    } else {
      const count = (db.prepare('SELECT COUNT(*) as c FROM topics WHERE subject_id = ?').get(subject.id) as { c: number }).c;
      topicId = Number(
        db
          .prepare('INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(subject.id, topicName, count + 1, 'Added via faculty marks submission', subject.offering_id, subject.department_id, subject.semester_id).lastInsertRowid
      );
    }
  }

  const existing = db
    .prepare("SELECT id, ia1, ia2, quiz, assignment, topic_test FROM assessment_records WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND term_phase = 'Current'")
    .get(student.id, subject.id, topicId, subject.semester_id) as
    | { id: number; ia1: number; ia2: number; quiz: number; assignment: number; topic_test: number }
    | undefined;

  const targetYearId = subject.sem_academic_year_id || student.academic_year_id;
  const attemptNum = enrollment?.attempt_number || 1;

  const info = db
    .prepare(`
      INSERT INTO marks_submission_requests (
        faculty_id, submitted_by_user_id, student_id, subject_id, topic_id, semester_id, academic_year_id,
        department_id, offering_id, academic_session, attempt_number,
        target_assessment_id, submission_type, term_phase,
        prev_ia1, prev_ia2, prev_quiz, prev_assignment, prev_topic_test,
        proposed_ia1, proposed_ia2, proposed_quiz, proposed_assignment, proposed_topic_test, proposed_average,
        faculty_reason, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Current', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
    `)
    .run(
      facultyProfile?.id ?? null,
      user.id,
      student.id,
      subject.id,
      topicId,
      subject.semester_id,
      targetYearId,
      subject.department_id,
      subject.offering_id,
      subject.academic_session,
      attemptNum,
      existing?.id ?? null,
      existing ? 'update' : 'manual',
      existing?.ia1 ?? null,
      existing?.ia2 ?? null,
      existing?.quiz ?? null,
      existing?.assignment ?? null,
      existing?.topic_test ?? null,
      check.values.ia1,
      check.values.ia2,
      check.values.quiz,
      check.values.assignment,
      check.values.topic_test,
      check.normalizedAverage || 0,
      reason
    );

  notifyAllAdmins({
    title: 'Pending Marks Approval Request',
    message: `${user.name} submitted ${existing ? 'updated' : 'new'} ${subject.code} marks for ${student.name} (${student.usn}) awaiting approval.`,
    category: 'marks_approval',
    actionUrl: 'marks-approvals',
  });

  logActivity(
    user.id,
    user.name,
    user.role,
    'Submitted Marks for Approval',
    `Submitted ${subject.code} marks for ${student.name} (${student.usn}) to admin approval queue.`
  );

  emitAcademicSyncEvent({
    studentId: student.id,
    subjectId: subject.id,
    semesterId: subject.semester_id,
    action: 'faculty_marks_submitted',
  });

  res.status(201).json({
    id: Number(info.lastInsertRowid),
    status: 'PENDING',
    message: 'Marks proposal submitted and queued as PENDING for Admin approval.',
  });
});

// C. Student Performance (scoped to faculty offerings, sections, and semesters)
router.get('/students', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  if (scope.subjectIds.length === 0) {
    res.json({ students: [], subjects: [], semesters: [] });
    return;
  }

  const search = String(req.query.search || '').trim().toLowerCase();
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;

  const targetSubjectIds = scope.filterSubjectIds({ subjectId, semesterId, offeringId });
  const assignedPlaceholders = scope.subjectIds.map(() => '?').join(',');
  const subjects = db.prepare(`
    SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           co.id as offering_id, COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    WHERE sub.id IN (${assignedPlaceholders})
    ORDER BY sem.number ASC, sub.code ASC
  `).all(...scope.subjectIds) as Array<Record<string, unknown>>;

  const enrichedSubjects = subjects.map((s) => ({
    ...s,
    assigned_section: scope.getSectionLabelForSubject(Number(s.id)),
  }));

  const semesters = db.prepare(`
    SELECT DISTINCT sem.id, sem.number, sem.name
    FROM subjects sub
    JOIN semesters sem ON sem.id = sub.semester_id
    WHERE sub.id IN (${assignedPlaceholders})
    ORDER BY sem.number ASC
  `).all(...scope.subjectIds);

  if (targetSubjectIds.length === 0) {
    res.json({ students: [], subjects: enrichedSubjects, semesters });
    return;
  }

  const placeholders = targetSubjectIds.map(() => '?').join(',');
  let sql = `
    SELECT s.id as student_id, s.name as student_name, s.usn, s.email, s.section,
           s.admission_batch, s.regulation, s.academic_session,
           COALESCE(u.account_status, s.account_status, 'APPROVED') as account_status,
           d.code as department_code, sem.id as semester_id, sem.number as semester_number, sem.name as semester_name,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           co.id as offering_id,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type,
           COALESCE(ar.attempt_number, se.attempt_number, 1) as attempt_number,
           COALESCE(ar.record_status, CASE WHEN se.status = 'backlog' THEN 'Backlog' WHEN se.status = 'completed' THEN 'Completed' ELSE 'Active' END) as record_status,
           COALESCE(ar.ia1_avg, 0) as ia1_avg,
           COALESCE(ar.ia2_avg, 0) as ia2_avg,
           COALESCE(ar.quiz_avg, 0) as quiz_avg,
           COALESCE(ar.assignment_avg, 0) as assignment_avg,
           COALESCE(ar.topic_test_avg, 0) as topic_test_avg,
           COALESCE(ar.overall_average, 0) as overall_average,
           COALESCE(ar.performance_category, 'Not Assessed') as performance_category,
           COALESCE(ar.risk_level, 'Low Risk') as risk_level,
           CASE WHEN ar.id IS NOT NULL THEN 1 ELSE 0 END as has_records
    FROM (
      SELECT student_id, subject_id, semester_id, COALESCE(attempt_number, 1) as attempt_number FROM academic_records WHERE subject_id IN (${placeholders})
      UNION
      SELECT student_id, subject_id, semester_id, COALESCE(attempt_number, 1) as attempt_number FROM student_enrollments WHERE subject_id IN (${placeholders}) AND status IN ('active', 'backlog')
    ) roster
    JOIN students s ON s.id = roster.student_id
    LEFT JOIN users u ON u.id = s.user_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = roster.semester_id
    JOIN subjects sub ON sub.id = roster.subject_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    LEFT JOIN student_enrollments se ON se.student_id = roster.student_id AND se.subject_id = roster.subject_id AND se.semester_id = roster.semester_id AND se.attempt_number = roster.attempt_number
    LEFT JOIN academic_records ar ON ar.student_id = roster.student_id AND ar.subject_id = roster.subject_id AND ar.semester_id = roster.semester_id AND COALESCE(ar.attempt_number, 1) = roster.attempt_number
    WHERE COALESCE(u.account_status, s.account_status, 'APPROVED') != 'REJECTED'
  `;
  const params: Array<string | number> = [...targetSubjectIds, ...targetSubjectIds];

  if (search) {
    sql += ` AND (lower(s.name) LIKE ? OR lower(s.usn) LIKE ? OR lower(sub.name) LIKE ? OR lower(sub.code) LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (semesterId) {
    sql += ` AND roster.semester_id = ?`;
    params.push(semesterId);
  }

  sql += ` ORDER BY CASE WHEN ar.id IS NULL THEN 1 ELSE 0 END ASC, ar.overall_average ASC, s.usn ASC`;

  const rawRows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  const rows = rawRows.filter((r) => scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || '')));

  res.json({ students: rows, subjects: enrichedSubjects, semesters });
});

router.get('/students/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const assignedSubjectIds = scope.subjectIds;
  const studentId = Number(req.params.id);

  if (assignedSubjectIds.length === 0) {
    res.status(403).json({ error: 'No assigned subjects.' });
    return;
  }

  const student = db.prepare(`
    SELECT s.*, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name, ay.label as academic_year
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN academic_years ay ON ay.id = s.academic_year_id
    WHERE s.id = ?
  `).get(studentId) as (Record<string, unknown> & { section?: string }) | undefined;

  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const accessibleSubIds = assignedSubjectIds.filter((sid) => scope.isStudentInAssignedScope(sid, student.section));
  if (accessibleSubIds.length === 0 && user.role !== 'admin') {
    res.status(403).json({ error: 'Student section is outside your assigned subject offerings.' });
    return;
  }
  const targetSubIds = accessibleSubIds.length > 0 ? accessibleSubIds : assignedSubjectIds;
  const placeholders = targetSubIds.map(() => '?').join(',');

  const hasAccess = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM academic_records WHERE student_id = ? AND subject_id IN (${placeholders})) +
      (SELECT COUNT(*) FROM student_enrollments WHERE student_id = ? AND subject_id IN (${placeholders}) AND status IN ('active', 'backlog')) as c
  `).get(studentId, ...targetSubIds, studentId, ...targetSubIds) as { c: number };

  if (hasAccess.c === 0 && user.role !== 'admin') {
    res.status(403).json({ error: 'Student is not enrolled in your assigned subjects.' });
    return;
  }

  const assessmentHistory = db.prepare(`
    SELECT a.*, sub.code as subject_code, sub.name as subject_name, t.name as topic_name,
           sem.name as semester_name, d.code as department_code
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = a.semester_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.subject_id IN (${placeholders})
    ORDER BY a.term_phase DESC, sub.code ASC, t.unit_number ASC
  `).all(studentId, ...targetSubIds);

  const topicPerformance = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, t.name as topic_name,
           a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test, a.average_score
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.subject_id IN (${placeholders}) AND a.term_phase = 'Current'
    ORDER BY a.average_score ASC
  `).all(studentId, ...targetSubIds) as Array<{
    subject_code: string;
    subject_name: string;
    topic_name: string;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
  }>;

  const subjectAverages = db.prepare(`
    SELECT AVG(ia1_avg) as ia1, AVG(ia2_avg) as ia2, AVG(quiz_avg) as quiz,
           AVG(assignment_avg) as assignment, AVG(topic_test_avg) as topic_test
    FROM academic_records
    WHERE student_id = ? AND subject_id IN (${placeholders})
  `).get(studentId, ...targetSubIds) as {
    ia1: number | null;
    ia2: number | null;
    quiz: number | null;
    assignment: number | null;
    topic_test: number | null;
  };

  const detCfg = getAnalyticsConfig();
  const mlPrediction = subjectAverages && subjectAverages.ia1 !== null
    ? predictLocalMLSafe(
        {
          IA1: Number(subjectAverages.ia1),
          IA2: Number(subjectAverages.ia2),
          Quiz: Number(subjectAverages.quiz),
          Assignment: Number(subjectAverages.assignment),
          Topic_Test: Number(subjectAverages.topic_test),
        },
        { assessment_schema_mode: detCfg.assessment_schema_mode }
      )
    : null;

  const riskProfile =
    computeAllStudentRiskProfiles({ subjectIds: targetSubIds }).find(
      (p) => p.student_id === studentId
    ) ?? null;

  res.json({ student, assessmentHistory, topicPerformance, mlPrediction, riskProfile });
});

// D. Weak Student Identification
router.get('/weak-students', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const assignedSubjectIds = scope.filterSubjectIds({ semesterId, offeringId });

  if (assignedSubjectIds.length === 0) {
    res.json({ weakStudents: [] });
    return;
  }

  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const weakRowsRaw = db.prepare(`
    SELECT s.id as student_id, s.name as student_name, s.usn, s.email, s.section,
           d.code as department_code, sem.name as semester_name,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           ar.overall_average, ar.performance_category, ar.risk_level, ar.record_status
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.subject_id IN (${placeholders}) AND ar.overall_average < 65
    ORDER BY ar.overall_average ASC
  `).all(...assignedSubjectIds) as Array<{
    student_id: number;
    student_name: string;
    usn: string;
    email: string;
    section: string;
    department_code: string;
    semester_name: string;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    overall_average: number;
    performance_category: string;
    risk_level: string;
    record_status: string;
  }>;

  const weakRows = weakRowsRaw.filter((r) => scope.isStudentInAssignedScope(r.subject_id, r.section));

  const getWeakTopics = db.prepare(`
    SELECT t.name, ROUND(a.average_score, 1) as score
    FROM assessment_records a
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.subject_id = ? AND a.term_phase = 'Current' AND a.average_score < 65
    ORDER BY a.average_score ASC
  `);

  const weakStudents = weakRows.map((row) => {
    const topics = getWeakTopics.all(row.student_id, row.subject_id) as Array<{ name: string; score: number }>;
    let suggestedIntervention = 'Assign targeted practice exercises and monitor quiz progress.';
    if (row.overall_average < 50) {
      suggestedIntervention = 'Schedule 1-on-1 faculty mentoring session, assign foundational video modules, and arrange remedial test.';
    } else if (topics.length > 0) {
      suggestedIntervention = `Focus remediation on ${topics.slice(0, 2).map((t) => t.name).join(' & ')} using guided notes and practice drills.`;
    }
    return {
      ...row,
      weak_topics: topics,
      suggested_intervention: suggestedIntervention,
    };
  });

  res.json({ weakStudents });
});

// E. CO Attainment Management & Direct Question-Level Analysis
router.get('/co-attainment', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const assignedSubjectIds = scope.subjectIds;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;

  const filterIds = scope.filterSubjectIds({ subjectId, semesterId, offeringId });
  const attainment = filterIds.length > 0
    ? calculateCOAttainment({
        subjectIds: filterIds,
        semesterId: semesterId || undefined,
        offeringId: offeringId || undefined,
      })
    : [];
  const studentAttainmentRaw = filterIds.length > 0
    ? calculateStudentCOAttainment({
        subjectIds: filterIds,
        semesterId: semesterId || undefined,
        offeringId: offeringId || undefined,
      })
    : [];
  const sectionByStudentId = new Map<number, string>();
  if (studentAttainmentRaw.length > 0 && user.role !== 'admin') {
    const stuIds = Array.from(new Set(studentAttainmentRaw.map((s) => s.student_id)));
    const secRows = db
      .prepare(`SELECT id, COALESCE(NULLIF(section, ''), 'A') as section FROM students WHERE id IN (${stuIds.map(() => '?').join(',')})`)
      .all(...stuIds) as Array<{ id: number; section: string }>;
    for (const sr of secRows) sectionByStudentId.set(sr.id, sr.section);
  }
  const studentAttainment = user.role === 'admin'
    ? studentAttainmentRaw
    : studentAttainmentRaw.filter((sa) =>
        sa.subject_id ? scope.isStudentInAssignedScope(sa.subject_id, sectionByStudentId.get(sa.student_id)) : false
      );

  const subjectsRaw = assignedSubjectIds.length > 0
    ? (db.prepare(`
        SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
               d.code as department_code, sem.number as semester_number, sem.name as semester_name,
               co.id as offering_id, COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
        FROM subjects sub
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = sub.semester_id
        LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
        WHERE sub.id IN (${assignedSubjectIds.map(() => '?').join(',')})
        ORDER BY sem.number ASC, sub.code ASC
      `).all(...assignedSubjectIds) as Array<Record<string, unknown>>)
    : [];

  const subjects = subjectsRaw.map((s) => ({
    ...s,
    assigned_section: scope.getSectionLabelForSubject(Number(s.id)),
  }));

  const topics = assignedSubjectIds.length > 0
    ? db.prepare(`SELECT id, subject_id, name, unit_number FROM topics WHERE subject_id IN (${assignedSubjectIds.map(() => '?').join(',')}) ORDER BY unit_number`).all(...assignedSubjectIds)
    : [];

  // Offering-wise rollup (keyed by subject_id so shared codes across departments stay separate)
  const subjectMap = new Map<number, { subject_id: number; subject_code: string; subject_name: string; department_code?: string; semester_number?: number; cos: number; avg_attainment: number }>();
  for (const row of attainment) {
    const cur = subjectMap.get(row.subject_id) ?? {
      subject_id: row.subject_id,
      subject_code: row.subject_code,
      subject_name: row.subject_name,
      department_code: row.department_code,
      semester_number: row.semester_number,
      cos: 0,
      avg_attainment: 0,
    };
    cur.avg_attainment += row.attainment_pct;
    cur.cos += 1;
    subjectMap.set(row.subject_id, cur);
  }
  const subjectSummary = Array.from(subjectMap.values()).map((s) => ({
    ...s,
    avg_attainment: Number((s.avg_attainment / s.cos).toFixed(1)),
  }));

  res.json({ attainment, studentAttainment, subjectSummary, subjects, topics });
});

router.post('/course-outcomes', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { subject_id, code, description, target_threshold, target_students_pct } = req.body as {
    subject_id?: number; code?: string; description?: string; target_threshold?: number; target_students_pct?: number;
  };

  if (!subject_id || !assignedSubjectIds.includes(Number(subject_id))) {
    res.status(403).json({ error: 'You can only manage COs for your assigned subjects.' });
    return;
  }
  if (!code?.trim() || !description?.trim()) {
    res.status(400).json({ error: 'CO code and description are required.' });
    return;
  }

  try {
    const info = db.prepare(`
      INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct)
      VALUES (?, ?, ?, ?, ?)
    `).run(Number(subject_id), code.trim().toUpperCase(), description.trim(), Number(target_threshold || 60), Number(target_students_pct || 65));

    logActivity(user.id, user.name, user.role, 'Defined Course Outcome', `Added ${code.trim().toUpperCase()} for subject #${subject_id}.`);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'CO code already exists for this subject.' });
  }
});

router.put('/course-outcomes/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const coId = Number(req.params.id);
  const co = db.prepare('SELECT * FROM course_outcomes WHERE id = ?').get(coId) as { subject_id: number; code: string } | undefined;

  if (!co || !assignedSubjectIds.includes(co.subject_id)) {
    res.status(403).json({ error: 'Unauthorized to edit this Course Outcome.' });
    return;
  }

  const { description, target_threshold, target_students_pct } = req.body as {
    description?: string; target_threshold?: number; target_students_pct?: number;
  };

  db.prepare(`
    UPDATE course_outcomes
    SET description = COALESCE(?, description),
        target_threshold = COALESCE(?, target_threshold),
        target_students_pct = COALESCE(?, target_students_pct)
    WHERE id = ?
  `).run(description?.trim() || null, target_threshold !== undefined ? Number(target_threshold) : null, target_students_pct !== undefined ? Number(target_students_pct) : null, coId);

  logActivity(user.id, user.name, user.role, 'Updated CO Thresholds', `Modified attainment rules for ${co.code}.`);
  res.json({ message: 'CO attainment configuration updated.' });
});

router.delete('/course-outcomes/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const coId = Number(req.params.id);
  const co = db.prepare('SELECT subject_id FROM course_outcomes WHERE id = ?').get(coId) as { subject_id: number } | undefined;
  if (!co || !assignedSubjectIds.includes(co.subject_id)) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  db.prepare('DELETE FROM course_outcomes WHERE id = ?').run(coId);
  res.json({ message: 'Course outcome deleted.' });
});

router.post('/co-mappings', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { co_id, topic_id, assessment_component, weightage } = req.body as {
    co_id?: number; topic_id?: number | null; assessment_component?: string; weightage?: number;
  };

  const co = db.prepare('SELECT subject_id FROM course_outcomes WHERE id = ?').get(Number(co_id)) as { subject_id: number } | undefined;
  if (!co || !assignedSubjectIds.includes(co.subject_id)) {
    res.status(403).json({ error: 'Unauthorized to map this CO.' });
    return;
  }

  const info = db.prepare(`
    INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage)
    VALUES (?, ?, ?, ?)
  `).run(Number(co_id), topic_id ? Number(topic_id) : null, assessment_component || 'ALL', Number(weightage || 1.0));

  res.status(201).json({ id: info.lastInsertRowid });
});

router.delete('/co-mappings/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const mapping = db.prepare(`
    SELECT m.id, co.subject_id
    FROM co_mappings m
    JOIN course_outcomes co ON co.id = m.co_id
    WHERE m.id = ?
  `).get(Number(req.params.id)) as { id: number; subject_id: number } | undefined;

  if (!mapping || !assignedSubjectIds.includes(mapping.subject_id)) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }

  db.prepare('DELETE FROM co_mappings WHERE id = ?').run(mapping.id);
  res.json({ message: 'Mapping removed.' });
});

// Direct Assessment Question Mapping & Marks Entry for CO Attainment
router.post('/co-questions', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { co_id, question_label, assessment_component, max_marks } = req.body as {
    co_id?: number; question_label?: string; assessment_component?: string; max_marks?: number;
  };

  const co = db.prepare('SELECT id, subject_id, code FROM course_outcomes WHERE id = ?').get(Number(co_id)) as {
    id: number; subject_id: number; code: string;
  } | undefined;

  if (!co || !assignedSubjectIds.includes(co.subject_id)) {
    res.status(403).json({ error: 'Unauthorized to manage questions for this CO.' });
    return;
  }
  if (!question_label?.trim() || !max_marks || Number(max_marks) <= 0) {
    res.status(400).json({ error: 'Question label and positive max marks are required.' });
    return;
  }

  try {
    const info = db.prepare(`
      INSERT INTO co_questions (subject_id, co_id, question_label, assessment_component, max_marks)
      VALUES (?, ?, ?, ?, ?)
    `).run(co.subject_id, co.id, question_label.trim(), assessment_component || 'IA1', Number(max_marks));

    logActivity(user.id, user.name, user.role, 'Mapped CO Question', `${question_label.trim()} (${max_marks} marks) -> ${co.code}`);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'Question label already mapped to this CO.' });
  }
});

router.delete('/co-questions/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const q = db.prepare('SELECT id, subject_id FROM co_questions WHERE id = ?').get(Number(req.params.id)) as {
    id: number; subject_id: number;
  } | undefined;
  if (!q || !assignedSubjectIds.includes(q.subject_id)) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  db.prepare('DELETE FROM co_questions WHERE id = ?').run(q.id);
  res.json({ message: 'CO question deleted.' });
});

router.get('/co-questions/:id/marks', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const q = db.prepare('SELECT * FROM co_questions WHERE id = ?').get(Number(req.params.id)) as {
    id: number; subject_id: number; question_label: string; max_marks: number;
  } | undefined;
  if (!q || !assignedSubjectIds.includes(q.subject_id)) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }

  const students = db.prepare(`
    SELECT s.id as student_id, s.name as student_name, s.usn,
           qm.marks_obtained
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    LEFT JOIN co_question_marks qm ON qm.student_id = s.id AND qm.question_id = ?
    WHERE ar.subject_id = ?
    ORDER BY s.usn ASC
  `).all(q.id, q.subject_id);

  res.json({ question: q, students });
});

router.post('/co-question-marks', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { question_id, entries } = req.body as {
    question_id?: number;
    entries?: Array<{ student_id: number; marks_obtained: number }>;
  };

  const q = db.prepare('SELECT id, subject_id, max_marks, question_label FROM co_questions WHERE id = ?')
    .get(Number(question_id)) as { id: number; subject_id: number; max_marks: number; question_label: string } | undefined;

  if (!q || !assignedSubjectIds.includes(q.subject_id)) {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  if (!Array.isArray(entries)) {
    res.status(400).json({ error: 'entries array is required.' });
    return;
  }

  const upsert = db.prepare(`
    INSERT INTO co_question_marks (question_id, student_id, marks_obtained, recorded_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(question_id, student_id) DO UPDATE SET
      marks_obtained = excluded.marks_obtained,
      recorded_at = datetime('now')
  `);

  const tx = db.transaction(() => {
    for (const entry of entries) {
      const val = Number(entry.marks_obtained);
      if (Number.isNaN(val) || val < 0 || val > q.max_marks) {
        throw new Error(`Marks for student #${entry.student_id} must be between 0 and ${q.max_marks}.`);
      }
      upsert.run(q.id, Number(entry.student_id), val);
    }
    logActivity(user.id, user.name, user.role, 'Updated CO Question Marks', `Saved ${entries.length} scores for ${q.question_label}.`);
  });

  try {
    tx();
    emitAcademicSyncEvent({
      studentIds: entries.map((e) => Number(e.student_id)),
      subjectId: q.subject_id,
      action: 'co_marks_updated',
    });
    res.json({ saved: entries.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save marks.' });
  }
});

// G. ML Student Classification & Live Model Inference
router.get('/ml-classification', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const assignedSubjectIds = scope.subjectIds;
  const model = getTrainedModel();

  if (assignedSubjectIds.length === 0) {
    res.json({ model, predictions: [], distribution: [], subjects: [] });
    return;
  }

  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const targetIds = scope.filterSubjectIds({ subjectId, semesterId, offeringId });

  const subjectsRaw = db.prepare(`
    SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           co.id as offering_id, COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    WHERE sub.id IN (${assignedSubjectIds.map(() => '?').join(',')})
    ORDER BY sem.number ASC, sub.code ASC
  `).all(...assignedSubjectIds) as Array<Record<string, unknown>>;

  const subjects = subjectsRaw.map((s) => ({
    ...s,
    assigned_section: scope.getSectionLabelForSubject(Number(s.id)),
  }));

  if (targetIds.length === 0) {
    res.json({
      model: {
        model_type: model.model_type,
        version: model.version,
        features: model.features,
        classes: model.classes,
        test_accuracy: model.test_accuracy,
        train_samples: model.train_samples,
        test_samples: model.test_samples,
        feature_importances: model.feature_importances,
        fastapi_configured: Boolean(process.env.FASTAPI_ML_URL?.trim()),
        retraining_required: getAnalyticsConfig().assessment_schema_mode === 'custom',
      },
      predictions: [],
      distribution: [],
      subjects,
    });
    return;
  }

  const placeholders = targetIds.map(() => '?').join(',');
  const rowsRaw = db.prepare(`
    SELECT s.id as student_id, s.name as student_name, s.usn, s.section, d.code as department_code,
           sem.name as semester_name, sem.number as semester_number,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           co.id as offering_id,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg, ar.overall_average,
           ar.attempt_number, ar.record_status,
           mp.predicted_category, mp.confidence, mp.probabilities_json, mp.feature_contributions_json, mp.model_source
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    JOIN subjects sub ON sub.id = ar.subject_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    LEFT JOIN ml_predictions mp
      ON mp.student_id = ar.student_id
      AND mp.subject_id = ar.subject_id
      AND COALESCE(mp.semester_id, ar.semester_id) = ar.semester_id
      AND COALESCE(mp.attempt_number, COALESCE(ar.attempt_number, 1)) = COALESCE(ar.attempt_number, 1)
    WHERE ar.subject_id IN (${placeholders})
    ORDER BY ar.overall_average DESC
  `).all(...targetIds) as Array<Record<string, unknown>>;

  const rows = rowsRaw.filter((r) => scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || '')));

  const distCounts: Record<string, number> = {
    Excellent: 0,
    Good: 0,
    Average: 0,
    'Needs Improvement': 0,
  };

  const mlCfg = getAnalyticsConfig();
  const predictions = rows.map((r) => {
    const ml = mlCfg.assessment_schema_mode === 'custom'
      ? null
      : r.predicted_category
        ? {
            predicted_category: String(r.predicted_category),
            confidence: Number(r.confidence || 0),
            probabilities: JSON.parse(String(r.probabilities_json || '{}')),
            feature_contributions: JSON.parse(String(r.feature_contributions_json || '[]')),
            model_source: String(r.model_source || model.model_type),
          }
        : predictLocalMLSafe({
            IA1: Number(r.ia1_avg),
            IA2: Number(r.ia2_avg),
            Quiz: Number(r.quiz_avg),
            Assignment: Number(r.assignment_avg),
            Topic_Test: Number(r.topic_test_avg),
          });

    if (ml) {
      distCounts[ml.predicted_category] = (distCounts[ml.predicted_category] || 0) + 1;
    }
    return {
      ...r,
      predicted_category: ml ? ml.predicted_category : 'Retraining Required',
      confidence_pct: ml ? Number((ml.confidence * 100).toFixed(1)) : 0,
      probabilities: ml ? ml.probabilities : {},
      feature_contributions: ml ? ml.feature_contributions : [],
      model_source: ml ? ml.model_source : 'Incompatible Custom Schema',
    };
  });

  const distribution = Object.entries(distCounts).map(([name, count]) => ({ name, count }));

  res.json({
    model: {
      model_type: model.model_type,
      version: model.version,
      features: model.features,
      classes: model.classes,
      test_accuracy: model.test_accuracy,
      train_samples: model.train_samples,
      test_samples: model.test_samples,
      feature_importances: model.feature_importances,
      fastapi_configured: Boolean(process.env.FASTAPI_ML_URL?.trim()),
      retraining_required: mlCfg.assessment_schema_mode === 'custom',
    },
    predictions,
    distribution,
    subjects,
  });
});

router.post('/ml-predict', async (req: AuthenticatedRequest, res) => {
  const cfg = getAnalyticsConfig();
  const { IA1, IA2, Quiz, Assignment, Topic_Test } = req.body as Record<string, unknown>;
  try {
    const result = await predictWithOptionalFastAPI(
      {
        IA1: Number(IA1),
        IA2: Number(IA2),
        Quiz: Number(Quiz),
        Assignment: Number(Assignment),
        Topic_Test: Number(Topic_Test),
      },
      cfg
    );
    res.json({ prediction: result, retrainingRequired: false });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Incompatible ML assessment inputs.',
      retrainingRequired: cfg.assessment_schema_mode === 'custom',
    });
  }
});

// H. Student Risk Analysis & Weakest Topics
router.get('/risk-analysis', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const assignedSubjectIds = scope.filterSubjectIds({ subjectId, semesterId, offeringId });
  if (assignedSubjectIds.length === 0) {
    res.json({ profiles: [], riskDistribution: [], weakestTopics: [], config: getAnalyticsConfig() });
    return;
  }

  const riskFilter = String(req.query.risk || '').trim();
  const search = String(req.query.search || '').trim().toLowerCase();

  let profiles = computeAllStudentRiskProfiles({
    subjectIds: assignedSubjectIds,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
  });

  const riskDistribution = [
    { name: 'Low Risk', count: profiles.filter((p) => p.risk_category === 'Low Risk').length, color: '#059669' },
    { name: 'Medium Risk', count: profiles.filter((p) => p.risk_category === 'Medium Risk').length, color: '#D97706' },
    { name: 'High Risk', count: profiles.filter((p) => p.risk_category === 'High Risk').length, color: '#DC2626' },
  ];

  if (riskFilter) {
    profiles = profiles.filter((p) => p.risk_category === riskFilter);
  }
  if (search) {
    profiles = profiles.filter(
      (p) => p.student_name.toLowerCase().includes(search) || p.usn.toLowerCase().includes(search)
    );
  }

  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const cfg = getAnalyticsConfig();
  const weakestTopics = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, d.code as department_code, t.name as topic_name,
           ROUND(AVG(a.average_score), 1) as topic_average,
           SUM(CASE WHEN a.average_score < ? THEN 1 ELSE 0 END) as weak_count,
           COUNT(a.id) as total_assessed
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.subject_id IN (${placeholders}) AND a.term_phase = 'Current'
    GROUP BY t.id
    ORDER BY topic_average ASC
  `).all(cfg.moderate_threshold, ...assignedSubjectIds);

  res.json({ profiles, riskDistribution, weakestTopics, config: cfg });
});

// I. Faculty Analytics Configuration (Weights & Thresholds)
router.get('/analytics-config', (_req, res) => {
  res.json({ config: getAnalyticsConfig() });
});

router.put('/analytics-config', (req: AuthenticatedRequest, res) => {
  const b = req.body as Record<string, unknown>;
  const cur = getAnalyticsConfig();

  const next = {
    ia1_weight: Number(b.ia1_weight ?? cur.ia1_weight),
    ia2_weight: Number(b.ia2_weight ?? cur.ia2_weight),
    quiz_weight: Number(b.quiz_weight ?? cur.quiz_weight),
    assignment_weight: Number(b.assignment_weight ?? cur.assignment_weight),
    topic_test_weight: Number(b.topic_test_weight ?? cur.topic_test_weight),
    strong_threshold: Number(b.strong_threshold ?? cur.strong_threshold),
    moderate_threshold: Number(b.moderate_threshold ?? cur.moderate_threshold),
    high_risk_avg: Number(b.high_risk_avg ?? cur.high_risk_avg),
    medium_risk_avg: Number(b.medium_risk_avg ?? cur.medium_risk_avg),
    high_variance_std: Number(b.high_variance_std ?? cur.high_variance_std),
    default_co_threshold: Number(b.default_co_threshold ?? cur.default_co_threshold),
  };

  db.prepare(`
    UPDATE analytics_config
    SET ia1_weight = ?, ia2_weight = ?, quiz_weight = ?, assignment_weight = ?, topic_test_weight = ?,
        strong_threshold = ?, moderate_threshold = ?, high_risk_avg = ?, medium_risk_avg = ?,
        high_variance_std = ?, default_co_threshold = ?
    WHERE id = 1
  `).run(
    next.ia1_weight, next.ia2_weight, next.quiz_weight, next.assignment_weight, next.topic_test_weight,
    next.strong_threshold, next.moderate_threshold, next.high_risk_avg, next.medium_risk_avg,
    next.high_variance_std, next.default_co_threshold
  );

  const assignedSubjectIds = getAssignedSubjectIds(req.user!.id, req.user!.role);
  if (assignedSubjectIds.length > 0) {
    const placeholders = assignedSubjectIds.map(() => '?').join(',');
    const combos = db.prepare(`
      SELECT DISTINCT student_id, subject_id, semester_id, academic_year_id
      FROM academic_records
      WHERE subject_id IN (${placeholders})
    `).all(...assignedSubjectIds) as Array<{ student_id: number; subject_id: number; semester_id: number; academic_year_id: number }>;

    const tx = db.transaction(() => {
      for (const c of combos) recalculateAcademicRecord(c.student_id, c.subject_id, c.semester_id, c.academic_year_id);
      logActivity(req.user!.id, req.user!.name, req.user!.role, 'Updated Analytics Thresholds', 'Recalculated subject averages and risk indicators.');
    });
    tx();
  }

  emitGlobalAcademicRefresh('faculty_analytics_config_updated');
  res.json({ config: getAnalyticsConfig() });
});

// J. Faculty Interventions Workflow (Pending / In Progress / Completed)
router.get('/interventions', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const assignedSubjectIds = scope.subjectIds;
  if (assignedSubjectIds.length === 0) {
    res.json({ interventions: [] });
    return;
  }

  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const statusFilter = String(req.query.status || '').trim();
  const cfg = getAnalyticsConfig();

  let sql = `
    SELECT fi.id, fi.student_id, fi.subject_id, fi.risk_level, fi.recommended_action, fi.notes, fi.status, fi.updated_at,
           s.name as student_name, s.usn, s.email, COALESCE(NULLIF(s.section, ''), 'A') as student_section,
           d.code as department_code, sem.name as semester_name,
           sub.code as subject_code, sub.name as subject_name, ar.overall_average
    FROM faculty_interventions fi
    JOIN students s ON s.id = fi.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN subjects sub ON sub.id = fi.subject_id
    LEFT JOIN academic_records ar ON ar.student_id = fi.student_id AND ar.subject_id = fi.subject_id
    WHERE fi.subject_id IN (${placeholders})
  `;
  const params: Array<string | number> = [...assignedSubjectIds];

  if (statusFilter) {
    sql += ' AND fi.status = ?';
    params.push(statusFilter);
  }
  sql += " ORDER BY CASE fi.status WHEN 'Pending' THEN 1 WHEN 'In Progress' THEN 2 ELSE 3 END, ar.overall_average ASC";

  const rows = (db.prepare(sql).all(...params) as Array<{
    id: number;
    student_id: number;
    subject_id: number;
    risk_level: string;
    recommended_action: string;
    notes: string;
    status: 'Pending' | 'In Progress' | 'Completed';
    updated_at: string;
    student_name: string;
    usn: string;
    email: string;
    student_section: string;
    department_code: string;
    semester_name: string;
    subject_code: string;
    subject_name: string;
    overall_average: number;
  }>).filter((row) => scope.isStudentInAssignedScope(row.subject_id, row.student_section));

  const getWeakTopics = db.prepare(`
    SELECT t.id as topic_id, t.name as topic_name, ROUND(AVG(a.average_score), 1) as score
    FROM assessment_records a
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.subject_id = ? AND a.term_phase = 'Current'
    GROUP BY t.id
    HAVING score < ?
    ORDER BY score ASC
  `);

  const getResourcesForTopic = db.prepare(`
    SELECT id, title, resource_type, external_url
    FROM learning_resources
    WHERE topic_id = ?
    LIMIT 3
  `);

  const interventions = rows.map((row) => {
    const weakTopics = getWeakTopics.all(row.student_id, row.subject_id, cfg.moderate_threshold) as Array<{
      topic_id: number;
      topic_name: string;
      score: number;
    }>;

    const relevantResources = weakTopics.flatMap((wt) =>
      (getResourcesForTopic.all(wt.topic_id) as Array<{ id: number; title: string; resource_type: string; external_url: string }>).map(
        (resItem) => ({ ...resItem, topic_name: wt.topic_name })
      )
    );

    return {
      ...row,
      weak_topics: weakTopics,
      relevant_resources: relevantResources,
    };
  });

  res.json({ interventions });
});

router.put('/interventions/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const id = Number(req.params.id);
  const existing = db.prepare(`
    SELECT fi.id, fi.subject_id, fi.student_id, COALESCE(NULLIF(s.section, ''), 'A') as student_section
    FROM faculty_interventions fi
    JOIN students s ON s.id = fi.student_id
    WHERE fi.id = ?
  `).get(id) as {
    id: number; subject_id: number; student_id: number; student_section: string;
  } | undefined;

  if (!existing || !scope.isStudentInAssignedScope(existing.subject_id, existing.student_section)) {
    res.status(403).json({ error: 'Unauthorized to update this intervention.' });
    return;
  }

  const { status, notes, recommended_action } = req.body as {
    status?: 'Pending' | 'In Progress' | 'Completed';
    notes?: string;
    recommended_action?: string;
  };

  if (status && !['Pending', 'In Progress', 'Completed'].includes(status)) {
    res.status(400).json({ error: 'Invalid intervention status.' });
    return;
  }

  const fac = getFacultyByUserId(user.id);
  db.prepare(`
    UPDATE faculty_interventions
    SET status = COALESCE(?, status),
        notes = COALESCE(?, notes),
        recommended_action = COALESCE(?, recommended_action),
        faculty_id = COALESCE(?, faculty_id),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(status || null, notes !== undefined ? notes : null, recommended_action?.trim() || null, fac?.id ?? null, id);

  logActivity(user.id, user.name, user.role, 'Updated Student Intervention', `Intervention #${id} marked as ${status || 'updated'}.`);
  emitAcademicSyncEvent({
    studentId: existing.student_id,
    subjectId: existing.subject_id,
    action: 'intervention_updated',
  });
  res.json({ message: 'Intervention updated.' });
});

// K. Faculty Learning Resource Creation (when weak topic lacks material)
router.get('/resources', (req: AuthenticatedRequest, res) => {
  const assignedSubjectIds = getAssignedSubjectIds(req.user!.id, req.user!.role);
  if (assignedSubjectIds.length === 0) {
    res.json({ resources: [], subjects: [], topics: [] });
    return;
  }
  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const resources = db.prepare(`
    SELECT lr.*, sub.code as subject_code, sub.name as subject_name, t.name as topic_name
    FROM learning_resources lr
    JOIN subjects sub ON sub.id = lr.subject_id
    JOIN topics t ON t.id = lr.topic_id
    WHERE lr.subject_id IN (${placeholders})
    ORDER BY lr.id DESC
  `).all(...assignedSubjectIds);

  const subjects = db.prepare(`SELECT id, code, name, department_id FROM subjects WHERE id IN (${placeholders}) ORDER BY code`).all(...assignedSubjectIds);
  const topics = db.prepare(`SELECT id, subject_id, name FROM topics WHERE subject_id IN (${placeholders}) ORDER BY unit_number`).all(...assignedSubjectIds);

  res.json({ resources, subjects, topics });
});

router.post('/resources', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { title, subject_id, topic_id, resource_type, description, external_url } = req.body as {
    title?: string; subject_id?: number; topic_id?: number; resource_type?: string; description?: string; external_url?: string;
  };

  if (!subject_id || !assignedSubjectIds.includes(Number(subject_id))) {
    res.status(403).json({ error: 'You can only publish resources for your assigned subjects.' });
    return;
  }
  if (!title?.trim() || !topic_id || !resource_type || !external_url?.trim()) {
    res.status(400).json({ error: 'Title, topic, resource type, and URL are required.' });
    return;
  }
  try {
    const parsed = new URL(external_url.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('Invalid URL');
  } catch {
    res.status(400).json({ error: 'External URL must be a valid http:// or https:// address.' });
    return;
  }

  const subj = db.prepare('SELECT id, code, name, department_id FROM subjects WHERE id = ?').get(Number(subject_id)) as {
    id: number; code: string; name: string; department_id: number;
  };
  const topicRow = db.prepare('SELECT name FROM topics WHERE id = ?').get(Number(topic_id)) as { name: string } | undefined;

  const info = db.prepare(`
    INSERT INTO learning_resources (title, department_id, subject_id, topic_id, resource_type, description, external_url, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title.trim(), subj.department_id, Number(subject_id), Number(topic_id), resource_type, (description || '').trim(), external_url.trim(), user.id);

  const resourceId = Number(info.lastInsertRowid);

  // Link to any weak-topic recommendations missing a resource
  db.prepare(`UPDATE recommendations SET resource_id = ? WHERE topic_id = ? AND resource_id IS NULL`)
    .run(resourceId, Number(topic_id));

  const notifiedStudents = notifyEnrolledStudentsForSubject(Number(subject_id), {
    title: 'New Learning Resource Added!',
    message: `${user.name} added "${title.trim()}" (${resource_type}) for ${subj.code} · ${topicRow?.name || 'Course Topic'}.`,
    category: 'resource_added',
    relatedResourceId: resourceId,
    actionUrl: 'recommendations',
  });

  logActivity(user.id, user.name, user.role, 'Added Learning Resource', `${title.trim()} (${resource_type}) · notified ${notifiedStudents} students`);
  res.status(201).json({ id: resourceId, notifiedStudents });
});

router.delete('/resources/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const resourceId = Number(req.params.id);
  const resRow = db.prepare('SELECT id, subject_id, title FROM learning_resources WHERE id = ?').get(resourceId) as
    | { id: number; subject_id: number; title: string }
    | undefined;

  if (!resRow || !assignedSubjectIds.includes(resRow.subject_id)) {
    res.status(403).json({ error: 'Unauthorized to remove this learning resource.' });
    return;
  }

  db.prepare('DELETE FROM learning_resources WHERE id = ?').run(resourceId);
  logActivity(user.id, user.name, user.role, 'Removed Learning Resource', resRow.title);
  res.json({ ok: true });
});

// L. Faculty Announcements Module
router.get('/announcements', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  if (assignedSubjectIds.length === 0) {
    res.json({ announcements: [], subjects: [], enrolledBySubject: {} });
    return;
  }

  const placeholders = assignedSubjectIds.map(() => '?').join(',');
  const announcements = db.prepare(`
    SELECT a.*, sub.code as subject_code, sub.name as subject_name, u.name as author_name
    FROM announcements a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN users u ON u.id = a.author_user_id
    WHERE a.subject_id IN (${placeholders})
    ORDER BY a.id DESC
  `).all(...assignedSubjectIds);

  const subjects = db
    .prepare(`SELECT id, code, name FROM subjects WHERE id IN (${placeholders}) ORDER BY code ASC`)
    .all(...assignedSubjectIds) as Array<{ id: number; code: string; name: string }>;

  const enrolledBySubject: Record<number, Array<{ student_id: number; name: string; usn: string; section: string }>> = {};
  for (const sub of subjects) {
    enrolledBySubject[sub.id] = getEnrolledStudentsForSubject(sub.id).map((s) => ({
      student_id: s.student_id,
      name: s.name,
      usn: s.usn,
      section: s.section,
    }));
  }

  res.json({ announcements, subjects, enrolledBySubject });
});

router.post('/announcements', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const { subject_id, target_mode, target_section, target_student_ids, title, message } = req.body as {
    subject_id?: number;
    target_mode?: 'all' | 'section' | 'selected';
    target_section?: string;
    target_student_ids?: number[];
    title?: string;
    message?: string;
  };

  if (!subject_id || !assignedSubjectIds.includes(Number(subject_id))) {
    res.status(403).json({ error: 'You can only publish announcements for your assigned subjects.' });
    return;
  }

  const cleanTitle = String(title || '').trim();
  const cleanMessage = String(message || '').trim();
  const mode = target_mode === 'section' || target_mode === 'selected' ? target_mode : 'all';
  const cleanSection = String(target_section || '').trim().toUpperCase();
  const selectedIds = Array.isArray(target_student_ids) ? target_student_ids.map(Number).filter(Boolean) : [];

  if (!cleanTitle || !cleanMessage) {
    res.status(400).json({ error: 'Announcement title and message are required.' });
    return;
  }
  if (mode === 'section' && !cleanSection) {
    res.status(400).json({ error: 'Please specify a target section.' });
    return;
  }
  if (mode === 'selected' && selectedIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one enrolled student.' });
    return;
  }

  const facultyProfile = getFacultyByUserId(user.id);
  const subject = db.prepare('SELECT id, code, name FROM subjects WHERE id = ?').get(Number(subject_id)) as {
    id: number; code: string; name: string;
  };

  const info = db.prepare(`
    INSERT INTO announcements (
      faculty_id, author_user_id, subject_id, target_mode, target_section, target_student_ids_json, title, message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    facultyProfile?.id ?? null,
    user.id,
    subject.id,
    mode,
    mode === 'section' ? cleanSection : '',
    mode === 'selected' ? JSON.stringify(selectedIds) : '[]',
    cleanTitle,
    cleanMessage
  );

  const announcementId = Number(info.lastInsertRowid);
  const notifiedStudents = notifyEnrolledStudentsForSubject(subject.id, {
    title: `Announcement (${subject.code}): ${cleanTitle}`,
    message: cleanMessage.length > 140 ? `${cleanMessage.slice(0, 137)}...` : cleanMessage,
    category: 'announcement',
    relatedAnnouncementId: announcementId,
    section: mode === 'section' ? cleanSection : undefined,
    studentIds: mode === 'selected' ? selectedIds : undefined,
    actionUrl: 'announcements',
  });

  logActivity(
    user.id,
    user.name,
    user.role,
    'Published Announcement',
    `${subject.code} · "${cleanTitle}" (${mode}, notified ${notifiedStudents} students)`
  );

  res.status(201).json({ id: announcementId, notifiedStudents });
});

router.delete('/announcements/:id', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const assignedSubjectIds = getAssignedSubjectIds(user.id, user.role);
  const id = Number(req.params.id);
  const ann = db.prepare('SELECT id, subject_id, title FROM announcements WHERE id = ?').get(id) as
    | { id: number; subject_id: number; title: string }
    | undefined;

  if (!ann || !assignedSubjectIds.includes(ann.subject_id)) {
    res.status(403).json({ error: 'Unauthorized to remove this announcement.' });
    return;
  }

  db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
  logActivity(user.id, user.name, user.role, 'Deleted Announcement', ann.title);
  res.json({ ok: true });
});

// F. Faculty Reports
router.get('/reports', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const scope = getFacultyScope(user.id, user.role);
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const targetIds = scope.filterSubjectIds({ subjectId, semesterId, offeringId });

  if (targetIds.length === 0) {
    res.json({
      studentReports: [],
      subjectReports: [],
      weakTopicReports: [],
      riskReports: [],
      coReports: [],
      classificationReports: [],
      interventionReports: [],
    });
    return;
  }

  const placeholders = targetIds.map(() => '?').join(',');
  const cfg = getAnalyticsConfig();

  const studentReports = (db.prepare(`
    SELECT s.name as student_name, s.usn, s.section, d.code as department_code, sem.name as semester_name,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg,
           ar.overall_average, ar.performance_category, ar.risk_level, ar.record_status
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.subject_id IN (${placeholders})
    ORDER BY sub.code ASC, s.usn ASC
  `).all(...targetIds) as Array<Record<string, unknown>>).filter((r) =>
    scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || ''))
  );

  const subjectReports = db.prepare(`
    SELECT sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           d.code as department_code, sem.name as semester_name,
           COUNT(ar.id) as total_students,
           ROUND(AVG(ar.overall_average), 1) as avg_marks,
           ROUND(MAX(ar.overall_average), 1) as highest_marks,
           ROUND(MIN(ar.overall_average), 1) as lowest_marks,
           SUM(CASE WHEN ar.overall_average >= ? THEN 1 ELSE 0 END) as passed_benchmark
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    WHERE ar.subject_id IN (${placeholders})
    GROUP BY sub.id
    ORDER BY sub.code ASC
  `).all(cfg.medium_risk_avg, ...targetIds);

  const weakTopicReports = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, d.code as department_code, t.name as topic_name,
           ROUND(AVG(a.average_score), 1) as topic_average,
           SUM(CASE WHEN a.average_score < ? THEN 1 ELSE 0 END) as weak_student_count,
           COUNT(a.id) as total_assessed
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.subject_id IN (${placeholders}) AND a.term_phase = 'Current'
    GROUP BY t.id
    ORDER BY topic_average ASC
  `).all(cfg.moderate_threshold, ...targetIds);

  const riskReports = (db.prepare(`
    SELECT s.name as student_name, s.usn, s.email, s.section, sub.id as subject_id,
           sub.code as subject_code, sub.name as subject_name, d.code as department_code,
           ar.overall_average, ar.performance_category, ar.risk_level
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    WHERE ar.subject_id IN (${placeholders}) AND ar.risk_level IN ('High', 'Medium', 'High Risk', 'Medium Risk')
    ORDER BY ar.overall_average ASC
  `).all(...targetIds) as Array<Record<string, unknown>>).filter((r) =>
    scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || ''))
  );

  const classificationReports = (db.prepare(`
    SELECT s.name as student_name, s.usn, s.section, sub.id as subject_id,
           sub.code as subject_code, sub.name as subject_name, d.code as department_code,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg,
           ar.overall_average, ar.performance_category, ROUND(COALESCE(mp.confidence, 0) * 100, 1) as confidence_pct
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    LEFT JOIN ml_predictions mp
      ON mp.student_id = ar.student_id
      AND mp.subject_id = ar.subject_id
      AND COALESCE(mp.semester_id, ar.semester_id) = ar.semester_id
      AND COALESCE(mp.attempt_number, COALESCE(ar.attempt_number, 1)) = COALESCE(ar.attempt_number, 1)
    WHERE ar.subject_id IN (${placeholders})
    ORDER BY sub.code ASC, ar.overall_average DESC
  `).all(...targetIds) as Array<Record<string, unknown>>).filter((r) =>
    scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || ''))
  );

  const interventionReports = (db.prepare(`
    SELECT s.name as student_name, s.usn, s.section, sub.id as subject_id,
           sub.code as subject_code, sub.name as subject_name, d.code as department_code,
           ar.overall_average, fi.risk_level, fi.status, fi.recommended_action, fi.notes, fi.updated_at
    FROM faculty_interventions fi
    JOIN students s ON s.id = fi.student_id
    JOIN subjects sub ON sub.id = fi.subject_id
    JOIN departments d ON d.id = sub.department_id
    LEFT JOIN academic_records ar ON ar.student_id = fi.student_id AND ar.subject_id = fi.subject_id
    WHERE fi.subject_id IN (${placeholders})
    ORDER BY fi.status ASC, ar.overall_average ASC
  `).all(...targetIds) as Array<Record<string, unknown>>).filter((r) =>
    scope.isStudentInAssignedScope(Number(r.subject_id), String(r.section || ''))
  );

  const coReports = calculateCOAttainment({
    subjectIds: targetIds,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
  });

  res.json({
    studentReports,
    subjectReports,
    weakTopicReports,
    riskReports,
    coReports,
    classificationReports,
    interventionReports,
  });
});

// Mount subject-wise marks management and revaluation request endpoints (reuses getFacultyScope)
router.use(createFacultyMarksRouter(getFacultyScope));
router.use(createFacultyRevaluationsRouter(getFacultyScope));

export default router;
