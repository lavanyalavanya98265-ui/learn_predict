import { Router } from 'express';
import {
  db,
  hashPassword,
  generateRawToken,
  generateStrongTempPassword,
  logActivity,
  classifyPerformance,
  getAnalyticsConfig,
  recalculateAcademicRecord,
  syncStudentEnrollments,
  deriveBatchFromSemesterNumber,
  ensurePhase6Structure,
  PREFERRED_FACULTY_SUBJECT_LIMIT,
  MAX_FACULTY_SUBJECT_LIMIT,
  validateFacultySubjectAssignment,
} from '../db.ts';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import { calculateCOAttainment } from '../analytics.ts';
import { getTrainedModel, trainAndSaveModel, predictLocalMLSafe } from '../ml/classifier.ts';
import { computeAllStudentRiskProfiles } from '../ml/engine.ts';
import {
  createNotification,
  notifyEnrolledStudentsForSubject,
  notifySubjectAssignedFaculty,
} from '../notifications.ts';
import {
  clearAdminEmailSettings,
  getAdminEmailSettingsView,
  getTempPasswordExpiryHours,
  isEmailConfigured,
  resolveAppBaseUrl,
  resolveEffectiveEmailConfig,
  saveAdminEmailSettings,
  sendAccountCreatedActivationEmail,
  sendTemporaryPasswordEmail,
  testEmailConnectionAndSend,
  verifyEmailConnection,
} from '../email.ts';
import { issueSingleUseToken } from './auth.ts';
import adminMarksRouter from './adminMarks.ts';
import { emitAcademicSyncEvent, emitGlobalAcademicRefresh } from '../realtime.ts';

const router = Router();
router.use(requireAuth, requireRole('admin'));
router.use(adminMarksRouter);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

