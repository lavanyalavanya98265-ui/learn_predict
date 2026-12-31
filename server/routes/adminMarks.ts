import { Router } from 'express';
import { db, getAnalyticsConfig, logActivity } from '../db.ts';
import { type AuthenticatedRequest } from '../auth.ts';
import { applyOfficialMarksUpdate, validateMarksValues } from '../marksService.ts';
import { createNotification } from '../notifications.ts';
import { emitAcademicSyncEvent } from '../realtime.ts';

const router = Router();

function resolveSemesterAndYear(subjectId: number, explicitSemesterId?: number | null, studentId?: number) {
  const subject = db
    .prepare(`
      SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
             COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
             co.id as offering_id
      FROM subjects sub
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
        academic_session: string;
        offering_id: number | null;
      }
    | undefined;
  const student = studentId
    ? (db
        .prepare('SELECT id, user_id, name, usn, department_id, semester_id, academic_year_id FROM students WHERE id = ?')
        .get(studentId) as
        | { id: number; user_id: number | null; name: string; usn: string; department_id: number; semester_id: number; academic_year_id: number }
        | undefined)
    : undefined;

  const semesterId = explicitSemesterId || subject?.semester_id || student?.semester_id || 1;
  const semRow = db
    .prepare('SELECT id, academic_year_id FROM semesters WHERE id = ?')
    .get(semesterId) as { id: number; academic_year_id: number | null } | undefined;
  const fallbackYear = db
    .prepare('SELECT id FROM academic_years ORDER BY year_number ASC LIMIT 1')
    .get() as { id: number } | undefined;
  const academicYearId = semRow?.academic_year_id || student?.academic_year_id || fallbackYear?.id || 1;

  return {
    subject,
    student,
    semesterId,
    academicYearId,
    departmentId: subject?.department_id ?? student?.department_id ?? undefined,
    offeringId: subject?.offering_id ?? undefined,
    academicSession: subject?.academic_session || '2026-27',
  };
}

// 1. Admin Academic Marks Management — List & Filter
router.get('/marks', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const academicYearId = req.query.academicYearId ? Number(req.query.academicYearId) : null;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const offeringId = req.query.offeringId ? Number(req.query.offeringId) : null;
  const recordStatus = String(req.query.recordStatus || '').trim();
  const enrollmentType = String(req.query.enrollmentType || '').trim();
  const academicSession = String(req.query.academicSession || '').trim();
  const termPhase = String(req.query.termPhase || 'Current').trim();

  let sql = `
    SELECT a.id, a.student_id, a.subject_id, a.topic_id, a.semester_id, a.academic_year_id,
           a.ia1, a.ia2, a.quiz, a.assignment, a.topic_test, a.average_score,
           a.term_phase, a.source, a.recorded_at,
           COALESCE(a.offering_id, co.id) as offering_id,
           COALESCE(NULLIF(a.academic_session, ''), sub.academic_session, '2026-27') as academic_session,
           COALESCE(a.attempt_number, 1) as attempt_number,
           COALESCE(NULLIF(a.record_status, ''), ar.record_status, 'Active') as record_status,
           COALESCE(sub.subject_category, 'Core') as subject_category,
           COALESCE(sub.regulation, 'R2022') as regulation,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type,
           s.name as student_name, s.usn, s.section,
           d.id as department_id, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label,
           sub.code as subject_code, sub.name as subject_name,
           t.name as topic_name, t.unit_number,
           COALESCE(ar.overall_average, a.average_score) as subject_overall_average,
           COALESCE(ar.performance_category, 'Not Classified') as performance_category,
           COALESCE(ar.risk_level, 'Low Risk') as risk_level
    FROM assessment_records a
    JOIN students s ON s.id = a.student_id
    JOIN departments d ON d.id = COALESCE(a.department_id, s.department_id)
    JOIN semesters sem ON sem.id = a.semester_id
    JOIN academic_years ay ON ay.id = a.academic_year_id
    JOIN subjects sub ON sub.id = a.subject_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    JOIN topics t ON t.id = a.topic_id
    LEFT JOIN student_enrollments se
      ON se.student_id = a.student_id AND se.subject_id = a.subject_id AND se.semester_id = a.semester_id AND se.attempt_number = COALESCE(a.attempt_number, 1)
    LEFT JOIN academic_records ar
      ON ar.student_id = a.student_id AND ar.subject_id = a.subject_id AND ar.semester_id = a.semester_id AND COALESCE(ar.attempt_number, 1) = COALESCE(a.attempt_number, 1)
    WHERE 1=1
  `;
  const params: Array<string | number> = [];

  if (termPhase !== 'all') {
    sql += ' AND a.term_phase = ?';
    params.push(termPhase === 'Previous' ? 'Previous' : 'Current');
  }
  if (search) {
    sql += ' AND (lower(s.name) LIKE ? OR lower(s.usn) LIKE ? OR lower(sub.code) LIKE ? OR lower(sub.name) LIKE ?)';
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (departmentId) {
    sql += ' AND COALESCE(a.department_id, s.department_id) = ?';
    params.push(departmentId);
  }
  if (semesterId) {
    sql += ' AND a.semester_id = ?';
    params.push(semesterId);
  }
  if (academicYearId) {
    sql += ' AND a.academic_year_id = ?';
    params.push(academicYearId);
  }
  if (subjectId) {
    sql += ' AND a.subject_id = ?';
    params.push(subjectId);
  }
  if (offeringId) {
    sql += ' AND COALESCE(a.offering_id, co.id) = ?';
    params.push(offeringId);
  }
  if (recordStatus && recordStatus !== 'all') {
    sql += " AND COALESCE(NULLIF(a.record_status, ''), ar.record_status, 'Active') = ?";
    params.push(recordStatus);
  }
  if (enrollmentType && enrollmentType !== 'all') {
    sql += " AND COALESCE(se.enrollment_type, 'Regular') = ?";
    params.push(enrollmentType);
  }
  if (academicSession && academicSession !== 'all') {
    sql += " AND COALESCE(NULLIF(a.academic_session, ''), sub.academic_session, '2026-27') = ?";
    params.push(academicSession);
  }

  sql += ' ORDER BY s.usn ASC, sub.code ASC, t.unit_number ASC, a.id DESC';
  const records = db.prepare(sql).all(...params);

  let summarySql = `
    SELECT ar.*, s.name as student_name, s.usn, s.section,
           d.id as department_id, d.code as department_code,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label,
           sub.code as subject_code, sub.name as subject_name,
           COALESCE(ar.offering_id, co.id) as offering_id,
           COALESCE(sub.subject_category, 'Core') as subject_category,
           COALESCE(sub.regulation, 'R2022') as regulation,
           COALESCE(se.enrollment_type, 'Regular') as enrollment_type
    FROM academic_records ar
    JOIN students s ON s.id = ar.student_id
    JOIN departments d ON d.id = COALESCE(ar.department_id, s.department_id)
    JOIN semesters sem ON sem.id = ar.semester_id
    JOIN academic_years ay ON ay.id = ar.academic_year_id
    JOIN subjects sub ON sub.id = ar.subject_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
    LEFT JOIN student_enrollments se
      ON se.student_id = ar.student_id AND se.subject_id = ar.subject_id AND se.semester_id = ar.semester_id AND se.attempt_number = COALESCE(ar.attempt_number, 1)
    WHERE 1=1
  `;
  const summaryParams: Array<string | number> = [];
  if (search) {
    summarySql += ' AND (lower(s.name) LIKE ? OR lower(s.usn) LIKE ? OR lower(sub.code) LIKE ? OR lower(sub.name) LIKE ?)';
    summaryParams.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (departmentId) {
    summarySql += ' AND COALESCE(ar.department_id, s.department_id) = ?';
    summaryParams.push(departmentId);
  }
  if (semesterId) {
    summarySql += ' AND ar.semester_id = ?';
    summaryParams.push(semesterId);
  }
  if (academicYearId) {
    summarySql += ' AND ar.academic_year_id = ?';
    summaryParams.push(academicYearId);
  }
  if (subjectId) {
    summarySql += ' AND ar.subject_id = ?';
    summaryParams.push(subjectId);
  }
  if (offeringId) {
    summarySql += ' AND COALESCE(ar.offering_id, co.id) = ?';
    summaryParams.push(offeringId);
  }
  if (recordStatus && recordStatus !== 'all') {
    summarySql += " AND COALESCE(ar.record_status, 'Active') = ?";
    summaryParams.push(recordStatus);
  }
  if (enrollmentType && enrollmentType !== 'all') {
    summarySql += " AND COALESCE(se.enrollment_type, 'Regular') = ?";
    summaryParams.push(enrollmentType);
  }
  if (academicSession && academicSession !== 'all') {
    summarySql += " AND COALESCE(NULLIF(ar.academic_session, ''), sub.academic_session, '2026-27') = ?";
    summaryParams.push(academicSession);
  }
  summarySql += ' ORDER BY s.usn ASC, sub.code ASC';
  const studentSummaries = db.prepare(summarySql).all(...summaryParams);

  const departments = db.prepare('SELECT id, code, name FROM departments ORDER BY code ASC').all();
  const semesters = db
    .prepare(`
      SELECT sem.id, sem.number, sem.name, sem.academic_year_id,
             ay.label as academic_year_label, ay.year_number
      FROM semesters sem
      LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
      ORDER BY sem.number ASC
    `)
    .all();
  const academicYears = db
    .prepare('SELECT id, label, year_number, is_current FROM academic_years ORDER BY year_number ASC, id ASC')
    .all();
  const subjects = db
    .prepare(`
      SELECT sub.id, sub.code, sub.name, sub.department_id, sub.semester_id,
             sub.regulation, sub.academic_session, sub.subject_category,
             co.id as offering_id,
             d.code as department_code, sem.name as semester_name, sem.number as semester_number
      FROM subjects sub
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      ORDER BY d.code ASC, sem.number ASC, sub.code ASC
    `)
    .all();
  const offerings = db
    .prepare(`
      SELECT co.id, co.subject_id, co.department_id, co.semester_id, co.regulation, co.academic_session,
             co.subject_category, sm.code as subject_code, sm.name as subject_name,
             d.code as department_code, sem.number as semester_number
      FROM curriculum_offerings co
      JOIN subject_masters sm ON sm.id = co.subject_master_id
      JOIN departments d ON d.id = co.department_id
      JOIN semesters sem ON sem.id = co.semester_id
      ORDER BY d.code ASC, sem.number ASC, sm.code ASC
    `)
    .all();
  const sessions = db
    .prepare('SELECT id, code, name, is_current, status FROM academic_sessions ORDER BY is_current DESC, code DESC')
    .all();
  const topics = db
    .prepare('SELECT id, subject_id, name, unit_number FROM topics ORDER BY subject_id ASC, unit_number ASC')
    .all();
  const studentsList = db
    .prepare(`
      SELECT s.id, s.name, s.usn, s.department_id, s.semester_id, s.academic_year_id,
             d.code as department_code, sem.name as semester_name
      FROM students s
      JOIN departments d ON d.id = s.department_id
      JOIN semesters sem ON sem.id = s.semester_id
      ORDER BY s.usn ASC
    `)
    .all();

  const cfg = getAnalyticsConfig();

  res.json({
    records,
    studentSummaries,
    filters: {
      departments,
      semesters,
      academicYears,
      subjects,
      offerings,
      sessions,
      topics,
      students: studentsList,
      maxMarks: {
        ia1_max: cfg.ia1_max,
        ia2_max: cfg.ia2_max,
        quiz_max: cfg.quiz_max,
        assignment_max: cfg.assignment_max,
        topic_test_max: cfg.topic_test_max,
      },
    },
  });
});

// 2. Marks Audit History (registered BEFORE /marks/:id and /marks/student/:studentId)
router.get('/marks/audit', (req, res) => {
  const studentId = req.query.studentId ? Number(req.query.studentId) : null;
  const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
  const limit = Math.min(250, Math.max(10, Number(req.query.limit || 100)));

  let sql = `
    SELECT l.*, s.name as student_name, s.usn,
           sub.code as subject_code, sub.name as subject_name,
           t.name as topic_name, sem.name as semester_name
    FROM marks_audit_logs l
    JOIN students s ON s.id = l.student_id
    JOIN subjects sub ON sub.id = l.subject_id
    LEFT JOIN topics t ON t.id = l.topic_id
    JOIN semesters sem ON sem.id = l.semester_id
    WHERE 1=1
  `;
  const params: Array<string | number> = [];
  if (studentId) {
    sql += ' AND l.student_id = ?';
    params.push(studentId);
  }
  if (subjectId) {
    sql += ' AND l.subject_id = ?';
    params.push(subjectId);
  }
  sql += ' ORDER BY l.id DESC LIMIT ?';
  params.push(limit);

  const logs = db.prepare(sql).all(...params);
  res.json({ logs });
});

// 2b. Faculty-Wise Marks Submission Monitoring (Admin Oversight)
router.get('/marks/faculty-submissions', (req, res) => {
  const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
  const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
  const status = String(req.query.status || 'all');
  const search = String(req.query.search || '').trim().toLowerCase();

  let sql = `
    SELECT fs.id as assignment_id,
           f.id as faculty_id,
           f.employee_id,
           f.name as faculty_name,
           f.email as faculty_email,
           COALESCE(f.designation, '') as designation,
           COALESCE(f.specialization, '') as specialization,
           sub.id as subject_id,
           sub.code as subject_code,
           sub.name as subject_name,
           sub.department_id,
           d.code as department_code,
           d.name as department_name,
           COALESCE(fs.semester_id, sub.semester_id) as semester_id,
           sem.number as semester_number,
           sem.name as semester_name,
           COALESCE(ay.label, '') as academic_year_label,
           UPPER(COALESCE(NULLIF(fs.section, ''), 'ALL')) as section_label,
           COALESCE(NULLIF(fs.academic_session, ''), NULLIF(sub.academic_session, ''), '2026-27') as academic_session
    FROM faculty_subjects fs
    JOIN faculty f ON f.id = fs.faculty_id
    JOIN subjects sub ON sub.id = fs.subject_id
    JOIN departments d ON d.id = sub.department_id
    JOIN semesters sem ON sem.id = COALESCE(fs.semester_id, sub.semester_id)
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    WHERE COALESCE(fs.status, 'Active') = 'Active'
  `;
  const params: Array<string | number> = [];
  if (departmentId && Number.isFinite(departmentId)) {
    sql += ' AND sub.department_id = ?';
    params.push(departmentId);
  }
  if (semesterId && Number.isFinite(semesterId)) {
    sql += ' AND COALESCE(fs.semester_id, sub.semester_id) = ?';
    params.push(semesterId);
  }
  sql += ' ORDER BY d.code ASC, sem.number ASC, f.name ASC, sub.code ASC';

  const assignments = db.prepare(sql).all(...params) as Array<{
    assignment_id: number;
    faculty_id: number;
    employee_id: string;
    faculty_name: string;
    faculty_email: string;
    designation: string;
    specialization: string;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    department_id: number;
    department_code: string;
    department_name: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    academic_year_label: string;
    section_label: string;
    academic_session: string;
  }>;

  const stmtEnrolled = db.prepare(`
    SELECT s.id, COALESCE(NULLIF(s.section, ''), 'A') as section
    FROM students s
    WHERE s.id IN (
      SELECT student_id FROM student_enrollments
      WHERE subject_id = ? AND status IN ('active', 'backlog', 'completed')
      UNION
      SELECT student_id FROM assessment_records WHERE subject_id = ?
      UNION
      SELECT student_id FROM academic_records WHERE subject_id = ?
      UNION
      SELECT id FROM students WHERE department_id = ? AND semester_id = ?
    )
  `);

  const stmtRecs = db.prepare(`
    SELECT r.student_id, r.average_score, r.recorded_at, COALESCE(NULLIF(s.section, ''), 'A') as section
    FROM assessment_records r
    JOIN students s ON s.id = r.student_id
    WHERE r.subject_id = ? AND r.term_phase = 'Current'
  `);

  const stmtAuditStats = db.prepare(`
    SELECT
      SUM(CASE WHEN actor_role = 'faculty' THEN 1 ELSE 0 END) as faculty_audit_count,
      MAX(created_at) as last_audit_at
    FROM marks_audit_logs
    WHERE subject_id = ?
  `);

  const stmtLastAudit = db.prepare(`
    SELECT actor_name, actor_role, action_type, created_at
    FROM marks_audit_logs
    WHERE subject_id = ?
    ORDER BY id DESC
    LIMIT 1
  `);

  const stmtFacultyLastAudit = db.prepare(`
    SELECT created_at
    FROM marks_audit_logs
    WHERE subject_id = ? AND actor_role = 'faculty'
    ORDER BY id DESC
    LIMIT 1
  `);

  const stmtRequests = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END) as pending_count,
      SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) as approved_count,
      SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) as rejected_count
    FROM marks_submission_requests
    WHERE subject_id = ? AND (faculty_id = ? OR faculty_id IS NULL)
  `);

  const allRows = assignments.map((a) => {
    const enrolledRaw = stmtEnrolled.all(
      a.subject_id,
      a.subject_id,
      a.subject_id,
      a.department_id,
      a.semester_id
    ) as Array<{ id: number; section: string }>;

    const enrolled =
      a.section_label === 'ALL'
        ? enrolledRaw
        : enrolledRaw.filter((st) => st.section.trim().toUpperCase() === a.section_label);
    const enrolledSet = new Set(enrolled.map((e) => e.id));

    const recsRaw = stmtRecs.all(a.subject_id) as Array<{
      student_id: number;
      average_score: number;
      recorded_at: string;
      section: string;
    }>;
    const recs = recsRaw.filter((r) => enrolledSet.has(r.student_id));
    const gradedCount = new Set(recs.map((r) => r.student_id)).size;
    const enrolledCount = enrolled.length;
    const completionPct = enrolledCount > 0 ? Math.round((gradedCount / enrolledCount) * 100) : 0;
    const subjectAvg =
      recs.length > 0
        ? Number((recs.reduce((acc, r) => acc + Number(r.average_score || 0), 0) / recs.length).toFixed(1))
        : 0;

    const auditAgg = stmtAuditStats.get(a.subject_id) as { faculty_audit_count: number | null; last_audit_at: string | null } | undefined;
    const lastAudit = stmtLastAudit.get(a.subject_id) as
      | { actor_name: string; actor_role: string; action_type: string; created_at: string }
      | undefined;
    const facLastAudit = stmtFacultyLastAudit.get(a.subject_id) as { created_at: string } | undefined;
    const reqAgg = stmtRequests.get(a.subject_id, a.faculty_id) as
      | { pending_count: number | null; approved_count: number | null; rejected_count: number | null }
      | undefined;

    const lastRecTs = recs.reduce((max, r) => (r.recorded_at > max ? r.recorded_at : max), '');
    const facultyAuditCount = Number(auditAgg?.faculty_audit_count || 0);
    const pendingRequests = Number(reqAgg?.pending_count || 0);

    let submissionStatus: 'Submitted' | 'Partial' | 'Pending' = 'Pending';
    if (enrolledCount > 0 && gradedCount >= enrolledCount) submissionStatus = 'Submitted';
    else if (gradedCount > 0) submissionStatus = 'Partial';

    return {
      ...a,
      enrolled_count: enrolledCount,
      graded_students_count: gradedCount,
      records_count: recs.length,
      completion_pct: completionPct,
      subject_average: subjectAvg,
      faculty_audit_count: facultyAuditCount,
      last_faculty_submission_at: facLastAudit?.created_at || null,
      last_updated_at: lastAudit?.created_at || lastRecTs || null,
      last_updated_by: lastAudit?.actor_name || null,
      last_updated_role: lastAudit?.actor_role || null,
      last_action_type: lastAudit?.action_type || null,
      pending_requests_count: pendingRequests,
      approved_requests_count: Number(reqAgg?.approved_count || 0),
      rejected_requests_count: Number(reqAgg?.rejected_count || 0),
      submission_status: submissionStatus,
    };
  });

  const filteredRows = allRows.filter((row) => {
    if (status === 'submitted' && row.records_count === 0) return false;
    if (status === 'faculty_updated' && row.faculty_audit_count === 0) return false;
    if (status === 'pending_entry' && row.records_count > 0) return false;
    if (status === 'has_requests' && row.pending_requests_count === 0) return false;
    if (search) {
      return (
        row.faculty_name.toLowerCase().includes(search) ||
        row.employee_id.toLowerCase().includes(search) ||
        row.subject_code.toLowerCase().includes(search) ||
        row.subject_name.toLowerCase().includes(search) ||
        row.department_code.toLowerCase().includes(search)
      );
    }
    return true;
  });

  const activeFacultyIds = new Set(allRows.map((r) => r.faculty_id));
  const facultyWhoSubmittedIds = new Set(
    allRows.filter((r) => r.faculty_audit_count > 0 || r.approved_requests_count > 0).map((r) => r.faculty_id)
  );

  res.json({
    submissions: filteredRows,
    summary: {
      totalAssignments: allRows.length,
      subjectsWithMarks: allRows.filter((r) => r.records_count > 0).length,
      subjectsPendingEntry: allRows.filter((r) => r.records_count === 0).length,
      totalFacultyAuditUpdates: allRows.reduce((acc, r) => acc + r.faculty_audit_count, 0),
      totalPendingRequests: allRows.reduce((acc, r) => acc + r.pending_requests_count, 0),
      activeFacultyCount: activeFacultyIds.size,
      facultyWhoSubmittedCount: facultyWhoSubmittedIds.size,
    },
  });
});

