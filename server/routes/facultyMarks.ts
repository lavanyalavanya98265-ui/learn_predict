import { Router } from 'express';
import { db, logActivity, getAnalyticsConfig } from '../db.ts';
import { type AuthenticatedRequest } from '../auth.ts';
import { createNotification } from '../notifications.ts';
import { applyOfficialMarksUpdate, validateMarksValues } from '../marksService.ts';
import { emitAcademicSyncEvent } from '../realtime.ts';

export interface FacultyScopeChecker {
  assignments: Array<{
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
  }>;
  subjectIds: number[];
  canAccessSubject: (subjectId: number, studentSection?: string | null, topicId?: number | null) => boolean;
  isStudentInAssignedScope: (subjectId: number, studentSection?: string | null) => boolean;
  filterSubjectIds: (opts: { subjectId?: number | null; semesterId?: number | null; offeringId?: number | null }) => number[];
  getSectionLabelForSubject: (subjectId: number) => string;
  getTopicIdsForSubject: (subjectId: number) => number[];
}

interface SubjectMetaRow {
  id: number;
  code: string;
  name: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  academic_year_id: number | null;
  academic_year_label: string;
  academic_session: string;
  regulation: string;
  offering_id: number | null;
}

interface StudentRow {
  id: number;
  user_id: number | null;
  name: string;
  usn: string;
  email: string;
  section: string;
  department_id: number;
  department_code: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  academic_year_id: number;
}

function getEffectiveAcademicYearId(subject: { academic_year_id: number | null; semester_id: number }, studentAcademicYearId?: number | null): number {
  if (subject.academic_year_id) return subject.academic_year_id;
  if (studentAcademicYearId) return studentAcademicYearId;
  const fallback = db.prepare('SELECT id FROM academic_years ORDER BY is_current DESC, year_number ASC LIMIT 1').get() as
    | { id: number }
    | undefined;
  return fallback?.id || 1;
}

function isStudentEnrolledInSubject(
  student: { id: number; department_id: number; semester_id: number },
  subject: { id: number; department_id: number; semester_id: number }
): boolean {
  const enrolled = db
    .prepare(`
      SELECT 1 FROM student_enrollments
      WHERE student_id = ? AND subject_id = ? AND status IN ('active', 'backlog', 'completed')
      LIMIT 1
    `)
    .get(student.id, subject.id);
  if (enrolled) return true;

  const hasRecord = db
    .prepare(`
      SELECT 1 FROM assessment_records
      WHERE student_id = ? AND subject_id = ?
      LIMIT 1
    `)
    .get(student.id, subject.id);
  if (hasRecord) return true;

  const hasSummary = db
    .prepare(`
      SELECT 1 FROM academic_records
      WHERE student_id = ? AND subject_id = ?
      LIMIT 1
    `)
    .get(student.id, subject.id);
  if (hasSummary) return true;

  return student.department_id === subject.department_id && student.semester_id === subject.semester_id;
}

function getEnrolledStudentsForSubject(
  subject: { id: number; department_id: number; semester_id: number },
  scope: FacultyScopeChecker
): StudentRow[] {
  const rows = db
    .prepare(`
      SELECT DISTINCT s.id, s.user_id, s.name, s.usn, s.email,
             COALESCE(NULLIF(s.section, ''), 'A') as section,
             s.department_id, d.code as department_code,
             s.semester_id, sem.number as semester_number, sem.name as semester_name,
             s.academic_year_id
      FROM students s
      JOIN departments d ON d.id = s.department_id
      JOIN semesters sem ON sem.id = s.semester_id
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
      ORDER BY s.usn ASC, s.name ASC
    `)
    .all(subject.id, subject.id, subject.id, subject.department_id, subject.semester_id) as StudentRow[];

  return rows.filter((st) => scope.isStudentInAssignedScope(subject.id, st.section));
}

function getSubjectMeta(subjectId: number): SubjectMetaRow | undefined {
  return db
    .prepare(`
      SELECT sub.id, sub.code, sub.name,
             sub.department_id, d.code as department_code, d.name as department_name,
             sub.semester_id, sem.number as semester_number, sem.name as semester_name,
             sem.academic_year_id,
             COALESCE(ay.label, '') as academic_year_label,
             COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
             COALESCE(NULLIF(sub.regulation, ''), 'R2022') as regulation,
             co.id as offering_id
      FROM subjects sub
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      WHERE sub.id = ?
    `)
    .get(subjectId) as SubjectMetaRow | undefined;
}