// A. Overview (supports optional Phase 6 department, semester, academic year, session, and offering filters)
router.get('/overview', (req, res) => {
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const academicSession = String(req.query.academicSession || '').trim();

  let stuWhere = 'WHERE 1=1';
  const stuParams: Array<string | number> = [];
  if (departmentId) { stuWhere += ' AND s.department_id = ?'; stuParams.push(departmentId); }
  if (semesterId) { stuWhere += ' AND s.semester_id = ?'; stuParams.push(semesterId); }
  if (academicYearId) { stuWhere += ' AND s.academic_year_id = ?'; stuParams.push(academicYearId); }
  if (academicSession && academicSession !== 'all') { stuWhere += " AND COALESCE(NULLIF(s.academic_session, ''), '2026-27') = ?"; stuParams.push(academicSession); }

  let arWhere = 'WHERE 1=1';
  const arParams: Array<string | number> = [];
  if (departmentId) { arWhere += ' AND COALESCE(ar.department_id, s.department_id) = ?'; arParams.push(departmentId); }
  if (semesterId) { arWhere += ' AND ar.semester_id = ?'; arParams.push(semesterId); }
  if (academicYearId) { arWhere += ' AND ar.academic_year_id = ?'; arParams.push(academicYearId); }
  if (offeringId) { arWhere += ' AND ar.offering_id = ?'; arParams.push(offeringId); }
  if (academicSession && academicSession !== 'all') { arWhere += " AND COALESCE(NULLIF(ar.academic_session, ''), '2026-27') = ?"; arParams.push(academicSession); }

  const totalStudents = (db.prepare(`SELECT COUNT(*) as c FROM students s ${stuWhere}`).get(...stuParams) as { c: number }).c;
  const totalFaculty = (
    db.prepare(`SELECT COUNT(*) as c FROM faculty ${departmentId ? 'WHERE department_id = ?' : ''}`).get(...(departmentId ? [departmentId] : [])) as { c: number }
  ).c;
  const totalDepartments = (db.prepare('SELECT COUNT(*) as c FROM departments').get() as { c: number }).c;
  const totalSubjects = (
    db.prepare(`
      SELECT COUNT(*) as c FROM subjects sub
      WHERE 1=1
        ${departmentId ? 'AND sub.department_id = ?' : ''}
        ${semesterId ? 'AND sub.semester_id = ?' : ''}
        ${academicSession && academicSession !== 'all' ? "AND COALESCE(NULLIF(sub.academic_session, ''), '2026-27') = ?" : ''}
    `).get(...[departmentId, semesterId, academicSession && academicSession !== 'all' ? academicSession : null].filter((v): v is string | number => v !== null)) as { c: number }
  ).c;
  const totalAcademicRecords = (
    db.prepare(`SELECT COUNT(*) as c FROM academic_records ar JOIN students s ON s.id = ar.student_id ${arWhere}`).get(...arParams) as { c: number }
  ).c;

  const studentAverages = db.prepare(`
    SELECT s.id,
           COALESCE(AVG(ar.ia1_avg), 0) as ia1,
           COALESCE(AVG(ar.ia2_avg), 0) as ia2,
           COALESCE(AVG(ar.quiz_avg), 0) as quiz,
           COALESCE(AVG(ar.assignment_avg), 0) as assignment,
           COALESCE(AVG(ar.topic_test_avg), 0) as topic_test,
           COALESCE(AVG(ar.overall_average), 0) as avg_score,
           COUNT(ar.id) as rec_count
    FROM students s
    LEFT JOIN academic_records ar ON ar.student_id = s.id
      ${semesterId ? 'AND ar.semester_id = ?' : ''}
      ${offeringId ? 'AND ar.offering_id = ?' : ''}
      ${academicSession && academicSession !== 'all' ? "AND COALESCE(NULLIF(ar.academic_session, ''), '2026-27') = ?" : ''}
    ${stuWhere}
    GROUP BY s.id
  `).all(
    ...[semesterId, offeringId, academicSession && academicSession !== 'all' ? academicSession : null].filter((v): v is string | number => v !== null),
    ...stuParams
  ) as Array<{
    id: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    avg_score: number;
    rec_count: number;
  }>;

  const withRecords = studentAverages.filter((s) => s.rec_count > 0);
  const avgPerformance = withRecords.length > 0
    ? Number((withRecords.reduce((sum, s) => sum + s.avg_score, 0) / withRecords.length).toFixed(1))
    : 0;

  let excellentCount = 0;
  let goodCount = 0;
  let averageCount = 0;
  let needsImprovementCount = 0;

  const cfg = getAnalyticsConfig();
  const mlScaleOnly = { assessment_schema_mode: cfg.assessment_schema_mode };

  for (const s of withRecords) {
    const ml = predictLocalMLSafe(
      {
        IA1: s.ia1,
        IA2: s.ia2,
        Quiz: s.quiz,
        Assignment: s.assignment,
        Topic_Test: s.topic_test,
      },
      mlScaleOnly
    );
    if (!ml) continue;
    if (ml.predicted_category === 'Excellent') excellentCount++;
    else if (ml.predicted_category === 'Good') goodCount++;
    else if (ml.predicted_category === 'Average') averageCount++;
    else needsImprovementCount++;
  }

  const riskProfiles = computeAllStudentRiskProfiles({
    departmentId: departmentId || undefined,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
    academicSession: academicSession && academicSession !== 'all' ? academicSession : undefined,
  });
  const highRiskCount = riskProfiles.filter((r) => r.risk_category === 'High Risk').length;
  const mediumRiskCount = riskProfiles.filter((r) => r.risk_category === 'Medium Risk').length;
  const lowRiskCount = riskProfiles.filter((r) => r.risk_category === 'Low Risk').length;
  const studentsRequiringImprovement = highRiskCount + mediumRiskCount;

  const coRows = calculateCOAttainment({
    departmentId: departmentId || undefined,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
    academicSession: academicSession && academicSession !== 'all' ? academicSession : undefined,
  });
  const overallCoAttainment = coRows.length > 0
    ? Number((coRows.reduce((sum, c) => sum + c.attainment_pct, 0) / coRows.length).toFixed(1))
    : 0;

  const departmentDistribution = db.prepare(`
    SELECT d.code as department, d.name as fullName,
           COUNT(DISTINCT s.id) as students,
           ROUND(COALESCE(AVG(ar.overall_average), 0), 1) as avgPerformance
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id
    LEFT JOIN academic_records ar ON ar.student_id = s.id
    GROUP BY d.id
    ORDER BY students DESC
  `).all();

  const subjectPerformance = db.prepare(`
    SELECT sub.code, sub.name as subject, d.code as department_code, sem.number as semester_number,
           ROUND(COALESCE(AVG(ar.overall_average), 0), 1) as average,
           COUNT(DISTINCT ar.student_id) as enrolled
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN academic_records ar ON ar.subject_id = sub.id
    WHERE 1=1
      ${departmentId ? 'AND sub.department_id = ?' : ''}
      ${semesterId ? 'AND sub.semester_id = ?' : ''}
    GROUP BY sub.id
    ORDER BY sem.number ASC, sub.code ASC
  `).all(...[departmentId, semesterId].filter((v): v is number => v !== null));

  const semesterPerformance = db.prepare(`
    SELECT sem.name as semester, sem.number as semesterNumber,
           COALESCE((
             SELECT ROUND(AVG(ar.overall_average), 1)
             FROM academic_records ar
             JOIN students st_ar ON st_ar.id = ar.student_id
             WHERE ar.semester_id = sem.id
               ${departmentId ? 'AND st_ar.department_id = ?' : ''}
           ), 0) as average,
           (
             SELECT COUNT(*)
             FROM students st
             WHERE st.semester_id = sem.id
               ${departmentId ? 'AND st.department_id = ?' : ''}
           ) as students
    FROM semesters sem
    ORDER BY sem.number ASC
  `).all(...(departmentId ? [departmentId, departmentId] : []));

  const classificationDistribution = [
    { name: 'Excellent', count: excellentCount, color: '#059669' },
    { name: 'Good', count: goodCount, color: '#2563EB' },
    { name: 'Average', count: averageCount, color: '#7C3AED' },
    { name: 'Needs Improvement', count: needsImprovementCount, color: '#DC2626' },
  ];

  const riskDistribution = [
    { name: 'Low Risk', count: lowRiskCount, color: '#059669' },
    { name: 'Medium Risk', count: mediumRiskCount, color: '#D97706' },
    { name: 'High Risk', count: highRiskCount, color: '#DC2626' },
  ];

  const resourceStats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM learning_resources) as totalResources,
      (SELECT COUNT(*) FROM learning_progress WHERE status = 'completed') as completedCount,
      (SELECT COUNT(DISTINCT student_id) FROM learning_progress WHERE status = 'completed') as activeLearners
  `).get() as { totalResources: number; completedCount: number; activeLearners: number };

  const improvementTrends = db.prepare(`
    SELECT d.code as department,
           ROUND(AVG(CASE WHEN a.term_phase = 'Previous' THEN a.average_score END), 1) as previousAvg,
           ROUND(AVG(CASE WHEN a.term_phase = 'Current' THEN a.average_score END), 1) as currentAvg
    FROM assessment_records a
    JOIN students s ON s.id = a.student_id
    JOIN departments d ON d.id = s.department_id
    GROUP BY d.id
    ORDER BY d.code ASC
  `).all();

  const recentActivities = db.prepare(`
    SELECT id, actor_name, actor_role, action, details, created_at
    FROM activity_logs
    ORDER BY id DESC
    LIMIT 12
  `).all();

  const semesterDistribution = db.prepare(`
    SELECT sem.name as semester, sem.number as semesterNumber,
           COALESCE(ay.label, CASE
             WHEN sem.number <= 2 THEN '1st Year'
             WHEN sem.number <= 4 THEN '2nd Year'
             WHEN sem.number <= 6 THEN '3rd Year'
             ELSE '4th Year'
           END) as yearLabel,
           (
             SELECT COUNT(*)
             FROM students st
             WHERE st.semester_id = sem.id
               ${departmentId ? 'AND st.department_id = ?' : ''}
           ) as students,
           (
             SELECT COUNT(*)
             FROM subjects sub
             WHERE sub.semester_id = sem.id
               ${departmentId ? 'AND sub.department_id = ?' : ''}
           ) as subjects,
           COALESCE((
             SELECT ROUND(AVG(ar.overall_average), 1)
             FROM academic_records ar
             JOIN students st_ar ON st_ar.id = ar.student_id
             WHERE ar.semester_id = sem.id
               ${departmentId ? 'AND st_ar.department_id = ?' : ''}
           ), 0) as average
    FROM semesters sem
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    ORDER BY sem.number ASC
  `).all(...(departmentId ? [departmentId, departmentId, departmentId] : []));

  const facultyWorkloadRaw = db.prepare(`
    SELECT f.id, f.employee_id, f.name, f.email, f.designation,
           COALESCE(NULLIF(f.specialization, ''), '') as specialization,
           d.code as department_code, d.name as department_name,
           COALESCE(u.account_status, f.account_status, 'APPROVED') as account_status,
           COUNT(DISTINCT CASE WHEN COALESCE(fs.status, 'Active') = 'Active' THEN fs.subject_id END) as assigned_count
    FROM faculty f
    LEFT JOIN users u ON u.id = f.user_id
    JOIN departments d ON d.id = f.department_id
    LEFT JOIN faculty_subjects fs ON fs.faculty_id = f.id
    ${departmentId ? 'WHERE f.department_id = ?' : ''}
    GROUP BY f.id
    ORDER BY assigned_count DESC, d.code ASC, f.employee_id ASC
  `).all(...(departmentId ? [departmentId] : [])) as Array<{
    id: number;
    employee_id: string;
    name: string;
    email: string;
    designation: string;
    specialization: string;
    department_code: string;
    department_name: string;
    account_status: string;
    assigned_count: number;
  }>;

  const facultyWorkload = facultyWorkloadRaw.map((fw) => {
    const count = Number(fw.assigned_count || 0);
    const isSuspended = fw.account_status === 'SUSPENDED' || fw.account_status === 'REJECTED';
    const status = isSuspended
      ? 'Suspended'
      : count === 0
        ? 'Available'
        : count >= MAX_FACULTY_SUBJECT_LIMIT
          ? 'At Max Limit'
          : count > PREFERRED_FACULTY_SUBJECT_LIMIT
            ? 'Above Preferred'
            : count === PREFERRED_FACULTY_SUBJECT_LIMIT
              ? 'At Preferred'
              : 'Optimal';
    return {
      ...fw,
      assigned_count: count,
      preferred_limit: PREFERRED_FACULTY_SUBJECT_LIMIT,
      max_limit: MAX_FACULTY_SUBJECT_LIMIT,
      preferred_remaining: Math.max(0, PREFERRED_FACULTY_SUBJECT_LIMIT - count),
      max_remaining: Math.max(0, MAX_FACULTY_SUBJECT_LIMIT - count),
      status,
    };
  });

  const availableFaculty = facultyWorkload.filter(
    (fw) => fw.assigned_count === 0 && fw.account_status !== 'SUSPENDED' && fw.account_status !== 'REJECTED'
  );

  const unassignedSubjects = db.prepare(`
    SELECT sub.id, sub.code, sub.name, sub.credits,
           COALESCE(NULLIF(sub.subject_category, ''), 'Core') as subject_category,
           COALESCE(NULLIF(sub.regulation, ''), 'R2022') as regulation,
           d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           (
             SELECT COUNT(DISTINCT se.student_id)
             FROM student_enrollments se
             WHERE se.subject_id = sub.id AND COALESCE(se.status, 'active') IN ('active', 'completed')
           ) as enrolled_count
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    WHERE COALESCE(sub.status, 'Active') = 'Active'
      ${departmentId ? 'AND sub.department_id = ?' : ''}
      ${semesterId ? 'AND sub.semester_id = ?' : ''}
      ${academicSession && academicSession !== 'all' ? "AND COALESCE(NULLIF(sub.academic_session, ''), '2026-27') = ?" : ''}
      AND NOT EXISTS (
        SELECT 1 FROM faculty_subjects fs
        WHERE fs.subject_id = sub.id AND COALESCE(fs.status, 'Active') = 'Active'
      )
    ORDER BY d.code ASC, sem.number ASC, sub.code ASC
  `).all(
    ...[departmentId, semesterId, academicSession && academicSession !== 'all' ? academicSession : null].filter(
      (v): v is string | number => v !== null
    )
  );

  const mlModel = getTrainedModel();

  res.json({
    metrics: {
      totalStudents,
      totalFaculty,
      totalDepartments,
      totalSubjects,
      totalAcademicRecords,
      avgPerformance,
      studentsRequiringImprovement,
      highRiskCount,
      overallCoAttainment,
      mlAccuracy: mlModel.test_accuracy,
    },
    limits: {
      preferred: PREFERRED_FACULTY_SUBJECT_LIMIT,
      max: MAX_FACULTY_SUBJECT_LIMIT,
    },
    departmentDistribution,
    subjectPerformance,
    semesterPerformance,
    semesterDistribution,
    facultyWorkload,
    availableFaculty,
    unassignedSubjects,
    classificationDistribution,
    riskDistribution,
    resourceStats,
    improvementTrends,
    recentActivities,
  });
});

// B. Student Management
router.get('/students', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : null;
  const section = String(req.query.section || '').trim().toUpperCase();
  const regulation = String(req.query.regulation || '').trim();
  const admissionBatch = String(req.query.admissionBatch || '').trim();
  const academicSession = String(req.query.academicSession || '').trim();
  const enrollmentStatus = String(req.query.enrollmentStatus || '').trim();

  let sql = `
    SELECT s.id, s.user_id, s.name, s.usn, s.email, s.section,
           COALESCE(NULLIF(s.admission_batch, ''), '2024-2028') as admission_batch,
           COALESCE(NULLIF(s.regulation, ''), 'R2022') as regulation,
           COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           COALESCE(NULLIF(s.enrollment_status, ''), 'Active') as enrollment_status,
           COALESCE(u.account_status, s.account_status, 'APPROVED') as account_status,
           COALESCE(u.is_activated, 1) as is_activated,
           COALESCE(u.must_change_password, 0) as must_change_password,
           u.temp_password_expires_at,
           u.activated_at,
           COALESCE(u.created_at, s.created_at) as account_created_at,
           (SELECT status FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_status,
           (SELECT error_message FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_error,
           (SELECT created_at FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_at,
           s.department_id, COALESCE(d.code, 'UNASSIGNED') as department_code, COALESCE(d.name, 'Unassigned') as department_name,
           s.semester_id, COALESCE(sem.number, 0) as semester_number, COALESCE(sem.name, 'Unassigned') as semester_name,
           s.academic_year_id, COALESCE(ay.label, 'Unassigned') as academic_year,
           ROUND(COALESCE(AVG(ar.overall_average), 0), 1) as average_marks,
           COUNT(ar.id) as subjects_count
    FROM students s
    LEFT JOIN users u ON u.id = s.user_id
    LEFT JOIN departments d ON d.id = s.department_id
    LEFT JOIN semesters sem ON sem.id = s.semester_id
    LEFT JOIN academic_years ay ON ay.id = s.academic_year_id
    LEFT JOIN academic_records ar ON ar.student_id = s.id
    WHERE 1=1
  `;
  const params: Array<string | number> = [];

  if (search) {
    sql += ` AND (lower(s.name) LIKE ? OR lower(s.usn) LIKE ? OR lower(s.email) LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (departmentId) {
    sql += ` AND s.department_id = ?`;
    params.push(departmentId);
  }
  if (semesterId) {
    sql += ` AND s.semester_id = ?`;
    params.push(semesterId);
  }
  if (academicYearId) {
    sql += ` AND s.academic_year_id = ?`;
    params.push(academicYearId);
  }
  if (section && section !== 'ALL') {
    sql += ` AND upper(s.section) = ?`;
    params.push(section);
  }
  if (regulation && regulation !== 'all') {
    sql += ` AND COALESCE(NULLIF(s.regulation, ''), 'R2022') = ?`;
    params.push(regulation);
  }
  if (admissionBatch && admissionBatch !== 'all') {
    sql += ` AND COALESCE(s.admission_batch, '') = ?`;
    params.push(admissionBatch);
  }
  if (academicSession && academicSession !== 'all') {
    sql += ` AND COALESCE(NULLIF(s.academic_session, ''), '2026-27') = ?`;
    params.push(academicSession);
  }
  if (enrollmentStatus && enrollmentStatus !== 'all') {
    sql += ` AND COALESCE(NULLIF(s.enrollment_status, ''), 'Active') = ?`;
    params.push(enrollmentStatus);
  }

  sql += ` GROUP BY s.id ORDER BY sem.number ASC, s.usn ASC`;

  const rows = (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((r) => {
    const avg = Number(r.average_marks || 0);
    const { category, riskLevel } = Number(r.subjects_count) > 0
      ? classifyPerformance(avg)
      : { category: 'No Records', riskLevel: 'Low' };
    return { ...r, performance_category: category, risk_level: riskLevel };
  });

  const semesterCountsOverall = db.prepare(`
    SELECT sem.id as semester_id, sem.number as semester_number, sem.name as semester_name,
           COUNT(s.id) as student_count
    FROM semesters sem
    LEFT JOIN students s ON s.semester_id = sem.id
    GROUP BY sem.id
    ORDER BY sem.number ASC
  `).all() as Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;

  const semesterCountsByDept = db.prepare(`
    SELECT sem.id as semester_id, sem.number as semester_number, sem.name as semester_name,
           COUNT(s.id) as student_count
    FROM semesters sem
    LEFT JOIN students s ON s.semester_id = sem.id ${departmentId ? 'AND s.department_id = ?' : ''}
    GROUP BY sem.id
    ORDER BY sem.number ASC
  `).all(...(departmentId ? [departmentId] : [])) as Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;

  res.json({
    students: rows,
    semesterCounts: {
      overall: semesterCountsOverall,
      department: semesterCountsByDept,
    },
  });
});

router.get('/students/:id', (req, res) => {
  const id = Number(req.params.id);
  const student = db.prepare(`
    SELECT s.*, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN academic_years ay ON ay.id = s.academic_year_id
    WHERE s.id = ?
  `).get(id) as Record<string, unknown> | undefined;

  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const academicRecords = db.prepare(`
    SELECT ar.*, sub.code as subject_code, sub.name as subject_name,
           sem.name as semester_name, sem.number as semester_number,
           d.code as department_code
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    WHERE ar.student_id = ?
    ORDER BY sem.number ASC, sub.code ASC
  `).all(id);

  const topicBreakdown = db.prepare(`
    SELECT a.id, sub.code as subject_code, sub.name as subject_name, sem.number as semester_number,
           t.name as topic_name, a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test,
           a.average_score, a.term_phase, a.record_status, a.recorded_at
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN semesters sem ON sem.id = a.semester_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.term_phase = 'Current'
    ORDER BY sem.number ASC, sub.code ASC, t.unit_number ASC
  `).all(id);

  const semesterHistory = db.prepare(`
    SELECT ssh.*, sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label, d.code as department_code
    FROM student_semester_history ssh
    JOIN semesters sem ON sem.id = ssh.semester_id
    LEFT JOIN academic_years ay ON ay.id = ssh.academic_year_id
    JOIN departments d ON d.id = ssh.department_id
    WHERE ssh.student_id = ?
    ORDER BY sem.number ASC, ssh.id ASC
  `).all(id);

  const enrollments = db.prepare(`
    SELECT se.*, sub.code as subject_code, sub.name as subject_name,
           d.code as department_code, sem.number as semester_number, sem.name as semester_name,
           co.subject_category
    FROM student_enrollments se
    JOIN subjects sub ON sub.id = se.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = se.semester_id
    LEFT JOIN curriculum_offerings co ON co.id = se.offering_id
    WHERE se.student_id = ?
    ORDER BY sem.number ASC, sub.code ASC, se.attempt_number ASC
  `).all(id);

  res.json({ student, academicRecords, topicBreakdown, semesterHistory, enrollments });
});

router.post('/students', async (req: AuthenticatedRequest, res) => {
  const {
    name,
    usn,
    email,
    department_id,
    semester_id,
    section,
    academic_year_id,
    admission_batch,
    regulation,
    academic_session,
    enrollment_status,
    provisioningMode,
  } = req.body as {
    name?: string;
    usn?: string;
    email?: string;
    department_id?: number;
    semester_id?: number;
    section?: string;
    academic_year_id?: number;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
    enrollment_status?: string;
    provisioningMode?: 'activation_link' | 'temporary_password';
  };

  if (!name?.trim() || !usn?.trim() || !email?.trim() || !department_id || !semester_id) {
    res.status(400).json({ error: 'All required student fields must be provided.' });
    return;
  }

  const normEmail = email.trim().toLowerCase();
  const normUsn = usn.trim().toUpperCase();
  if (!EMAIL_RE.test(normEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const mode: 'activation_link' | 'temporary_password' =
    provisioningMode === 'temporary_password' ? 'temporary_password' : 'activation_link';
  const tempExpiryHours = getTempPasswordExpiryHours();

  try {
    const created = db.transaction(() => {
      const existingUser = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(normEmail);
      if (existingUser) throw new Error('Email is already registered in the system.');
      const existingUsn = db.prepare('SELECT id FROM students WHERE upper(usn) = ?').get(normUsn);
      if (existingUsn) throw new Error('USN already exists.');

      const dept = db.prepare('SELECT name FROM departments WHERE id = ?').get(Number(department_id)) as
        | { name: string }
        | undefined;
      if (!dept) throw new Error('Selected department not found.');

      let tempPassword: string | undefined;
      let tempExpiresAt: string | null = null;
      let passwordHash: string;
      let mustChangePassword = 0;

      if (mode === 'temporary_password') {
        tempPassword = generateStrongTempPassword();
        tempExpiresAt = new Date(Date.now() + tempExpiryHours * 3600_000).toISOString();
        passwordHash = hashPassword(tempPassword);
        mustChangePassword = 1;
      } else {
        passwordHash = hashPassword(generateRawToken());
      }

      const uid = Number(
        db
          .prepare(`
            INSERT INTO users (
              email, password_hash, role, name, account_status,
              is_activated, must_change_password, temp_password_expires_at, approved_at, updated_at
            ) VALUES (?, ?, 'student', ?, 'APPROVED', 0, ?, ?, datetime('now'), datetime('now'))
          `)
          .run(normEmail, passwordHash, name.trim(), mustChangePassword, tempExpiresAt).lastInsertRowid
      );

      let activationToken: string | undefined;
      if (mode === 'activation_link') {
        activationToken = issueSingleUseToken(uid, 'activation', 24 * 60);
      }

      const semMeta = db.prepare('SELECT academic_year_id, number FROM semesters WHERE id = ?').get(Number(semester_id)) as
        | { academic_year_id: number | null; number: number }
        | undefined;
      if (!semMeta) throw new Error('Selected semester not found.');
      const syncedYearId = semMeta.academic_year_id || Number(academic_year_id);
      const resolvedBatch = (admission_batch || '').trim() || deriveBatchFromSemesterNumber(semMeta.number || 5);
      const resolvedReg = (regulation || '').trim() || 'R2022';
      const resolvedSess = (academic_session || '').trim() || '2026-27';
      const resolvedEnrollStatus = ['Active', 'Graduated', 'Dropped', 'Detained'].includes(String(enrollment_status || ''))
        ? String(enrollment_status)
        : 'Active';

      const sid = Number(
        db
          .prepare(`
            INSERT INTO students (
              user_id, name, usn, email, department_id, semester_id, section, academic_year_id,
              admission_batch, regulation, academic_session, enrollment_status, account_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED')
          `)
          .run(
            uid,
            name.trim(),
            normUsn,
            normEmail,
            Number(department_id),
            Number(semester_id),
            (section || 'A').trim().toUpperCase(),
            syncedYearId,
            resolvedBatch,
            resolvedReg,
            resolvedSess,
            resolvedEnrollStatus
          ).lastInsertRowid
      );

      syncStudentEnrollments(sid);

      const matchedSubjects = db
        .prepare('SELECT id FROM subjects WHERE department_id = ? AND semester_id = ?')
        .all(Number(department_id), Number(semester_id)) as Array<{ id: number }>;
      for (const ms of matchedSubjects) {
        notifySubjectAssignedFaculty(ms.id, {
          title: 'New Student Enrolled',
          message: `${name.trim()} (${normUsn}) has been enrolled in your subject cohort.`,
          category: 'student_enrollment',
          actionUrl: 'students',
        });
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Added Student',
        `${name.trim()} (${normUsn}) created (${mode === 'temporary_password' ? 'temporary password' : 'activation email'}).`
      );
      return {
        sid,
        uid,
        departmentName: dept.name,
        activationToken,
        tempPassword,
        tempExpiresAt,
      };
    })();

    const baseUrl = resolveAppBaseUrl(req);
    const activationUrl = created.activationToken
      ? `${baseUrl}/?action=activate&token=${encodeURIComponent(created.activationToken)}`
      : undefined;
    const emailDelivery =
      mode === 'temporary_password'
        ? await sendTemporaryPasswordEmail({
            userId: created.uid,
            name: name.trim(),
            email: normEmail,
            role: 'student',
            departmentName: created.departmentName,
            temporaryPassword: created.tempPassword!,
            loginUrl: baseUrl,
            expiryHours: tempExpiryHours,
          })
        : await sendAccountCreatedActivationEmail({
            userId: created.uid,
            name: name.trim(),
            email: normEmail,
            role: 'student',
            departmentName: created.departmentName,
            activationUrl: activationUrl!,
            expiryHours: 24,
          });

    const message =
      mode === 'temporary_password'
        ? emailDelivery.sent
          ? `Student account created and temporary password emailed to ${normEmail}.`
          : `Student account created with a one-time temporary password. Email was not sent (${emailDelivery.error}). Share the temporary password securely.`
        : emailDelivery.sent
          ? `Student account created and activation link sent to ${normEmail}.`
          : `Student account created, but activation email could not be sent (${emailDelivery.error}). Configure SMTP, copy the single-use activation link, or issue a one-time temporary password.`;

    res.status(201).json({
      id: created.sid,
      userId: created.uid,
      activationMode: mode,
      emailDelivery,
      ...(!emailDelivery.sent && activationUrl ? { fallbackActivationUrl: activationUrl } : {}),
      ...(created.tempPassword
        ? {
            temporaryPassword: created.tempPassword,
            tempPasswordExpiresAt: created.tempExpiresAt,
          }
        : {}),
      message,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create student.' });
  }
});

router.put('/students/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const {
    name,
    usn,
    email,
    department_id,
    semester_id,
    section,
    academic_year_id,
    admission_batch,
    regulation,
    academic_session,
    enrollment_status,
  } = req.body as {
    name?: string;
    usn?: string;
    email?: string;
    department_id?: number;
    semester_id?: number;
    section?: string;
    academic_year_id?: number;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
    enrollment_status?: string;
  };

  const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id) as {
    id: number;
    user_id: number | null;
    department_id: number;
    semester_id: number;
    section: string;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
    enrollment_status?: string;
  } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  if (!name?.trim() || !usn?.trim() || !email?.trim() || !department_id || !semester_id) {
    res.status(400).json({ error: 'All student fields are required.' });
    return;
  }

  try {
    const tx = db.transaction(() => {
      const normEmail = email.trim().toLowerCase();
      const normUsn = usn.trim().toUpperCase();
      const normSection = (section || 'A').trim().toUpperCase();
      const nextDeptId = Number(department_id);
      const nextSemId = Number(semester_id);
      const profileChanged =
        existing.department_id !== nextDeptId ||
        existing.semester_id !== nextSemId ||
        existing.section.toUpperCase() !== normSection;

      const semMeta = db.prepare('SELECT academic_year_id, number FROM semesters WHERE id = ?').get(nextSemId) as
        | { academic_year_id: number | null; number: number }
        | undefined;
      const syncedYearId = semMeta?.academic_year_id || Number(academic_year_id);
      const nextBatch = (admission_batch || existing.admission_batch || '').trim() || deriveBatchFromSemesterNumber(semMeta?.number || 5);
      const nextReg = (regulation || existing.regulation || '').trim() || 'R2022';
      const nextSess = (academic_session || existing.academic_session || '').trim() || '2026-27';
      const nextEnrollStatus = ['Active', 'Graduated', 'Dropped', 'Detained'].includes(String(enrollment_status || ''))
        ? String(enrollment_status)
        : existing.enrollment_status || 'Active';

      db.prepare(`
        UPDATE students
        SET name = ?, usn = ?, email = ?, department_id = ?, semester_id = ?, section = ?, academic_year_id = ?,
            admission_batch = ?, regulation = ?, academic_session = ?, enrollment_status = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(name.trim(), normUsn, normEmail, nextDeptId, nextSemId, normSection, syncedYearId, nextBatch, nextReg, nextSess, nextEnrollStatus, id);

      if (existing.user_id) {
        db.prepare("UPDATE users SET name = ?, email = ?, updated_at = datetime('now') WHERE id = ?")
          .run(name.trim(), normEmail, existing.user_id);
      }

      syncStudentEnrollments(id);

      if (profileChanged && existing.user_id) {
        const dept = db.prepare('SELECT code FROM departments WHERE id = ?').get(nextDeptId) as { code: string } | undefined;
        const sem = db.prepare('SELECT name FROM semesters WHERE id = ?').get(nextSemId) as { name: string } | undefined;
        createNotification({
          recipientUserId: existing.user_id,
          recipientRole: 'student',
          title: 'Academic Profile Updated',
          message: `Your profile was updated to ${dept?.code || 'Department'} · ${sem?.name || 'Semester'} · Section ${normSection}. Your enrolled subjects have been refreshed while preserving historical records.`,
          category: 'academic_update',
          actionUrl: 'subjects',
        });

        const newSubjects = db
          .prepare('SELECT id FROM subjects WHERE department_id = ? AND semester_id = ?')
          .all(nextDeptId, nextSemId) as Array<{ id: number }>;
        for (const sub of newSubjects) {
          notifySubjectAssignedFaculty(sub.id, {
            title: 'Student Cohort Updated',
            message: `${name.trim()} (${normUsn}) was assigned to ${dept?.code || ''} · ${sem?.name || ''} · Sec ${normSection}.`,
            category: 'student_enrollment',
            actionUrl: 'students',
          });
        }
      }

      logActivity(req.user!.id, req.user!.name, 'admin', 'Updated Student', `Updated profile for ${name.trim()} (${normUsn}).`);
    });
    tx();
    emitAcademicSyncEvent({
      studentId: id,
      studentUserId: existing.user_id,
      action: 'student_profile_updated',
    });
    res.json({ message: 'Student updated successfully.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update student.' });
  }
});

router.delete('/students/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const forceDelete = req.query.force === 'true';
  const existing = db.prepare('SELECT id, name, usn, user_id FROM students WHERE id = ?').get(id) as {
    id: number; name: string; usn: string; user_id: number | null;
  } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const hasHistory = (
    db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM academic_records WHERE student_id = ?) +
        (SELECT COUNT(*) FROM assessment_records WHERE student_id = ?) +
        (SELECT COUNT(*) FROM co_question_marks WHERE student_id = ?) as cnt
    `).get(id, id, id) as { cnt: number }
  ).cnt > 0;

  if (hasHistory && !forceDelete) {
    const tx = db.transaction(() => {
      db.prepare("UPDATE students SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE id = ?").run(id);
      if (existing.user_id) {
        db.prepare("UPDATE users SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE id = ?").run(existing.user_id);
        db.prepare("UPDATE account_requests SET status = 'SUSPENDED', updated_at = datetime('now') WHERE user_id = ?").run(existing.user_id);
      }
      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Deactivated Student Account',
        `Safely suspended ${existing.name} (${existing.usn}) to preserve historical academic records.`
      );
    });
    tx();
    res.json({
      action: 'suspended',
      message: `${existing.name} has historical academic records, so their account was safely suspended instead of deleting analytics.`,
    });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM students WHERE id = ?').run(id);
    if (existing.user_id) {
      db.prepare('DELETE FROM users WHERE id = ?').run(existing.user_id);
    }
    logActivity(req.user!.id, req.user!.name, 'admin', 'Deleted Student', `Removed ${existing.name} (${existing.usn}).`);
  });
  tx();
  res.json({ action: 'deleted', message: 'Student deleted successfully.' });
});

// C. Faculty Management
router.get('/faculty', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;

  let sql = `
    SELECT f.*,
           COALESCE(u.account_status, f.account_status, 'APPROVED') as account_status,
           COALESCE(u.is_activated, 1) as is_activated,
           COALESCE(u.must_change_password, 0) as must_change_password,
           u.temp_password_expires_at,
           u.activated_at,
           COALESCE(u.created_at, f.created_at) as account_created_at,
           (SELECT status FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_status,
           (SELECT error_message FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_error,
           (SELECT created_at FROM email_delivery_logs edl WHERE edl.recipient_user_id = u.id ORDER BY edl.id DESC LIMIT 1) as last_email_at,
           d.code as department_code, d.name as department_name
    FROM faculty f
    LEFT JOIN users u ON u.id = f.user_id
    JOIN departments d ON d.id = f.department_id
    WHERE 1=1
  `;
  const params: Array<string | number> = [];

  if (search) {
    sql += ` AND (lower(f.name) LIKE ? OR lower(f.employee_id) LIKE ? OR lower(f.email) LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (departmentId) {
    sql += ` AND f.department_id = ?`;
    params.push(departmentId);
  }

  sql += ` ORDER BY f.employee_id ASC`;
  const list = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

  const getAssigned = db.prepare(`
    SELECT sub.id, sub.code, sub.name,
           d.code as department_code,
           sem.number as semester_number, sem.name as semester_name,
           COALESCE(NULLIF(fs.section, ''), 'ALL') as section,
           COALESCE(NULLIF(fs.academic_session, ''), sub.academic_session, '2026-27') as academic_session,
           COALESCE(NULLIF(fs.status, ''), 'Active') as status,
           COALESCE(fs.offering_id, co.id) as offering_id
    FROM faculty_subjects fs
    JOIN subjects sub ON sub.id = fs.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = COALESCE(fs.semester_id, sub.semester_id)
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    WHERE fs.faculty_id = ? AND COALESCE(fs.status, 'Active') = 'Active'
    ORDER BY sem.number ASC, sub.code ASC
  `);

  const faculty = list.map((f) => {
    const subjects = getAssigned.all(f.id) as Array<{ id: number }>;
    const distinctAssigned = new Set(subjects.map((s) => s.id)).size;
    return {
      ...f,
      subjects,
      assigned_count: distinctAssigned,
      preferred_limit: PREFERRED_FACULTY_SUBJECT_LIMIT,
      max_limit: MAX_FACULTY_SUBJECT_LIMIT,
      preferred_remaining: Math.max(0, PREFERRED_FACULTY_SUBJECT_LIMIT - distinctAssigned),
      max_remaining: Math.max(0, MAX_FACULTY_SUBJECT_LIMIT - distinctAssigned),
    };
  });

  res.json({
    faculty,
    limits: {
      preferred: PREFERRED_FACULTY_SUBJECT_LIMIT,
      max: MAX_FACULTY_SUBJECT_LIMIT,
    },
  });
});

router.post('/faculty', async (req: AuthenticatedRequest, res) => {
  const { name, employee_id, email, department_id, designation, specialization, subject_ids, provisioningMode } = req.body as {
    name?: string;
    employee_id?: string;
    email?: string;
    department_id?: number;
    designation?: string;
    specialization?: string;
    subject_ids?: number[];
    provisioningMode?: 'activation_link' | 'temporary_password';
  };

  if (!name?.trim() || !employee_id?.trim() || !email?.trim() || !department_id) {
    res.status(400).json({ error: 'Name, Employee ID, Email, and Department are required.' });
    return;
  }

  const cleanDesignation = String(designation || '').trim();
  if (!cleanDesignation || cleanDesignation.toLowerCase() === 'other') {
    res.status(400).json({ error: 'Please select or enter a valid faculty designation.' });
    return;
  }
  const cleanSpecialization = String(specialization || '').trim();

  const uniqueSubjectIds = Array.isArray(subject_ids)
    ? Array.from(new Set(subject_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
    : [];

  if (uniqueSubjectIds.length > MAX_FACULTY_SUBJECT_LIMIT) {
    res.status(400).json({
      error: `Workload limit exceeded: assigning ${uniqueSubjectIds.length} subjects exceeds the maximum allowed limit of ${MAX_FACULTY_SUBJECT_LIMIT} subjects per faculty (recommended <= ${PREFERRED_FACULTY_SUBJECT_LIMIT}).`,
    });
    return;
  }

  const normEmail = email.trim().toLowerCase();
  const normEmp = employee_id.trim().toUpperCase();
  if (!EMAIL_RE.test(normEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const mode: 'activation_link' | 'temporary_password' =
    provisioningMode === 'temporary_password' ? 'temporary_password' : 'activation_link';
  const tempExpiryHours = getTempPasswordExpiryHours();

  try {
    const created = db.transaction(() => {
      if (db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(normEmail)) {
        throw new Error('Email is already registered.');
      }
      if (db.prepare('SELECT id FROM faculty WHERE upper(employee_id) = ?').get(normEmp)) {
        throw new Error('Employee ID is already registered.');
      }

      const dept = db.prepare('SELECT name FROM departments WHERE id = ?').get(Number(department_id)) as
        | { name: string }
        | undefined;
      if (!dept) throw new Error('Selected department not found.');

      let tempPassword: string | undefined;
      let tempExpiresAt: string | null = null;
      let passwordHash: string;
      let mustChangePassword = 0;

      if (mode === 'temporary_password') {
        tempPassword = generateStrongTempPassword();
        tempExpiresAt = new Date(Date.now() + tempExpiryHours * 3600_000).toISOString();
        passwordHash = hashPassword(tempPassword);
        mustChangePassword = 1;
      } else {
        passwordHash = hashPassword(generateRawToken());
      }

      const uid = Number(
        db
          .prepare(`
            INSERT INTO users (
              email, password_hash, role, name, account_status,
              is_activated, must_change_password, temp_password_expires_at, approved_at, updated_at
            ) VALUES (?, ?, 'faculty', ?, 'APPROVED', 0, ?, ?, datetime('now'), datetime('now'))
          `)
          .run(normEmail, passwordHash, name.trim(), mustChangePassword, tempExpiresAt).lastInsertRowid
      );

      let activationToken: string | undefined;
      if (mode === 'activation_link') {
        activationToken = issueSingleUseToken(uid, 'activation', 24 * 60);
      }

      const fid = Number(
        db
          .prepare(`
            INSERT INTO faculty (user_id, name, employee_id, email, department_id, designation, specialization, account_status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'APPROVED')
          `)
          .run(uid, name.trim(), normEmp, normEmail, Number(department_id), cleanDesignation, cleanSpecialization)
          .lastInsertRowid
      );

      if (uniqueSubjectIds.length > 0) {
        const getSubMeta = db.prepare(`
          SELECT s.id, s.code, s.name, s.department_id, s.semester_id, sem.academic_year_id,
                 COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
                 co.id as offering_id
          FROM subjects s
          JOIN semesters sem ON sem.id = s.semester_id
          LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
          WHERE s.id = ?
        `);
        const insSubj = db.prepare(`
          INSERT OR IGNORE INTO faculty_subjects (
            faculty_id, subject_id, department_id, semester_id, academic_year_id, offering_id, academic_session, section, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'ALL', 'Active')
        `);
        const assignedNames: string[] = [];
        for (const numSid of uniqueSubjectIds) {
          const meta = getSubMeta.get(numSid) as
            | { id: number; code: string; name: string; department_id: number; semester_id: number; academic_year_id: number | null; academic_session: string; offering_id: number | null }
            | undefined;
          if (!meta) throw new Error(`Subject #${numSid} not found.`);
          insSubj.run(fid, numSid, meta.department_id, meta.semester_id, meta.academic_year_id, meta.offering_id, meta.academic_session);
          assignedNames.push(`${meta.code} (${meta.name})`);
        }
        if (assignedNames.length > 0) {
          createNotification({
            recipientUserId: uid,
            recipientRole: 'faculty',
            title: 'New Subject Assigned',
            message: `You have been assigned to teach: ${assignedNames.join(', ')}.`,
            category: 'subject_assignment',
            relatedSubjectId: uniqueSubjectIds[0],
            actionUrl: 'students',
          });
        }
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Added Faculty',
        `${name.trim()} (${normEmp}) created (${mode === 'temporary_password' ? 'temporary password' : 'activation email'}).`
      );
      return {
        fid,
        uid,
        departmentName: dept.name,
        activationToken,
        tempPassword,
        tempExpiresAt,
      };
    })();

    const baseUrl = resolveAppBaseUrl(req);
    const activationUrl = created.activationToken
      ? `${baseUrl}/?action=activate&token=${encodeURIComponent(created.activationToken)}`
      : undefined;
    const emailDelivery =
      mode === 'temporary_password'
        ? await sendTemporaryPasswordEmail({
            userId: created.uid,
            name: name.trim(),
            email: normEmail,
            role: 'faculty',
            departmentName: created.departmentName,
            temporaryPassword: created.tempPassword!,
            loginUrl: baseUrl,
            expiryHours: tempExpiryHours,
          })
        : await sendAccountCreatedActivationEmail({
            userId: created.uid,
            name: name.trim(),
            email: normEmail,
            role: 'faculty',
            departmentName: created.departmentName,
            activationUrl: activationUrl!,
            expiryHours: 24,
          });

    const message =
      mode === 'temporary_password'
        ? emailDelivery.sent
          ? `Faculty account created and temporary password emailed to ${normEmail}.`
          : `Faculty account created with a one-time temporary password. Email was not sent (${emailDelivery.error}). Share the temporary password securely.`
        : emailDelivery.sent
          ? `Faculty account created and activation link sent to ${normEmail}.`
          : `Faculty account created, but activation email could not be sent (${emailDelivery.error}). Configure SMTP, copy the single-use activation link, or issue a one-time temporary password.`;

    res.status(201).json({
      id: created.fid,
      userId: created.uid,
      activationMode: mode,
      emailDelivery,
      ...(!emailDelivery.sent && activationUrl ? { fallbackActivationUrl: activationUrl } : {}),
      ...(created.tempPassword
        ? {
            temporaryPassword: created.tempPassword,
            tempPasswordExpiresAt: created.tempExpiresAt,
          }
        : {}),
      message,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create faculty.' });
  }
});

router.put('/faculty/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { name, employee_id, email, department_id, designation, specialization, subject_ids } = req.body as {
    name?: string;
    employee_id?: string;
    email?: string;
    department_id?: number;
    designation?: string;
    specialization?: string;
    subject_ids?: number[];
  };

  const existing = db.prepare('SELECT id, user_id, specialization FROM faculty WHERE id = ?').get(id) as
    | { id: number; user_id: number | null; specialization: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Faculty member not found.' });
    return;
  }

  const cleanDesignation = String(designation || '').trim();
  if (!cleanDesignation || cleanDesignation.toLowerCase() === 'other') {
    res.status(400).json({ error: 'Please select or enter a valid faculty designation.' });
    return;
  }
  const cleanSpecialization = specialization !== undefined ? String(specialization).trim() : existing.specialization || '';

  try {
    const tx = db.transaction(() => {
      const normEmail = String(email || '').trim().toLowerCase();
      const normEmp = String(employee_id || '').trim().toUpperCase();

      db.prepare(`
        UPDATE faculty
        SET name = ?, employee_id = ?, email = ?, department_id = ?, designation = ?, specialization = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(String(name).trim(), normEmp, normEmail, Number(department_id), cleanDesignation, cleanSpecialization, id);

      if (existing.user_id) {
        db.prepare("UPDATE users SET name = ?, email = ?, updated_at = datetime('now') WHERE id = ?")
          .run(String(name).trim(), normEmail, existing.user_id);
      }

      if (Array.isArray(subject_ids)) {
        const cleanNextIds = Array.from(new Set(subject_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)));
        const validation = validateFacultySubjectAssignment(id, cleanNextIds, { replaceAll: true });
        if (!validation.ok) {
          throw new Error(validation.error);
        }

        const existingRows = db.prepare(`
          SELECT subject_id, COALESCE(NULLIF(section, ''), 'ALL') as section, COALESCE(NULLIF(topic_ids_json, ''), '[]') as topic_ids_json
          FROM faculty_subjects
          WHERE faculty_id = ? AND COALESCE(status, 'Active') = 'Active'
        `).all(id) as Array<{ subject_id: number; section: string; topic_ids_json: string }>;

        const oldIds = new Set(existingRows.map((r) => r.subject_id));
        const nextIds = new Set(cleanNextIds);
        const keptMetaBySub = new Map<number, Array<{ section: string; topic_ids_json: string }>>();
        for (const r of existingRows) {
          if (nextIds.has(r.subject_id)) {
            const arr = keptMetaBySub.get(r.subject_id) || [];
            arr.push({ section: r.section, topic_ids_json: r.topic_ids_json });
            keptMetaBySub.set(r.subject_id, arr);
          }
        }

        const addedIds = Array.from(nextIds).filter((sid) => !oldIds.has(sid));
        const removedIds = Array.from(oldIds).filter((sid) => !nextIds.has(sid));

        db.prepare('DELETE FROM faculty_subjects WHERE faculty_id = ?').run(id);
        const getSubMeta = db.prepare(`
          SELECT s.id, s.department_id, s.semester_id, sem.academic_year_id,
                 COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
                 co.id as offering_id
          FROM subjects s
          JOIN semesters sem ON sem.id = s.semester_id
          LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
          WHERE s.id = ?
        `);
        const insSubj = db.prepare(`
          INSERT OR IGNORE INTO faculty_subjects (
            faculty_id, subject_id, department_id, semester_id, academic_year_id, offering_id, academic_session, section, topic_ids_json, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
        `);
        for (const sid of nextIds) {
          const meta = getSubMeta.get(sid) as
            | { id: number; department_id: number; semester_id: number; academic_year_id: number | null; academic_session: string; offering_id: number | null }
            | undefined;
          const kept = keptMetaBySub.get(sid) || [{ section: 'ALL', topic_ids_json: '[]' }];
          for (const k of kept) {
            if (meta) {
              insSubj.run(id, sid, meta.department_id, meta.semester_id, meta.academic_year_id, meta.offering_id, meta.academic_session, k.section, k.topic_ids_json);
            } else {
              insSubj.run(id, sid, null, null, null, null, '2026-27', k.section, k.topic_ids_json);
            }
          }
        }

        if (existing.user_id) {
          for (const sid of addedIds) {
            const sub = db.prepare('SELECT id, code, name FROM subjects WHERE id = ?').get(sid) as
              | { id: number; code: string; name: string }
              | undefined;
            if (sub) {
              createNotification({
                recipientUserId: existing.user_id,
                recipientRole: 'faculty',
                title: 'New Subject Assigned',
                message: `You have been assigned to teach ${sub.code} · ${sub.name}.`,
                category: 'subject_assignment',
                relatedSubjectId: sub.id,
                actionUrl: 'students',
              });
            }
          }
          for (const sid of removedIds) {
            const sub = db.prepare('SELECT id, code, name FROM subjects WHERE id = ?').get(sid) as
              | { id: number; code: string; name: string }
              | undefined;
            if (sub) {
              createNotification({
                recipientUserId: existing.user_id,
                recipientRole: 'faculty',
                title: 'Subject Assignment Removed',
                message: `Your assignment for ${sub.code} · ${sub.name} was removed by the administrator. Historical teaching records remain preserved.`,
                category: 'subject_assignment',
                relatedSubjectId: sub.id,
                actionUrl: 'overview',
              });
            }
          }
        }
      }

      logActivity(req.user!.id, req.user!.name, 'admin', 'Updated Faculty', `Updated assignments for ${String(name).trim()}.`);
    });
    tx();
    emitGlobalAcademicRefresh('faculty_assignments_updated');
    res.json({ message: 'Faculty updated successfully.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update faculty.' });
  }
});

router.delete('/faculty/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const forceDelete = req.query.force === 'true';
  const existing = db.prepare('SELECT id, name, employee_id, user_id FROM faculty WHERE id = ?').get(id) as {
    id: number; name: string; employee_id: string; user_id: number | null;
  } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Faculty not found.' });
    return;
  }

  const hasLinkedRecords = (
    db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM faculty_subjects WHERE faculty_id = ?) +
        (SELECT COUNT(*) FROM faculty_interventions WHERE faculty_id = ?) +
        (SELECT COUNT(*) FROM announcements WHERE faculty_id = ?) +
        (SELECT COUNT(*) FROM learning_resources WHERE created_by = ?) as cnt
    `).get(id, id, id, existing.user_id ?? -1) as { cnt: number }
  ).cnt > 0;

  if (hasLinkedRecords && !forceDelete) {
    const tx = db.transaction(() => {
      db.prepare("UPDATE faculty SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE id = ?").run(id);
      if (existing.user_id) {
        db.prepare("UPDATE users SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE id = ?").run(existing.user_id);
        db.prepare("UPDATE account_requests SET status = 'SUSPENDED', updated_at = datetime('now') WHERE user_id = ?").run(existing.user_id);
      }
      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Deactivated Faculty Account',
        `Safely suspended ${existing.name} (${existing.employee_id}) while preserving linked courses, resources, and interventions.`
      );
    });
    tx();
    res.json({
      action: 'suspended',
      message: `${existing.name} has linked courses or teaching materials, so their account was safely suspended without deleting historical records.`,
    });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM faculty WHERE id = ?').run(id);
    if (existing.user_id) db.prepare('DELETE FROM users WHERE id = ?').run(existing.user_id);
    logActivity(req.user!.id, req.user!.name, 'admin', 'Deleted Faculty', `Removed faculty member ${existing.name}.`);
  });
  tx();
  res.json({ action: 'deleted', message: 'Faculty deleted successfully.' });
});

// D. Academic Management
router.get('/academics', (_req, res) => {
  const departments = db.prepare(`
    SELECT d.*, COUNT(DISTINCT s.id) as student_count, COUNT(DISTINCT sub.id) as subject_count
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id
    LEFT JOIN subjects sub ON sub.department_id = d.id
    GROUP BY d.id ORDER BY d.code ASC
  `).all();

  const subjectsRaw = db.prepare(`
    SELECT sub.*, d.code as department_code, d.name as department_name,
           sem.name as semester_name, sem.number as semester_number,
           ay.id as academic_year_id, ay.label as academic_year_label,
           co.id as offering_id, co.is_elective
    FROM subjects sub
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    ORDER BY d.code ASC, sem.number ASC, sub.code ASC
  `).all() as Array<Record<string, unknown>>;

  const getSubjFaculty = db.prepare(`
    SELECT f.id, f.employee_id, f.name,
           COALESCE(NULLIF(fs.section, ''), 'ALL') as section,
           COALESCE(NULLIF(fs.topic_ids_json, ''), '[]') as topic_ids_json,
           COALESCE(NULLIF(fs.academic_session, ''), '2026-27') as academic_session,
           COALESCE(NULLIF(fs.status, ''), 'Active') as status
    FROM faculty_subjects fs
    JOIN faculty f ON f.id = fs.faculty_id
    WHERE fs.subject_id = ? AND COALESCE(fs.status, 'Active') = 'Active'
    ORDER BY f.name ASC, section ASC
  `);

  const subjects = subjectsRaw.map((sub) => ({
    ...sub,
    assigned_faculty: getSubjFaculty.all(sub.id),
  }));

  const semesters = db.prepare(`
    SELECT sem.*, ay.label as academic_year_label, ay.year_number,
           COUNT(DISTINCT stu.id) as student_count,
           COUNT(DISTINCT sub.id) as subject_count
    FROM semesters sem
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    LEFT JOIN students stu ON stu.semester_id = sem.id
    LEFT JOIN subjects sub ON sub.semester_id = sem.id
    GROUP BY sem.id
    ORDER BY sem.number ASC
  `).all();

  const academicYears = db.prepare(`
    SELECT ay.*,
           COUNT(DISTINCT sem.id) as semester_count,
           COUNT(DISTINCT stu.id) as student_count
    FROM academic_years ay
    LEFT JOIN semesters sem ON sem.academic_year_id = ay.id
    LEFT JOIN students stu ON stu.academic_year_id = ay.id
    GROUP BY ay.id
    ORDER BY ay.year_number ASC, ay.id ASC
  `).all();

  const topics = db.prepare(`
    SELECT t.*, sub.code as subject_code, sub.name as subject_name, d.code as department_code, sem.number as semester_number
    FROM topics t
    JOIN subjects sub ON sub.id = t.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    ORDER BY sub.code ASC, t.unit_number ASC
  `).all();

  const courseOutcomes = db.prepare(`
    SELECT co.*, sub.code as subject_code, sub.name as subject_name, d.code as department_code, sem.number as semester_number
    FROM course_outcomes co
    JOIN subjects sub ON sub.id = co.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = sub.semester_id
    ORDER BY sub.code ASC, co.code ASC
  `).all();

  const subjectMasters = db.prepare(`
    SELECT sm.*,
           COUNT(DISTINCT co.id) as offerings_count,
           GROUP_CONCAT(DISTINCT d.code) as offered_departments
    FROM subject_masters sm
    LEFT JOIN curriculum_offerings co ON co.subject_master_id = sm.id
    LEFT JOIN departments d ON d.id = co.department_id
    GROUP BY sm.id
    ORDER BY sm.code ASC
  `).all();

  const curriculumOfferingsRaw = db.prepare(`
    SELECT co.*,
           sm.code as subject_code, sm.name as subject_name, sm.subject_type,
           d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label, ay.year_number,
           (SELECT COUNT(*) FROM student_enrollments se WHERE se.subject_id = co.subject_id AND se.status IN ('active', 'backlog')) as enrolled_count,
           (SELECT COUNT(*) FROM topics tp WHERE tp.subject_id = co.subject_id) as topics_count,
           (SELECT COUNT(*) FROM course_outcomes c WHERE c.subject_id = co.subject_id) as cos_count
    FROM curriculum_offerings co
    JOIN subject_masters sm ON sm.id = co.subject_master_id
    JOIN departments d ON d.id = co.department_id
    JOIN semesters sem ON sem.id = co.semester_id
    LEFT JOIN academic_years ay ON ay.id = co.academic_year_id
    ORDER BY d.code ASC, sem.number ASC, sm.code ASC
  `).all() as Array<Record<string, unknown>>;

  const curriculumOfferings = curriculumOfferingsRaw.map((off) => ({
    ...off,
    assigned_faculty: off.subject_id ? getSubjFaculty.all(off.subject_id) : [],
  }));

  const regulations = db.prepare('SELECT * FROM academic_regulations ORDER BY is_default DESC, code ASC').all();
  const sessions = db.prepare('SELECT * FROM academic_sessions ORDER BY is_current DESC, code DESC').all();
  const migrationFlags = db.prepare('SELECT * FROM migration_review_flags ORDER BY resolved ASC, id DESC LIMIT 100').all() as Array<{ resolved: number }>;

  res.json({
    departments,
    subjects,
    semesters,
    academicYears,
    topics,
    courseOutcomes,
    subjectMasters,
    curriculumOfferings,
    regulations,
    sessions,
    migrationFlags: {
      unresolvedCount: migrationFlags.filter((f) => !f.resolved).length,
      flags: migrationFlags,
    },
  });
});

router.post('/departments', (req: AuthenticatedRequest, res) => {
  const { code, name, head_name } = req.body as { code?: string; name?: string; head_name?: string };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Department code and name are required.' });
    return;
  }
  try {
    const info = db.prepare('INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)')
      .run(code.trim().toUpperCase(), name.trim(), (head_name || '').trim());
    logActivity(req.user!.id, req.user!.name, 'admin', 'Added Department', `${code.trim().toUpperCase()} – ${name.trim()}`);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Duplicate department code.' });
  }
});