// 3. Individual Student Marks Detail
router.get('/marks/student/:studentId', (req, res) => {
  const studentId = Number(req.params.studentId);
  const student = db
    .prepare(`
      SELECT s.*, d.code as department_code, d.name as department_name,
             sem.number as semester_number, sem.name as semester_name,
             ay.label as academic_year_label
      FROM students s
      JOIN departments d ON d.id = s.department_id
      JOIN semesters sem ON sem.id = s.semester_id
      JOIN academic_years ay ON ay.id = s.academic_year_id
      WHERE s.id = ?
    `)
    .get(studentId);

  if (!student) {
    res.status(404).json({ error: 'Student not found.' });
    return;
  }

  const assessmentRecords = db
    .prepare(`
      SELECT a.*, sub.code as subject_code, sub.name as subject_name,
             t.name as topic_name, t.unit_number, sem.name as semester_name
      FROM assessment_records a
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN topics t ON t.id = a.topic_id
      JOIN semesters sem ON sem.id = a.semester_id
      WHERE a.student_id = ?
      ORDER BY a.term_phase DESC, sub.code ASC, t.unit_number ASC
    `)
    .all(studentId);

  const academicSummaries = db
    .prepare(`
      SELECT ar.*, sub.code as subject_code, sub.name as subject_name, sem.name as semester_name
      FROM academic_records ar
      JOIN subjects sub ON sub.id = ar.subject_id
      JOIN semesters sem ON sem.id = ar.semester_id
      WHERE ar.student_id = ?
      ORDER BY sub.code ASC
    `)
    .all(studentId);

  const auditLogs = db
    .prepare(`
      SELECT l.*, sub.code as subject_code, t.name as topic_name
      FROM marks_audit_logs l
      JOIN subjects sub ON sub.id = l.subject_id
      LEFT JOIN topics t ON t.id = l.topic_id
      WHERE l.student_id = ?
      ORDER BY l.id DESC
      LIMIT 40
    `)
    .all(studentId);

  res.json({ student, assessmentRecords, academicSummaries, auditLogs });
});

