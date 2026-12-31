import { Router } from 'express';
import { db, getAnalyticsConfig, logActivity } from '../db.ts';
import { getFacultyByUserId, type AuthenticatedRequest } from '../auth.ts';
import { applyOfficialMarksUpdate, validateMarksValues } from '../marksService.ts';
import { createNotification } from '../notifications.ts';
import { emitAcademicSyncEvent } from '../realtime.ts';
import { getAssessmentMaxMark, type RevaluationAssessmentType } from '../revaluationHelper.ts';
import type { FacultyScopeChecker } from './facultyMarks.ts';

interface RevaluationRow {
  id: number;
  student_id: number;
  requested_by_user_id: number;
  subject_id: number;
  semester_id: number;
  topic_id: number | null;
  assessment_record_id: number | null;
  department_id: number | null;
  offering_id: number | null;
  attempt_number: number | null;
  assigned_faculty_id: number | null;
  assigned_faculty_user_id: number | null;
  assessment_type: RevaluationAssessmentType;
  displayed_marks: number;
  max_marks: number | null;
  revised_marks: number | null;
  explanation: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  faculty_response: string;
  admin_comment: string;
  reviewed_by: number | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function createFacultyRevaluationsRouter(
  getFacultyScope: (userId: number, role: string) => FacultyScopeChecker
): Router {
  const router = Router();

  function requireAssignedFaculty(req: AuthenticatedRequest, res: import('express').Response) {
    const user = req.user!;
    if (user.role !== 'faculty') {
      res.status(403).json({
        error: 'Revaluation requests are routed directly to the assigned subject faculty.',
      });
      return null;
    }
    const faculty = getFacultyByUserId(user.id);
    if (!faculty) {
      res.status(403).json({ error: 'Faculty profile not found.' });
      return null;
    }
    return faculty;
  }

  // 1. List ONLY revaluation requests routed to this faculty member
  router.get('/revaluation-requests', (req: AuthenticatedRequest, res) => {
    const faculty = requireAssignedFaculty(req, res);
    if (!faculty) return;

    const scope = getFacultyScope(req.user!.id, req.user!.role);
    const statusFilter = String(req.query.status || 'all').toUpperCase();
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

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

    const cfg = getAnalyticsConfig();

    let sql = `
      SELECT cr.*,
             s.usn, s.name as student_name, COALESCE(NULLIF(s.section, ''), 'A') as section,
             d.code as department_code, d.name as department_name,
             sem.name as semester_name, sem.number as semester_number,
             sub.code as subject_code, sub.name as subject_name,
             t.name as topic_name, t.unit_number,
             ar_rec.ia1 as current_ia1, ar_rec.ia2 as current_ia2, ar_rec.quiz as current_quiz,
             ar_rec.assignment as current_assignment, ar_rec.topic_test as current_topic_test,
             ar_rec.average_score as current_average_score,
             reviewer.name as reviewer_name,
             COALESCE(NULLIF(cr.faculty_response, ''), cr.admin_comment, '') as faculty_response
      FROM marks_correction_requests cr
      JOIN students s ON s.id = cr.student_id
      JOIN departments d ON d.id = s.department_id
      JOIN semesters sem ON sem.id = cr.semester_id
      JOIN subjects sub ON sub.id = cr.subject_id
      LEFT JOIN topics t ON t.id = cr.topic_id
      LEFT JOIN assessment_records ar_rec ON ar_rec.id = cr.assessment_record_id
      LEFT JOIN users reviewer ON reviewer.id = cr.reviewed_by
      WHERE cr.assigned_faculty_id = ?
    `;
    const params: Array<string | number> = [faculty.id];

    if (statusFilter === 'PENDING' || statusFilter === 'APPROVED' || statusFilter === 'REJECTED') {
      sql += ' AND cr.status = ?';
      params.push(statusFilter);
    }
    if (subjectId) {
      sql += ' AND cr.subject_id = ?';
      params.push(subjectId);
    }
    sql += " ORDER BY CASE cr.status WHEN 'PENDING' THEN 0 ELSE 1 END ASC, cr.id DESC";

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    // Double-check subject ownership scope in addition to assigned_faculty_id filter
    const filtered = rows
      .filter((r) =>
        scope.canAccessSubject(
          Number(r.subject_id),
          String(r.section || ''),
          r.topic_id ? Number(r.topic_id) : null
        )
      )
      .map((r) => ({
        ...r,
        max_marks: Number(
          r.max_marks || getAssessmentMaxMark(String(r.assessment_type) as RevaluationAssessmentType, cfg)
        ),
      }));

    const countsRows = db
      .prepare(`
        SELECT status, COUNT(*) as c
        FROM marks_correction_requests
        WHERE assigned_faculty_id = ?
        GROUP BY status
      `)
      .all(faculty.id) as Array<{ status: string; c: number }>;

    const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
    for (const row of countsRows) {
      if (row.status === 'PENDING' || row.status === 'APPROVED' || row.status === 'REJECTED') {
        counts[row.status] = row.c;
      }
    }

    res.json({ requests: filtered, counts });
  });

  // 2. Get single revaluation request detail (strict faculty ownership)
  router.get('/revaluation-requests/:id', (req: AuthenticatedRequest, res) => {
    const faculty = requireAssignedFaculty(req, res);
    if (!faculty) return;

    const requestId = Number(req.params.id);
    if (!Number.isFinite(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }

    const row = db
      .prepare(`
        SELECT cr.*,
               s.usn, s.name as student_name, COALESCE(NULLIF(s.section, ''), 'A') as section,
               d.code as department_code, d.name as department_name,
               sem.name as semester_name, sem.number as semester_number,
               sub.code as subject_code, sub.name as subject_name,
               t.name as topic_name, t.unit_number,
               ar_rec.ia1 as current_ia1, ar_rec.ia2 as current_ia2, ar_rec.quiz as current_quiz,
               ar_rec.assignment as current_assignment, ar_rec.topic_test as current_topic_test,
               ar_rec.average_score as current_average_score,
               reviewer.name as reviewer_name,
               COALESCE(NULLIF(cr.faculty_response, ''), cr.admin_comment, '') as faculty_response
        FROM marks_correction_requests cr
        JOIN students s ON s.id = cr.student_id
        JOIN departments d ON d.id = s.department_id
        JOIN semesters sem ON sem.id = cr.semester_id
        JOIN subjects sub ON sub.id = cr.subject_id
        LEFT JOIN topics t ON t.id = cr.topic_id
        LEFT JOIN assessment_records ar_rec ON ar_rec.id = cr.assessment_record_id
        LEFT JOIN users reviewer ON reviewer.id = cr.reviewed_by
        WHERE cr.id = ?
      `)
      .get(requestId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Revaluation application not found.' });
      return;
    }

    const scope = getFacultyScope(req.user!.id, req.user!.role);
    if (
      Number(row.assigned_faculty_id) !== faculty.id ||
      !scope.canAccessSubject(Number(row.subject_id), String(row.section || ''), row.topic_id ? Number(row.topic_id) : null)
    ) {
      res.status(403).json({ error: 'Access denied. This revaluation application is not assigned to you.' });
      return;
    }

    const cfg = getAnalyticsConfig();
    res.json({
      request: {
        ...row,
        max_marks: Number(
          row.max_marks || getAssessmentMaxMark(String(row.assessment_type) as RevaluationAssessmentType, cfg)
        ),
      },
    });
  });

  // 3. Approve revaluation application (REQUIRES explicit revised marks entered by assigned faculty)
  router.post('/revaluation-requests/:id/approve', (req: AuthenticatedRequest, res) => {
    const faculty = requireAssignedFaculty(req, res);
    if (!faculty) return;

    const requestId = Number(req.params.id);
    if (!Number.isFinite(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }

    const reqRow = db
      .prepare('SELECT * FROM marks_correction_requests WHERE id = ?')
      .get(requestId) as RevaluationRow | undefined;

    if (!reqRow) {
      res.status(404).json({ error: 'Revaluation application not found.' });
      return;
    }

    const student = db
      .prepare(`
        SELECT id, user_id, name, usn, academic_year_id,
               COALESCE(NULLIF(section, ''), 'A') as section
        FROM students
        WHERE id = ?
      `)
      .get(reqRow.student_id) as
      | { id: number; user_id: number | null; name: string; usn: string; academic_year_id: number; section: string }
      | undefined;

    const scope = getFacultyScope(req.user!.id, req.user!.role);
    if (
      reqRow.assigned_faculty_id !== faculty.id ||
      !scope.canAccessSubject(reqRow.subject_id, student?.section, reqRow.topic_id)
    ) {
      res.status(403).json({ error: 'Access denied. You are not authorized to review this revaluation application.' });
      return;
    }

    if (reqRow.status !== 'PENDING') {
      res.status(400).json({ error: `Revaluation application #${requestId} has already been ${reqRow.status.toLowerCase()}.` });
      return;
    }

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
      res.status(404).json({ error: 'Student or subject record no longer exists.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const facultyComment = String(
      body.faculty_response ?? body.faculty_comment ?? body.comment ?? 'Revaluation completed and revised marks saved.'
    )
      .trim()
      .slice(0, 400);

    const cfg = getAnalyticsConfig();
    const maxAllowed = getAssessmentMaxMark(reqRow.assessment_type, cfg);

    // Explicit revised marks confirmation check — NEVER silently reuse old or requested marks!
    const hasRevisedMark =
      body.revised_marks !== undefined && body.revised_marks !== null && String(body.revised_marks).trim() !== '';
    const hasComponentVector =
      body.ia1 !== undefined &&
      body.ia2 !== undefined &&
      body.quiz !== undefined &&
      body.assignment !== undefined &&
      body.topic_test !== undefined;

    if (!hasRevisedMark && !hasComponentVector) {
      res.status(400).json({
        error: 'Please explicitly enter the revised marks before approving this revaluation application.',
      });
      return;
    }

    const explicitRevisedMark = hasRevisedMark ? Number(body.revised_marks) : null;
    if (explicitRevisedMark !== null && (!Number.isFinite(explicitRevisedMark) || explicitRevisedMark < 0 || explicitRevisedMark > maxAllowed)) {
      res.status(400).json({
        error: `Revised ${reqRow.assessment_type.replace('_', ' ')} marks must be between 0 and ${maxAllowed}.`,
      });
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
      const rec = db.prepare('SELECT * FROM assessment_records WHERE id = ? AND student_id = ?').get(reqRow.assessment_record_id, student.id) as
        | (typeof targetRecords)[number]
        | undefined;
      if (rec) targetRecords = [rec];
    } else if (reqRow.topic_id) {
      const rec = db
        .prepare("SELECT * FROM assessment_records WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND term_phase = 'Current' LIMIT 1")
        .get(student.id, subject.id, reqRow.topic_id) as (typeof targetRecords)[number] | undefined;
      if (rec) targetRecords = [rec];
    } else {
      targetRecords = db
        .prepare("SELECT * FROM assessment_records WHERE student_id = ? AND subject_id = ? AND term_phase = 'Current' ORDER BY id ASC")
        .all(student.id, subject.id) as typeof targetRecords;
    }

    if (targetRecords.length === 0) {
      res.status(404).json({ error: 'No matching official assessment record found to update.' });
      return;
    }

    let finalRevisedValue = explicitRevisedMark;
    let lastUpdatedAvg = 0;

    try {
      db.transaction(() => {
        const recordsToUpdate =
          hasComponentVector || reqRow.assessment_record_id || reqRow.topic_id ? [targetRecords[0]] : targetRecords;

        for (const rec of recordsToUpdate) {
          let nextPayload = {
            ia1: rec.ia1,
            ia2: rec.ia2,
            quiz: rec.quiz,
            assignment: rec.assignment,
            topic_test: rec.topic_test,
          };

          if (hasComponentVector) {
            nextPayload = {
              ia1: Number(body.ia1),
              ia2: Number(body.ia2),
              quiz: Number(body.quiz),
              assignment: Number(body.assignment),
              topic_test: Number(body.topic_test),
            };
          } else if (explicitRevisedMark !== null) {
            if (reqRow.assessment_type === 'IA1') nextPayload.ia1 = explicitRevisedMark;
            else if (reqRow.assessment_type === 'IA2') nextPayload.ia2 = explicitRevisedMark;
            else if (reqRow.assessment_type === 'Quiz') nextPayload.quiz = explicitRevisedMark;
            else if (reqRow.assessment_type === 'Assignment') nextPayload.assignment = explicitRevisedMark;
            else if (reqRow.assessment_type === 'Topic_Test') nextPayload.topic_test = explicitRevisedMark;
            else {
              // Overall: scale component marks evenly to the faculty-confirmed revised overall score
              nextPayload = {
                ia1: Number(((explicitRevisedMark / 100) * cfg.ia1_max).toFixed(1)),
                ia2: Number(((explicitRevisedMark / 100) * cfg.ia2_max).toFixed(1)),
                quiz: Number(((explicitRevisedMark / 100) * cfg.quiz_max).toFixed(1)),
                assignment: Number(((explicitRevisedMark / 100) * cfg.assignment_max).toFixed(1)),
                topic_test: Number(((explicitRevisedMark / 100) * cfg.topic_test_max).toFixed(1)),
              };
            }
          }

          const check = validateMarksValues(nextPayload);
          if (!check.valid || !check.values) {
            throw new Error(check.error || 'Revised marks exceed configured maximums.');
          }

          const upd = applyOfficialMarksUpdate({
            assessmentRecordId: rec.id,
            studentId: student.id,
            subjectId: subject.id,
            topicId: rec.topic_id,
            semesterId: rec.semester_id,
            academicYearId: rec.academic_year_id || academicYearId,
            departmentId: reqRow.department_id ?? subject.department_id,
            offeringId: reqRow.offering_id ?? subject.offering_id ?? undefined,
            academicSession: subject.academic_session,
            attemptNumber: reqRow.attempt_number || 1,
            termPhase: 'Current',
            marks: check.values,
            source: 'revaluation_approved',
            actionType: 'faculty_revaluation_approved',
            actorUserId: req.user!.id,
            actorName: req.user!.name,
            actorRole: 'faculty',
            reason: `Approved revaluation application #${requestId}: ${facultyComment}`,
          });

          lastUpdatedAvg = upd.averageScore;
          if (hasComponentVector) {
            finalRevisedValue = upd.averageScore;
          }
        }

        const storedRevised =
          finalRevisedValue !== null ? Number(Number(finalRevisedValue).toFixed(1)) : lastUpdatedAvg;

        db.prepare(`
          UPDATE marks_correction_requests
          SET status = 'APPROVED',
              revised_marks = ?,
              faculty_response = ?,
              admin_comment = ?,
              reviewed_by = ?,
              reviewed_at = datetime('now'),
              updated_at = datetime('now')
          WHERE id = ?
        `).run(storedRevised, facultyComment, facultyComment, req.user!.id, requestId);

        createNotification({
          recipientUserId: student.user_id ?? reqRow.requested_by_user_id,
          recipientRole: 'student',
          title: `Revaluation Approved: ${subject.code}`,
          message: `${req.user!.name} approved your revaluation application #${requestId} for ${subject.code} (${reqRow.assessment_type.replace('_', ' ')}). Revised marks: ${storedRevised}/${maxAllowed}.${facultyComment ? ` Remarks: ${facultyComment}` : ''}`,
          category: 'revaluation',
          relatedSubjectId: subject.id,
          actionUrl: 'revaluations',
        });

        logActivity(
          req.user!.id,
          req.user!.name,
          'faculty',
          'Approved Revaluation Application',
          `Application #${requestId} · ${subject.code} (${reqRow.assessment_type}) for ${student.usn} → revised marks ${storedRevised}/${maxAllowed}`
        );
      })();

      emitAcademicSyncEvent({
        studentId: student.id,
        studentUserId: student.user_id ?? reqRow.requested_by_user_id,
        subjectId: subject.id,
        semesterId: reqRow.semester_id,
        action: 'revaluation_approved',
        message: `Revaluation approved for ${subject.code}`,
      });

      res.json({
        ok: true,
        revisedMarks: finalRevisedValue !== null ? Number(Number(finalRevisedValue).toFixed(1)) : lastUpdatedAvg,
        updatedAverage: lastUpdatedAvg,
        message: `Revaluation application #${requestId} approved and revised marks saved.`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to approve revaluation application.' });
    }
  });

  // 4. Reject revaluation application (REQUIRES explicit rejection reason; marks stay unchanged)
  router.post('/revaluation-requests/:id/reject', (req: AuthenticatedRequest, res) => {
    const faculty = requireAssignedFaculty(req, res);
    if (!faculty) return;

    const requestId = Number(req.params.id);
    if (!Number.isFinite(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }

    const reqRow = db
      .prepare('SELECT * FROM marks_correction_requests WHERE id = ?')
      .get(requestId) as RevaluationRow | undefined;

    if (!reqRow) {
      res.status(404).json({ error: 'Revaluation application not found.' });
      return;
    }

    const student = db
      .prepare("SELECT id, user_id, name, usn, COALESCE(NULLIF(section, ''), 'A') as section FROM students WHERE id = ?")
      .get(reqRow.student_id) as
      | { id: number; user_id: number | null; name: string; usn: string; section: string }
      | undefined;

    const scope = getFacultyScope(req.user!.id, req.user!.role);
    if (
      reqRow.assigned_faculty_id !== faculty.id ||
      !scope.canAccessSubject(reqRow.subject_id, student?.section, reqRow.topic_id)
    ) {
      res.status(403).json({ error: 'Access denied. You are not authorized to reject this revaluation application.' });
      return;
    }

    if (reqRow.status !== 'PENDING') {
      res.status(400).json({ error: `Revaluation application #${requestId} has already been ${reqRow.status.toLowerCase()}.` });
      return;
    }

    const body = (req.body || {}) as { reason?: string; faculty_response?: string };
    const cleanReason = String(body.reason ?? body.faculty_response ?? '').trim().slice(0, 400);
    if (cleanReason.length < 5) {
      res.status(400).json({ error: 'Please provide a clear rejection reason (at least 5 characters).' });
      return;
    }

    const subject = db.prepare('SELECT code FROM subjects WHERE id = ?').get(reqRow.subject_id) as { code: string } | undefined;

    db.transaction(() => {
      db.prepare(`
        UPDATE marks_correction_requests
        SET status = 'REJECTED',
            faculty_response = ?,
            admin_comment = ?,
            reviewed_by = ?,
            reviewed_at = datetime('now'),
            updated_at = datetime('now')
        WHERE id = ?
      `).run(cleanReason, cleanReason, req.user!.id, requestId);

      createNotification({
        recipientUserId: student?.user_id ?? reqRow.requested_by_user_id,
        recipientRole: 'student',
        title: `Revaluation Rejected: ${subject?.code || 'Subject'}`,
        message: `${req.user!.name} rejected your revaluation application #${requestId} for ${subject?.code || 'Subject'} (${reqRow.assessment_type.replace('_', ' ')}). Reason: ${cleanReason}`,
        category: 'revaluation',
        relatedSubjectId: reqRow.subject_id,
        actionUrl: 'revaluations',
      });

      logActivity(
        req.user!.id,
        req.user!.name,
        'faculty',
        'Rejected Revaluation Application',
        `Application #${requestId} · ${subject?.code || ''} for ${student?.usn || ''}: ${cleanReason}`
      );
    })();

    emitAcademicSyncEvent({
      studentId: reqRow.student_id,
      studentUserId: student?.user_id ?? reqRow.requested_by_user_id,
      subjectId: reqRow.subject_id,
      semesterId: reqRow.semester_id,
      action: 'revaluation_rejected',
      message: `Revaluation rejected for ${subject?.code || 'Subject'}`,
      notifyAdmins: false,
    });

    res.json({ ok: true, message: 'Revaluation application rejected. Existing marks remain unchanged.' });
  });

  return router;
}