router.put('/departments/:id', (req, res) => {
  const { code, name, head_name } = req.body as { code?: string; name?: string; head_name?: string };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Code and name are required.' });
    return;
  }
  db.prepare('UPDATE departments SET code = ?, name = ?, head_name = ? WHERE id = ?')
    .run(code.trim().toUpperCase(), name.trim(), (head_name || '').trim(), Number(req.params.id));
  res.json({ message: 'Department updated.' });
});

router.delete('/departments/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM departments WHERE id = ?').run(Number(req.params.id));
    res.json({ message: 'Department deleted.' });
  } catch {
    res.status(400).json({ error: 'Cannot delete department with enrolled students or faculty.' });
  }
});

router.post('/subjects', (req: AuthenticatedRequest, res) => {
  const {
    code,
    name,
    department_id,
    semester_id,
    credits,
    regulation,
    academic_session,
    subject_category,
    subject_type,
    effective_batch,
    status,
  } = req.body as {
    code?: string;
    name?: string;
    department_id?: number;
    semester_id?: number;
    credits?: number;
    regulation?: string;
    academic_session?: string;
    subject_category?: string;
    subject_type?: string;
    effective_batch?: string;
    status?: string;
  };
  if (!code?.trim() || !name?.trim() || !department_id || !semester_id) {
    res.status(400).json({ error: 'Subject code, name, department, and semester are required.' });
    return;
  }
  const cleanCode = code.trim().toUpperCase();
  const cleanName = name.trim();
  const reg = (regulation || 'R2022').trim();
  const sess = (academic_session || '2026-27').trim();
  const cat = (subject_category || 'Core').trim();
  const sType = (subject_type || 'Theory').trim();
  const subStatus = (status || 'Active').trim();

  try {
    const newId = db.transaction(() => {
      db.prepare(`
        INSERT OR IGNORE INTO subject_masters (code, name, credits, subject_type, description)
        VALUES (?, ?, ?, ?, ?)
      `).run(cleanCode, cleanName, Number(credits || 4), sType, `${cleanName} curriculum catalog entry`);

      const master = db.prepare('SELECT id FROM subject_masters WHERE code = ?').get(cleanCode) as { id: number };
      const sem = db.prepare('SELECT number, academic_year_id FROM semesters WHERE id = ?').get(Number(semester_id)) as
        | { number: number; academic_year_id: number | null }
        | undefined;
      const effBatch = (effective_batch || '').trim() || deriveBatchFromSemesterNumber(sem?.number || 5);

      const info = db.prepare(`
        INSERT INTO subjects (
          code, name, department_id, semester_id, credits, subject_master_id,
          regulation, academic_session, subject_category, subject_type, effective_batch, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(cleanCode, cleanName, Number(department_id), Number(semester_id), Number(credits || 4), master.id, reg, sess, cat, sType, effBatch, subStatus);

      const sid = Number(info.lastInsertRowid);
      db.prepare(`
        INSERT OR IGNORE INTO curriculum_offerings (
          subject_master_id, subject_id, department_id, regulation, academic_year_id, academic_session,
          semester_id, subject_category, credits, effective_batch, status, is_elective
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(master.id, sid, Number(department_id), reg, sem?.academic_year_id ?? null, sess, Number(semester_id), cat, Number(credits || 4), effBatch, subStatus, cat.includes('Elective') ? 1 : 0);

      const matchingStudents = db
        .prepare('SELECT id FROM students WHERE department_id = ? AND semester_id = ?')
        .all(Number(department_id), Number(semester_id)) as Array<{ id: number }>;
      for (const ms of matchingStudents) {
        syncStudentEnrollments(ms.id);
      }
      logActivity(req.user!.id, req.user!.name, 'admin', 'Added Subject Offering', `${cleanCode} – ${cleanName} (${reg} / ${sess})`);
      return sid;
    })();
    res.status(201).json({ id: newId });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create subject.' });
  }
});

router.post('/subjects/:id/reassign', (req: AuthenticatedRequest, res) => {
  const subjectId = Number(req.params.id);
  const { faculty_ids, new_faculty_id, assignments } = req.body as {
    faculty_ids?: number[];
    new_faculty_id?: number | null;
    assignments?: Array<{ faculty_id: number; section?: string; topic_ids?: number[] }>;
  };

  const subject = db.prepare(`
    SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
           sem.academic_year_id, co.id as offering_id,
           COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session
    FROM subjects sub
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    WHERE sub.id = ?
  `).get(subjectId) as
    | {
        id: number;
        code: string;
        name: string;
        department_id: number;
        semester_id: number;
        academic_year_id: number | null;
        offering_id: number | null;
        academic_session: string;
      }
    | undefined;
  if (!subject) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }

  let normalizedAssignments: Array<{ faculty_id: number; section: string; topic_ids: number[] }> = [];
  if (Array.isArray(assignments)) {
    const dedup = new Map<string, { faculty_id: number; section: string; topic_ids: number[] }>();
    for (const item of assignments) {
      const fid = Number(item.faculty_id);
      if (!Number.isFinite(fid) || fid <= 0) continue;
      const sec = String(item.section || 'ALL').trim().toUpperCase() || 'ALL';
      const topicIds = Array.isArray(item.topic_ids)
        ? Array.from(new Set(item.topic_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
        : [];
      dedup.set(`${fid}:${sec}`, { faculty_id: fid, section: sec, topic_ids: topicIds });
    }
    normalizedAssignments = Array.from(dedup.values());
  } else if (Array.isArray(faculty_ids)) {
    normalizedAssignments = Array.from(new Set(faculty_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0))).map((fid) => ({
      faculty_id: fid,
      section: 'ALL',
      topic_ids: [],
    }));
  } else if (new_faculty_id !== undefined) {
    normalizedAssignments = new_faculty_id
      ? [{ faculty_id: Number(new_faculty_id), section: 'ALL', topic_ids: [] }]
      : [];
  } else {
    res.status(400).json({ error: 'Provide assignments, faculty_ids array, or new_faculty_id.' });
    return;
  }

  const oldAssigned = db.prepare(`
    SELECT DISTINCT f.id, f.name, f.user_id
    FROM faculty_subjects fs
    JOIN faculty f ON f.id = fs.faculty_id
    WHERE fs.subject_id = ?
  `).all(subjectId) as Array<{ id: number; name: string; user_id: number | null }>;

  const oldSet = new Set(oldAssigned.map((f) => f.id));
  const nextSet = new Set(normalizedAssignments.map((a) => a.faculty_id));

  for (const fid of nextSet) {
    const check = validateFacultySubjectAssignment(fid, [subjectId], { excludeSubjectId: subjectId });
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM faculty_subjects WHERE subject_id = ?').run(subjectId);
    const ins = db.prepare(`
      INSERT OR REPLACE INTO faculty_subjects (
        faculty_id, subject_id, department_id, academic_year_id, academic_session, semester_id,
        offering_id, section, topic_ids_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
    `);
    for (const item of normalizedAssignments) {
      ins.run(
        item.faculty_id,
        subjectId,
        subject.department_id,
        subject.academic_year_id,
        subject.academic_session,
        subject.semester_id,
        subject.offering_id,
        item.section,
        JSON.stringify(item.topic_ids)
      );
    }

    for (const oldFac of oldAssigned) {
      if (!nextSet.has(oldFac.id) && oldFac.user_id) {
        createNotification({
          recipientUserId: oldFac.user_id,
          recipientRole: 'faculty',
          title: 'Subject Assignment Removed',
          message: `${subject.code} · ${subject.name} has been reassigned or removed from your teaching schedule. Historical records remain preserved.`,
          category: 'subject_assignment',
          relatedSubjectId: subject.id,
          actionUrl: 'overview',
        });
      }
    }

    for (const fid of nextSet) {
      if (!oldSet.has(fid)) {
        const fac = db.prepare('SELECT id, user_id, name FROM faculty WHERE id = ?').get(fid) as
          | { id: number; user_id: number | null; name: string }
          | undefined;
        if (fac?.user_id) {
          const secs = normalizedAssignments.filter((a) => a.faculty_id === fid).map((a) => a.section).join(', ');
          createNotification({
            recipientUserId: fac.user_id,
            recipientRole: 'faculty',
            title: 'New Subject Assigned',
            message: `You have been assigned to teach ${subject.code} · ${subject.name} (Section: ${secs}). All course students and analytics are now available in your portal.`,
            category: 'subject_assignment',
            relatedSubjectId: subject.id,
            actionUrl: 'students',
          });
        }
      }
    }

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'Reassigned Subject Faculty',
      `Updated faculty assignments for ${subject.code} · ${subject.name}.`
    );
  });

  tx();
  emitGlobalAcademicRefresh('subject_reassigned');
  res.json({ ok: true, message: `Updated faculty assignments for ${subject.code}.` });
});