// 4. Admin Direct Add Marks (immediate update + audit + recalc + student notification)
router.post('/marks', (req: AuthenticatedRequest, res) => {
  const b = req.body as Record<string, unknown>;
  const studentId = Number(b.student_id);
  const subjectId = Number(b.subject_id);
  const explicitTopicId = b.topic_id ? Number(b.topic_id) : null;
  const topicName = String(b.topic_name || b.topic || '').trim();
  const explicitSemesterId = b.semester_id ? Number(b.semester_id) : null;
  const termPhase = String(b.term_phase || 'Current') === 'Previous' ? 'Previous' : 'Current';
  const reason = String(b.reason || 'Direct admin entry').trim();
  const attemptNumber = b.attempt_number ? Math.max(1, Number(b.attempt_number)) : 1;
  const enrollmentType =
    b.enrollment_type === 'Backlog' || b.enrollment_type === 'Repeat' || b.enrollment_type === 'Elective' || b.enrollment_type === 'Regular'
      ? b.enrollment_type
      : undefined;

  if (!studentId || !subjectId || (!explicitTopicId && !topicName)) {
    res.status(400).json({ error: 'Student, subject, and topic are required.' });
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

  const { subject, student, semesterId, academicYearId, departmentId, offeringId, academicSession } = resolveSemesterAndYear(
    subjectId,
    explicitSemesterId,
    studentId
  );
  if (!student || !subject) {
    res.status(404).json({ error: 'Selected student or subject was not found.' });
    return;
  }

  try {
    const result = db.transaction(() => {
      let topicId = explicitTopicId;
      if (topicId) {
        const topicRow = db
          .prepare('SELECT id FROM topics WHERE id = ? AND subject_id = ?')
          .get(topicId, subject.id) as { id: number } | undefined;
        if (!topicRow) {
          throw new Error('Selected topic does not belong to the chosen subject.');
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
              .run(subject.id, topicName, count + 1, 'Added via Admin Academic Marks Management', offeringId ?? null, subject.department_id, subject.semester_id).lastInsertRowid
          );
        }
      }

      const applied = applyOfficialMarksUpdate({
        studentId: student.id,
        subjectId: subject.id,
        topicId,
        semesterId,
        academicYearId,
        departmentId,
        offeringId,
        academicSession,
        attemptNumber,
        enrollmentType,
        termPhase,
        marks: check.values!,
        source: 'admin_direct',
        actionType: 'admin_add',
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        reason,
      });

      if (student.user_id) {
        const semRow = db.prepare('SELECT name FROM semesters WHERE id = ?').get(semesterId) as { name: string } | undefined;
        createNotification({
          recipientUserId: student.user_id,
          recipientRole: 'student',
          title: 'Academic Marks Recorded',
          message: `Your academic marks for ${subject.name} (${subject.code}), ${semRow?.name || 'current semester'}, have been recorded by the Admin.`,
          category: 'assessment_update',
          relatedSubjectId: subject.id,
          actionUrl: 'performance',
        });
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Recorded Student Marks',
        `Added/updated ${subject.code} marks for ${student.name} (${student.usn}).`
      );

      return applied;
    })();

    emitAcademicSyncEvent({
      studentId: student.id,
      studentUserId: student.user_id,
      subjectId: subject.id,
      semesterId,
      action: 'marks_added',
      message: `Marks updated for ${subject.code}`,
    });

    res.status(201).json({
      ok: true,
      ...result,
      message: result.analyticsStatus?.mlWarning
        ? `Marks saved and averages recalculated. (${result.analyticsStatus.mlWarning})`
        : 'Marks saved and analytics recalculated.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save marks.' });
  }
});