export function createFacultyMarksRouter(
  getFacultyScope: (userId: number, role: string) => FacultyScopeChecker
): Router {
  const router = Router();

  // 1. Get assigned subjects, enrolled students, marks, topics, and subject-wise analytics
  router.get('/marks', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scope = getFacultyScope(user.id, user.role);
    const cfg = getAnalyticsConfig();

    const requestedSubjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
    const semesterId = req.query.semesterId ? Number(req.query.semesterId) : null;
    const departmentId = req.query.departmentId ? Number(req.query.departmentId) : null;
    const termPhase = String(req.query.termPhase || 'Current');
    const search = String(req.query.search || '').trim().toLowerCase();

    if (requestedSubjectId !== null) {
      if (!Number.isFinite(requestedSubjectId) || requestedSubjectId <= 0) {
        res.status(400).json({ error: 'Invalid subjectId parameter.' });
        return;
      }
      if (!scope.subjectIds.includes(requestedSubjectId)) {
        res.status(403).json({ error: 'Access denied. You are not assigned to this subject.' });
        return;
      }
    }

    const maxMarks = {
      ia1_max: cfg.ia1_max,
      ia2_max: cfg.ia2_max,
      quiz_max: cfg.quiz_max,
      assignment_max: cfg.assignment_max,
      topic_test_max: cfg.topic_test_max,
    };

    if (scope.subjectIds.length === 0) {
      res.json({
        assignedSubjects: [],
        departments: [],
        semesters: [],
        selectedSubjectId: null,
        students: [],
        records: [],
        studentSummaries: [],
        topics: [],
        analytics: {
          enrolledStudents: 0,
          gradedStudents: 0,
          completionPct: 0,
          subjectAverage: 0,
          atRiskCount: 0,
          highPerformersCount: 0,
          componentAverages: { ia1: 0, ia2: 0, quiz: 0, assignment: 0, topic_test: 0 },
          tierDistribution: [],
          weakTopics: [],
        },
        maxMarks,
      });
      return;
    }

    const allPh = scope.subjectIds.map(() => '?').join(',');
    const subjectMetaRows = db
      .prepare(`
        SELECT sub.id, sub.code, sub.name,
               sub.department_id, d.code as department_code, d.name as department_name,
               sub.semester_id, sem.number as semester_number, sem.name as semester_name,
               sem.academic_year_id,
               COALESCE(ay.label, '') as academic_year_label,
               COALESCE(NULLIF(sub.academic_session, ''), '2026-27') as academic_session,
               COALESCE(NULLIF(sub.regulation, ''), 'R2022') as regulation,
               co.id as offering_id
        FROM subjects sub
        JOIN departments d ON d.id = sub.department_id
        JOIN semesters sem ON sem.id = sub.semester_id
        LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
        LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
        WHERE sub.id IN (${allPh})
        ORDER BY d.code ASC, sem.number ASC, sub.code ASC
      `)
      .all(...scope.subjectIds) as SubjectMetaRow[];

    // Build subject-level stats safely respecting section & topic scope
    const enrolledCache = new Map<number, StudentRow[]>();
    const assignedSubjects = subjectMetaRows.map((sub) => {
      const enrolled = getEnrolledStudentsForSubject(sub, scope);
      enrolledCache.set(sub.id, enrolled);
      const enrolledIds = new Set(enrolled.map((e) => e.id));

      const rawRecs = db
        .prepare(`
          SELECT student_id, topic_id, average_score, recorded_at
          FROM assessment_records
          WHERE subject_id = ? AND term_phase = 'Current'
        `)
        .all(sub.id) as Array<{ student_id: number; topic_id: number; average_score: number; recorded_at: string }>;

      const scopedRecs = rawRecs.filter(
        (r) => enrolledIds.has(r.student_id) && scope.canAccessSubject(sub.id, enrolled.find((s) => s.id === r.student_id)?.section, r.topic_id)
      );
      const gradedSet = new Set(scopedRecs.map((r) => r.student_id));
      const avg =
        scopedRecs.length > 0
          ? Number((scopedRecs.reduce((sum, r) => sum + Number(r.average_score || 0), 0) / scopedRecs.length).toFixed(1))
          : 0;

      const lastAudit = db
        .prepare(`
          SELECT created_at, actor_name, actor_role
          FROM marks_audit_logs
          WHERE subject_id = ?
          ORDER BY id DESC
          LIMIT 1
        `)
        .get(sub.id) as { created_at: string; actor_name: string; actor_role: string } | undefined;

      const lastRecTs = scopedRecs.reduce((latest, r) => (r.recorded_at > latest ? r.recorded_at : latest), '');

      return {
        ...sub,
        section_label: scope.getSectionLabelForSubject(sub.id),
        topic_ids: scope.getTopicIdsForSubject(sub.id),
        enrolled_count: enrolled.length,
        graded_students_count: gradedSet.size,
        records_count: scopedRecs.length,
        average_score: avg,
        last_updated_at: lastAudit?.created_at || lastRecTs || null,
        last_updated_by: lastAudit?.actor_name || null,
        last_updated_role: lastAudit?.actor_role || null,
      };
    });

    const departments = Array.from(
      new Map(assignedSubjects.map((s) => [s.department_id, { id: s.department_id, code: s.department_code, name: s.department_name }])).values()
    ).sort((a, b) => a.code.localeCompare(b.code));

    const semesters = Array.from(
      new Map(
        assignedSubjects.map((s) => [
          s.semester_id,
          { id: s.semester_id, number: s.semester_number, name: s.semester_name, academic_year_label: s.academic_year_label },
        ])
      ).values()
    ).sort((a, b) => a.number - b.number);

    let activeSubjects = assignedSubjects;
    if (requestedSubjectId) {
      activeSubjects = activeSubjects.filter((s) => s.id === requestedSubjectId);
    }
    if (departmentId) {
      activeSubjects = activeSubjects.filter((s) => s.department_id === departmentId);
    }
    if (semesterId) {
      activeSubjects = activeSubjects.filter((s) => s.semester_id === semesterId);
    }

    const activeSubjectIds = activeSubjects.map((s) => s.id);
    if (activeSubjectIds.length === 0) {
      res.json({
        assignedSubjects,
        departments,
        semesters,
        selectedSubjectId: requestedSubjectId,
        students: [],
        records: [],
        studentSummaries: [],
        topics: [],
        analytics: {
          enrolledStudents: 0,
          gradedStudents: 0,
          completionPct: 0,
          subjectAverage: 0,
          atRiskCount: 0,
          highPerformersCount: 0,
          componentAverages: { ia1: 0, ia2: 0, quiz: 0, assignment: 0, topic_test: 0 },
          tierDistribution: [],
          weakTopics: [],
        },
        maxMarks,
      });
      return;
    }

    const actPh = activeSubjectIds.map(() => '?').join(',');

    // Enrolled students list for selected/filtered subject(s)
    const studentsList: Array<StudentRow & { subject_id: number; subject_code: string; subject_name: string }> = [];
    const seenStuSub = new Set<string>();
    for (const sub of activeSubjects) {
      const enrolled = enrolledCache.get(sub.id) || getEnrolledStudentsForSubject(sub, scope);
      for (const st of enrolled) {
        if (search && !st.name.toLowerCase().includes(search) && !st.usn.toLowerCase().includes(search)) {
          continue;
        }
        const key = `${st.id}:${sub.id}`;
        if (!seenStuSub.has(key)) {
          seenStuSub.add(key);
          studentsList.push({
            ...st,
            subject_id: sub.id,
            subject_code: sub.code,
            subject_name: sub.name,
          });
        }
      }
    }

    // Topics strictly within active subjects and faculty topic scope
    const rawTopics = db
      .prepare(`
        SELECT t.id, t.subject_id, t.name, t.unit_number, sub.code as subject_code
        FROM topics t
        JOIN subjects sub ON sub.id = t.subject_id
        WHERE t.subject_id IN (${actPh})
        ORDER BY sub.code ASC, t.unit_number ASC, t.name ASC
      `)
      .all(...activeSubjectIds) as Array<{ id: number; subject_id: number; name: string; unit_number: number; subject_code: string }>;

    const topics = rawTopics.filter((t) => scope.canAccessSubject(t.subject_id, null, t.id));

    // Assessment records strictly within scope
    let recSql = `
      SELECT r.id, r.student_id, r.subject_id, r.topic_id, r.semester_id, r.academic_year_id,
             COALESCE(r.attempt_number, 1) as attempt_number,
             COALESCE(r.record_status, 'Active') as record_status,
             r.ia1, r.ia2, r.quiz, r.assignment, r.topic_test, r.average_score,
             r.term_phase, r.source, r.recorded_at,
             s.name as student_name, s.usn, COALESCE(NULLIF(s.section, ''), 'A') as section,
             d.id as department_id, d.code as department_code,
             sem.number as semester_number, sem.name as semester_name,
             COALESCE(ay.label, '') as academic_year_label,
             sub.code as subject_code, sub.name as subject_name,
             t.name as topic_name, t.unit_number,
             COALESCE(ar.overall_average, r.average_score) as subject_overall_average,
             COALESCE(ar.performance_category, 'N/A') as performance_category,
             COALESCE(ar.risk_level, 'Low') as risk_level
      FROM assessment_records r
      JOIN students s ON s.id = r.student_id
      JOIN subjects sub ON sub.id = r.subject_id
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = r.semester_id
      LEFT JOIN academic_years ay ON ay.id = r.academic_year_id
      JOIN topics t ON t.id = r.topic_id
      LEFT JOIN academic_records ar
        ON ar.student_id = r.student_id
       AND ar.subject_id = r.subject_id
       AND ar.semester_id = r.semester_id
       AND COALESCE(ar.attempt_number, 1) = COALESCE(r.attempt_number, 1)
      WHERE r.subject_id IN (${actPh})
    `;
    const recParams: Array<string | number> = [...activeSubjectIds];
    if (termPhase === 'Current' || termPhase === 'Previous') {
      recSql += ' AND r.term_phase = ?';
      recParams.push(termPhase);
    }
    recSql += ' ORDER BY sub.code ASC, s.usn ASC, t.unit_number ASC, r.id DESC';

    const allRecs = db.prepare(recSql).all(...recParams) as Array<{
      id: number;
      student_id: number;
      subject_id: number;
      topic_id: number;
      semester_id: number;
      academic_year_id: number;
      attempt_number: number;
      record_status: string;
      ia1: number;
      ia2: number;
      quiz: number;
      assignment: number;
      topic_test: number;
      average_score: number;
      term_phase: string;
      source: string;
      recorded_at: string;
      student_name: string;
      usn: string;
      section: string;
      department_id: number;
      department_code: string;
      semester_number: number;
      semester_name: string;
      academic_year_label: string;
      subject_code: string;
      subject_name: string;
      topic_name: string;
      unit_number: number;
      subject_overall_average: number;
      performance_category: string;
      risk_level: string;
    }>;

    const records = allRecs.filter((r) => {
      if (!scope.canAccessSubject(r.subject_id, r.section, r.topic_id)) return false;
      if (search) {
        const hit =
          r.student_name.toLowerCase().includes(search) ||
          r.usn.toLowerCase().includes(search) ||
          r.subject_code.toLowerCase().includes(search) ||
          r.topic_name.toLowerCase().includes(search);
        if (!hit) return false;
      }
      return true;
    });

    const summariesRaw = db
      .prepare(`
        SELECT ar.*, s.name as student_name, s.usn, COALESCE(NULLIF(s.section, ''), 'A') as section,
               sub.code as subject_code, sub.name as subject_name, sem.name as semester_name
        FROM academic_records ar
        JOIN students s ON s.id = ar.student_id
        JOIN subjects sub ON sub.id = ar.subject_id
        JOIN semesters sem ON sem.id = ar.semester_id
        WHERE ar.subject_id IN (${actPh})
        ORDER BY sub.code ASC, s.usn ASC
      `)
      .all(...activeSubjectIds) as Array<{
      id: number;
      student_id: number;
      subject_id: number;
      semester_id: number;
      section: string;
      student_name: string;
      usn: string;
      subject_code: string;
      subject_name: string;
      semester_name: string;
      ia1_avg: number;
      ia2_avg: number;
      quiz_avg: number;
      assignment_avg: number;
      topic_test_avg: number;
      overall_average: number;
      performance_category: string;
      risk_level: string;
      updated_at: string;
    }>;

    const studentSummaries = summariesRaw.filter((sr) => {
      if (!scope.isStudentInAssignedScope(sr.subject_id, sr.section)) return false;
      if (search) {
        return sr.student_name.toLowerCase().includes(search) || sr.usn.toLowerCase().includes(search);
      }
      return true;
    });

    // Analytics computed strictly over scoped records & students
    const enrolledUniqueCount = new Set(studentsList.map((s) => `${s.id}:${s.subject_id}`)).size;
    const gradedUniqueCount = new Set(records.map((r) => `${r.student_id}:${r.subject_id}`)).size;
    const avgOf = (vals: number[]) =>
      vals.length > 0 ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 0;

    const tierMap = new Map<string, number>();
    let atRiskCount = 0;
    let highPerformersCount = 0;
    for (const s of studentSummaries) {
      const cat = s.performance_category || 'Unclassified';
      tierMap.set(cat, (tierMap.get(cat) || 0) + 1);
      if (s.risk_level === 'High' || s.overall_average < cfg.moderate_threshold) {
        atRiskCount++;
      }
      if (s.overall_average >= cfg.strong_threshold) {
        highPerformersCount++;
      }
    }

    const topicAgg = new Map<number, { topic_id: number; topic_name: string; subject_code: string; scores: number[]; below: number }>();
    for (const r of records) {
      const curr = topicAgg.get(r.topic_id) || {
        topic_id: r.topic_id,
        topic_name: r.topic_name,
        subject_code: r.subject_code,
        scores: [],
        below: 0,
      };
      curr.scores.push(Number(r.average_score || 0));
      if (Number(r.average_score || 0) < cfg.moderate_threshold) curr.below++;
      topicAgg.set(r.topic_id, curr);
    }
    const weakTopics = Array.from(topicAgg.values())
      .map((t) => ({
        topic_id: t.topic_id,
        topic_name: t.topic_name,
        subject_code: t.subject_code,
        avg_score: avgOf(t.scores),
        below_count: t.below,
      }))
      .sort((a, b) => a.avg_score - b.avg_score)
      .slice(0, 6);

    res.json({
      assignedSubjects,
      departments,
      semesters,
      selectedSubjectId: requestedSubjectId,
      students: studentsList,
      records,
      studentSummaries,
      topics,
      analytics: {
        enrolledStudents: enrolledUniqueCount,
        gradedStudents: gradedUniqueCount,
        completionPct: enrolledUniqueCount > 0 ? Math.round((gradedUniqueCount / enrolledUniqueCount) * 100) : 0,
        subjectAverage: avgOf(records.map((r) => Number(r.average_score || 0))),
        atRiskCount,
        highPerformersCount,
        componentAverages: {
          ia1: avgOf(records.map((r) => Number(r.ia1 || 0))),
          ia2: avgOf(records.map((r) => Number(r.ia2 || 0))),
          quiz: avgOf(records.map((r) => Number(r.quiz || 0))),
          assignment: avgOf(records.map((r) => Number(r.assignment || 0))),
          topic_test: avgOf(records.map((r) => Number(r.topic_test || 0))),
        },
        tierDistribution: Array.from(tierMap.entries()).map(([category, count]) => ({ category, count })),
        weakTopics,
      },
      maxMarks,
    });
  });

  // 2. Scoped Marks Audit History for faculty's assigned subjects
  router.get('/marks/audit', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scope = getFacultyScope(user.id, user.role);
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
    const studentId = req.query.studentId ? Number(req.query.studentId) : null;
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));

    if (subjectId !== null) {
      if (!Number.isFinite(subjectId) || subjectId <= 0) {
        res.status(400).json({ error: 'Invalid subjectId parameter.' });
        return;
      }
      if (!scope.subjectIds.includes(subjectId)) {
        res.status(403).json({ error: 'Access denied. You are not assigned to this subject.' });
        return;
      }
    }

    const targetIds = subjectId ? [subjectId] : scope.subjectIds;
    if (targetIds.length === 0) {
      res.json({ logs: [] });
      return;
    }

    const ph = targetIds.map(() => '?').join(',');
    let sql = `
      SELECT l.*, s.name as student_name, s.usn, COALESCE(NULLIF(s.section, ''), 'A') as section,
             sub.code as subject_code, sub.name as subject_name,
             t.name as topic_name, sem.name as semester_name
      FROM marks_audit_logs l
      JOIN students s ON s.id = l.student_id
      JOIN subjects sub ON sub.id = l.subject_id
      LEFT JOIN topics t ON t.id = l.topic_id
      JOIN semesters sem ON sem.id = l.semester_id
      WHERE l.subject_id IN (${ph})
    `;
    const params: Array<string | number> = [...targetIds];
    if (studentId && Number.isFinite(studentId) && studentId > 0) {
      sql += ' AND l.student_id = ?';
      params.push(studentId);
    }
    sql += ' ORDER BY l.id DESC LIMIT ?';
    params.push(limit);

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    const logs = rows.filter((l) =>
      scope.canAccessSubject(Number(l.subject_id), String(l.section || ''), l.topic_id ? Number(l.topic_id) : null)
    );
    res.json({ logs });
  });

  // 3. Direct Add / Upsert Marks (strictly scoped to assigned subject, section, topic & enrolled student)
  router.post('/marks', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scope = getFacultyScope(user.id, user.role);

    const body = req.body as {
      student_id?: number | string;
      subject_id?: number | string;
      topic_id?: number | string;
      semester_id?: number | string;
      term_phase?: string;
      ia1?: number | string;
      ia2?: number | string;
      quiz?: number | string;
      assignment?: number | string;
      topic_test?: number | string;
      reason?: string;
    };

    const studentId = Number(body.student_id);
    const subjectId = Number(body.subject_id);
    const topicId = Number(body.topic_id);
    const termPhase: 'Current' | 'Previous' = body.term_phase === 'Previous' ? 'Previous' : 'Current';
    const reason = String(body.reason || 'Faculty marks entry').trim().slice(0, 400);

    if (!Number.isFinite(studentId) || studentId <= 0 || !Number.isFinite(subjectId) || subjectId <= 0 || !Number.isFinite(topicId) || topicId <= 0) {
      res.status(400).json({ error: 'Valid student, subject, and topic are required.' });
      return;
    }

    const validation = validateMarksValues({
      ia1: body.ia1,
      ia2: body.ia2,
      quiz: body.quiz,
      assignment: body.assignment,
      topic_test: body.topic_test,
    });
    if (!validation.valid || !validation.values) {
      res.status(400).json({ error: validation.error || 'Invalid marks values.' });
      return;
    }

    const subject = getSubjectMeta(subjectId);
    if (!subject) {
      res.status(404).json({ error: 'Subject not found.' });
      return;
    }
    if (!scope.subjectIds.includes(subject.id)) {
      res.status(403).json({ error: 'Access denied. You can only manage marks for subjects assigned to you.' });
      return;
    }

    const topic = db.prepare('SELECT id, subject_id, name FROM topics WHERE id = ? AND subject_id = ?').get(topicId, subject.id) as
      | { id: number; subject_id: number; name: string }
      | undefined;
    if (!topic) {
      res.status(400).json({ error: 'Selected topic does not belong to this subject.' });
      return;
    }

    const student = db
      .prepare(`
        SELECT id, user_id, name, usn, department_id, semester_id, academic_year_id,
               COALESCE(NULLIF(section, ''), 'A') as section
        FROM students
        WHERE id = ?
      `)
      .get(studentId) as
      | {
          id: number;
          user_id: number | null;
          name: string;
          usn: string;
          department_id: number;
          semester_id: number;
          academic_year_id: number;
          section: string;
        }
      | undefined;
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    if (!scope.canAccessSubject(subject.id, student.section, topic.id)) {
      res.status(403).json({
        error: 'Access denied. This student section or topic is outside your assigned teaching scope.',
      });
      return;
    }

    if (!isStudentEnrolledInSubject(student, subject)) {
      res.status(403).json({
        error: `Student ${student.usn} is not enrolled in ${subject.code} (${subject.semester_name}).`,
      });
      return;
    }

    const targetSemesterId = subject.semester_id;
    const targetAcademicYearId = getEffectiveAcademicYearId(subject, student.academic_year_id);

    const existing = db
      .prepare(`
        SELECT id FROM assessment_records
        WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND term_phase = ?
      `)
      .get(student.id, subject.id, topic.id, targetSemesterId, termPhase) as { id: number } | undefined;

    const result = applyOfficialMarksUpdate({
      assessmentRecordId: existing?.id,
      studentId: student.id,
      subjectId: subject.id,
      topicId: topic.id,
      semesterId: targetSemesterId,
      academicYearId: targetAcademicYearId,
      departmentId: subject.department_id,
      offeringId: subject.offering_id ?? undefined,
      academicSession: subject.academic_session,
      termPhase,
      marks: validation.values,
      source: 'faculty_direct',
      actionType: existing ? 'faculty_edit' : 'faculty_direct',
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role,
      reason: reason || (existing ? 'Faculty updated marks' : 'Faculty entered marks'),
    });

    if (student.user_id) {
      createNotification({
        recipientUserId: student.user_id,
        recipientRole: 'student',
        title: `Marks ${existing ? 'Updated' : 'Published'}: ${subject.code}`,
        message: `${user.name} ${existing ? 'updated' : 'entered'} your marks for ${subject.code} (${topic.name}). Average: ${result.averageScore}%.`,
        category: 'marks_update',
        relatedSubjectId: subject.id,
        actionUrl: 'performance',
      });
    }

    logActivity(
      user.id,
      user.name,
      user.role,
      existing ? 'FACULTY_MARKS_EDIT' : 'FACULTY_MARKS_ADD',
      `${existing ? 'Updated' : 'Entered'} ${subject.code} (${topic.name}) marks for ${student.usn} — avg ${result.averageScore}%`
    );

    emitAcademicSyncEvent({
      studentId: student.id,
      studentUserId: student.user_id,
      subjectId: subject.id,
      semesterId: targetSemesterId,
      action: 'faculty_marks_updated',
      message: `${subject.code} marks updated for ${student.usn}`,
    });

    res.json({
      message: `Marks ${existing ? 'updated' : 'saved'} for ${student.name} (${subject.code} · ${topic.name}).`,
      ...result,
    });
  });

  // 4. Direct Edit Existing Assessment Record (never trust client-supplied subject_id/student_id)
  router.put('/marks/:id', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scope = getFacultyScope(user.id, user.role);
    const recordId = Number(req.params.id);

    if (!Number.isFinite(recordId) || recordId <= 0) {
      res.status(400).json({ error: 'Invalid marks record ID.' });
      return;
    }

    const existing = db
      .prepare(`
        SELECT r.*, s.user_id as student_user_id, s.name as student_name, s.usn,
               COALESCE(NULLIF(s.section, ''), 'A') as section,
               sub.code as subject_code, sub.department_id as subject_department_id,
               t.name as topic_name
        FROM assessment_records r
        JOIN students s ON s.id = r.student_id
        JOIN subjects sub ON sub.id = r.subject_id
        JOIN topics t ON t.id = r.topic_id
        WHERE r.id = ?
      `)
      .get(recordId) as
      | {
          id: number;
          student_id: number;
          student_user_id: number | null;
          student_name: string;
          usn: string;
          section: string;
          subject_id: number;
          subject_code: string;
          subject_department_id: number;
          topic_id: number;
          topic_name: string;
          semester_id: number;
          academic_year_id: number;
          offering_id: number | null;
          academic_session: string | null;
          attempt_number: number | null;
          term_phase: 'Current' | 'Previous';
        }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Marks record not found.' });
      return;
    }

    if (!scope.subjectIds.includes(existing.subject_id) || !scope.canAccessSubject(existing.subject_id, existing.section, existing.topic_id)) {
      res.status(403).json({
        error: 'Access denied. You do not have permission to edit marks for this subject, section, or topic.',
      });
      return;
    }

    const body = req.body as {
      ia1?: number | string;
      ia2?: number | string;
      quiz?: number | string;
      assignment?: number | string;
      topic_test?: number | string;
      reason?: string;
    };

    const validation = validateMarksValues({
      ia1: body.ia1,
      ia2: body.ia2,
      quiz: body.quiz,
      assignment: body.assignment,
      topic_test: body.topic_test,
    });
    if (!validation.valid || !validation.values) {
      res.status(400).json({ error: validation.error || 'Invalid marks values.' });
      return;
    }

    const reason = String(body.reason || 'Faculty marks update').trim().slice(0, 400);

    const result = applyOfficialMarksUpdate({
      assessmentRecordId: existing.id,
      studentId: existing.student_id,
      subjectId: existing.subject_id,
      topicId: existing.topic_id,
      semesterId: existing.semester_id,
      academicYearId: existing.academic_year_id,
      departmentId: existing.subject_department_id,
      offeringId: existing.offering_id ?? undefined,
      academicSession: existing.academic_session ?? undefined,
      attemptNumber: existing.attempt_number || 1,
      termPhase: existing.term_phase,
      marks: validation.values,
      source: 'faculty_direct',
      actionType: 'faculty_edit',
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role,
      reason,
    });

    if (existing.student_user_id) {
      createNotification({
        recipientUserId: existing.student_user_id,
        recipientRole: 'student',
        title: `Marks Updated: ${existing.subject_code}`,
        message: `${user.name} updated your ${existing.subject_code} (${existing.topic_name}) marks. New average: ${result.averageScore}%.`,
        category: 'marks_update',
        relatedSubjectId: existing.subject_id,
        actionUrl: 'performance',
      });
    }

    logActivity(
      user.id,
      user.name,
      user.role,
      'FACULTY_MARKS_EDIT',
      `Edited ${existing.subject_code} (${existing.topic_name}) marks for ${existing.usn} — avg ${result.averageScore}%`
    );

    emitAcademicSyncEvent({
      studentId: existing.student_id,
      studentUserId: existing.student_user_id,
      subjectId: existing.subject_id,
      semesterId: existing.semester_id,
      action: 'faculty_marks_updated',
      message: `${existing.subject_code} marks updated for ${existing.usn}`,
    });

    res.json({
      message: `Updated marks for ${existing.student_name} (${existing.subject_code} · ${existing.topic_name}).`,
      ...result,
    });
  });

  // 5. Bulk Excel/CSV Upload & Direct Save (strictly scoped to assigned subject(s))
  router.post('/marks/bulk-update', (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const scope = getFacultyScope(user.id, user.role);

    const body = req.body as {
      selectedSubjectId?: number | string | null;
      reason?: string;
      rows?: Array<{
        recordId?: number | string;
        usn?: string;
        student_id?: number | string;
        subject?: string;
        subject_code?: string;
        subject_id?: number | string;
        topic?: string;
        topic_id?: number | string;
        term_phase?: string;
        IA1?: number | string;
        IA2?: number | string;
        Quiz?: number | string;
        Assignment?: number | string;
        Topic_Test?: number | string;
        ia1?: number | string;
        ia2?: number | string;
        quiz?: number | string;
        assignment?: number | string;
        topic_test?: number | string;
      }>;
    };

    const lockedSubjectId =
      body.selectedSubjectId !== undefined && body.selectedSubjectId !== null && String(body.selectedSubjectId).trim() !== ''
        ? Number(body.selectedSubjectId)
        : null;

    if (lockedSubjectId !== null) {
      if (!Number.isFinite(lockedSubjectId) || lockedSubjectId <= 0) {
        res.status(400).json({ error: 'Invalid selectedSubjectId.' });
        return;
      }
      if (!scope.subjectIds.includes(lockedSubjectId)) {
        res.status(403).json({ error: 'Access denied. You are not assigned to the selected subject.' });
        return;
      }
    }

    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      res.status(400).json({ error: 'No marks rows provided.' });
      return;
    }
    if (body.rows.length > 500) {
      res.status(400).json({ error: 'Bulk upload is limited to 500 rows per batch.' });
      return;
    }

    const lockedSubjectMeta = lockedSubjectId ? getSubjectMeta(lockedSubjectId) : undefined;
    const reason = String(body.reason || 'Faculty bulk marks upload').trim().slice(0, 400);

    let insertedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let unauthorizedCount = 0;
    const errors: Array<{ row: number; reason: string }> = [];
    const seenKeys = new Set<string>();
    const affectedStudents = new Map<number, { userId: number | null; subjectIds: Set<number>; subjectCodes: Set<string> }>();
    const affectedSubjects = new Map<number, number>(); // subjectId -> semesterId

    const findStudentByUsn = db.prepare(`
      SELECT id, user_id, name, usn, department_id, semester_id, academic_year_id,
             COALESCE(NULLIF(section, ''), 'A') as section
      FROM students
      WHERE upper(usn) = ?
    `);
    const findStudentById = db.prepare(`
      SELECT id, user_id, name, usn, department_id, semester_id, academic_year_id,
             COALESCE(NULLIF(section, ''), 'A') as section
      FROM students
      WHERE id = ?
    `);

    const tx = db.transaction(() => {
      body.rows!.forEach((raw, idx) => {
        const rowNum = idx + 1;

        const valCheck = validateMarksValues({
          ia1: raw.ia1 ?? raw.IA1,
          ia2: raw.ia2 ?? raw.IA2,
          quiz: raw.quiz ?? raw.Quiz,
          assignment: raw.assignment ?? raw.Assignment,
          topic_test: raw.topic_test ?? raw.Topic_Test,
        });
        if (!valCheck.valid || !valCheck.values) {
          skippedCount++;
          errors.push({ row: rowNum, reason: valCheck.error || 'Invalid marks values.' });
          return;
        }

        // Case A: Editing by explicit assessment recordId
        if (raw.recordId !== undefined && raw.recordId !== null && String(raw.recordId).trim() !== '') {
          const recId = Number(raw.recordId);
          if (!Number.isFinite(recId) || recId <= 0) {
            skippedCount++;
            errors.push({ row: rowNum, reason: 'Invalid record ID.' });
            return;
          }
          const existing = db
            .prepare(`
              SELECT r.*, s.user_id as student_user_id, s.usn,
                     COALESCE(NULLIF(s.section, ''), 'A') as section,
                     sub.code as subject_code, sub.department_id as subject_department_id
              FROM assessment_records r
              JOIN students s ON s.id = r.student_id
              JOIN subjects sub ON sub.id = r.subject_id
              WHERE r.id = ?
            `)
            .get(recId) as
            | {
                id: number;
                student_id: number;
                student_user_id: number | null;
                usn: string;
                section: string;
                subject_id: number;
                subject_code: string;
                subject_department_id: number;
                topic_id: number;
                semester_id: number;
                academic_year_id: number;
                offering_id: number | null;
                academic_session: string | null;
                attempt_number: number | null;
                term_phase: 'Current' | 'Previous';
              }
            | undefined;

          if (!existing) {
            skippedCount++;
            errors.push({ row: rowNum, reason: `Record #${recId} not found.` });
            return;
          }

          if (lockedSubjectId && existing.subject_id !== lockedSubjectId) {
            unauthorizedCount++;
            skippedCount++;
            errors.push({ row: rowNum, reason: `Record #${recId} does not belong to the selected subject.` });
            return;
          }

          if (!scope.subjectIds.includes(existing.subject_id) || !scope.canAccessSubject(existing.subject_id, existing.section, existing.topic_id)) {
            unauthorizedCount++;
            skippedCount++;
            errors.push({ row: rowNum, reason: `Access denied for ${existing.subject_code} (${existing.usn}).` });
            return;
          }

          const batchKey = `rec:${existing.id}`;
          if (seenKeys.has(batchKey)) {
            skippedCount++;
            errors.push({ row: rowNum, reason: `Duplicate row for record #${existing.id}.` });
            return;
          }
          seenKeys.add(batchKey);

          applyOfficialMarksUpdate({
            assessmentRecordId: existing.id,
            studentId: existing.student_id,
            subjectId: existing.subject_id,
            topicId: existing.topic_id,
            semesterId: existing.semester_id,
            academicYearId: existing.academic_year_id,
            departmentId: existing.subject_department_id,
            offeringId: existing.offering_id ?? undefined,
            academicSession: existing.academic_session ?? undefined,
            attemptNumber: existing.attempt_number || 1,
            termPhase: existing.term_phase,
            marks: valCheck.values,
            source: 'faculty_bulk',
            actionType: 'faculty_bulk',
            actorUserId: user.id,
            actorName: user.name,
            actorRole: user.role,
            reason,
          });
          updatedCount++;
          affectedSubjects.set(existing.subject_id, existing.semester_id);
          const entry = affectedStudents.get(existing.student_id) || {
            userId: existing.student_user_id,
            subjectIds: new Set<number>(),
            subjectCodes: new Set<string>(),
          };
          entry.subjectIds.add(existing.subject_id);
          entry.subjectCodes.add(existing.subject_code);
          affectedStudents.set(existing.student_id, entry);
          return;
        }

        // Case B: CSV / Excel row by USN (or student_id), subject, topic
        const usnStr = String(raw.usn || '').trim().toUpperCase();
        const studentIdRaw = raw.student_id;
        const student = (usnStr
          ? findStudentByUsn.get(usnStr)
          : studentIdRaw !== undefined && /^\d+$/.test(String(studentIdRaw).trim())
            ? findStudentById.get(Number(studentIdRaw))
            : studentIdRaw
              ? findStudentByUsn.get(String(studentIdRaw).trim().toUpperCase())
              : undefined) as
          | {
              id: number;
              user_id: number | null;
              name: string;
              usn: string;
              department_id: number;
              semester_id: number;
              academic_year_id: number;
              section: string;
            }
          | undefined;

        if (!student) {
          skippedCount++;
          errors.push({ row: rowNum, reason: `Student "${usnStr || studentIdRaw || ''}" not found.` });
          return;
        }

        let targetSubject: SubjectMetaRow | undefined;
        const subjIdRaw = raw.subject_id !== undefined && String(raw.subject_id).trim() !== '' ? Number(raw.subject_id) : null;
        const subjText = String(raw.subject_code || raw.subject || '').trim();

        if (subjIdRaw && Number.isFinite(subjIdRaw)) {
          targetSubject = getSubjectMeta(subjIdRaw);
        } else if (subjText) {
          const matches = db
            .prepare(`
              SELECT sub.id
              FROM subjects sub
              WHERE upper(sub.code) = ? OR lower(sub.name) = ?
            `)
            .all(subjText.toUpperCase(), subjText.toLowerCase()) as Array<{ id: number }>;

          if (matches.length === 1) {
            targetSubject = getSubjectMeta(matches[0].id);
          } else if (matches.length > 1) {
            const scopedMatches = matches.filter((m) => scope.subjectIds.includes(m.id));
            if (lockedSubjectId && matches.some((m) => m.id === lockedSubjectId)) {
              targetSubject = lockedSubjectMeta;
            } else if (scopedMatches.length === 1) {
              targetSubject = getSubjectMeta(scopedMatches[0].id);
            } else {
              skippedCount++;
              errors.push({ row: rowNum, reason: `Subject "${subjText}" is ambiguous. Use the exact subject code.` });
              return;
            }
          }
        } else if (lockedSubjectMeta) {
          targetSubject = lockedSubjectMeta;
        }

        if (!targetSubject) {
          skippedCount++;
          errors.push({ row: rowNum, reason: `Subject "${subjText || subjIdRaw || ''}" not found.` });
          return;
        }

        if (lockedSubjectId && targetSubject.id !== lockedSubjectId) {
          unauthorizedCount++;
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Row targets ${targetSubject.code}, which does not match selected subject ${lockedSubjectMeta?.code || lockedSubjectId}.`,
          });
          return;
        }

        if (!scope.subjectIds.includes(targetSubject.id)) {
          unauthorizedCount++;
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Access denied. You are not assigned to subject ${targetSubject.code}.`,
          });
          return;
        }

        const topicIdRaw = raw.topic_id !== undefined && String(raw.topic_id).trim() !== '' ? Number(raw.topic_id) : null;
        const topicText = String(raw.topic || '').trim();
        let topicRow: { id: number; name: string } | undefined;

        if (topicIdRaw && Number.isFinite(topicIdRaw)) {
          topicRow = db
            .prepare('SELECT id, name FROM topics WHERE id = ? AND subject_id = ?')
            .get(topicIdRaw, targetSubject.id) as { id: number; name: string } | undefined;
        } else if (topicText) {
          topicRow = db
            .prepare('SELECT id, name FROM topics WHERE subject_id = ? AND lower(name) = ?')
            .get(targetSubject.id, topicText.toLowerCase()) as { id: number; name: string } | undefined;
        } else {
          topicRow = db
            .prepare('SELECT id, name FROM topics WHERE subject_id = ? ORDER BY unit_number ASC, id ASC LIMIT 1')
            .get(targetSubject.id) as { id: number; name: string } | undefined;
        }

        if (!topicRow) {
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Topic "${topicText || topicIdRaw || ''}" not found in ${targetSubject.code}.`,
          });
          return;
        }

        if (!scope.canAccessSubject(targetSubject.id, student.section, topicRow.id)) {
          unauthorizedCount++;
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Access denied. ${student.usn} (Section ${student.section}) or topic "${topicRow.name}" is outside your scope.`,
          });
          return;
        }

        if (!isStudentEnrolledInSubject(student, targetSubject)) {
          unauthorizedCount++;
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Student ${student.usn} is not enrolled in ${targetSubject.code}.`,
          });
          return;
        }

        const termPhase: 'Current' | 'Previous' = raw.term_phase === 'Previous' ? 'Previous' : 'Current';
        const batchKey = `${student.id}:${targetSubject.id}:${topicRow.id}:${targetSubject.semester_id}:${termPhase}`;
        if (seenKeys.has(batchKey)) {
          skippedCount++;
          errors.push({
            row: rowNum,
            reason: `Duplicate entry for ${student.usn} · ${targetSubject.code} · ${topicRow.name} in uploaded file.`,
          });
          return;
        }
        seenKeys.add(batchKey);

        const existing = db
          .prepare(`
            SELECT id FROM assessment_records
            WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND term_phase = ?
          `)
          .get(student.id, targetSubject.id, topicRow.id, targetSubject.semester_id, termPhase) as { id: number } | undefined;

        applyOfficialMarksUpdate({
          assessmentRecordId: existing?.id,
          studentId: student.id,
          subjectId: targetSubject.id,
          topicId: topicRow.id,
          semesterId: targetSubject.semester_id,
          academicYearId: getEffectiveAcademicYearId(targetSubject, student.academic_year_id),
          departmentId: targetSubject.department_id,
          offeringId: targetSubject.offering_id ?? undefined,
          academicSession: targetSubject.academic_session,
          termPhase,
          marks: valCheck.values,
          source: 'faculty_bulk',
          actionType: 'faculty_bulk',
          actorUserId: user.id,
          actorName: user.name,
          actorRole: user.role,
          reason,
        });

        if (existing) updatedCount++;
        else insertedCount++;

        affectedSubjects.set(targetSubject.id, targetSubject.semester_id);
        const entry = affectedStudents.get(student.id) || {
          userId: student.user_id,
          subjectIds: new Set<number>(),
          subjectCodes: new Set<string>(),
        };
        entry.subjectIds.add(targetSubject.id);
        entry.subjectCodes.add(targetSubject.code);
        affectedStudents.set(student.id, entry);
      });
    });

    tx();

    if (insertedCount === 0 && updatedCount === 0 && unauthorizedCount > 0) {
      res.status(403).json({
        error: 'Access denied. None of the submitted rows were authorized for your assigned subjects.',
        insertedCount,
        updatedCount,
        skippedCount,
        unauthorizedCount,
        errors,
      });
      return;
    }

    // Notify affected students & emit realtime sync
    const notifiedStudentIds: number[] = [];
    for (const [stuId, info] of affectedStudents.entries()) {
      notifiedStudentIds.push(stuId);
      if (info.userId) {
        const codes = Array.from(info.subjectCodes).join(', ');
        createNotification({
          recipientUserId: info.userId,
          recipientRole: 'student',
          title: `Marks Updated: ${codes}`,
          message: `${user.name} published updated assessment marks for ${codes}.`,
          category: 'marks_update',
          relatedSubjectId: Array.from(info.subjectIds)[0] ?? null,
          actionUrl: 'performance',
        });
      }
    }

    for (const [subId, semId] of affectedSubjects.entries()) {
      emitAcademicSyncEvent({
        studentIds: notifiedStudentIds,
        subjectId: subId,
        semesterId: semId,
        action: 'faculty_bulk_marks_updated',
        message: `Faculty bulk upload updated marks (${insertedCount} added, ${updatedCount} updated).`,
      });
    }

    if (insertedCount > 0 || updatedCount > 0) {
      logActivity(
        user.id,
        user.name,
        user.role,
        'FACULTY_MARKS_BULK',
        `Bulk marks save: ${insertedCount} added, ${updatedCount} updated, ${skippedCount} skipped${unauthorizedCount > 0 ? ` (${unauthorizedCount} unauthorized)` : ''}`
      );
    }

    res.json({
      message: `Processed marks batch: ${insertedCount} added, ${updatedCount} updated${skippedCount > 0 ? `, ${skippedCount} skipped` : ''}.`,
      insertedCount,
      updatedCount,
      skippedCount,
      unauthorizedCount,
      errors,
    });
  });

  return router;
}