router.put('/subjects/:id', (req, res) => {
  const subjectId = Number(req.params.id);
  const {
    code,
    name,
    department_id,
    semester_id,
    credits,
    regulation,
    academic_session,
    subject_category,
    subject_type,
    effective_batch,
    status,
  } = req.body as {
    code?: string;
    name?: string;
    department_id?: number;
    semester_id?: number;
    credits?: number;
    regulation?: string;
    academic_session?: string;
    subject_category?: string;
    subject_type?: string;
    effective_batch?: string;
    status?: string;
  };
  const existing = db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }

  const nextCode = String(code ?? existing.code).trim().toUpperCase();
  const nextName = String(name ?? existing.name).trim();
  const nextDeptId = Number(department_id ?? existing.department_id);
  const nextSemId = Number(semester_id ?? existing.semester_id);
  const nextCredits = Number(credits ?? existing.credits ?? 4);
  const nextReg = String(regulation ?? existing.regulation ?? 'R2022').trim();
  const nextSess = String(academic_session ?? existing.academic_session ?? '2026-27').trim();
  const nextCat = String(subject_category ?? existing.subject_category ?? 'Core').trim();
  const nextType = String(subject_type ?? existing.subject_type ?? 'Theory').trim();
  const nextBatch = String(effective_batch ?? existing.effective_batch ?? '').trim();
  const nextStatus = String(status ?? existing.status ?? 'Active').trim();

  db.transaction(() => {
    db.prepare(`
      INSERT OR IGNORE INTO subject_masters (code, name, credits, subject_type, description)
      VALUES (?, ?, ?, ?, ?)
    `).run(nextCode, nextName, nextCredits, nextType, `${nextName} curriculum catalog entry`);
    const master = db.prepare('SELECT id FROM subject_masters WHERE code = ?').get(nextCode) as { id: number };
    const sem = db.prepare('SELECT academic_year_id FROM semesters WHERE id = ?').get(nextSemId) as
      | { academic_year_id: number | null }
      | undefined;

    db.prepare(`
      UPDATE subjects
      SET code = ?, name = ?, department_id = ?, semester_id = ?, credits = ?,
          subject_master_id = ?, regulation = ?, academic_session = ?, subject_category = ?,
          subject_type = ?, effective_batch = ?, status = ?
      WHERE id = ?
    `).run(nextCode, nextName, nextDeptId, nextSemId, nextCredits, master.id, nextReg, nextSess, nextCat, nextType, nextBatch, nextStatus, subjectId);

    db.prepare(`
      UPDATE curriculum_offerings
      SET subject_master_id = ?, department_id = ?, regulation = ?, academic_year_id = ?,
          academic_session = ?, semester_id = ?, subject_category = ?, credits = ?,
          effective_batch = ?, status = ?, is_elective = ?
      WHERE subject_id = ?
    `).run(master.id, nextDeptId, nextReg, sem?.academic_year_id ?? null, nextSess, nextSemId, nextCat, nextCredits, nextBatch, nextStatus, nextCat.includes('Elective') ? 1 : 0, subjectId);
  })();
  res.json({ message: 'Subject updated.' });
});

router.delete('/subjects/:id', (req, res) => {
  db.prepare('DELETE FROM subjects WHERE id = ?').run(Number(req.params.id));
  res.json({ message: 'Subject deleted.' });
});

router.post('/semesters', (req, res) => {
  const { number, name, academic_year_id } = req.body as { number?: number; name?: string; academic_year_id?: number };
  if (!number || !name?.trim()) {
    res.status(400).json({ error: 'Semester number and name are required.' });
    return;
  }
  const semNum = Number(number);
  if (!Number.isInteger(semNum) || semNum < 1 || semNum > 8) {
    res.status(400).json({ error: 'Engineering semesters must be numbered 1 through 8.' });
    return;
  }
  try {
    const derivedYear = db
      .prepare('SELECT id FROM academic_years WHERE year_number = ?')
      .get(Math.ceil(semNum / 2)) as { id: number } | undefined;
    const yearId = academic_year_id ? Number(academic_year_id) : derivedYear?.id ?? null;
    const info = db.prepare('INSERT INTO semesters (number, name, academic_year_id) VALUES (?, ?, ?)')
      .run(semNum, name.trim(), yearId);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'Semester number already exists.' });
  }
});

router.put('/semesters/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { number, name, academic_year_id, start_date, end_date, status, academic_session } = req.body as {
    number?: number;
    name?: string;
    academic_year_id?: number | null;
    start_date?: string;
    end_date?: string;
    status?: string;
    academic_session?: string;
  };
  const existing = db.prepare('SELECT * FROM semesters WHERE id = ?').get(id) as
    | { id: number; number: number; name: string; academic_year_id: number | null; start_date?: string; end_date?: string; status?: string; academic_session?: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Semester not found.' });
    return;
  }

  const nextNum = number ? Number(number) : existing.number;
  if (!Number.isInteger(nextNum) || nextNum < 1 || nextNum > 8) {
    res.status(400).json({ error: 'Engineering semester number must be between 1 and 8.' });
    return;
  }
  const nextName = (name ?? existing.name).trim();
  const nextYearId = academic_year_id !== undefined ? (academic_year_id ? Number(academic_year_id) : null) : existing.academic_year_id;
  const nextStart = start_date !== undefined ? String(start_date).trim() : existing.start_date || '';
  const nextEnd = end_date !== undefined ? String(end_date).trim() : existing.end_date || '';
  const nextStatus = status !== undefined && ['Active', 'Completed', 'Archived', 'Upcoming'].includes(status)
    ? status
    : existing.status || 'Active';
  const nextSess = academic_session !== undefined ? String(academic_session).trim() : existing.academic_session || '2026-27';

  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE semesters
        SET number = ?, name = ?, academic_year_id = ?, start_date = ?, end_date = ?, status = ?, academic_session = ?
        WHERE id = ?
      `).run(nextNum, nextName, nextYearId, nextStart, nextEnd, nextStatus, nextSess, id);
      if (nextYearId) {
        db.prepare('UPDATE students SET academic_year_id = ? WHERE semester_id = ?').run(nextYearId, id);
        db.prepare('UPDATE student_enrollments SET academic_year_id = ? WHERE semester_id = ?').run(nextYearId, id);
      }
      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Updated Semester Structure',
        `Updated ${nextName} (Semester ${nextNum}, ${nextStatus}).`
      );
    })();
    res.json({ ok: true, message: 'Semester updated and linked students synchronized.' });
  } catch {
    res.status(400).json({ error: 'Failed to update semester. Check for duplicate semester number.' });
  }
});

router.delete('/semesters/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM semesters WHERE id = ?').run(Number(req.params.id));
    res.json({ message: 'Semester deleted.' });
  } catch {
    res.status(400).json({ error: 'Cannot delete semester referenced by students.' });
  }
});

router.post('/academic-years', (req, res) => {
  const { label, is_current } = req.body as { label?: string; is_current?: boolean };
  if (!label?.trim()) {
    res.status(400).json({ error: 'Academic year label is required.' });
    return;
  }
  try {
    const tx = db.transaction(() => {
      if (is_current) db.prepare('UPDATE academic_years SET is_current = 0').run();
      return db.prepare('INSERT INTO academic_years (label, is_current) VALUES (?, ?)').run(label.trim(), is_current ? 1 : 0).lastInsertRowid;
    });
    res.status(201).json({ id: tx() });
  } catch {
    res.status(400).json({ error: 'Academic year already exists.' });
  }
});

router.put('/academic-years/:id', (req, res) => {
  const { label, is_current } = req.body as { label?: string; is_current?: boolean };
  const tx = db.transaction(() => {
    if (is_current) db.prepare('UPDATE academic_years SET is_current = 0').run();
    db.prepare('UPDATE academic_years SET label = COALESCE(?, label), is_current = ? WHERE id = ?')
      .run(label?.trim() || null, is_current ? 1 : 0, Number(req.params.id));
  });
  tx();
  res.json({ message: 'Academic year updated.' });
});

router.delete('/academic-years/:id', (req, res) => {
  try {
    db.prepare('DELETE FROM academic_years WHERE id = ?').run(Number(req.params.id));
    res.json({ message: 'Academic year deleted.' });
  } catch {
    res.status(400).json({ error: 'Cannot delete academic year referenced by students.' });
  }
});

router.post('/topics', (req, res) => {
  const { subject_id, name, unit_number, description } = req.body as {
    subject_id?: number; name?: string; unit_number?: number; description?: string;
  };
  if (!subject_id || !name?.trim()) {
    res.status(400).json({ error: 'Subject and topic name are required.' });
    return;
  }
  try {
    const subMeta = db.prepare(`
      SELECT s.department_id, s.semester_id, co.id as offering_id
      FROM subjects s
      LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
      WHERE s.id = ?
    `).get(Number(subject_id)) as { department_id: number; semester_id: number; offering_id: number | null } | undefined;
    const info = db.prepare(`
      INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(Number(subject_id), name.trim(), Number(unit_number || 1), (description || '').trim(), subMeta?.offering_id ?? null, subMeta?.department_id ?? null, subMeta?.semester_id ?? null);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'Topic already exists for this subject.' });
  }
});

router.put('/topics/:id', (req, res) => {
  const { subject_id, name, unit_number, description } = req.body as {
    subject_id?: number; name?: string; unit_number?: number; description?: string;
  };
  db.prepare('UPDATE topics SET subject_id = ?, name = ?, unit_number = ?, description = ? WHERE id = ?')
    .run(Number(subject_id), String(name).trim(), Number(unit_number || 1), (description || '').trim(), Number(req.params.id));
  res.json({ message: 'Topic updated.' });
});

router.delete('/topics/:id', (req, res) => {
  db.prepare('DELETE FROM topics WHERE id = ?').run(Number(req.params.id));
  res.json({ message: 'Topic deleted.' });
});

