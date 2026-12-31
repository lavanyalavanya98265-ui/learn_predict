import { db, getAnalyticsConfig, recalculateAcademicRecord, type AnalyticsConfig, type RecalculationResult } from './db.ts';

export interface MarksValues {
  ia1: number;
  ia2: number;
  quiz: number;
  assignment: number;
  topic_test: number;
}

export interface MarksValidationResult {
  valid: boolean;
  error?: string;
  cfg: AnalyticsConfig;
  values?: MarksValues;
  normalizedAverage?: number;
}

export function computeNormalizedAverage(values: MarksValues, cfg: AnalyticsConfig): number {
  const wSum =
    cfg.ia1_weight + cfg.ia2_weight + cfg.quiz_weight + cfg.assignment_weight + cfg.topic_test_weight || 1;
  const normPct = (val: number, max: number) => (max > 0 ? (val / max) * 100 : val);
  return Number(
    (
      (normPct(values.ia1, cfg.ia1_max) * cfg.ia1_weight +
        normPct(values.ia2, cfg.ia2_max) * cfg.ia2_weight +
        normPct(values.quiz, cfg.quiz_max) * cfg.quiz_weight +
        normPct(values.assignment, cfg.assignment_max) * cfg.assignment_weight +
        normPct(values.topic_test, cfg.topic_test_max) * cfg.topic_test_weight) /
      wSum
    ).toFixed(1)
  );
}

export function validateMarksValues(raw: {
  ia1: unknown;
  ia2: unknown;
  quiz: unknown;
  assignment: unknown;
  topic_test: unknown;
}): MarksValidationResult {
  const cfg = getAnalyticsConfig();
  const ia1 = Number(raw.ia1);
  const ia2 = Number(raw.ia2);
  const quiz = Number(raw.quiz);
  const assignment = Number(raw.assignment);
  const topic_test = Number(raw.topic_test);

  const checks: Array<{ label: string; val: number; max: number }> = [
    { label: 'IA1', val: ia1, max: cfg.ia1_max },
    { label: 'IA2', val: ia2, max: cfg.ia2_max },
    { label: 'Quiz', val: quiz, max: cfg.quiz_max },
    { label: 'Assignment', val: assignment, max: cfg.assignment_max },
    { label: 'Topic Test', val: topic_test, max: cfg.topic_test_max },
  ];

  for (const c of checks) {
    if (!Number.isFinite(c.val) || c.val < 0 || c.val > c.max) {
      return {
        valid: false,
        cfg,
        error: `${c.label} marks must be between 0 and ${c.max}.`,
      };
    }
  }

  const values: MarksValues = {
    ia1: Number(ia1.toFixed(1)),
    ia2: Number(ia2.toFixed(1)),
    quiz: Number(quiz.toFixed(1)),
    assignment: Number(assignment.toFixed(1)),
    topic_test: Number(topic_test.toFixed(1)),
  };

  return {
    valid: true,
    cfg,
    values,
    normalizedAverage: computeNormalizedAverage(values, cfg),
  };
}

export interface OfficialMarksUpdateParams {
  assessmentRecordId?: number;
  studentId: number;
  subjectId: number;
  topicId: number;
  semesterId: number;
  academicYearId: number;
  departmentId?: number;
  offeringId?: number;
  academicSession?: string;
  attemptNumber?: number;
  enrollmentType?: 'Regular' | 'Elective' | 'Backlog' | 'Repeat';
  termPhase?: 'Current' | 'Previous';
  marks?: MarksValues;
  deleteRecord?: boolean;
  source?: string;
  actionType:
    | 'admin_add'
    | 'admin_edit'
    | 'admin_delete'
    | 'admin_bulk'
    | 'faculty_direct'
    | 'faculty_edit'
    | 'faculty_bulk'
    | 'faculty_revaluation_approved'
    | 'faculty_approved'
    | 'student_correction_approved'
    | 'import';
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  reason?: string;
}