// 5. Admin Direct Edit Marks
router.put('/marks/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM assessment_records WHERE id = ?')
    .get(id) as
    | {
        id: number;
        student_id: number;
        subject_id: number;
        topic_id: number;
        semester_id: number;
        academic_year_id: number;
        attempt_number: number | null;
        term_phase: 'Current' | 'Previous';
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Assessment record not found.' });
    return;
  }

  const b = req.body as Record<string, unknown>;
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

  const reason = String(b.reason || 'Direct admin marks adjustment').trim();
  const nextTopicId = b.topic_id ? Number(b.topic_id) : existing.topic_id;
  const nextSemesterId = b.semester_id ? Number(b.semester_id) : existing.semester_id;
  const attemptNumber = b.attempt_number ? Math.max(1, Number(b.attempt_number)) : existing.attempt_number || 1;
  const enrollmentType =
    b.enrollment_type === 'Backlog' || b.enrollment_type === 'Repeat' || b.enrollment_type === 'Elective' || b.enrollment_type === 'Regular'
      ? b.enrollment_type
      : undefined;
  const { subject, student, semesterId, academicYearId, departmentId, offeringId, academicSession } = resolveSemesterAndYear(
    existing.subject_id,
    nextSemesterId,
    existing.student_id
  );

  try {
    const applied = db.transaction(() => {
      const resUpdate = applyOfficialMarksUpdate({
        assessmentRecordId: id,
        studentId: existing.student_id,
        subjectId: existing.subject_id,
        topicId: nextTopicId,
        semesterId,
        academicYearId,
        departmentId,
        offeringId,
        academicSession,
        attemptNumber,
        enrollmentType,
        termPhase: existing.term_phase,
        marks: check.values!,
        source: 'admin_edit',
        actionType: 'admin_edit',
        actorUserId: req.user!.id,
        actorName: req.user!.name,
        actorRole: 'admin',
        reason,
      });

      if (student?.user_id) {
        const semRow = db.prepare('SELECT name FROM semesters WHERE id = ?').get(semesterId) as { name: string } | undefined;
        createNotification({
          recipientUserId: student.user_id,
          recipientRole: 'student',
          title: 'Academic Marks Updated by Admin',
          message: `Your academic marks for ${subject?.name || 'Course'} (${subject?.code || 'Subject'}), ${semRow?.name || 'current semester'}, have been updated by the Admin.${reason ? ` Note: ${reason}` : ''}`,
          category: 'assessment_update',
          relatedSubjectId: existing.subject_id,
          actionUrl: 'performance',
        });
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Edited Student Marks',
        `Updated ${subject?.code || ''} marks for ${student?.name || ''} (${student?.usn || ''}).`
      );

      return resUpdate;
    })();

    emitAcademicSyncEvent({
      studentId: existing.student_id,
      studentUserId: student?.user_id ?? null,
      subjectId: existing.subject_id,
      semesterId,
      action: 'marks_updated',
      message: `Marks updated for ${subject?.code || 'course'}`,
    });

    res.json({
      ok: true,
      ...applied,
      message: applied.analyticsStatus?.mlWarning
        ? `Marks updated and averages recalculated. (${applied.analyticsStatus.mlWarning})`
        : 'Marks updated and ML/risk/CO analytics synchronized.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update marks.' });
  }
});

// 6. Admin Delete Marks Record
router.delete('/marks/:id', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM assessment_records WHERE id = ?')
    .get(id) as
    | {
        id: number;
        student_id: number;
        subject_id: number;
        topic_id: number;
        semester_id: number;
        academic_year_id: number;
        term_phase: 'Current' | 'Previous';
      }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Assessment record not found.' });
    return;
  }

  const reason = String((req.body as { reason?: string } | undefined)?.reason || req.query.reason || 'Deleted by admin').trim();
  const student = db
    .prepare('SELECT id, user_id, name, usn FROM students WHERE id = ?')
    .get(existing.student_id) as { id: number; user_id: number | null; name: string; usn: string } | undefined;
  const subject = db
    .prepare('SELECT id, code, name FROM subjects WHERE id = ?')
    .get(existing.subject_id) as { id: number; code: string; name: string } | undefined;

  const semRow = db.prepare('SELECT name FROM semesters WHERE id = ?').get(existing.semester_id) as { name: string } | undefined;

  const applied = db.transaction(() => {
    const resDel = applyOfficialMarksUpdate({
      assessmentRecordId: id,
      studentId: existing.student_id,
      subjectId: existing.subject_id,
      topicId: existing.topic_id,
      semesterId: existing.semester_id,
      academicYearId: existing.academic_year_id,
      termPhase: existing.term_phase,
      deleteRecord: true,
      actionType: 'admin_delete',
      actorUserId: req.user!.id,
      actorName: req.user!.name,
      actorRole: 'admin',
      reason,
    });

    if (student?.user_id) {
      createNotification({
        recipientUserId: student.user_id,
        recipientRole: 'student',
        title: 'Assessment Record Updated',
        message: `An assessment record for ${subject?.name || 'Course'} (${subject?.code || 'Subject'}), ${semRow?.name || 'current semester'}, was removed by the Admin.${reason ? ` Note: ${reason}` : ''}`,
        category: 'assessment_update',
        relatedSubjectId: existing.subject_id,
        actionUrl: 'performance',
      });
    }

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'Deleted Student Marks',
      `Removed ${subject?.code || ''} record #${id} for ${student?.name || ''} (${student?.usn || ''}).`
    );

    return resDel;
  })();

  emitAcademicSyncEvent({
    studentId: existing.student_id,
    studentUserId: student?.user_id ?? null,
    subjectId: existing.subject_id,
    semesterId: existing.semester_id,
    action: 'marks_deleted',
  });

  res.json({ ok: true, analyticsStatus: applied.analyticsStatus, message: 'Assessment record deleted and student analytics refreshed.' });
});