router.post('/course-outcomes', (req, res) => {
  const { subject_id, code, description, target_threshold, target_students_pct } = req.body as {
    subject_id?: number; code?: string; description?: string; target_threshold?: number; target_students_pct?: number;
  };
  if (!subject_id || !code?.trim() || !description?.trim()) {
    res.status(400).json({ error: 'Subject, CO code, and description are required.' });
    return;
  }
  try {
    const subMeta = db.prepare(`
      SELECT s.department_id, s.semester_id, co.id as offering_id
      FROM subjects s
      LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
      WHERE s.id = ?
    `).get(Number(subject_id)) as { department_id: number; semester_id: number; offering_id: number | null } | undefined;
    const info = db.prepare(`
      INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct, offering_id, department_id, semester_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(Number(subject_id), code.trim().toUpperCase(), description.trim(), Number(target_threshold || 60), Number(target_students_pct || 65), subMeta?.offering_id ?? null, subMeta?.department_id ?? null, subMeta?.semester_id ?? null);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch {
    res.status(400).json({ error: 'CO code already exists for this subject.' });
  }
});

router.put('/course-outcomes/:id', (req, res) => {
  const { code, description, target_threshold, target_students_pct } = req.body as {
    code?: string; description?: string; target_threshold?: number; target_students_pct?: number;
  };
  db.prepare(`
    UPDATE course_outcomes
    SET code = ?, description = ?, target_threshold = ?, target_students_pct = ?
    WHERE id = ?
  `).run(String(code).trim().toUpperCase(), String(description).trim(), Number(target_threshold || 60), Number(target_students_pct || 65), Number(req.params.id));
  res.json({ message: 'Course outcome updated.' });
});

router.delete('/course-outcomes/:id', (req, res) => {
  db.prepare('DELETE FROM course_outcomes WHERE id = ?').run(Number(req.params.id));
  res.json({ message: 'Course outcome deleted.' });
});

// D2. Phase 6 Curriculum Offerings, Subject Masters, Regulations, Sessions, Progression & Migration Flags
router.get('/subject-masters', (_req, res) => {
  const masters = db.prepare(`
    SELECT sm.*, COUNT(DISTINCT co.id) as offerings_count, GROUP_CONCAT(DISTINCT d.code) as offered_departments
    FROM subject_masters sm
    LEFT JOIN curriculum_offerings co ON co.subject_master_id = sm.id
    LEFT JOIN departments d ON d.id = co.department_id
    GROUP BY sm.id
    ORDER BY sm.code ASC
  `).all();
  res.json({ subjectMasters: masters });
});

router.post('/subject-masters', (req: AuthenticatedRequest, res) => {
  const { code, name, credits, subject_type, description } = req.body as {
    code?: string; name?: string; credits?: number; subject_type?: string; description?: string;
  };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Subject code and name are required.' });
    return;
  }
  const cleanCode = code.trim().toUpperCase();
  const sType = ['Theory', 'Practical', 'Lab', 'Project', 'Elective'].includes(String(subject_type || ''))
    ? String(subject_type)
    : 'Theory';
  try {
    const info = db.prepare(`
      INSERT INTO subject_masters (code, name, credits, subject_type, description)
      VALUES (?, ?, ?, ?, ?)
    `).run(cleanCode, name.trim(), Number(credits || 4), sType, (description || '').trim());
    logActivity(req.user!.id, req.user!.name, 'admin', 'Added Subject Master', `${cleanCode} – ${name.trim()}`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch {
    res.status(400).json({ error: `Subject master code "${cleanCode}" already exists.` });
  }
});

router.put('/subject-masters/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { code, name, credits, subject_type, description } = req.body as {
    code?: string; name?: string; credits?: number; subject_type?: string; description?: string;
  };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Subject code and name are required.' });
    return;
  }
  const cleanCode = code.trim().toUpperCase();
  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE subject_masters
        SET code = ?, name = ?, credits = ?, subject_type = ?, description = ?
        WHERE id = ?
      `).run(cleanCode, name.trim(), Number(credits || 4), String(subject_type || 'Theory'), (description || '').trim(), id);
      db.prepare(`UPDATE subjects SET code = ?, name = ? WHERE subject_master_id = ?`).run(cleanCode, name.trim(), id);
    })();
    res.json({ ok: true, message: 'Subject master updated.' });
  } catch {
    res.status(400).json({ error: 'Failed to update subject master (code may already exist).' });
  }
});

router.delete('/subject-masters/:id', (req, res) => {
  const id = Number(req.params.id);
  const inUse = (db.prepare('SELECT COUNT(*) as c FROM curriculum_offerings WHERE subject_master_id = ?').get(id) as { c: number }).c;
  if (inUse > 0) {
    res.status(400).json({ error: 'Cannot delete a subject master that has active curriculum offerings.' });
    return;
  }
  db.prepare('DELETE FROM subject_masters WHERE id = ?').run(id);
  res.json({ ok: true, message: 'Subject master deleted.' });
});

router.get('/curriculum-offerings', (req, res) => {
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const regulation = String(req.query.regulation || '').trim();
  const academicSession = String(req.query.academicSession || '').trim();

  let sql = `
    SELECT co.*,
           sm.code as subject_code, sm.name as subject_name, sm.subject_type,
           d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label, ay.year_number,
           (SELECT COUNT(*) FROM student_enrollments se WHERE se.subject_id = co.subject_id AND se.status IN ('active', 'backlog')) as enrolled_count,
           (SELECT COUNT(*) FROM topics tp WHERE tp.subject_id = co.subject_id) as topics_count,
           (SELECT COUNT(*) FROM course_outcomes c WHERE c.subject_id = co.subject_id) as cos_count
    FROM curriculum_offerings co
    JOIN subject_masters sm ON sm.id = co.subject_master_id
    JOIN departments d ON d.id = co.department_id
    JOIN semesters sem ON sem.id = co.semester_id
    LEFT JOIN academic_years ay ON ay.id = co.academic_year_id
    WHERE 1=1
  `;
  const params: Array<string | number> = [];
  if (departmentId) { sql += ' AND co.department_id = ?'; params.push(departmentId); }
  if (semesterId) { sql += ' AND co.semester_id = ?'; params.push(semesterId); }
  if (regulation && regulation !== 'all') { sql += ' AND co.regulation = ?'; params.push(regulation); }
  if (academicSession && academicSession !== 'all') { sql += ' AND co.academic_session = ?'; params.push(academicSession); }
  sql += ' ORDER BY d.code ASC, sem.number ASC, sm.code ASC';

  const getSubjFaculty = db.prepare(`
    SELECT f.id, f.employee_id, f.name, COALESCE(NULLIF(fs.section, ''), 'ALL') as section,
           COALESCE(NULLIF(fs.topic_ids_json, ''), '[]') as topic_ids_json
    FROM faculty_subjects fs
    JOIN faculty f ON f.id = fs.faculty_id
    WHERE fs.subject_id = ? AND COALESCE(fs.status, 'Active') = 'Active'
    ORDER BY f.name ASC
  `);

  const offerings = (db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((o) => ({
    ...o,
    assigned_faculty: o.subject_id ? getSubjFaculty.all(o.subject_id) : [],
  }));

  res.json({ offerings });
});

router.post('/curriculum-offerings', (req: AuthenticatedRequest, res) => {
  const {
    subject_master_id,
    code,
    name,
    department_id,
    semester_id,
    regulation,
    academic_session,
    subject_category,
    subject_type,
    credits,
    effective_batch,
    status,
    faculty_id,
    section,
    create_starter_structure,
  } = req.body as {
    subject_master_id?: number;
    code?: string;
    name?: string;
    department_id?: number;
    semester_id?: number;
    regulation?: string;
    academic_session?: string;
    subject_category?: string;
    subject_type?: string;
    credits?: number;
    effective_batch?: string;
    status?: string;
    faculty_id?: number;
    section?: string;
    create_starter_structure?: boolean;
  };

  if (!department_id || !semester_id || (!subject_master_id && (!code?.trim() || !name?.trim()))) {
    res.status(400).json({ error: 'Department, semester, and either Subject Master or Code + Name are required.' });
    return;
  }

  try {
    const created = db.transaction(() => {
      let master: { id: number; code: string; name: string; credits: number; subject_type: string } | undefined;
      if (subject_master_id) {
        master = db.prepare('SELECT id, code, name, credits, subject_type FROM subject_masters WHERE id = ?').get(Number(subject_master_id)) as typeof master;
        if (!master) throw new Error('Selected Subject Master not found.');
      } else {
        const cleanCode = code!.trim().toUpperCase();
        const cleanName = name!.trim();
        const sType = ['Theory', 'Practical', 'Lab', 'Project', 'Elective'].includes(String(subject_type || ''))
          ? String(subject_type)
          : 'Theory';
        db.prepare(`
          INSERT OR IGNORE INTO subject_masters (code, name, credits, subject_type, description)
          VALUES (?, ?, ?, ?, ?)
        `).run(cleanCode, cleanName, Number(credits || 4), sType, `${cleanName} curriculum catalog entry`);
        master = db.prepare('SELECT id, code, name, credits, subject_type FROM subject_masters WHERE code = ?').get(cleanCode) as typeof master;
      }

      if (!master) throw new Error('Failed to resolve Subject Master.');

      const sem = db.prepare('SELECT number, academic_year_id FROM semesters WHERE id = ?').get(Number(semester_id)) as
        | { number: number; academic_year_id: number | null }
        | undefined;
      if (!sem) throw new Error('Selected semester not found.');

      const reg = (regulation || 'R2022').trim();
      const sess = (academic_session || '2026-27').trim();
      const cat = (subject_category || 'Core').trim();
      const sType = (subject_type || master.subject_type || 'Theory').trim();
      const offCredits = Number(credits ?? master.credits ?? 4);
      const effBatch = (effective_batch || '').trim() || deriveBatchFromSemesterNumber(sem.number);
      const offStatus = ['Active', 'Draft', 'Archived'].includes(String(status || '')) ? String(status) : 'Active';

      const subRes = db.prepare(`
        INSERT INTO subjects (
          code, name, department_id, semester_id, credits, subject_master_id,
          regulation, academic_session, subject_category, subject_type, effective_batch, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(master.code, master.name, Number(department_id), Number(semester_id), offCredits, master.id, reg, sess, cat, sType, effBatch, offStatus);

      const subjectId = Number(subRes.lastInsertRowid);
      const offRes = db.prepare(`
        INSERT INTO curriculum_offerings (
          subject_master_id, subject_id, department_id, regulation, academic_year_id, academic_session,
          semester_id, subject_category, credits, effective_batch, status, is_elective
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        master.id,
        subjectId,
        Number(department_id),
        reg,
        sem.academic_year_id,
        sess,
        Number(semester_id),
        cat,
        offCredits,
        effBatch,
        offStatus,
        cat.includes('Elective') ? 1 : 0
      );
      const offeringId = Number(offRes.lastInsertRowid);

      if (faculty_id) {
        const check = validateFacultySubjectAssignment(Number(faculty_id), [subjectId]);
        if (!check.ok) {
          throw new Error(check.error);
        }
        const cleanSec = String(section || 'ALL').trim().toUpperCase() || 'ALL';
        db.prepare(`
          INSERT OR REPLACE INTO faculty_subjects (
            faculty_id, subject_id, department_id, academic_year_id, academic_session, semester_id,
            offering_id, section, topic_ids_json, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'Active')
        `).run(Number(faculty_id), subjectId, Number(department_id), sem.academic_year_id, sess, Number(semester_id), offeringId, cleanSec);
      }

      if (create_starter_structure) {
        const t1 = Number(
          db.prepare('INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id) VALUES (?, ?, 1, ?, ?, ?, ?)')
            .run(subjectId, `${master.name} Fundamentals`, 'Unit 1 core concepts', offeringId, Number(department_id), Number(semester_id)).lastInsertRowid
        );
        const co1 = Number(
          db.prepare('INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct, offering_id, department_id, semester_id) VALUES (?, ?, ?, 60, 65, ?, ?, ?)')
            .run(subjectId, 'CO1', `Understand and apply core principles of ${master.name}.`, offeringId, Number(department_id), Number(semester_id)).lastInsertRowid
        );
        db.prepare('INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage, offering_id, department_id, semester_id) VALUES (?, ?, ?, 1.0, ?, ?, ?)')
          .run(co1, t1, 'IA1', offeringId, Number(department_id), Number(semester_id));
      }

      const matchingStudents = db
        .prepare('SELECT id FROM students WHERE department_id = ? AND semester_id = ?')
        .all(Number(department_id), Number(semester_id)) as Array<{ id: number }>;
      for (const ms of matchingStudents) {
        syncStudentEnrollments(ms.id);
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Created Curriculum Offering',
        `Offered ${master.code} (${master.name}) for Sem ${sem.number} · ${reg} · ${sess}`
      );
      return { offeringId, subjectId };
    })();

    res.status(201).json({ ok: true, ...created, message: 'Curriculum offering created and student enrollments synced.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create curriculum offering (duplicate dept/sem/regulation/session).' });
  }
});

router.put('/curriculum-offerings/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM curriculum_offerings WHERE id = ?').get(id) as
    | { id: number; subject_id: number; department_id: number; semester_id: number; regulation: string; academic_session: string; subject_category: string; credits: number; effective_batch: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Curriculum offering not found.' });
    return;
  }

  const b = req.body as Record<string, unknown>;
  const nextReg = String(b.regulation ?? existing.regulation).trim();
  const nextSess = String(b.academic_session ?? existing.academic_session).trim();
  const nextCat = String(b.subject_category ?? existing.subject_category).trim();
  const nextCredits = Number(b.credits ?? existing.credits);
  const nextBatch = String(b.effective_batch ?? existing.effective_batch).trim();
  const nextStatus = ['Active', 'Draft', 'Archived'].includes(String(b.status ?? existing.status))
    ? String(b.status ?? existing.status)
    : existing.status;

  try {
    db.transaction(() => {
      db.prepare(`
        UPDATE curriculum_offerings
        SET regulation = ?, academic_session = ?, subject_category = ?, credits = ?, effective_batch = ?, status = ?, is_elective = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(nextReg, nextSess, nextCat, nextCredits, nextBatch, nextStatus, nextCat.includes('Elective') ? 1 : 0, id);

      if (existing.subject_id) {
        db.prepare(`
          UPDATE subjects
          SET regulation = ?, academic_session = ?, subject_category = ?, credits = ?, effective_batch = ?, status = ?
          WHERE id = ?
        `).run(nextReg, nextSess, nextCat, nextCredits, nextBatch, nextStatus, existing.subject_id);
      }
    })();
    res.json({ ok: true, message: 'Curriculum offering updated.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update offering.' });
  }
});

router.delete('/curriculum-offerings/:id', (req, res) => {
  const id = Number(req.params.id);
  const off = db.prepare('SELECT subject_id FROM curriculum_offerings WHERE id = ?').get(id) as { subject_id: number | null } | undefined;
  if (!off) {
    res.status(404).json({ error: 'Offering not found.' });
    return;
  }
  if (off.subject_id) {
    const recCount = (db.prepare('SELECT COUNT(*) as c FROM assessment_records WHERE subject_id = ?').get(off.subject_id) as { c: number }).c;
    if (recCount > 0) {
      db.prepare("UPDATE curriculum_offerings SET status = 'Archived', updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare("UPDATE subjects SET status = 'Archived' WHERE id = ?").run(off.subject_id);
      res.json({ archived: true, message: 'Offering has historical assessment records, so it was safely archived instead of deleting.' });
      return;
    }
    db.prepare('DELETE FROM subjects WHERE id = ?').run(off.subject_id);
  }
  db.prepare('DELETE FROM curriculum_offerings WHERE id = ?').run(id);
  res.json({ deleted: true, message: 'Curriculum offering deleted.' });
});

router.get('/academic-regulations', (_req, res) => {
  res.json({ regulations: db.prepare('SELECT * FROM academic_regulations ORDER BY is_default DESC, code ASC').all() });
});

router.post('/academic-regulations', (req: AuthenticatedRequest, res) => {
  const { code, name, effective_from_batch, total_semesters, is_default } = req.body as {
    code?: string; name?: string; effective_from_batch?: string; total_semesters?: number; is_default?: boolean;
  };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Regulation code and name are required.' });
    return;
  }
  try {
    const id = db.transaction(() => {
      if (is_default) db.prepare('UPDATE academic_regulations SET is_default = 0').run();
      return Number(
        db.prepare(`
          INSERT INTO academic_regulations (code, name, effective_from_batch, total_semesters, is_default, status)
          VALUES (?, ?, ?, ?, ?, 'Active')
        `).run(code.trim().toUpperCase(), name.trim(), (effective_from_batch || '2024-2028').trim(), Number(total_semesters || 8), is_default ? 1 : 0).lastInsertRowid
      );
    })();
    logActivity(req.user!.id, req.user!.name, 'admin', 'Added Academic Regulation', `${code.trim().toUpperCase()} – ${name.trim()}`);
    res.status(201).json({ id });
  } catch {
    res.status(400).json({ error: 'Regulation code already exists.' });
  }
});

router.put('/academic-regulations/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, effective_from_batch, status, is_default } = req.body as {
    name?: string; effective_from_batch?: string; status?: string; is_default?: boolean;
  };
  db.transaction(() => {
    if (is_default) db.prepare('UPDATE academic_regulations SET is_default = 0').run();
    db.prepare(`
      UPDATE academic_regulations
      SET name = COALESCE(?, name),
          effective_from_batch = COALESCE(?, effective_from_batch),
          status = COALESCE(?, status),
          is_default = COALESCE(?, is_default)
      WHERE id = ?
    `).run(name?.trim() || null, effective_from_batch?.trim() || null, status || null, is_default !== undefined ? (is_default ? 1 : 0) : null, id);
  })();
  res.json({ ok: true });
});

router.get('/academic-sessions', (_req, res) => {
  res.json({ sessions: db.prepare('SELECT * FROM academic_sessions ORDER BY is_current DESC, code DESC').all() });
});

router.post('/academic-sessions', (req: AuthenticatedRequest, res) => {
  const { code, name, start_date, end_date, is_current, status } = req.body as {
    code?: string; name?: string; start_date?: string; end_date?: string; is_current?: boolean; status?: string;
  };
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ error: 'Session code (e.g. 2027-28) and name are required.' });
    return;
  }
  try {
    const id = db.transaction(() => {
      if (is_current) db.prepare('UPDATE academic_sessions SET is_current = 0').run();
      return Number(
        db.prepare(`
          INSERT INTO academic_sessions (code, name, start_date, end_date, is_current, status)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(code.trim(), name.trim(), (start_date || '').trim(), (end_date || '').trim(), is_current ? 1 : 0, status || 'Upcoming').lastInsertRowid
      );
    })();
    logActivity(req.user!.id, req.user!.name, 'admin', 'Added Academic Session', `${code.trim()} – ${name.trim()}`);
    res.status(201).json({ id });
  } catch {
    res.status(400).json({ error: 'Academic session code already exists.' });
  }
});

router.put('/academic-sessions/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, start_date, end_date, is_current, status } = req.body as {
    name?: string; start_date?: string; end_date?: string; is_current?: boolean; status?: string;
  };
  db.transaction(() => {
    if (is_current) db.prepare('UPDATE academic_sessions SET is_current = 0').run();
    db.prepare(`
      UPDATE academic_sessions
      SET name = COALESCE(?, name),
          start_date = COALESCE(?, start_date),
          end_date = COALESCE(?, end_date),
          is_current = COALESCE(?, is_current),
          status = COALESCE(?, status)
      WHERE id = ?
    `).run(name?.trim() || null, start_date ?? null, end_date ?? null, is_current !== undefined ? (is_current ? 1 : 0) : null, status || null, id);
  })();
  res.json({ ok: true });
});