export function applyOfficialMarksUpdate(params: OfficialMarksUpdateParams): {
  assessmentRecordId: number | null;
  averageScore: number;
  previousMarks: MarksValues | null;
  newMarks: MarksValues | null;
  analyticsStatus: RecalculationResult;
} {
  const cfg = getAnalyticsConfig();
  const termPhase = params.termPhase || 'Current';
  const attemptNumber = Math.max(1, Number(params.attemptNumber || 1));

  const existing = (params.assessmentRecordId
    ? db.prepare('SELECT * FROM assessment_records WHERE id = ?').get(params.assessmentRecordId)
    : db
        .prepare(
          'SELECT * FROM assessment_records WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ? AND term_phase = ?'
        )
        .get(params.studentId, params.subjectId, params.topicId, params.semesterId, attemptNumber, termPhase)) as
    | {
        id: number;
        ia1: number;
        ia2: number;
        quiz: number;
        assignment: number;
        topic_test: number;
        average_score: number;
        semester_id: number;
        academic_year_id: number;
        department_id: number | null;
        offering_id: number | null;
        attempt_number: number | null;
      }
    | undefined;

  const subMeta = db.prepare(`
    SELECT s.department_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           co.id as offering_id, COALESCE(co.is_elective, 0) as is_elective, sem.number as sub_sem_num
    FROM subjects s
    LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
    LEFT JOIN semesters sem ON sem.id = ?
    WHERE s.id = ?
  `).get(params.semesterId, params.subjectId) as {
    department_id: number; academic_session: string; offering_id: number | null; is_elective: number; sub_sem_num: number | null;
  } | undefined;

  const departmentId = params.departmentId || existing?.department_id || subMeta?.department_id || null;
  const offeringId = params.offeringId || existing?.offering_id || subMeta?.offering_id || null;
  const academicSession = params.academicSession || subMeta?.academic_session || '2026-27';

  const previousMarks: MarksValues | null = existing
    ? {
        ia1: existing.ia1,
        ia2: existing.ia2,
        quiz: existing.quiz,
        assignment: existing.assignment,
        topic_test: existing.topic_test,
      }
    : null;

  if (params.deleteRecord) {
    if (!existing) {
      throw new Error('Assessment record not found for deletion.');
    }

    const delAttempt = existing.attempt_number || attemptNumber;
    db.prepare('DELETE FROM assessment_records WHERE id = ?').run(existing.id);

    db.prepare(`
      INSERT INTO marks_audit_logs (
        assessment_record_id, student_id, subject_id, topic_id, semester_id,
        department_id, offering_id, attempt_number,
        action_type, actor_user_id, actor_name, actor_role,
        previous_marks_json, new_marks_json, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      existing.id,
      params.studentId,
      params.subjectId,
      params.topicId,
      existing.semester_id,
      departmentId,
      offeringId,
      delAttempt,
      params.actionType,
      params.actorUserId,
      params.actorName,
      params.actorRole,
      JSON.stringify(previousMarks),
      JSON.stringify({ deleted: true }),
      params.reason || 'Deleted official assessment record'
    );

    const analyticsStatus = recalculateAcademicRecord(
      params.studentId,
      params.subjectId,
      existing.semester_id,
      existing.academic_year_id,
      delAttempt
    );

    return {
      assessmentRecordId: existing.id,
      averageScore: 0,
      previousMarks,
      newMarks: null,
      analyticsStatus,
    };
  }

  if (!params.marks) {
    throw new Error('Marks payload is required.');
  }

  const avg = computeNormalizedAverage(params.marks, cfg);
  const marksObtained = Number(
    (params.marks.ia1 + params.marks.ia2 + params.marks.quiz + params.marks.assignment + params.marks.topic_test).toFixed(1)
  );
  const maxMarks = Number(
    (cfg.ia1_max + cfg.ia2_max + cfg.quiz_max + cfg.assignment_max + cfg.topic_test_max).toFixed(1)
  );

  const stuSemMeta = db.prepare(`
    SELECT sem.number as stu_sem_num
    FROM students st
    JOIN semesters sem ON sem.id = st.semester_id
    WHERE st.id = ?
  `).get(params.studentId) as { stu_sem_num: number } | undefined;

  let recordStatus: 'Active' | 'Completed' | 'Backlog' = 'Active';
  if (params.enrollmentType === 'Backlog') {
    recordStatus = 'Backlog';
  } else if (subMeta?.sub_sem_num && stuSemMeta?.stu_sem_num && subMeta.sub_sem_num < stuSemMeta.stu_sem_num) {
    recordStatus = 'Completed';
  }

  let targetId: number;

  if (existing) {
    db.prepare(`
      UPDATE assessment_records
      SET semester_id = ?,
          academic_year_id = ?,
          department_id = COALESCE(?, department_id),
          offering_id = COALESCE(?, offering_id),
          academic_session = ?,
          attempt_number = ?,
          record_status = ?,
          ia1 = ?,
          ia2 = ?,
          quiz = ?,
          assignment = ?,
          topic_test = ?,
          average_score = ?,
          marks_obtained = ?,
          max_marks = ?,
          source = ?,
          recorded_at = datetime('now')
      WHERE id = ?
    `).run(
      params.semesterId,
      params.academicYearId,
      departmentId,
      offeringId,
      academicSession,
      attemptNumber,
      recordStatus,
      params.marks.ia1,
      params.marks.ia2,
      params.marks.quiz,
      params.marks.assignment,
      params.marks.topic_test,
      avg,
      marksObtained,
      maxMarks,
      params.source || params.actionType,
      existing.id
    );
    targetId = existing.id;
  } else {
    const inserted = db.prepare(`
      INSERT INTO assessment_records (
        student_id, subject_id, topic_id, semester_id, academic_year_id,
        department_id, offering_id, academic_session, attempt_number, record_status,
        ia1, ia2, quiz, assignment, topic_test, average_score, marks_obtained, max_marks,
        term_phase, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      params.studentId,
      params.subjectId,
      params.topicId,
      params.semesterId,
      params.academicYearId,
      departmentId,
      offeringId,
      academicSession,
      attemptNumber,
      recordStatus,
      params.marks.ia1,
      params.marks.ia2,
      params.marks.quiz,
      params.marks.assignment,
      params.marks.topic_test,
      avg,
      marksObtained,
      maxMarks,
      termPhase,
      params.source || params.actionType
    );
    targetId = Number(inserted.lastInsertRowid);
  }

  const enrollType = params.enrollmentType || (subMeta?.is_elective ? 'Elective' : 'Regular');
  const enrollStatus =
    enrollType === 'Backlog'
      ? 'backlog'
      : recordStatus === 'Completed'
        ? 'completed'
        : 'active';

  // Ensure student enrollment exists with proper semester, offering, and attempt tracking
  db.prepare(`
    INSERT INTO student_enrollments (
      student_id, subject_id, semester_id, academic_year_id, department_id, offering_id,
      academic_session, enrollment_type, attempt_number, status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(student_id, subject_id, semester_id, attempt_number) DO UPDATE SET
      academic_year_id = excluded.academic_year_id,
      department_id = COALESCE(excluded.department_id, student_enrollments.department_id),
      offering_id = COALESCE(excluded.offering_id, student_enrollments.offering_id),
      academic_session = excluded.academic_session,
      status = CASE
        WHEN student_enrollments.status = 'backlog' THEN 'backlog'
        WHEN student_enrollments.status = 'completed' THEN 'completed'
        ELSE excluded.status
      END,
      updated_at = datetime('now')
  `).run(
    params.studentId,
    params.subjectId,
    params.semesterId,
    params.academicYearId,
    departmentId,
    offeringId,
    academicSession,
    enrollType,
    attemptNumber,
    enrollStatus
  );

  db.prepare(`
    INSERT INTO marks_audit_logs (
      assessment_record_id, student_id, subject_id, topic_id, semester_id,
      department_id, offering_id, attempt_number,
      action_type, actor_user_id, actor_name, actor_role,
      previous_marks_json, new_marks_json, reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    targetId,
    params.studentId,
    params.subjectId,
    params.topicId,
    params.semesterId,
    departmentId,
    offeringId,
    attemptNumber,
    params.actionType,
    params.actorUserId,
    params.actorName,
    params.actorRole,
    JSON.stringify(previousMarks || {}),
    JSON.stringify({ ...params.marks, average_score: avg }),
    params.reason || ''
  );

  const analyticsStatus = recalculateAcademicRecord(
    params.studentId,
    params.subjectId,
    params.semesterId,
    params.academicYearId,
    attemptNumber
  );

  return {
    assessmentRecordId: targetId,
    averageScore: avg,
    previousMarks,
    newMarks: params.marks,
    analyticsStatus,
  };
}