// 7. Admin Bulk Marks Update & Excel/CSV Marks Upload
router.post('/marks/bulk-update', (req: AuthenticatedRequest, res) => {
  const { updates, reason, strict } = req.body as {
    updates?: Array<Record<string, unknown>>;
    reason?: string;
    strict?: boolean;
  };

  if (!Array.isArray(updates) || updates.length === 0) {
    res.status(400).json({ error: 'Provide at least one marks entry in updates.' });
    return;
  }

  const bulkReason = String(reason || 'Admin bulk marks update').trim();
  const errors: Array<{ row: number; reason: string }> = [];
  let updatedCount = 0;
  let insertedCount = 0;
  let skippedCount = 0;
  const notifiedStudents = new Map<number, { userId: number; studentId: number; codes: Set<string>; subjectIds: Set<number> }>();

  try {
    const tx = db.transaction(() => {
      updates.forEach((raw, idx) => {
        const rowNum = idx + 1;
        const check = validateMarksValues({
          ia1: raw.ia1 ?? raw.IA1,
          ia2: raw.ia2 ?? raw.IA2,
          quiz: raw.quiz ?? raw.Quiz,
          assignment: raw.assignment ?? raw.Assignment,
          topic_test: raw.topic_test ?? raw.Topic_Test,
        });

        if (!check.valid || !check.values) {
          if (strict) {
            throw new Error(`Row ${rowNum}: ${check.error || 'Invalid marks values.'}`);
          }
          skippedCount++;
          errors.push({ row: rowNum, reason: check.error || 'Invalid marks values.' });
          return;
        }

        const termPhase = String(raw.term_phase || 'Current').toLowerCase() === 'previous' ? 'Previous' : 'Current';
        const recordId = raw.id ? Number(raw.id) : null;

        if (recordId) {
          const existing = db
            .prepare('SELECT * FROM assessment_records WHERE id = ?')
            .get(recordId) as
            | {
                id: number;
                student_id: number;
                subject_id: number;
                topic_id: number;
                semester_id: number;
                academic_year_id: number;
                term_phase: 'Current' | 'Previous';
              }
            | undefined;
          if (!existing) {
            if (strict) throw new Error(`Row ${rowNum}: Record #${recordId} not found.`);
            skippedCount++;
            errors.push({ row: rowNum, reason: `Record #${recordId} not found.` });
            return;
          }

          applyOfficialMarksUpdate({
            assessmentRecordId: existing.id,
            studentId: existing.student_id,
            subjectId: existing.subject_id,
            topicId: existing.topic_id,
            semesterId: existing.semester_id,
            academicYearId: existing.academic_year_id,
            termPhase: existing.term_phase,
            marks: check.values,
            source: 'admin_bulk',
            actionType: 'admin_bulk',
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorRole: 'admin',
            reason: bulkReason,
          });
          updatedCount++;

          const stu = db.prepare('SELECT user_id FROM students WHERE id = ?').get(existing.student_id) as
            | { user_id: number | null }
            | undefined;
          const sub = db.prepare('SELECT code FROM subjects WHERE id = ?').get(existing.subject_id) as
            | { code: string }
            | undefined;
          if (stu?.user_id && sub) {
            const entry = notifiedStudents.get(stu.user_id) || {
              userId: stu.user_id,
              studentId: existing.student_id,
              codes: new Set<string>(),
              subjectIds: new Set<number>(),
            };
            entry.codes.add(sub.code);
            entry.subjectIds.add(existing.subject_id);
            notifiedStudents.set(stu.user_id, entry);
          }
          return;
        }

        // Resolve by student_id / usn + subject_id / (subject_code + department + semester) + topic_id / topic
        const usn = String(raw.usn || raw.student_usn || raw.student_id || '').trim().toUpperCase();
        const student = (raw.student_id && /^\d+$/.test(String(raw.student_id))
          ? db.prepare('SELECT id, user_id, department_id, semester_id, academic_year_id FROM students WHERE id = ?').get(Number(raw.student_id))
          : db.prepare('SELECT id, user_id, department_id, semester_id, academic_year_id FROM students WHERE upper(usn) = ?').get(usn)) as
          | { id: number; user_id: number | null; department_id: number; semester_id: number; academic_year_id: number }
          | undefined;

        if (!student) {
          if (strict) throw new Error(`Row ${rowNum}: Student "${usn || raw.student_id}" not found.`);
          skippedCount++;
          errors.push({ row: rowNum, reason: `Student "${usn || raw.student_id}" not found.` });
          return;
        }

        const subInput = String(raw.subject_code || raw.subject || '').trim();
        let subject:
          | {
              id: number;
              code: string;
              department_id: number;
              semester_id: number;
              academic_session: string;
              offering_id: number | null;
            }
          | undefined;

        if (raw.subject_id && /^\d+$/.test(String(raw.subject_id))) {
          subject = db
            .prepare(`
              SELECT s.id, s.code, s.department_id, s.semester_id,
                     COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
                     co.id as offering_id
              FROM subjects s
              LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
              WHERE s.id = ?
            `)
            .get(Number(raw.subject_id)) as typeof subject;
        } else {
          const candidates = db
            .prepare(`
              SELECT s.id, s.code, s.department_id, s.semester_id,
                     d.code as department_code, sem.number as semester_number,
                     COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
                     co.id as offering_id
              FROM subjects s
              JOIN departments d ON d.id = s.department_id
              JOIN semesters sem ON sem.id = s.semester_id
              LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
              WHERE upper(s.code) = ? OR lower(s.name) = ?
            `)
            .all(subInput.toUpperCase(), subInput.toLowerCase()) as Array<
            NonNullable<typeof subject> & { department_code: string; semester_number: number }
          >;

          const rawDeptCode = String(raw.department_code || raw.department || '').trim().toUpperCase();
          const rawSemMatch = raw.semester ? String(raw.semester).match(/(\d+)/) : null;
          const rawSemNum = rawSemMatch ? Number(rawSemMatch[1]) : null;
          const explicitSemId = raw.semester_id ? Number(raw.semester_id) : null;

          let narrowed = candidates;
          if (rawDeptCode) {
            narrowed = narrowed.filter((c) => c.department_code.toUpperCase() === rawDeptCode);
          }
          if (rawSemNum) {
            narrowed = narrowed.filter((c) => c.semester_number === rawSemNum);
          } else if (explicitSemId) {
            narrowed = narrowed.filter((c) => c.semester_id === explicitSemId);
          }
          if (narrowed.length > 1) {
            narrowed = narrowed.filter((c) => c.department_id === student.department_id && c.semester_id === student.semester_id);
          }
          if (narrowed.length === 0 && !rawDeptCode && !rawSemNum) {
            narrowed = candidates.filter((c) => c.department_id === student.department_id);
          }
          subject = narrowed[0] || candidates[0];
        }

        if (!subject) {
          if (strict) throw new Error(`Row ${rowNum}: Subject "${subInput || raw.subject_id}" not found.`);
          skippedCount++;
          errors.push({ row: rowNum, reason: `Subject "${subInput || raw.subject_id}" not found.` });
          return;
        }

        const topicInput = String(raw.topic_name || raw.topic || '').trim();
        let topicId = raw.topic_id ? Number(raw.topic_id) : 0;
        if (!topicId) {
          if (!topicInput) {
            if (strict) throw new Error(`Row ${rowNum}: Topic is required.`);
            skippedCount++;
            errors.push({ row: rowNum, reason: 'Missing topic name.' });
            return;
          }
          const existingTopic = db
            .prepare('SELECT id FROM topics WHERE subject_id = ? AND lower(name) = ?')
            .get(subject.id, topicInput.toLowerCase()) as { id: number } | undefined;
          if (existingTopic) {
            topicId = existingTopic.id;
          } else {
            const count = (db.prepare('SELECT COUNT(*) as c FROM topics WHERE subject_id = ?').get(subject.id) as { c: number }).c;
            topicId = Number(
              db
                .prepare('INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
                .run(subject.id, topicInput, count + 1, 'Added via Admin bulk marks import', subject.offering_id, subject.department_id, subject.semester_id).lastInsertRowid
            );
          }
        }

        const attemptNumber = raw.attempt_number ? Math.max(1, Number(raw.attempt_number)) : 1;
        const enrollmentType =
          raw.enrollment_type === 'Backlog' || raw.enrollment_type === 'Repeat' || raw.enrollment_type === 'Elective' || raw.enrollment_type === 'Regular'
            ? raw.enrollment_type
            : undefined;
        const targetSemesterId = raw.semester_id ? Number(raw.semester_id) : subject.semester_id || student.semester_id;

        const existingRec = db
          .prepare('SELECT id FROM assessment_records WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ? AND term_phase = ?')
          .get(student.id, subject.id, topicId, targetSemesterId, attemptNumber, termPhase) as { id: number } | undefined;

        const semRow = db
          .prepare('SELECT academic_year_id FROM semesters WHERE id = ?')
          .get(targetSemesterId) as { academic_year_id: number | null } | undefined;
        const targetYearId = semRow?.academic_year_id || student.academic_year_id;

        applyOfficialMarksUpdate({
          assessmentRecordId: existingRec?.id,
          studentId: student.id,
          subjectId: subject.id,
          topicId,
          semesterId: targetSemesterId,
          academicYearId: targetYearId,
          departmentId: subject.department_id,
          offeringId: subject.offering_id ?? undefined,
          academicSession: String(raw.academic_session || subject.academic_session || '2026-27'),
          attemptNumber,
          enrollmentType,
          termPhase,
          marks: check.values,
          source: 'admin_bulk',
          actionType: 'admin_bulk',
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorRole: 'admin',
          reason: bulkReason,
        });

        if (existingRec) updatedCount++;
        else insertedCount++;

        if (student.user_id) {
          const entry = notifiedStudents.get(student.user_id) || {
            userId: student.user_id,
            studentId: student.id,
            codes: new Set<string>(),
            subjectIds: new Set<number>(),
          };
          entry.codes.add(subject.code);
          entry.subjectIds.add(subject.id);
          notifiedStudents.set(student.user_id, entry);
        }
      });

      for (const item of notifiedStudents.values()) {
        const subList = Array.from(item.codes).join(', ');
        createNotification({
          recipientUserId: item.userId,
          recipientRole: 'student',
          title: 'Official Marks Updated',
          message: `Your academic marks for ${subList} have been updated by the Admin. Open your dashboard to view your updated performance analytics.`,
          category: 'assessment_update',
          actionUrl: 'performance',
        });
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Bulk Updated Marks',
        `Inserted ${insertedCount}, updated ${updatedCount}, skipped ${skippedCount}. Reason: ${bulkReason}`
      );
    });

    tx();
    for (const item of notifiedStudents.values()) {
      for (const sid of item.subjectIds) {
        emitAcademicSyncEvent({
          studentId: item.studentId,
          studentUserId: item.userId,
          subjectId: sid,
          action: 'marks_bulk_updated',
        });
      }
    }
    res.json({
      ok: true,
      insertedCount,
      updatedCount,
      skippedCount,
      errors,
      message: `Processed bulk marks update: ${insertedCount} added, ${updatedCount} updated${skippedCount ? `, ${skippedCount} skipped` : ''}.`,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk update failed.' });
  }
});

// 8. Faculty Marks Submission Approval Queue
router.get('/marks-requests', (req, res) => {
  const statusFilter = String(req.query.status || 'all').toUpperCase();
  let sql = `
    SELECT r.*,
           s.name as student_name, s.usn, s.section,
           d.code as department_code,
           sem.name as semester_name, sem.number as semester_number,
           ay.label as academic_year_label,
           sub.code as subject_code, sub.name as subject_name,
           t.name as topic_name,
           COALESCE(f.name, submitter.name) as faculty_name,
           f.employee_id as faculty_employee_id,
           reviewer.name as reviewer_name
    FROM marks_submission_requests r
    JOIN students s ON s.id = r.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = r.semester_id
    JOIN academic_years ay ON ay.id = r.academic_year_id
    JOIN subjects sub ON sub.id = r.subject_id
    JOIN topics t ON t.id = r.topic_id
    LEFT JOIN faculty f ON f.id = r.faculty_id
    JOIN users submitter ON submitter.id = r.submitted_by_user_id
    LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
    WHERE 1=1
  `;
  const params: string[] = [];
  if (statusFilter === 'PENDING' || statusFilter === 'APPROVED' || statusFilter === 'REJECTED') {
    sql += ' AND r.status = ?';
    params.push(statusFilter);
  }
  sql += " ORDER BY CASE r.status WHEN 'PENDING' THEN 0 ELSE 1 END ASC, r.id DESC";

  const requests = db.prepare(sql).all(...params);
  const countsRows = db
    .prepare('SELECT status, COUNT(*) as c FROM marks_submission_requests GROUP BY status')
    .all() as Array<{ status: string; c: number }>;
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const row of countsRows) {
    if (row.status === 'PENDING' || row.status === 'APPROVED' || row.status === 'REJECTED') {
      counts[row.status] = row.c;
    }
  }

  res.json({ requests, counts });
});

router.post('/marks-requests/:id/approve', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const reqRow = db
    .prepare('SELECT * FROM marks_submission_requests WHERE id = ?')
    .get(requestId) as
    | {
        id: number;
        submitted_by_user_id: number;
        student_id: number;
        subject_id: number;
        topic_id: number;
        semester_id: number;
        academic_year_id: number;
        department_id: number | null;
        offering_id: number | null;
        academic_session: string | null;
        attempt_number: number | null;
        target_assessment_id: number | null;
        term_phase: 'Current' | 'Previous';
        proposed_ia1: number;
        proposed_ia2: number;
        proposed_quiz: number;
        proposed_assignment: number;
        proposed_topic_test: number;
        faculty_reason: string;
        status: string;
      }
    | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Marks submission request not found.' });
    return;
  }
  if (reqRow.status !== 'PENDING') {
    res.status(400).json({ error: `Request #${requestId} has already been ${reqRow.status.toLowerCase()}.` });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const check = validateMarksValues({
    ia1: body.ia1 ?? reqRow.proposed_ia1,
    ia2: body.ia2 ?? reqRow.proposed_ia2,
    quiz: body.quiz ?? reqRow.proposed_quiz,
    assignment: body.assignment ?? reqRow.proposed_assignment,
    topic_test: body.topic_test ?? reqRow.proposed_topic_test,
  });
  if (!check.valid || !check.values) {
    res.status(400).json({ error: check.error || 'Submitted marks exceed configured maximums.' });
    return;
  }

  const adminComment = String(body.admin_comment || 'Approved by administrator').trim();
  const student = db
    .prepare('SELECT id, user_id, name, usn FROM students WHERE id = ?')
    .get(reqRow.student_id) as { id: number; user_id: number | null; name: string; usn: string } | undefined;
  const subject = db
    .prepare(`
      SELECT s.id, s.code, s.name, s.department_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session, co.id as offering_id
      FROM subjects s
      LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
      WHERE s.id = ?
    `)
    .get(reqRow.subject_id) as
    | { id: number; code: string; name: string; department_id: number; academic_session: string; offering_id: number | null }
    | undefined;
  const topic = db.prepare('SELECT name FROM topics WHERE id = ?').get(reqRow.topic_id) as { name: string } | undefined;

  const semRow = db.prepare('SELECT name FROM semesters WHERE id = ?').get(reqRow.semester_id) as { name: string } | undefined;

  const applied = db.transaction(() => {
    const resApply = applyOfficialMarksUpdate({
      assessmentRecordId: reqRow.target_assessment_id || undefined,
      studentId: reqRow.student_id,
      subjectId: reqRow.subject_id,
      topicId: reqRow.topic_id,
      semesterId: reqRow.semester_id,
      academicYearId: reqRow.academic_year_id,
      departmentId: reqRow.department_id ?? subject?.department_id,
      offeringId: reqRow.offering_id ?? subject?.offering_id ?? undefined,
      academicSession: reqRow.academic_session || subject?.academic_session || '2026-27',
      attemptNumber: reqRow.attempt_number || 1,
      termPhase: reqRow.term_phase,
      marks: check.values!,
      source: 'faculty_approved',
      actionType: 'faculty_approved',
      actorUserId: req.user!.id,
      actorName: req.user!.name,
      actorRole: 'admin',
      reason: `Approved faculty submission #${requestId}${reqRow.faculty_reason ? `: ${reqRow.faculty_reason}` : ''}`,
    });

    db.prepare(`
      UPDATE marks_submission_requests
      SET status = 'APPROVED',
          proposed_ia1 = ?,
          proposed_ia2 = ?,
          proposed_quiz = ?,
          proposed_assignment = ?,
          proposed_topic_test = ?,
          proposed_average = ?,
          admin_comment = ?,
          reviewed_by = ?,
          reviewed_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      check.values!.ia1,
      check.values!.ia2,
      check.values!.quiz,
      check.values!.assignment,
      check.values!.topic_test,
      check.normalizedAverage || 0,
      adminComment,
      req.user!.id,
      requestId
    );

    createNotification({
      recipientUserId: reqRow.submitted_by_user_id,
      recipientRole: 'faculty',
      title: 'Marks Submission Approved',
      message: `Your marks submission for ${student?.name || 'Student'} (${student?.usn || ''}) in ${subject?.code || 'Subject'} · ${topic?.name || 'Topic'} was approved and published.`,
      category: 'marks_approval',
      relatedSubjectId: reqRow.subject_id,
      actionUrl: 'upload',
    });

    if (student?.user_id) {
      createNotification({
        recipientUserId: student.user_id,
        recipientRole: 'student',
        title: 'Assessment Marks Published',
        message: `Your approved academic marks for ${subject?.name || 'Course'} (${subject?.code || 'Subject'}), ${semRow?.name || 'current semester'}, are now live in your Academic Performance dashboard.`,
        category: 'assessment_update',
        relatedSubjectId: reqRow.subject_id,
        actionUrl: 'performance',
      });
    }

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'Approved Faculty Marks Submission',
      `Published ${subject?.code || ''} marks for ${student?.name || ''} (${student?.usn || ''}).`
    );

    return resApply;
  })();

  emitAcademicSyncEvent({
    studentId: reqRow.student_id,
    studentUserId: student?.user_id ?? null,
    subjectId: reqRow.subject_id,
    semesterId: reqRow.semester_id,
    action: 'faculty_marks_approved',
  });

  res.json({
    ok: true,
    analyticsStatus: applied.analyticsStatus,
    message: 'Faculty marks submission approved and published to official records.',
  });
});

router.post('/marks-requests/:id/reject', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const { reason } = req.body as { reason?: string };
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    res.status(400).json({ error: 'Please provide a rejection reason for the faculty member.' });
    return;
  }

  const reqRow = db
    .prepare('SELECT * FROM marks_submission_requests WHERE id = ?')
    .get(requestId) as
    | {
        id: number;
        submitted_by_user_id: number;
        student_id: number;
        subject_id: number;
        topic_id: number;
        status: string;
      }
    | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Marks submission request not found.' });
    return;
  }
  if (reqRow.status !== 'PENDING') {
    res.status(400).json({ error: `Request #${requestId} has already been ${reqRow.status.toLowerCase()}.` });
    return;
  }

  const student = db.prepare('SELECT name, usn FROM students WHERE id = ?').get(reqRow.student_id) as
    | { name: string; usn: string }
    | undefined;
  const subject = db.prepare('SELECT code FROM subjects WHERE id = ?').get(reqRow.subject_id) as
    | { code: string }
    | undefined;

  db.transaction(() => {
    db.prepare(`
      UPDATE marks_submission_requests
      SET status = 'REJECTED',
          admin_comment = ?,
          reviewed_by = ?,
          reviewed_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(cleanReason, req.user!.id, requestId);

    createNotification({
      recipientUserId: reqRow.submitted_by_user_id,
      recipientRole: 'faculty',
      title: 'Marks Submission Rejected',
      message: `Your marks submission for ${student?.name || 'Student'} (${student?.usn || ''}) in ${subject?.code || 'Subject'} was rejected. Reason: ${cleanReason}`,
      category: 'marks_approval',
      relatedSubjectId: reqRow.subject_id,
      actionUrl: 'upload',
    });

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'Rejected Faculty Marks Submission',
      `Rejected ${subject?.code || ''} marks for ${student?.usn || ''}: ${cleanReason}`
    );
  })();

  res.json({ ok: true, message: 'Marks submission rejected. Official student records remain unchanged.' });
});

router.post('/marks-requests/bulk-decision', (req: AuthenticatedRequest, res) => {
  const { ids, decision, reason } = req.body as {
    ids?: number[];
    decision?: 'APPROVE' | 'REJECT';
    reason?: string;
  };

  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ error: 'Select at least one submission request.' });
    return;
  }
  if (decision !== 'APPROVE' && decision !== 'REJECT') {
    res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
    return;
  }
  const cleanReason = String(reason || '').trim();
  if (decision === 'REJECT' && !cleanReason) {
    res.status(400).json({ error: 'Rejection reason is required for bulk rejection.' });
    return;
  }

  let processed = 0;
  const facultyNotify = new Map<number, { count: number; subjectIds: number[] }>();
  const studentNotify = new Map<number, { studentId: number; codes: Set<string>; subjectIds: Set<number> }>();

  try {
    db.transaction(() => {
      for (const rawId of ids) {
        const reqId = Number(rawId);
        const reqRow = db
          .prepare('SELECT * FROM marks_submission_requests WHERE id = ? AND status = ?')
          .get(reqId, 'PENDING') as
          | {
              id: number;
              submitted_by_user_id: number;
              student_id: number;
              subject_id: number;
              topic_id: number;
              semester_id: number;
              academic_year_id: number;
              department_id: number | null;
              offering_id: number | null;
              academic_session: string | null;
              attempt_number: number | null;
              target_assessment_id: number | null;
              term_phase: 'Current' | 'Previous';
              proposed_ia1: number;
              proposed_ia2: number;
              proposed_quiz: number;
              proposed_assignment: number;
              proposed_topic_test: number;
              faculty_reason: string;
            }
          | undefined;

        if (!reqRow) continue;

        const student = db
          .prepare('SELECT user_id, usn FROM students WHERE id = ?')
          .get(reqRow.student_id) as { user_id: number | null; usn: string } | undefined;
        const subject = db
          .prepare(`
            SELECT s.code, s.department_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session, co.id as offering_id
            FROM subjects s
            LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
            WHERE s.id = ?
          `)
          .get(reqRow.subject_id) as
          | { code: string; department_id: number; academic_session: string; offering_id: number | null }
          | undefined;

        if (decision === 'APPROVE') {
          const check = validateMarksValues({
            ia1: reqRow.proposed_ia1,
            ia2: reqRow.proposed_ia2,
            quiz: reqRow.proposed_quiz,
            assignment: reqRow.proposed_assignment,
            topic_test: reqRow.proposed_topic_test,
          });
          if (!check.valid || !check.values) {
            throw new Error(`Submission #${reqId} failed mark bounds validation: ${check.error}`);
          }

          applyOfficialMarksUpdate({
            assessmentRecordId: reqRow.target_assessment_id || undefined,
            studentId: reqRow.student_id,
            subjectId: reqRow.subject_id,
            topicId: reqRow.topic_id,
            semesterId: reqRow.semester_id,
            academicYearId: reqRow.academic_year_id,
            departmentId: reqRow.department_id ?? subject?.department_id,
            offeringId: reqRow.offering_id ?? subject?.offering_id ?? undefined,
            academicSession: reqRow.academic_session || subject?.academic_session || '2026-27',
            attemptNumber: reqRow.attempt_number || 1,
            termPhase: reqRow.term_phase,
            marks: check.values,
            source: 'faculty_approved',
            actionType: 'faculty_approved',
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorRole: 'admin',
            reason: `Batch approved submission #${reqId}`,
          });

          db.prepare(`
            UPDATE marks_submission_requests
            SET status = 'APPROVED', admin_comment = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')
            WHERE id = ?
          `).run(cleanReason || 'Batch approved by administrator', req.user!.id, reqId);

          if (student?.user_id && subject) {
            const entry = studentNotify.get(student.user_id) || {
              studentId: reqRow.student_id,
              codes: new Set<string>(),
              subjectIds: new Set<number>(),
            };
            entry.codes.add(subject.code);
            entry.subjectIds.add(reqRow.subject_id);
            studentNotify.set(student.user_id, entry);
          }
        } else {
          db.prepare(`
            UPDATE marks_submission_requests
            SET status = 'REJECTED', admin_comment = ?, reviewed_by = ?, reviewed_at = datetime('now'), updated_at = datetime('now')
            WHERE id = ?
          `).run(cleanReason, req.user!.id, reqId);
        }

        const fItem = facultyNotify.get(reqRow.submitted_by_user_id) || { count: 0, subjectIds: [] };
        fItem.count += 1;
        fItem.subjectIds.push(reqRow.subject_id);
        facultyNotify.set(reqRow.submitted_by_user_id, fItem);
        processed++;
      }

      for (const [facUserId, info] of facultyNotify.entries()) {
        createNotification({
          recipientUserId: facUserId,
          recipientRole: 'faculty',
          title: decision === 'APPROVE' ? 'Batch Marks Approved' : 'Batch Marks Rejected',
          message:
            decision === 'APPROVE'
              ? `${info.count} of your pending marks submission(s) were approved and published.`
              : `${info.count} of your pending marks submission(s) were rejected. Reason: ${cleanReason}`,
          category: 'marks_approval',
          relatedSubjectId: info.subjectIds[0] ?? null,
          actionUrl: 'upload',
        });
      }

      if (decision === 'APPROVE') {
        for (const [stuUserId, entry] of studentNotify.entries()) {
          createNotification({
            recipientUserId: stuUserId,
            recipientRole: 'student',
            title: 'Assessment Marks Published',
            message: `Approved academic marks for ${Array.from(entry.codes).join(', ')} are now available on your dashboard.`,
            category: 'assessment_update',
            actionUrl: 'performance',
          });
        }
      }

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        decision === 'APPROVE' ? 'Batch Approved Marks Submissions' : 'Batch Rejected Marks Submissions',
        `Processed ${processed} marks submission requests.`
      );
    })();

    if (decision === 'APPROVE') {
      for (const [stuUserId, entry] of studentNotify.entries()) {
        for (const sid of entry.subjectIds) {
          emitAcademicSyncEvent({
            studentId: entry.studentId,
            studentUserId: stuUserId,
            subjectId: sid,
            action: 'faculty_marks_batch_approved',
          });
        }
      }
    }

    res.json({ ok: true, processed, message: `${processed} request(s) ${decision === 'APPROVE' ? 'approved' : 'rejected'}.` });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Batch processing failed.' });
  }
});