router.post('/students/promote', (req: AuthenticatedRequest, res) => {
  const {
    studentIds,
    targetSemesterId,
    targetSession,
    targetRegulation,
    graduateIfSem8,
    backlogByStudent,
  } = req.body as {
    studentIds?: number[];
    targetSemesterId?: number | null;
    targetSession?: string;
    targetRegulation?: string;
    graduateIfSem8?: boolean;
    backlogByStudent?: Record<string, number[]>;
  };

  if (!Array.isArray(studentIds) || studentIds.length === 0) {
    res.status(400).json({ error: 'Select at least one student to promote.' });
    return;
  }

  const allSemesters = db.prepare('SELECT id, number, name, academic_year_id FROM semesters ORDER BY number ASC').all() as Array<{
    id: number; number: number; name: string; academic_year_id: number | null;
  }>;
  const semById = new Map(allSemesters.map((s) => [s.id, s]));
  const semByNum = new Map(allSemesters.map((s) => [s.number, s]));

  const cleanSession = String(targetSession || '').trim();
  const cleanReg = String(targetRegulation || '').trim();
  const promoted: Array<{ studentId: number; usn: string; name: string; fromSem: number; toSem: number | 'Graduated' }> = [];

  try {
    db.transaction(() => {
      for (const rawId of studentIds) {
        const sid = Number(rawId);
        const stu = db.prepare(`
          SELECT s.*, sem.number as sem_number
          FROM students s
          JOIN semesters sem ON sem.id = s.semester_id
          WHERE s.id = ?
        `).get(sid) as
          | {
              id: number;
              user_id: number | null;
              name: string;
              usn: string;
              department_id: number;
              semester_id: number;
              sem_number: number;
              academic_year_id: number;
              academic_session: string;
              regulation: string;
              section: string;
            }
          | undefined;
        if (!stu) continue;

        const currentSemNum = stu.sem_number;
        const backlogSubjectIds = new Set<number>(
          Array.isArray(backlogByStudent?.[String(sid)]) ? backlogByStudent![String(sid)].map(Number) : []
        );

        // Compute average for completed semester
        const avgRow = db.prepare(`
          SELECT ROUND(AVG(overall_average), 1) as avg_val
          FROM academic_records
          WHERE student_id = ? AND semester_id = ?
        `).get(sid, stu.semester_id) as { avg_val: number | null } | undefined;

        const sgpa = avgRow?.avg_val !== null && avgRow?.avg_val !== undefined ? Number(((avgRow.avg_val / 100) * 10).toFixed(2)) : null;

        // Snapshot completed semester in student_semester_history
        db.prepare(`
          INSERT INTO student_semester_history (
            student_id, department_id, semester_id, academic_year_id, academic_session,
            regulation, section, status, sgpa, overall_average, promoted_by, promoted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Completed', ?, ?, ?, datetime('now'))
          ON CONFLICT(student_id, semester_id, academic_session) DO UPDATE SET
            status = 'Completed',
            sgpa = COALESCE(excluded.sgpa, student_semester_history.sgpa),
            overall_average = COALESCE(excluded.overall_average, student_semester_history.overall_average),
            promoted_by = excluded.promoted_by,
            promoted_at = datetime('now'),
            updated_at = datetime('now')
        `).run(
          sid,
          stu.department_id,
          stu.semester_id,
          stu.academic_year_id,
          stu.academic_session || '2026-27',
          stu.regulation || 'R2022',
          stu.section || 'A',
          sgpa,
          avgRow?.avg_val ?? null,
          req.user!.name
        );

        // Mark completed vs backlog for prior semester enrollments and academic_records
        const priorEnrollments = db.prepare(`
          SELECT id, subject_id, attempt_number
          FROM student_enrollments
          WHERE student_id = ? AND semester_id = ? AND status = 'active'
        `).all(sid, stu.semester_id) as Array<{ id: number; subject_id: number; attempt_number: number }>;

        for (const enr of priorEnrollments) {
          if (backlogSubjectIds.has(enr.subject_id)) {
            db.prepare("UPDATE student_enrollments SET status = 'backlog', enrollment_type = 'Backlog', updated_at = datetime('now') WHERE id = ?").run(enr.id);
            db.prepare("UPDATE academic_records SET record_status = 'Backlog', updated_at = datetime('now') WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?")
              .run(sid, enr.subject_id, stu.semester_id, enr.attempt_number);
            db.prepare("UPDATE assessment_records SET record_status = 'Backlog' WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?")
              .run(sid, enr.subject_id, stu.semester_id, enr.attempt_number);
          } else {
            db.prepare("UPDATE student_enrollments SET status = 'completed', updated_at = datetime('now') WHERE id = ?").run(enr.id);
            db.prepare("UPDATE academic_records SET record_status = 'Completed', updated_at = datetime('now') WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?")
              .run(sid, enr.subject_id, stu.semester_id, enr.attempt_number);
            db.prepare("UPDATE assessment_records SET record_status = 'Completed' WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?")
              .run(sid, enr.subject_id, stu.semester_id, enr.attempt_number);
          }
        }

        if (currentSemNum >= 8 && graduateIfSem8 !== false && !targetSemesterId) {
          db.prepare(`
            UPDATE students
            SET enrollment_status = 'Graduated',
                academic_session = COALESCE(NULLIF(?, ''), academic_session),
                updated_at = datetime('now')
            WHERE id = ?
          `).run(cleanSession, sid);
          promoted.push({ studentId: sid, usn: stu.usn, name: stu.name, fromSem: currentSemNum, toSem: 'Graduated' });
          if (stu.user_id) {
            createNotification({
              recipientUserId: stu.user_id,
              recipientRole: 'student',
              title: 'Graduation & Semester 8 Completed',
              message: `Congratulations! Your Semester 8 records have been archived as Completed and your academic status is now Graduated.`,
              category: 'academic_update',
              actionUrl: 'overview',
            });
          }
          continue;
        }

        const nextSem = targetSemesterId ? semById.get(Number(targetSemesterId)) : semByNum.get(Math.min(8, currentSemNum + 1));
        if (!nextSem) {
          throw new Error(`Target semester not found for student ${stu.usn}.`);
        }

        const nextSession = cleanSession || stu.academic_session || '2026-27';
        const nextReg = cleanReg || stu.regulation || 'R2022';
        const nextYearId = nextSem.academic_year_id || stu.academic_year_id;

        db.prepare(`
          UPDATE students
          SET semester_id = ?, academic_year_id = ?, academic_session = ?, regulation = ?, enrollment_status = 'Active', updated_at = datetime('now')
          WHERE id = ?
        `).run(nextSem.id, nextYearId, nextSession, nextReg, sid);

        syncStudentEnrollments(sid);

        // Preserve any backlog enrollments if admin flagged backlogs
        for (const blSubId of backlogSubjectIds) {
          const maxAtt = (db.prepare('SELECT COALESCE(MAX(attempt_number), 1) as m FROM student_enrollments WHERE student_id = ? AND subject_id = ?').get(sid, blSubId) as { m: number }).m;
          db.prepare(`
            INSERT OR IGNORE INTO student_enrollments (
              student_id, subject_id, semester_id, academic_year_id, department_id, offering_id,
              academic_session, enrollment_type, attempt_number, status
            )
            SELECT ?, s.id, ?, ?, s.department_id, co.id, ?, 'Backlog', ?, 'backlog'
            FROM subjects s
            LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
            WHERE s.id = ?
          `).run(sid, nextSem.id, nextYearId, nextSession, maxAtt + 1, blSubId);
        }

        promoted.push({ studentId: sid, usn: stu.usn, name: stu.name, fromSem: currentSemNum, toSem: nextSem.number });
        if (stu.user_id) {
          createNotification({
            recipientUserId: stu.user_id,
            recipientRole: 'student',
            title: `Promoted to Semester ${nextSem.number}`,
            message: `You have been promoted from Semester ${currentSemNum} to ${nextSem.name} (${nextSession}). Your Semester ${currentSemNum} marks remain preserved in Completed Semesters.`,
            category: 'academic_update',
            actionUrl: 'subjects',
          });
        }
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Promoted Student Cohort',
        `Promoted ${promoted.length} student(s): ${promoted.slice(0, 5).map((p) => `${p.usn} (Sem ${p.fromSem}->${p.toSem})`).join(', ')}`
      );
    })();

    for (const p of promoted) {
      emitAcademicSyncEvent({ studentId: p.studentId, action: 'student_promoted' });
    }

    res.json({
      ok: true,
      promotedCount: promoted.length,
      promoted,
      message: `Successfully promoted ${promoted.length} student(s) and preserved prior semester history.`,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to promote student cohort.' });
  }
});

router.get('/migration-flags', (_req, res) => {
  ensurePhase6Structure(db);
  const flags = db.prepare('SELECT * FROM migration_review_flags ORDER BY resolved ASC, id DESC').all();
  res.json({ flags });
});

router.post('/migration-flags/:id/resolve', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  db.prepare(`
    UPDATE migration_review_flags
    SET resolved = 1, resolved_by = ?, resolved_at = datetime('now')
    WHERE id = ?
  `).run(req.user!.name, id);
  res.json({ ok: true });
});

// E. Learning Resources
router.get('/resources', (req, res) => {
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

  let sql = `
    SELECT lr.*, d.code as department_code, sub.code as subject_code, sub.name as subject_name, t.name as topic_name
    FROM learning_resources lr
    JOIN departments d ON d.id = lr.department_id
    JOIN subjects sub ON sub.id = lr.subject_id
    JOIN topics t ON t.id = lr.topic_id
    WHERE 1=1
  `;
  const params: number[] = [];
  if (departmentId) { sql += ' AND lr.department_id = ?'; params.push(departmentId); }
  if (subjectId) { sql += ' AND lr.subject_id = ?'; params.push(subjectId); }
  sql += ' ORDER BY lr.id DESC';

  res.json({ resources: db.prepare(sql).all(...params) });
});

router.post('/resources', (req: AuthenticatedRequest, res) => {
  const { title, department_id, subject_id, topic_id, resource_type, description, external_url } = req.body as {
    title?: string; department_id?: number; subject_id?: number; topic_id?: number;
    resource_type?: string; description?: string; external_url?: string;
  };

  if (!title?.trim() || !department_id || !subject_id || !topic_id || !resource_type || !external_url?.trim()) {
    res.status(400).json({ error: 'All resource fields including URL are required.' });
    return;
  }
  if (!isValidHttpUrl(external_url.trim())) {
    res.status(400).json({ error: 'External URL must start with http:// or https://.' });
    return;
  }

  const info = db.prepare(`
    INSERT INTO learning_resources (title, department_id, subject_id, topic_id, resource_type, description, external_url, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title.trim(), Number(department_id), Number(subject_id), Number(topic_id), resource_type, (description || '').trim(), external_url.trim(), req.user!.id);

  const resourceId = Number(info.lastInsertRowid);

  // Link to any recommendations missing a resource for this topic
  db.prepare(`UPDATE recommendations SET resource_id = ? WHERE topic_id = ? AND resource_id IS NULL`)
    .run(resourceId, Number(topic_id));

  const subj = db.prepare('SELECT code, name FROM subjects WHERE id = ?').get(Number(subject_id)) as
    | { code: string; name: string }
    | undefined;
  const topicRow = db.prepare('SELECT name FROM topics WHERE id = ?').get(Number(topic_id)) as { name: string } | undefined;

  notifyEnrolledStudentsForSubject(Number(subject_id), {
    title: 'New Learning Resource Added!',
    message: `"${title.trim()}" (${resource_type}) was added for ${subj?.code || 'your course'} · ${topicRow?.name || 'Topic'}.`,
    category: 'resource_added',
    relatedResourceId: resourceId,
    actionUrl: 'recommendations',
  });

  logActivity(req.user!.id, req.user!.name, 'admin', 'Added Learning Resource', `${title.trim()} (${resource_type})`);
  emitAcademicSyncEvent({ subjectId: Number(subject_id), action: 'resource_added' });
  res.status(201).json({ id: resourceId });
});

router.put('/resources/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { title, department_id, subject_id, topic_id, resource_type, description, external_url } = req.body as {
    title?: string; department_id?: number; subject_id?: number; topic_id?: number;
    resource_type?: string; description?: string; external_url?: string;
  };

  if (!title?.trim() || !external_url?.trim() || !isValidHttpUrl(external_url.trim())) {
    res.status(400).json({ error: 'Valid title and http/https URL are required.' });
    return;
  }

  db.prepare(`
    UPDATE learning_resources
    SET title = ?, department_id = ?, subject_id = ?, topic_id = ?, resource_type = ?, description = ?, external_url = ?
    WHERE id = ?
  `).run(title.trim(), Number(department_id), Number(subject_id), Number(topic_id), resource_type, (description || '').trim(), external_url.trim(), id);

  logActivity(req.user!.id, req.user!.name, 'admin', 'Updated Learning Resource', `${title.trim()}`);
  res.json({ message: 'Resource updated.' });
});

router.delete('/resources/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM learning_resources WHERE id = ?').run(id);
  logActivity(req.user!.id, req.user!.name, 'admin', 'Deleted Learning Resource', `Removed resource #${id}`);
  res.json({ message: 'Resource deleted.' });
});

// F. Reports & Analytics (with multi-dimensional Phase 6 filtering)
router.get('/reports', (req, res) => {
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const academicSession = String(req.query.academicSession || '').trim();
  const activeSession = academicSession && academicSession !== 'all' ? academicSession : null;

  let where = 'WHERE 1=1';
  const params: Array<string | number> = [];
  if (departmentId) { where += ' AND COALESCE(ar.department_id, s.department_id) = ?'; params.push(departmentId); }
  if (semesterId) { where += ' AND ar.semester_id = ?'; params.push(semesterId); }
  if (subjectId) { where += ' AND ar.subject_id = ?'; params.push(subjectId); }
  if (academicYearId) { where += ' AND ar.academic_year_id = ?'; params.push(academicYearId); }
  if (offeringId) { where += ' AND ar.offering_id = ?'; params.push(offeringId); }
  if (activeSession) { where += " AND COALESCE(NULLIF(ar.academic_session, ''), '2026-27') = ?"; params.push(activeSession); }

  const cfg = getAnalyticsConfig();

  const departmentPerformance = db.prepare(`
    SELECT d.code as department_code, d.name as department_name,
           COUNT(DISTINCT s.id) as total_students,
           ROUND(COALESCE(AVG(ar.overall_average), 0), 1) as average_marks
    FROM departments d
    LEFT JOIN students s ON s.department_id = d.id
    LEFT JOIN academic_records ar ON ar.student_id = s.id
      ${semesterId ? 'AND ar.semester_id = ?' : ''}
      ${offeringId ? 'AND ar.offering_id = ?' : ''}
      ${activeSession ? "AND COALESCE(NULLIF(ar.academic_session, ''), '2026-27') = ?" : ''}
    ${departmentId ? 'WHERE d.id = ?' : ''}
    GROUP BY d.id
    ORDER BY average_marks DESC
  `).all(
    ...[semesterId, offeringId, activeSession, departmentId].filter((v): v is string | number => v !== null)
  );

  const weakSubjects = db.prepare(`
    SELECT sub.code, sub.name, d.code as department_code, sem.number as semester_number,
           ROUND(AVG(ar.overall_average), 1) as average_marks,
           SUM(CASE WHEN ar.overall_average < ? THEN 1 ELSE 0 END) as struggling_students,
           COUNT(ar.id) as total_enrolled
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = ar.semester_id
    JOIN students s ON s.id = ar.student_id
    ${where}
    GROUP BY sub.id
    ORDER BY average_marks ASC
  `).all(cfg.medium_risk_avg, ...params);

  const assessFilterArgs: Array<string | number> = [cfg.moderate_threshold];
  let assessWhere = "WHERE a.term_phase = 'Current'";
  if (departmentId) { assessWhere += ' AND COALESCE(a.department_id, s.department_id) = ?'; assessFilterArgs.push(departmentId); }
  if (semesterId) { assessWhere += ' AND a.semester_id = ?'; assessFilterArgs.push(semesterId); }
  if (subjectId) { assessWhere += ' AND a.subject_id = ?'; assessFilterArgs.push(subjectId); }
  if (academicYearId) { assessWhere += ' AND a.academic_year_id = ?'; assessFilterArgs.push(academicYearId); }
  if (offeringId) { assessWhere += ' AND a.offering_id = ?'; assessFilterArgs.push(offeringId); }
  if (activeSession) { assessWhere += " AND COALESCE(NULLIF(a.academic_session, ''), '2026-27') = ?"; assessFilterArgs.push(activeSession); }

  const weakTopics = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, d.code as department_code, t.name as topic_name,
           ROUND(AVG(a.average_score), 1) as topic_average,
           SUM(CASE WHEN a.average_score < ? THEN 1 ELSE 0 END) as weak_student_count,
           COUNT(a.id) as total_assessed
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN topics t ON t.id = a.topic_id
    JOIN students s ON s.id = a.student_id
    ${assessWhere}
    GROUP BY t.id
    ORDER BY topic_average ASC
  `).all(...assessFilterArgs);

  const rawIntervention = db.prepare(`
    SELECT s.id, s.name, s.usn, s.email, d.code as department_code, sem.name as semester_name,
           ROUND(AVG(ar.overall_average), 1) as average_marks,
           GROUP_CONCAT(CASE WHEN ar.overall_average < ? THEN sub.code || ' (' || ar.overall_average || '%)' END, ', ') as weak_subjects
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN academic_records ar ON ar.student_id = s.id
    JOIN subjects sub ON sub.id = ar.subject_id
    ${where}
    GROUP BY s.id
    HAVING average_marks < ?
    ORDER BY average_marks ASC
  `).all(cfg.medium_risk_avg, ...params, cfg.medium_risk_avg) as Array<Record<string, unknown>>;

  const interventionStudents = rawIntervention.map((r) => ({
    ...r,
    ...classifyPerformance(Number(r.average_marks)),
  }));

  const studentAgg = db.prepare(`
    SELECT s.id, s.name, s.usn, d.code as department_code, sem.name as semester_name,
           ROUND(AVG(ar.ia1_avg), 1) as ia1,
           ROUND(AVG(ar.ia2_avg), 1) as ia2,
           ROUND(AVG(ar.quiz_avg), 1) as quiz,
           ROUND(AVG(ar.assignment_avg), 1) as assignment,
           ROUND(AVG(ar.topic_test_avg), 1) as topic_test,
           ROUND(AVG(ar.overall_average), 1) as avg_score
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN academic_records ar ON ar.student_id = s.id
    ${where}
    GROUP BY s.id
    ORDER BY s.usn ASC
  `).all(...params) as Array<{
    id: number;
    name: string;
    usn: string;
    department_code: string;
    semester_name: string;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    avg_score: number;
  }>;

  const counts: Record<string, number> = {
    Excellent: 0,
    Good: 0,
    Average: 0,
    'Needs Improvement': 0,
  };

  const repCfg = getAnalyticsConfig();
  const classificationReports = studentAgg.map((row) => {
    const ml = predictLocalMLSafe(
      {
        IA1: row.ia1,
        IA2: row.ia2,
        Quiz: row.quiz,
        Assignment: row.assignment,
        Topic_Test: row.topic_test,
      },
      { assessment_schema_mode: repCfg.assessment_schema_mode }
    );
    if (ml) counts[ml.predicted_category] = (counts[ml.predicted_category] || 0) + 1;
    return {
      ...row,
      predicted_category: ml ? ml.predicted_category : 'Retraining Required',
      confidence_pct: ml ? Number((ml.confidence * 100).toFixed(1)) : 0,
      model_source: ml ? ml.model_source : 'Incompatible Custom Schema',
    };
  });

  const classificationDistribution = Object.entries(counts).map(([name, count]) => ({ name, count }));
  const coAttainment = calculateCOAttainment({
    departmentId: departmentId || undefined,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
    academicSession: activeSession || undefined,
    subjectIds: subjectId ? [subjectId] : undefined,
  });

  const riskReports = computeAllStudentRiskProfiles({
    departmentId: departmentId || undefined,
    semesterId: semesterId || undefined,
    offeringId: offeringId || undefined,
    academicSession: activeSession || undefined,
    subjectIds: subjectId ? [subjectId] : undefined,
  });

  const riskCounts = {
    'Low Risk': riskReports.filter((r) => r.risk_category === 'Low Risk').length,
    'Medium Risk': riskReports.filter((r) => r.risk_category === 'Medium Risk').length,
    'High Risk': riskReports.filter((r) => r.risk_category === 'High Risk').length,
  };
  const riskDistribution = Object.entries(riskCounts).map(([name, count]) => ({ name, count }));

  const resourceUsage = db.prepare(`
    SELECT lr.resource_type, COUNT(DISTINCT lr.id) as resource_count,
           SUM(CASE WHEN lp.status = 'completed' THEN 1 ELSE 0 END) as completions
    FROM learning_resources lr
    LEFT JOIN learning_progress lp ON lp.resource_id = lr.id
    GROUP BY lr.resource_type
  `).all();

  const trendParams: Array<string | number> = [];
  let trendWhere = 'WHERE 1=1';
  if (departmentId) { trendWhere += ' AND COALESCE(a.department_id, s.department_id) = ?'; trendParams.push(departmentId); }
  if (semesterId) { trendWhere += ' AND a.semester_id = ?'; trendParams.push(semesterId); }
  if (subjectId) { trendWhere += ' AND a.subject_id = ?'; trendParams.push(subjectId); }
  if (academicYearId) { trendWhere += ' AND a.academic_year_id = ?'; trendParams.push(academicYearId); }
  if (offeringId) { trendWhere += ' AND a.offering_id = ?'; trendParams.push(offeringId); }
  if (activeSession) { trendWhere += " AND COALESCE(NULLIF(a.academic_session, ''), '2026-27') = ?"; trendParams.push(activeSession); }

  const improvementTrends = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, d.code as department_code,
           ROUND(AVG(CASE WHEN a.term_phase = 'Previous' THEN a.average_score END), 1) as previous_avg,
           ROUND(AVG(CASE WHEN a.term_phase = 'Current' THEN a.average_score END), 1) as current_avg
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN students s ON s.id = a.student_id
    ${trendWhere}
    GROUP BY sub.id
    ORDER BY sub.code ASC
  `).all(...trendParams);

  res.json({
    departmentPerformance,
    classificationDistribution,
    riskDistribution,
    weakSubjects,
    weakTopics,
    coAttainment,
    interventionStudents,
    classificationReports,
    riskReports,
    resourceUsage,
    improvementTrends,
  });
});

// G. Configurable Analytics Weights & ML Model Metadata
router.get('/analytics-config', (_req, res) => {
  res.json({ config: getAnalyticsConfig() });
});

router.put('/analytics-config', (req: AuthenticatedRequest, res) => {
  const b = req.body as Record<string, unknown>;
  const cur = getAnalyticsConfig();

  const missingStrategy =
    b.missing_value_strategy === 'mean_impute' || b.missing_value_strategy === 'zero' || b.missing_value_strategy === 'reject'
      ? b.missing_value_strategy
      : cur.missing_value_strategy;
  const schemaMode =
    b.assessment_schema_mode === 'custom' || b.assessment_schema_mode === 'standard'
      ? b.assessment_schema_mode
      : cur.assessment_schema_mode;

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
    ia1_max: Number(b.ia1_max ?? cur.ia1_max),
    ia2_max: Number(b.ia2_max ?? cur.ia2_max),
    quiz_max: Number(b.quiz_max ?? cur.quiz_max),
    assignment_max: Number(b.assignment_max ?? cur.assignment_max),
    topic_test_max: Number(b.topic_test_max ?? cur.topic_test_max),
    missing_value_strategy: missingStrategy,
    assessment_schema_mode: schemaMode,
  };

  if (
    next.ia1_max <= 0 ||
    next.ia2_max <= 0 ||
    next.quiz_max <= 0 ||
    next.assignment_max <= 0 ||
    next.topic_test_max <= 0
  ) {
    res.status(400).json({ error: 'All maximum mark scales must be greater than 0.' });
    return;
  }

  db.prepare(`
    UPDATE analytics_config
    SET ia1_weight = ?, ia2_weight = ?, quiz_weight = ?, assignment_weight = ?, topic_test_weight = ?,
        strong_threshold = ?, moderate_threshold = ?, high_risk_avg = ?, medium_risk_avg = ?,
        high_variance_std = ?, default_co_threshold = ?,
        ia1_max = ?, ia2_max = ?, quiz_max = ?, assignment_max = ?, topic_test_max = ?,
        missing_value_strategy = ?, assessment_schema_mode = ?
    WHERE id = 1
  `).run(
    next.ia1_weight, next.ia2_weight, next.quiz_weight, next.assignment_weight, next.topic_test_weight,
    next.strong_threshold, next.moderate_threshold, next.high_risk_avg, next.medium_risk_avg,
    next.high_variance_std, next.default_co_threshold,
    next.ia1_max, next.ia2_max, next.quiz_max, next.assignment_max, next.topic_test_max,
    next.missing_value_strategy, next.assessment_schema_mode
  );

  // Recalculate all student academic records & ML predictions cleanly
  const combos = db.prepare('SELECT DISTINCT student_id, subject_id, semester_id, academic_year_id FROM academic_records')
    .all() as Array<{ student_id: number; subject_id: number; semester_id: number; academic_year_id: number }>;
  const tx = db.transaction(() => {
    for (const c of combos) {
      recalculateAcademicRecord(c.student_id, c.subject_id, c.semester_id, c.academic_year_id);
    }
    logActivity(req.user!.id, req.user!.name, 'admin', 'Updated Analytics & ML Configuration', 'Recalculated weights, mark scales, classification, and risk thresholds.');
  });
  tx();
  emitGlobalAcademicRefresh('analytics_recalculated');

  res.json({ config: getAnalyticsConfig(), recalculated: combos.length });
});