// 9. Student Marks Correction Requests Review
router.get('/correction-requests', (req, res) => {
  const statusFilter = String(req.query.status || 'all').toUpperCase();
  let sql = `
    SELECT cr.*,
           s.name as student_name, s.usn, s.section,
           d.code as department_code,
           sem.name as semester_name, sem.number as semester_number,
           sub.code as subject_code, sub.name as subject_name,
           t.name as topic_name,
           ar_rec.ia1 as current_ia1, ar_rec.ia2 as current_ia2, ar_rec.quiz as current_quiz,
           ar_rec.assignment as current_assignment, ar_rec.topic_test as current_topic_test,
           ar_rec.average_score as current_average_score,
           reviewer.name as reviewer_name
    FROM marks_correction_requests cr
    JOIN students s ON s.id = cr.student_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = cr.semester_id
    JOIN subjects sub ON sub.id = cr.subject_id
    LEFT JOIN topics t ON t.id = cr.topic_id
    LEFT JOIN assessment_records ar_rec ON ar_rec.id = cr.assessment_record_id
    LEFT JOIN users reviewer ON reviewer.id = cr.reviewed_by
    WHERE cr.assigned_faculty_id IS NULL AND COALESCE(cr.request_kind, 'legacy_admin') != 'revaluation'
  `;
  const params: string[] = [];
  if (statusFilter === 'PENDING' || statusFilter === 'APPROVED' || statusFilter === 'REJECTED') {
    sql += ' AND cr.status = ?';
    params.push(statusFilter);
  }
  sql += " ORDER BY CASE cr.status WHEN 'PENDING' THEN 0 ELSE 1 END ASC, cr.id DESC";

  const requests = db.prepare(sql).all(...params);
  const countsRows = db
    .prepare(`
      SELECT status, COUNT(*) as c
      FROM marks_correction_requests
      WHERE assigned_faculty_id IS NULL AND COALESCE(request_kind, 'legacy_admin') != 'revaluation'
      GROUP BY status
    `)
    .all() as Array<{ status: string; c: number }>;
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const row of countsRows) {
    if (row.status === 'PENDING' || row.status === 'APPROVED' || row.status === 'REJECTED') {
      counts[row.status] = row.c;
    }
  }

  res.json({ requests, counts });
});