router.get('/ml-model', (_req, res) => {
  const model = getTrainedModel();
  const cfg = getAnalyticsConfig();
  res.json({
    model: {
      model_type: model.model_type,
      version: model.version,
      features: model.features,
      classes: model.classes,
      train_samples: model.train_samples,
      test_samples: model.test_samples,
      test_accuracy: model.test_accuracy,
      feature_importances: model.feature_importances,
      confusion_matrix: model.confusion_matrix,
      trained_at: model.trained_at,
      fastapi_configured: Boolean(process.env.FASTAPI_ML_URL?.trim()),
      retraining_required: cfg.assessment_schema_mode === 'custom',
      compatibility_status:
        cfg.assessment_schema_mode === 'custom'
          ? 'Retraining Required: Custom assessment schema differs from trained 5-feature pipeline.'
          : 'Compatible: Trained 5-feature preprocessing pipeline matches active database.',
    },
  });
});

router.post('/ml-model/retrain', (req: AuthenticatedRequest, res) => {
  const model = trainAndSaveModel();
  const combos = db.prepare('SELECT DISTINCT student_id, subject_id, semester_id, academic_year_id FROM academic_records')
    .all() as Array<{ student_id: number; subject_id: number; semester_id: number; academic_year_id: number }>;
  const tx = db.transaction(() => {
    for (const c of combos) {
      recalculateAcademicRecord(c.student_id, c.subject_id, c.semester_id, c.academic_year_id);
    }
    logActivity(req.user!.id, req.user!.name, 'admin', 'Retrained ML Classifier', `Accuracy: ${model.test_accuracy}% across ${model.test_samples} held-out samples.`);
  });
  tx();
  emitGlobalAcademicRefresh('ml_model_retrained');
  res.json({ model });
});

// H. Account Requests, Approval Workflow & Account Lifecycle (Suspend / Reactivate / Admin Creation)
router.get('/account-requests', (req, res) => {
  const role = String(req.query.role || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim().toUpperCase();

  let sql = `
    SELECT ar.*,
           d.code as department_code, d.name as department_name,
           sem.name as semester_name, sem.number as semester_number,
           ay.label as academic_year_label,
           u.account_status as live_user_status,
           ls.usn as linked_student_usn, ls.name as linked_student_name,
           lf.employee_id as linked_faculty_emp_id, lf.name as linked_faculty_name,
           rev.name as reviewed_by_name
    FROM account_requests ar
    JOIN departments d ON d.id = ar.department_id
    LEFT JOIN semesters sem ON sem.id = ar.semester_id
    LEFT JOIN academic_years ay ON ay.id = ar.academic_year_id
    LEFT JOIN users u ON u.id = ar.user_id
    LEFT JOIN students ls ON ls.id = ar.linked_student_id
    LEFT JOIN faculty lf ON lf.id = ar.linked_faculty_id
    LEFT JOIN users rev ON rev.id = ar.reviewed_by
    WHERE 1=1
  `;
  const params: Array<string> = [];
  if (role === 'student' || role === 'faculty') {
    sql += ' AND ar.request_role = ?';
    params.push(role);
  }
  if (status && status !== 'ALL') {
    sql += ' AND ar.status = ?';
    params.push(status);
  }
  sql += ` ORDER BY CASE ar.status WHEN 'PENDING' THEN 0 WHEN 'SUSPENDED' THEN 1 WHEN 'APPROVED' THEN 2 ELSE 3 END, ar.id DESC`;

  const requests = db.prepare(sql).all(...params);
  const pendingStudents = (
    db.prepare("SELECT COUNT(*) as c FROM account_requests WHERE request_role = 'student' AND status = 'PENDING'").get() as { c: number }
  ).c;
  const pendingFaculty = (
    db.prepare("SELECT COUNT(*) as c FROM account_requests WHERE request_role = 'faculty' AND status = 'PENDING'").get() as { c: number }
  ).c;

  res.json({
    requests,
    counts: {
      pendingStudents,
      pendingFaculty,
      totalPending: pendingStudents + pendingFaculty,
    },
  });
});

router.post('/account-requests/:id/approve', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const reqRow = db.prepare('SELECT * FROM account_requests WHERE id = ?').get(requestId) as {
    id: number;
    user_id: number | null;
    request_role: 'student' | 'faculty';
    full_name: string;
    identifier: string;
    email: string;
    department_id: number;
    semester_id: number | null;
    section: string;
    academic_year_id: number | null;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
    designation: string;
    linked_student_id: number | null;
    linked_faculty_id: number | null;
    status: string;
  } | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Account request not found.' });
    return;
  }
  if (reqRow.status === 'APPROVED') {
    res.status(400).json({ error: 'This request is already approved.' });
    return;
  }

  try {
    const result = db.transaction(() => {
      if (reqRow.user_id) {
        db.prepare(`
          UPDATE users
          SET account_status = 'APPROVED', rejection_reason = '', approved_at = datetime('now'), updated_at = datetime('now')
          WHERE id = ?
        `).run(reqRow.user_id);
      }

      let linkedStudentId = reqRow.linked_student_id;
      let linkedFacultyId = reqRow.linked_faculty_id;

      if (reqRow.request_role === 'student') {
        if (!linkedStudentId) {
          const matchByUsn = db
            .prepare('SELECT id, user_id FROM students WHERE upper(usn) = ?')
            .get(reqRow.identifier.toUpperCase()) as { id: number; user_id: number | null } | undefined;
          if (matchByUsn) {
            if (matchByUsn.user_id && matchByUsn.user_id !== reqRow.user_id) {
              throw new Error(`USN ${reqRow.identifier} is already linked to another active user.`);
            }
            linkedStudentId = matchByUsn.id;
          }
        }

        if (linkedStudentId) {
          db.prepare(`
            UPDATE students
            SET user_id = ?, email = ?, account_status = 'APPROVED', updated_at = datetime('now')
            WHERE id = ?
          `).run(reqRow.user_id, reqRow.email, linkedStudentId);
        } else {
          const fallbackSemRow = reqRow.semester_id
            ? (db.prepare('SELECT id, number, academic_year_id FROM semesters WHERE id = ?').get(reqRow.semester_id) as { id: number; number: number; academic_year_id: number | null } | undefined)
            : (db.prepare('SELECT id, number, academic_year_id FROM semesters ORDER BY number ASC LIMIT 1').get() as { id: number; number: number; academic_year_id: number | null });
          const fallbackSem = fallbackSemRow?.id || 1;
          const fallbackAy = reqRow.academic_year_id || fallbackSemRow?.academic_year_id || (db.prepare('SELECT id FROM academic_years ORDER BY is_current DESC, id DESC LIMIT 1').get() as { id: number }).id;
          const resolvedBatch = (reqRow.admission_batch || '').trim() || deriveBatchFromSemesterNumber(fallbackSemRow?.number || 5);
          const resolvedReg = (reqRow.regulation || '').trim() || (Number(resolvedBatch.slice(0, 4)) >= 2024 ? 'R2024' : 'R2022');
          const resolvedSess = (reqRow.academic_session || '').trim() || '2026-27';

          linkedStudentId = Number(
            db.prepare(`
              INSERT INTO students (
                user_id, name, usn, email, department_id, semester_id, section, academic_year_id,
                admission_batch, regulation, academic_session, enrollment_status, account_status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', 'APPROVED')
            `).run(
              reqRow.user_id,
              reqRow.full_name,
              reqRow.identifier.toUpperCase(),
              reqRow.email.toLowerCase(),
              reqRow.department_id,
              fallbackSem,
              reqRow.section || 'A',
              fallbackAy,
              resolvedBatch,
              resolvedReg,
              resolvedSess
            ).lastInsertRowid
          );
        }

        syncStudentEnrollments(linkedStudentId);

        if (reqRow.user_id) {
          createNotification({
            recipientUserId: reqRow.user_id,
            recipientRole: 'student',
            title: 'Account Approved',
            message: `Welcome to LearnPredict, ${reqRow.full_name}! Your student account (${reqRow.identifier}) has been approved.`,
            category: 'account_status',
            actionUrl: 'overview',
          });
        }

        const matchedSubjects = db
          .prepare('SELECT id FROM subjects WHERE department_id = ? AND semester_id = ?')
          .all(reqRow.department_id, reqRow.semester_id || 0) as Array<{ id: number }>;
        for (const sub of matchedSubjects) {
          notifySubjectAssignedFaculty(sub.id, {
            title: 'New Approved Student in Course',
            message: `${reqRow.full_name} (${reqRow.identifier}) was approved and enrolled in your cohort.`,
            category: 'student_enrollment',
            actionUrl: 'students',
          });
        }
      } else {
        if (!linkedFacultyId) {
          const matchByEmp = db
            .prepare('SELECT id, user_id FROM faculty WHERE upper(employee_id) = ?')
            .get(reqRow.identifier.toUpperCase()) as { id: number; user_id: number | null } | undefined;
          if (matchByEmp) {
            if (matchByEmp.user_id && matchByEmp.user_id !== reqRow.user_id) {
              throw new Error(`Faculty ID ${reqRow.identifier} is already linked to another active user.`);
            }
            linkedFacultyId = matchByEmp.id;
          }
        }

        if (linkedFacultyId) {
          db.prepare(`
            UPDATE faculty
            SET user_id = ?,
                email = ?,
                designation = COALESCE(NULLIF(?, ''), designation),
                account_status = 'APPROVED',
                updated_at = datetime('now')
            WHERE id = ?
          `).run(reqRow.user_id, reqRow.email, (reqRow.designation || '').trim(), linkedFacultyId);
        } else {
          linkedFacultyId = Number(
            db.prepare(`
              INSERT INTO faculty (
                user_id, name, employee_id, email, department_id, designation, account_status
              ) VALUES (?, ?, ?, ?, ?, ?, 'APPROVED')
            `).run(
              reqRow.user_id,
              reqRow.full_name,
              reqRow.identifier.toUpperCase(),
              reqRow.email.toLowerCase(),
              reqRow.department_id,
              reqRow.designation || 'Assistant Professor'
            ).lastInsertRowid
          );
        }

        if (reqRow.user_id) {
          createNotification({
            recipientUserId: reqRow.user_id,
            recipientRole: 'faculty',
            title: 'Faculty Account Approved',
            message: `Welcome, ${reqRow.full_name}! Your faculty account (${reqRow.identifier}) has been approved by the administrator.`,
            category: 'account_status',
            actionUrl: 'overview',
          });
        }
      }

      db.prepare(`
        UPDATE account_requests
        SET status = 'APPROVED',
            linked_student_id = COALESCE(?, linked_student_id),
            linked_faculty_id = COALESCE(?, linked_faculty_id),
            rejection_reason = '',
            reviewed_by = ?,
            approved_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(linkedStudentId, linkedFacultyId, req.user!.id, requestId);

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        `Approved ${reqRow.request_role === 'student' ? 'Student' : 'Faculty'} Account`,
        `Approved ${reqRow.full_name} (${reqRow.identifier}).`
      );

      return { linkedStudentId, linkedFacultyId };
    })();

    emitAcademicSyncEvent({
      studentId: result.linkedStudentId ?? undefined,
      studentUserId: reqRow.user_id,
      action: 'account_approved',
    });

    res.json({ ok: true, ...result, message: `${reqRow.full_name} approved and activated.` });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to approve account request.' });
  }
});

router.post('/account-requests/:id/reject', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const { reason } = req.body as { reason?: string };
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    res.status(400).json({ error: 'Please provide a clear rejection reason.' });
    return;
  }

  const reqRow = db.prepare('SELECT * FROM account_requests WHERE id = ?').get(requestId) as {
    id: number;
    user_id: number | null;
    request_role: 'student' | 'faculty';
    full_name: string;
    identifier: string;
    status: string;
  } | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Account request not found.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE account_requests
      SET status = 'REJECTED', rejection_reason = ?, reviewed_by = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(cleanReason, req.user!.id, requestId);

    if (reqRow.user_id) {
      db.prepare(`
        UPDATE users
        SET account_status = 'REJECTED', rejection_reason = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(cleanReason, reqRow.user_id);

      db.prepare("UPDATE students SET account_status = 'REJECTED', updated_at = datetime('now') WHERE user_id = ?").run(reqRow.user_id);
      db.prepare("UPDATE faculty SET account_status = 'REJECTED', updated_at = datetime('now') WHERE user_id = ?").run(reqRow.user_id);
    }

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      `Rejected ${reqRow.request_role === 'student' ? 'Student' : 'Faculty'} Account`,
      `Rejected ${reqRow.full_name} (${reqRow.identifier}): ${cleanReason}`
    );
  });

  tx();
  res.json({ ok: true, message: `${reqRow.full_name}'s registration request was rejected.` });
});

router.get('/accounts/:userId/details', (req, res) => {
  const targetUserId = Number(req.params.userId);
  const user = db
    .prepare(`
      SELECT id, name, email, role,
             COALESCE(account_status, 'APPROVED') as account_status,
             COALESCE(is_activated, 1) as is_activated,
             COALESCE(must_change_password, 0) as must_change_password,
             temp_password_expires_at,
             activated_at, approved_at, created_at
      FROM users
      WHERE id = ?
    `)
    .get(targetUserId) as
    | {
        id: number;
        name: string;
        email: string;
        role: 'admin' | 'faculty' | 'student';
        account_status: string;
        is_activated: number;
        must_change_password: number;
        temp_password_expires_at: string | null;
        activated_at: string | null;
        approved_at: string | null;
        created_at: string;
      }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }

  let profile: Record<string, unknown> | null = null;
  if (user.role === 'student') {
    profile = (db
      .prepare(`
        SELECT s.usn as identifier, s.section, d.code as department_code, d.name as department_name,
               sem.name as semester_name, ay.label as academic_year
        FROM students s
        JOIN departments d ON d.id = s.department_id
        JOIN semesters sem ON sem.id = s.semester_id
        JOIN academic_years ay ON ay.id = s.academic_year_id
        WHERE s.user_id = ?
      `)
      .get(targetUserId) as Record<string, unknown> | undefined) || null;
  } else if (user.role === 'faculty') {
    profile = (db
      .prepare(`
        SELECT f.employee_id as identifier, f.designation, d.code as department_code, d.name as department_name
        FROM faculty f
        JOIN departments d ON d.id = f.department_id
        WHERE f.user_id = ?
      `)
      .get(targetUserId) as Record<string, unknown> | undefined) || null;
  }

  const emailLogs = db
    .prepare(`
      SELECT id, email_type, subject, status, error_message, created_at
      FROM email_delivery_logs
      WHERE recipient_user_id = ? OR lower(recipient_email) = lower(?)
      ORDER BY id DESC
      LIMIT 10
    `)
    .all(targetUserId, user.email);

  const activities = db
    .prepare(`
      SELECT id, action, details, created_at
      FROM activity_logs
      WHERE user_id = ?
      ORDER BY id DESC
      LIMIT 8
    `)
    .all(targetUserId);

  res.json({
    account: {
      ...user,
      is_activated: Boolean(user.is_activated),
      must_change_password: Boolean(user.must_change_password),
      profile,
    },
    emailLogs,
    activities,
  });
});