router.post('/correction-requests/:id/approve', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const reqRow = db
    .prepare('SELECT * FROM marks_correction_requests WHERE id = ?')
    .get(requestId) as
    | {
        id: number;
        student_id: number;
        requested_by_user_id: number;
        subject_id: number;
        semester_id: number;
        topic_id: number | null;
        department_id: number | null;
        offering_id: number | null;
        attempt_number: number | null;
        assessment_record_id: number | null;
        assessment_type: 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';
        displayed_marks: number;
        requested_marks: number | null;
        explanation: string;
        status: string;
        assigned_faculty_id: number | null;
        request_kind: string | null;
      }
    | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Correction request not found.' });
    return;
  }
  if (reqRow.assigned_faculty_id !== null || reqRow.request_kind === 'revaluation') {
    res.status(403).json({
      error: 'This revaluation application is routed directly to the assigned subject faculty and must be reviewed in the Faculty Portal.',
    });
    return;
  }
  if (reqRow.status !== 'PENDING') {
    res.status(400).json({ error: `Correction request #${requestId} is already ${reqRow.status.toLowerCase()}.` });
    return;
  }

  const body = (req.body || {}) as Record<string, unknown>;
  const adminComment = String(body.admin_comment || 'Correction verified and applied by administrator').trim();

  const student = db
    .prepare('SELECT id, user_id, name, usn, academic_year_id FROM students WHERE id = ?')
    .get(reqRow.student_id) as { id: number; user_id: number | null; name: string; usn: string; academic_year_id: number } | undefined;
  const subject = db
    .prepare(`
      SELECT s.id, s.code, s.name, s.department_id, s.semester_id,
             COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session, co.id as offering_id
      FROM subjects s
      LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
      WHERE s.id = ?
    `)
    .get(reqRow.subject_id) as
    | { id: number; code: string; name: string; department_id: number; semester_id: number; academic_session: string; offering_id: number | null }
    | undefined;

  if (!student || !subject) {
    res.status(404).json({ error: 'Student or subject no longer exists.' });
    return;
  }

  const semRow = db
    .prepare('SELECT academic_year_id FROM semesters WHERE id = ?')
    .get(reqRow.semester_id) as { academic_year_id: number | null } | undefined;
  const academicYearId = semRow?.academic_year_id || student.academic_year_id;

  // Locate target assessment record(s)
  let targetRecords: Array<{
    id: number;
    topic_id: number;
    semester_id: number;
    academic_year_id: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
  }> = [];

  if (reqRow.assessment_record_id) {
    const rec = db.prepare('SELECT * FROM assessment_records WHERE id = ?').get(reqRow.assessment_record_id) as
      | (typeof targetRecords)[number]
      | undefined;
    if (rec) targetRecords = [rec];
  } else if (reqRow.topic_id) {
    const rec = db
      .prepare("SELECT * FROM assessment_records WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND term_phase = 'Current'")
      .get(reqRow.student_id, reqRow.subject_id, reqRow.topic_id, reqRow.semester_id) as (typeof targetRecords)[number] | undefined;
    if (rec) targetRecords = [rec];
  } else {
    targetRecords = db
      .prepare("SELECT * FROM assessment_records WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND term_phase = 'Current' ORDER BY id ASC")
      .all(reqRow.student_id, reqRow.subject_id, reqRow.semester_id) as typeof targetRecords;
  }

  if (targetRecords.length === 0) {
    // Fallback to first topic of subject or create one if student had no record yet
    let topic = db
      .prepare('SELECT id FROM topics WHERE subject_id = ? ORDER BY unit_number ASC LIMIT 1')
      .get(reqRow.subject_id) as { id: number } | undefined;
    if (!topic) {
      const tid = Number(
        db.prepare('INSERT INTO topics (subject_id, name, unit_number, description, offering_id, department_id, semester_id) VALUES (?, ?, 1, ?, ?, ?, ?)')
          .run(reqRow.subject_id, 'General Assessment', 'Created during marks correction approval', subject.offering_id, subject.department_id, subject.semester_id).lastInsertRowid
      );
      topic = { id: tid };
    }
    targetRecords = [
      {
        id: 0,
        topic_id: topic.id,
        semester_id: reqRow.semester_id,
        academic_year_id: academicYearId,
        ia1: 0,
        ia2: 0,
        quiz: 0,
        assignment: 0,
        topic_test: 0,
      },
    ];
  }

  const singleUpdatedMark =
    body.updated_marks !== undefined && body.updated_marks !== '' && body.updated_marks !== null
      ? Number(body.updated_marks)
      : reqRow.requested_marks !== null
        ? Number(reqRow.requested_marks)
        : null;

  const hasFullVector =
    body.ia1 !== undefined ||
    body.ia2 !== undefined ||
    body.quiz !== undefined ||
    body.assignment !== undefined ||
    body.topic_test !== undefined;

  try {
    db.transaction(() => {
      const recordsToUpdate = hasFullVector || reqRow.topic_id || reqRow.assessment_record_id ? [targetRecords[0]] : targetRecords;

      for (const rec of recordsToUpdate) {
        const nextPayload = {
          ia1: body.ia1 !== undefined ? Number(body.ia1) : rec.ia1,
          ia2: body.ia2 !== undefined ? Number(body.ia2) : rec.ia2,
          quiz: body.quiz !== undefined ? Number(body.quiz) : rec.quiz,
          assignment: body.assignment !== undefined ? Number(body.assignment) : rec.assignment,
          topic_test: body.topic_test !== undefined ? Number(body.topic_test) : rec.topic_test,
        };

        if (!hasFullVector && singleUpdatedMark !== null) {
          if (reqRow.assessment_type === 'IA1') nextPayload.ia1 = singleUpdatedMark;
          else if (reqRow.assessment_type === 'IA2') nextPayload.ia2 = singleUpdatedMark;
          else if (reqRow.assessment_type === 'Quiz') nextPayload.quiz = singleUpdatedMark;
          else if (reqRow.assessment_type === 'Assignment') nextPayload.assignment = singleUpdatedMark;
          else if (reqRow.assessment_type === 'Topic_Test') nextPayload.topic_test = singleUpdatedMark;
        }

        const check = validateMarksValues(nextPayload);
        if (!check.valid || !check.values) {
          throw new Error(check.error || 'Corrected marks exceed configured maximums.');
        }

        applyOfficialMarksUpdate({
          assessmentRecordId: rec.id > 0 ? rec.id : undefined,
          studentId: reqRow.student_id,
          subjectId: reqRow.subject_id,
          topicId: rec.topic_id,
          semesterId: reqRow.semester_id,
          academicYearId,
          departmentId: reqRow.department_id ?? subject.department_id,
          offeringId: reqRow.offering_id ?? subject.offering_id ?? undefined,
          academicSession: subject.academic_session,
          attemptNumber: reqRow.attempt_number || 1,
          termPhase: 'Current',
          marks: check.values,
          source: 'correction_approved',
          actionType: 'student_correction_approved',
          actorUserId: req.user!.id,
          actorName: req.user!.name,
          actorRole: 'admin',
          reason: `Approved student correction request #${requestId}: ${adminComment}`,
        });
      }

      db.prepare(`
        UPDATE marks_correction_requests
        SET status = 'APPROVED',
            admin_comment = ?,
            reviewed_by = ?,
            reviewed_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(adminComment, req.user!.id, requestId);

      createNotification({
        recipientUserId: reqRow.requested_by_user_id,
        recipientRole: 'student',
        title: 'Marks Correction Approved',
        message: `Your marks correction request for ${subject.code} (${reqRow.assessment_type.replace('_', ' ')}) was approved. Your scores and analytics have been updated.${adminComment ? ` Admin note: ${adminComment}` : ''}`,
        category: 'marks_correction',
        relatedSubjectId: reqRow.subject_id,
        actionUrl: 'performance',
      });

      logActivity(
        req.user!.id,
        req.user!.name,
        'admin',
        'Approved Marks Correction Request',
        `Updated ${subject.code} (${reqRow.assessment_type}) marks for ${student.name} (${student.usn}).`
      );
    })();

    emitAcademicSyncEvent({
      studentId: reqRow.student_id,
      studentUserId: student.user_id ?? reqRow.requested_by_user_id,
      subjectId: reqRow.subject_id,
      semesterId: reqRow.semester_id,
      action: 'correction_request_approved',
    });

    res.json({ ok: true, message: 'Correction request approved and official marks updated.' });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to approve correction request.' });
  }
});

router.post('/correction-requests/:id/reject', (req: AuthenticatedRequest, res) => {
  const requestId = Number(req.params.id);
  const { reason } = req.body as { reason?: string };
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) {
    res.status(400).json({ error: 'Please provide an explanation for rejecting the correction request.' });
    return;
  }

  const reqRow = db
    .prepare('SELECT * FROM marks_correction_requests WHERE id = ?')
    .get(requestId) as
    | {
        id: number;
        student_id: number;
        requested_by_user_id: number;
        subject_id: number;
        assessment_type: string;
        status: string;
        assigned_faculty_id: number | null;
        request_kind: string | null;
      }
    | undefined;

  if (!reqRow) {
    res.status(404).json({ error: 'Correction request not found.' });
    return;
  }
  if (reqRow.assigned_faculty_id !== null || reqRow.request_kind === 'revaluation') {
    res.status(403).json({
      error: 'This revaluation application is routed directly to the assigned subject faculty and must be reviewed in the Faculty Portal.',
    });
    return;
  }
  if (reqRow.status !== 'PENDING') {
    res.status(400).json({ error: `Correction request #${requestId} has already been ${reqRow.status.toLowerCase()}.` });
    return;
  }

  const subject = db.prepare('SELECT code FROM subjects WHERE id = ?').get(reqRow.subject_id) as
    | { code: string }
    | undefined;
  const student = db.prepare('SELECT name, usn FROM students WHERE id = ?').get(reqRow.student_id) as
    | { name: string; usn: string }
    | undefined;

  db.transaction(() => {
    db.prepare(`
      UPDATE marks_correction_requests
      SET status = 'REJECTED',
          admin_comment = ?,
          reviewed_by = ?,
          reviewed_at = datetime('now'),
          updated_at = datetime('now')
      WHERE id = ?
    `).run(cleanReason, req.user!.id, requestId);

    createNotification({
      recipientUserId: reqRow.requested_by_user_id,
      recipientRole: 'student',
      title: 'Marks Correction Request Declined',
      message: `Your correction request for ${subject?.code || 'Course'} (${reqRow.assessment_type.replace('_', ' ')}) was declined. Reason: ${cleanReason}`,
      category: 'marks_correction',
      relatedSubjectId: reqRow.subject_id,
      actionUrl: 'performance',
    });

    logActivity(
      req.user!.id,
      req.user!.name,
      'admin',
      'Rejected Marks Correction Request',
      `Declined ${subject?.code || ''} correction from ${student?.name || ''} (${student?.usn || ''}): ${cleanReason}`
    );
  })();

  res.json({ ok: true, message: 'Correction request declined. Official marks remain unchanged.' });
});

export default router;