router.post('/accounts/:userId/resend-activation', async (req: AuthenticatedRequest, res) => {
  const targetUserId = Number(req.params.userId);
  const { mode } = (req.body || {}) as { mode?: 'activation_link' | 'temporary_password' };
  const resolvedMode: 'activation_link' | 'temporary_password' =
    mode === 'temporary_password' ? 'temporary_password' : 'activation_link';

  const target = db
    .prepare(`
      SELECT id, name, email, role,
             COALESCE(account_status, 'APPROVED') as account_status,
             COALESCE(is_activated, 1) as is_activated,
             COALESCE(must_change_password, 0) as must_change_password
      FROM users
      WHERE id = ?
    `)
    .get(targetUserId) as
    | {
        id: number;
        name: string;
        email: string;
        role: 'admin' | 'faculty' | 'student';
        account_status: string;
        is_activated: number;
        must_change_password: number;
      }
    | undefined;

  if (!target) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }
  if (target.account_status !== 'APPROVED') {
    res.status(400).json({ error: 'Cannot send activation email to a suspended, pending, or rejected account.' });
    return;
  }
  if (resolvedMode === 'activation_link' && target.is_activated === 1 && target.must_change_password === 0) {
    res.status(400).json({
      error: 'This account is already activated. The user can sign in or use Forgot Password to reset their password.',
    });
    return;
  }

  let departmentName: string | undefined;
  if (target.role === 'student') {
    const row = db
      .prepare('SELECT d.name FROM students s JOIN departments d ON d.id = s.department_id WHERE s.user_id = ?')
      .get(target.id) as { name: string } | undefined;
    departmentName = row?.name;
  } else if (target.role === 'faculty') {
    const row = db
      .prepare('SELECT d.name FROM faculty f JOIN departments d ON d.id = f.department_id WHERE f.user_id = ?')
      .get(target.id) as { name: string } | undefined;
    departmentName = row?.name;
  }

  const baseUrl = resolveAppBaseUrl(req);
  const tempExpiryHours = getTempPasswordExpiryHours();

  if (resolvedMode === 'temporary_password') {
    const tempPassword = generateStrongTempPassword();
    const tempExpiresAt = new Date(Date.now() + tempExpiryHours * 3600_000).toISOString();
    db.prepare(`
      UPDATE users
      SET password_hash = ?,
          is_activated = 0,
          must_change_password = 1,
          temp_password_expires_at = ?,
          token_version = COALESCE(token_version, 1) + 1,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(hashPassword(tempPassword), tempExpiresAt, target.id);

    const emailDelivery = await sendTemporaryPasswordEmail({
      userId: target.id,
      name: target.name,
      email: target.email,
      role: target.role,
      departmentName,
      temporaryPassword: tempPassword,
      loginUrl: baseUrl,
      expiryHours: tempExpiryHours,
    });

    logActivity(req.user!.id, req.user!.name, 'admin', 'Issued Temporary Password', `Issued one-time temporary password for ${target.name} (${target.email}).`);

    res.json({
      ok: true,
      activationMode: 'temporary_password',
      temporaryPassword: tempPassword,
      tempPasswordExpiresAt: tempExpiresAt,
      emailDelivery,
      message: emailDelivery.sent
        ? `Temporary password emailed to ${target.email}.`
        : `One-time temporary password generated, but email could not be sent (${emailDelivery.error}). Share the temporary password securely.`,
    });
    return;
  }

  // Ensure account is in activation-ready state if regenerating activation link for an unactivated user
  const rawToken = issueSingleUseToken(target.id, 'activation', 24 * 60);
  const activationUrl = `${baseUrl}/?action=activate&token=${encodeURIComponent(rawToken)}`;
  const emailDelivery = await sendAccountCreatedActivationEmail({
    userId: target.id,
    name: target.name,
    email: target.email,
    role: target.role,
    departmentName,
    activationUrl,
    expiryHours: 24,
  });

  logActivity(req.user!.id, req.user!.name, 'admin', 'Resent Activation Email', `Activation email triggered for ${target.name} (${target.email}): ${emailDelivery.status}.`);

  if (!emailDelivery.sent) {
    res.status(emailDelivery.status === 'NOT_CONFIGURED' ? 503 : 502).json({
      error: `Failed to send activation email: ${emailDelivery.error || 'SMTP error.'}`,
      emailDelivery,
      fallbackActivationUrl: activationUrl,
    });
    return;
  }

  res.json({
    ok: true,
    activationMode: 'activation_link',
    emailDelivery,
    message: `Activation email sent to ${target.email}.`,
  });
});

function suspendAccountHandler(req: AuthenticatedRequest, res: import('express').Response) {
  const targetUserId = Number(req.params.userId);
  if (targetUserId === req.user!.id) {
    res.status(400).json({ error: 'You cannot suspend your own active admin account.' });
    return;
  }

  const target = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(targetUserId) as
    | { id: number; name: string; email: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE users SET account_status = 'SUSPENDED', token_version = COALESCE(token_version, 1) + 1, updated_at = datetime('now') WHERE id = ?"
    ).run(targetUserId);
    db.prepare("UPDATE students SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);
    db.prepare("UPDATE faculty SET account_status = 'SUSPENDED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);
    db.prepare("UPDATE account_requests SET status = 'SUSPENDED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);
    logActivity(req.user!.id, req.user!.name, 'admin', 'Suspended Account', `Suspended ${target.name} (${target.role}).`);
  });

  tx();
  res.json({ ok: true, message: `${target.name}'s account has been deactivated/suspended.` });
}

function reactivateAccountHandler(req: AuthenticatedRequest, res: import('express').Response) {
  const targetUserId = Number(req.params.userId);
  const target = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(targetUserId) as
    | { id: number; name: string; email: string; role: 'admin' | 'faculty' | 'student' }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User account not found.' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE users
      SET account_status = 'APPROVED', rejection_reason = '', approved_at = COALESCE(approved_at, datetime('now')), updated_at = datetime('now')
      WHERE id = ?
    `).run(targetUserId);
    db.prepare("UPDATE students SET account_status = 'APPROVED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);
    db.prepare("UPDATE faculty SET account_status = 'APPROVED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);
    db.prepare("UPDATE account_requests SET status = 'APPROVED', updated_at = datetime('now') WHERE user_id = ?").run(targetUserId);

    createNotification({
      recipientUserId: targetUserId,
      recipientRole: target.role,
      title: 'Account Reactivated',
      message: 'Your LearnPredict account has been reactivated by an administrator.',
      category: 'account_status',
      actionUrl: 'overview',
    });

    logActivity(req.user!.id, req.user!.name, 'admin', 'Reactivated Account', `Reactivated ${target.name} (${target.role}).`);
  });

  tx();
  res.json({ ok: true, message: `${target.name}'s account has been reactivated.` });
}

router.post('/accounts/:userId/suspend', suspendAccountHandler);
router.post('/accounts/:userId/deactivate', suspendAccountHandler);
router.post('/accounts/:userId/reactivate', reactivateAccountHandler);
router.post('/accounts/:userId/activate', reactivateAccountHandler);

router.get('/admins', (_req, res) => {
  const admins = db
    .prepare(`
      SELECT id, name, email,
             COALESCE(account_status, 'APPROVED') as account_status,
             COALESCE(is_activated, 1) as is_activated,
             COALESCE(must_change_password, 0) as must_change_password,
             created_at
      FROM users
      WHERE role = 'admin'
      ORDER BY id ASC
    `)
    .all();
  res.json({ admins });
});

router.post('/admins', async (req: AuthenticatedRequest, res) => {
  const { name, email, provisioningMode } = req.body as {
    name?: string;
    email?: string;
    provisioningMode?: 'activation_link' | 'temporary_password';
  };
  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();

  if (!cleanName || !cleanEmail) {
    res.status(400).json({ error: 'Name and email are required.' });
    return;
  }
  if (!EMAIL_RE.test(cleanEmail)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const exists = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (exists) {
    res.status(400).json({ error: 'Email is already registered in the system.' });
    return;
  }

  const mode: 'activation_link' | 'temporary_password' =
    provisioningMode === 'temporary_password' ? 'temporary_password' : 'activation_link';
  const tempExpiryHours = getTempPasswordExpiryHours();

  let tempPassword: string | undefined;
  let tempExpiresAt: string | null = null;
  let passwordHash: string;
  let mustChangePassword = 0;

  if (mode === 'temporary_password') {
    tempPassword = generateStrongTempPassword();
    tempExpiresAt = new Date(Date.now() + tempExpiryHours * 3600_000).toISOString();
    passwordHash = hashPassword(tempPassword);
    mustChangePassword = 1;
  } else {
    passwordHash = hashPassword(generateRawToken());
  }

  const uid = Number(
    db
      .prepare(`
        INSERT INTO users (
          email, password_hash, role, name, account_status,
          is_activated, must_change_password, temp_password_expires_at, approved_at, updated_at
        ) VALUES (?, ?, 'admin', ?, 'APPROVED', 0, ?, ?, datetime('now'), datetime('now'))
      `)
      .run(cleanEmail, passwordHash, cleanName, mustChangePassword, tempExpiresAt).lastInsertRowid
  );

  const baseUrl = resolveAppBaseUrl(req);
  const activationUrl =
    mode === 'activation_link'
      ? `${baseUrl}/?action=activate&token=${encodeURIComponent(issueSingleUseToken(uid, 'activation', 24 * 60))}`
      : undefined;
  const emailDelivery =
    mode === 'temporary_password'
      ? await sendTemporaryPasswordEmail({
          userId: uid,
          name: cleanName,
          email: cleanEmail,
          role: 'admin',
          temporaryPassword: tempPassword!,
          loginUrl: baseUrl,
          expiryHours: tempExpiryHours,
        })
      : await sendAccountCreatedActivationEmail({
          userId: uid,
          name: cleanName,
          email: cleanEmail,
          role: 'admin',
          activationUrl: activationUrl!,
          expiryHours: 24,
        });

  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    'Created Admin Account',
    `Provisioned administrator ${cleanName} (${cleanEmail}).`
  );

  res.status(201).json({
    id: uid,
    activationMode: mode,
    emailDelivery,
    ...(!emailDelivery.sent && activationUrl ? { fallbackActivationUrl: activationUrl } : {}),
    ...(tempPassword ? { temporaryPassword: tempPassword, tempPasswordExpiresAt: tempExpiresAt } : {}),
    message:
      mode === 'temporary_password'
        ? emailDelivery.sent
          ? `Admin account created and temporary password emailed to ${cleanEmail}.`
          : `Admin account created with one-time temporary password (email not sent: ${emailDelivery.error}).`
        : emailDelivery.sent
          ? `Admin account created and activation link emailed to ${cleanEmail}.`
          : `Admin account created, but email could not be sent (${emailDelivery.error}).`,
  });
});

router.get('/email-settings', (_req, res) => {
  const settings = getAdminEmailSettingsView();
  const logs = db
    .prepare(`
      SELECT id, recipient_user_id, recipient_email, email_type, subject, status, error_message, created_at
      FROM email_delivery_logs
      ORDER BY id DESC
      LIMIT 25
    `)
    .all();

  const summary = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END) as sentCount,
        SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failedCount,
        SUM(CASE WHEN status = 'NOT_CONFIGURED' THEN 1 ELSE 0 END) as unconfiguredCount
      FROM email_delivery_logs
    `)
    .get() as { sentCount: number | null; failedCount: number | null; unconfiguredCount: number | null };

  const pendingAccountsCount = (
    db
      .prepare(`
        SELECT COUNT(*) as c
        FROM users
        WHERE COALESCE(account_status, 'APPROVED') = 'APPROVED'
          AND COALESCE(is_activated, 1) = 0
          AND COALESCE(must_change_password, 0) = 0
      `)
      .get() as { c: number }
  ).c;

  const envStatus = {
    SMTP_HOST: Boolean((process.env.SMTP_HOST || '').trim()),
    SMTP_PORT: Boolean((process.env.SMTP_PORT || '').trim()),
    SMTP_USERNAME: Boolean((process.env.SMTP_USERNAME || process.env.SMTP_USER || '').trim()),
    SMTP_PASSWORD: Boolean((process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '').trim()),
    SMTP_FROM_EMAIL: Boolean((process.env.SMTP_FROM_EMAIL || process.env.SMTP_FROM || '').trim()),
    SMTP_FROM_NAME: Boolean((process.env.SMTP_FROM_NAME || '').trim()),
  };

  res.json({
    settings,
    envStatus,
    logs,
    summary: {
      sentCount: Number(summary?.sentCount || 0),
      failedCount: Number(summary?.failedCount || 0),
      unconfiguredCount: Number(summary?.unconfiguredCount || 0),
      pendingAccountsCount,
    },
  });
});

router.put('/email-settings', (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as {
    providerPreset?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    smtpFromEmail?: string;
    smtpFromName?: string;
    smtpFrom?: string;
    appBaseUrl?: string;
    tempPasswordExpiryHours?: number;
  };

  const smtpHost = String(body.smtpHost || '').trim();
  const smtpPort = Number(body.smtpPort || 587);
  const smtpSecure = Boolean(body.smtpSecure);
  const smtpUser = String(body.smtpUser || '').trim();
  const smtpPass = typeof body.smtpPass === 'string' ? body.smtpPass : undefined;
  const smtpFromEmail = String(body.smtpFromEmail || '').trim();
  const smtpFromName = String(body.smtpFromName || 'LearnPredict').trim() || 'LearnPredict';
  const smtpFrom = String(body.smtpFrom || '').trim();
  const appBaseUrl = String(body.appBaseUrl || '').trim();
  const expiryRaw = Number(body.tempPasswordExpiryHours ?? 24);

  if (!smtpHost) {
    res.status(400).json({ error: 'SMTP Host is required (e.g. smtp.gmail.com).' });
    return;
  }
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    res.status(400).json({ error: 'SMTP Port must be an integer between 1 and 65535.' });
    return;
  }
  if (smtpFromEmail && !EMAIL_RE.test(smtpFromEmail)) {
    res.status(400).json({ error: 'From Email must be a valid email address.' });
    return;
  }

  const isLocalRelay = ['127.0.0.1', 'localhost', '::1'].includes(smtpHost.toLowerCase());
  const currentEffective = resolveEffectiveEmailConfig();
  const hasPasswordAvailable = Boolean((smtpPass && smtpPass.trim()) || currentEffective.pass);
  if (!isLocalRelay) {
    if (!smtpUser) {
      res.status(400).json({ error: `SMTP Username is required for ${smtpHost}.` });
      return;
    }
    if (!hasPasswordAvailable) {
      res.status(400).json({
        error: `SMTP Password / App Password is required for ${smtpHost} (for Gmail, enter your 16-character Google App Password).`,
      });
      return;
    }
  }

  if (appBaseUrl && !isValidHttpUrl(appBaseUrl)) {
    res.status(400).json({ error: 'Public App URL must start with http:// or https://.' });
    return;
  }
  if (!Number.isFinite(expiryRaw) || expiryRaw < 1 || expiryRaw > 168) {
    res.status(400).json({ error: 'Temporary password expiry must be between 1 and 168 hours.' });
    return;
  }

  const saved = saveAdminEmailSettings({
    providerPreset: String(body.providerPreset || 'gmail'),
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    smtpFromEmail,
    smtpFromName,
    smtpFrom: smtpFrom || (smtpFromEmail ? `${smtpFromName} <${smtpFromEmail}>` : smtpUser ? `${smtpFromName} <${smtpUser}>` : 'LearnPredict <no-reply@learnpredict.edu>'),
    appBaseUrl,
    tempPasswordExpiryHours: Math.round(expiryRaw),
    updatedBy: req.user!.name,
  });

  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    'Updated Email Settings',
    `Configured SMTP host ${saved.smtpHost}:${saved.smtpPort} (${saved.providerPreset}).`
  );

  res.json({
    ok: true,
    settings: saved,
    message: 'SMTP settings saved securely. Run "Verify Connection" or "Send Test Email" to confirm delivery.',
  });
});

router.post('/email-settings/verify', async (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as {
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    smtpFromEmail?: string;
    smtpFromName?: string;
    smtpFrom?: string;
  };

  const hasDraft = Boolean(body.smtpHost && String(body.smtpHost).trim());
  const verification = await verifyEmailConnection(
    hasDraft
      ? {
          smtpHost: String(body.smtpHost).trim(),
          smtpPort: Number(body.smtpPort || 587),
          smtpSecure: Boolean(body.smtpSecure),
          smtpUser: String(body.smtpUser || '').trim(),
          smtpPass: typeof body.smtpPass === 'string' ? body.smtpPass : undefined,
          smtpFromEmail: String(body.smtpFromEmail || '').trim(),
          smtpFromName: String(body.smtpFromName || '').trim(),
          smtpFrom: String(body.smtpFrom || '').trim(),
        }
      : undefined
  );

  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    'Verified SMTP Connection',
    `SMTP verify result: ${verification.status}${verification.error ? ` (${verification.error})` : ''}`
  );

  if (!verification.ok) {
    res.status(verification.status === 'NOT_CONFIGURED' ? 400 : 502).json({
      ok: false,
      status: verification.status,
      error: verification.error || verification.message,
    });
    return;
  }

  res.json({
    ok: true,
    status: verification.status,
    message: verification.message,
  });
});

router.post('/email-settings/test', async (req: AuthenticatedRequest, res) => {
  const body = (req.body || {}) as {
    testRecipientEmail?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    smtpFromEmail?: string;
    smtpFromName?: string;
    smtpFrom?: string;
  };

  const targetEmail = String(body.testRecipientEmail || req.user!.email || '').trim().toLowerCase();
  if (!targetEmail || !EMAIL_RE.test(targetEmail)) {
    res.status(400).json({ error: 'Please enter a valid recipient email address for the test.' });
    return;
  }

  const hasDraft = Boolean(body.smtpHost && String(body.smtpHost).trim());
  const result = await testEmailConnectionAndSend({
    recipientUserId: req.user!.id,
    recipientEmail: targetEmail,
    adminName: req.user!.name,
    ...(hasDraft
      ? {
          draftConfig: {
            smtpHost: String(body.smtpHost).trim(),
            smtpPort: Number(body.smtpPort || 587),
            smtpSecure: Boolean(body.smtpSecure),
            smtpUser: String(body.smtpUser || '').trim(),
            smtpPass: typeof body.smtpPass === 'string' ? body.smtpPass : undefined,
            smtpFromEmail: String(body.smtpFromEmail || '').trim(),
            smtpFromName: String(body.smtpFromName || '').trim(),
            smtpFrom: String(body.smtpFrom || '').trim(),
          },
        }
      : {}),
  });

  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    'Tested SMTP Delivery',
    `Test email to ${targetEmail}: ${result.status}${result.error ? ` (${result.error})` : ''}`
  );

  if (!result.sent) {
    res.status(result.status === 'NOT_CONFIGURED' ? 400 : 502).json({
      ok: false,
      result,
      error: result.error || 'SMTP verification failed.',
    });
    return;
  }

  res.json({
    ok: true,
    result,
    message: `Test email sent successfully to ${targetEmail}.`,
  });
});

router.delete('/email-settings', (req: AuthenticatedRequest, res) => {
  const next = clearAdminEmailSettings();
  logActivity(req.user!.id, req.user!.name, 'admin', 'Cleared Email Settings', 'Removed database-stored SMTP settings.');
  res.json({
    ok: true,
    settings: next,
    message: 'Database SMTP settings cleared.',
  });
});

router.post('/email-settings/retry-pending', async (req: AuthenticatedRequest, res) => {
  if (!isEmailConfigured()) {
    res.status(400).json({ error: 'Configure and save SMTP settings before retrying pending activation emails.' });
    return;
  }

  const pendingUsers = db
    .prepare(`
      SELECT id, name, email, role
      FROM users
      WHERE COALESCE(account_status, 'APPROVED') = 'APPROVED'
        AND COALESCE(is_activated, 1) = 0
        AND COALESCE(must_change_password, 0) = 0
      ORDER BY id ASC
      LIMIT 50
    `)
    .all() as Array<{ id: number; name: string; email: string; role: string }>;

  if (pendingUsers.length === 0) {
    res.json({ ok: true, total: 0, sentCount: 0, failedCount: 0, message: 'No unactivated accounts are waiting for activation emails.' });
    return;
  }

  const baseUrl = resolveAppBaseUrl(req);
  let sentCount = 0;
  let failedCount = 0;

  for (const u of pendingUsers) {
    let departmentName: string | undefined;
    if (u.role === 'student') {
      const row = db
        .prepare('SELECT d.name FROM students s JOIN departments d ON d.id = s.department_id WHERE s.user_id = ?')
        .get(u.id) as { name: string } | undefined;
      departmentName = row?.name;
    } else if (u.role === 'faculty') {
      const row = db
        .prepare('SELECT d.name FROM faculty f JOIN departments d ON d.id = f.department_id WHERE f.user_id = ?')
        .get(u.id) as { name: string } | undefined;
      departmentName = row?.name;
    }

    const rawToken = issueSingleUseToken(u.id, 'activation', 24 * 60);
    const delivery = await sendAccountCreatedActivationEmail({
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      departmentName,
      activationUrl: `${baseUrl}/?action=activate&token=${encodeURIComponent(rawToken)}`,
      expiryHours: 24,
    });
    if (delivery.sent) sentCount += 1;
    else failedCount += 1;
  }

  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    'Retried Pending Activation Emails',
    `Processed ${pendingUsers.length} pending accounts (${sentCount} sent, ${failedCount} failed).`
  );

  res.json({
    ok: failedCount === 0,
    total: pendingUsers.length,
    sentCount,
    failedCount,
    message: `Processed ${pendingUsers.length} pending account(s): ${sentCount} sent, ${failedCount} failed.`,
  });
});

export default router;
