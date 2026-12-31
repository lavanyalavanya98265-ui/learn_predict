import { db } from './db.ts';

export interface COQuestionSummary {
  id: number;
  question_label: string;
  assessment_component: string;
  max_marks: number;
  avg_obtained: number;
  students_recorded: number;
}

export interface COAttainmentRow {
  co_id: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  department_id: number;
  department_code: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  offering_id: number | null;
  academic_session: string;
  co_code: string;
  description: string;
  target_threshold: number;
  target_students_pct: number;
  total_students: number;
  attained_students: number;
  marks_obtained_sum: number;
  max_marks_sum: number;
  attainment_pct: number;
  average_score: number;
  attainment_level: number;
  status: 'Attained' | 'Partially Attained' | 'Not Attained';
  assessment_type: 'Direct Assessment';
  questions: COQuestionSummary[];
  mappings: Array<{
    id: number;
    topic_id: number | null;
    topic_name: string | null;
    assessment_component: string;
    weightage: number;
  }>;
}

export interface StudentCOAttainmentRow {
  student_id: number;
  student_name: string;
  usn: string;
  subject_id?: number;
  subject_code: string;
  subject_name: string;
  semester_id?: number;
  semester_number?: number;
  co_id: number;
  co_code: string;
  co_description: string;
  marks_obtained: number;
  max_marks: number;
  attainment_pct: number;
  target_threshold: number;
  status: 'Attained' | 'Not Attained';
}

export function calculateCOAttainment(filters?: {
  subjectIds?: number[];
  departmentId?: number;
  semesterId?: number;
  offeringId?: number;
  academicSession?: string;
}): COAttainmentRow[] {
  let sql = `
    SELECT co.id as co_id, co.subject_id, s.code as subject_code, s.name as subject_name,
           s.department_id, d.code as department_code,
           s.semester_id, sem.number as semester_number, sem.name as semester_name,
           off.id as offering_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           co.code as co_code, co.description, co.target_threshold, co.target_students_pct
    FROM course_outcomes co
    JOIN subjects s ON s.id = co.subject_id
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    LEFT JOIN curriculum_offerings off ON off.subject_id = s.id
    WHERE 1=1
  `;
  const params: Array<number | string> = [];

  if (filters?.subjectIds && filters.subjectIds.length > 0) {
    sql += ` AND co.subject_id IN (${filters.subjectIds.map(() => '?').join(',')})`;
    params.push(...filters.subjectIds);
  }
  if (filters?.departmentId) {
    sql += ` AND s.department_id = ?`;
    params.push(filters.departmentId);
  }
  if (filters?.semesterId) {
    sql += ` AND s.semester_id = ?`;
    params.push(filters.semesterId);
  }
  if (filters?.offeringId) {
    sql += ` AND off.id = ?`;
    params.push(filters.offeringId);
  }
  if (filters?.academicSession) {
    sql += ` AND COALESCE(NULLIF(s.academic_session, ''), '2026-27') = ?`;
    params.push(filters.academicSession);
  }

  sql += ` ORDER BY d.code ASC, sem.number ASC, s.code ASC, co.code ASC`;

  const cos = db.prepare(sql).all(...params) as Array<{
    co_id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    department_id: number;
    department_code: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    offering_id: number | null;
    academic_session: string;
    co_code: string;
    description: string;
    target_threshold: number;
    target_students_pct: number;
  }>;

  const getMappings = db.prepare(`
    SELECT m.id, m.topic_id, t.name as topic_name, m.assessment_component, m.weightage
    FROM co_mappings m
    LEFT JOIN topics t ON t.id = m.topic_id
    WHERE m.co_id = ?
  `);

  const getQuestions = db.prepare(`
    SELECT q.id, q.question_label, q.assessment_component, q.max_marks,
           ROUND(COALESCE(AVG(qm.marks_obtained), 0), 2) as avg_obtained,
           COUNT(qm.id) as students_recorded
    FROM co_questions q
    LEFT JOIN co_question_marks qm ON qm.question_id = q.id
    WHERE q.co_id = ?
    GROUP BY q.id
    ORDER BY q.question_label ASC
  `);

  const getQuestionStudentAgg = db.prepare(`
    SELECT qm.student_id,
           SUM(qm.marks_obtained) as obtained,
           SUM(q.max_marks) as max_total
    FROM co_question_marks qm
    JOIN co_questions q ON q.id = qm.question_id
    WHERE q.co_id = ?
    GROUP BY qm.student_id
  `);

  const getAssessments = db.prepare(`
    SELECT student_id, topic_id, ia1, ia2, quiz, assignment, topic_test, average_score
    FROM assessment_records
    WHERE subject_id = ? AND semester_id = ? AND term_phase = 'Current'
  `);

  return cos.map((co) => {
    const mappings = getMappings.all(co.co_id) as Array<{
      id: number;
      topic_id: number | null;
      topic_name: string | null;
      assessment_component: string;
      weightage: number;
    }>;

    const questions = getQuestions.all(co.co_id) as COQuestionSummary[];
    const questionStudentAgg = getQuestionStudentAgg.all(co.co_id) as Array<{
      student_id: number;
      obtained: number;
      max_total: number;
    }>;

    let attainedStudents = 0;
    let totalStudents = 0;
    let marksObtainedSum = 0;
    let maxMarksSum = 0;
    let directAttainmentPct = 0;

    if (questionStudentAgg.length > 0) {
      totalStudents = questionStudentAgg.length;
      for (const row of questionStudentAgg) {
        marksObtainedSum += row.obtained;
        maxMarksSum += row.max_total;
        const studentPct = row.max_total > 0 ? (row.obtained / row.max_total) * 100 : 0;
        if (studentPct >= co.target_threshold) attainedStudents++;
      }
      directAttainmentPct = maxMarksSum > 0
        ? Number(((marksObtainedSum / maxMarksSum) * 100).toFixed(1))
        : 0;
    } else {
      // Fallback to topic/component assessment records if no question-level marks entered yet
      const assessments = getAssessments.all(co.subject_id, co.semester_id) as Array<{
        student_id: number;
        topic_id: number;
        ia1: number;
        ia2: number;
        quiz: number;
        assignment: number;
        topic_test: number;
        average_score: number;
      }>;

      const byStudent = new Map<number, typeof assessments>();
      for (const a of assessments) {
        const list = byStudent.get(a.student_id) ?? [];
        list.push(a);
        byStudent.set(a.student_id, list);
      }
      totalStudents = byStudent.size;

      for (const [, studentRows] of byStudent.entries()) {
        let weightedSum = 0;
        let totalWeight = 0;
        if (mappings.length === 0) {
          weightedSum = studentRows.reduce((s, r) => s + r.average_score, 0) / studentRows.length;
          totalWeight = 1;
        } else {
          for (const m of mappings) {
            const matchingRows = m.topic_id
              ? studentRows.filter((r) => r.topic_id === m.topic_id)
              : studentRows;
            if (matchingRows.length === 0) continue;
            const compKey = m.assessment_component;
            const compScores = matchingRows.map((r) => {
              if (compKey === 'IA1') return r.ia1;
              if (compKey === 'IA2') return r.ia2;
              if (compKey === 'Quiz') return r.quiz;
              if (compKey === 'Assignment') return r.assignment;
              if (compKey === 'Topic_Test') return r.topic_test;
              return r.average_score;
            });
            weightedSum += (compScores.reduce((s, v) => s + v, 0) / compScores.length) * m.weightage;
            totalWeight += m.weightage;
          }
        }
        const score = totalWeight > 0 ? weightedSum / totalWeight : 0;
        marksObtainedSum += score;
        maxMarksSum += 100;
        if (score >= co.target_threshold) attainedStudents++;
      }

      directAttainmentPct = maxMarksSum > 0
        ? Number(((marksObtainedSum / maxMarksSum) * 100).toFixed(1))
        : 0;
    }

    const avgScore = directAttainmentPct;
    let level = 0;
    let status: 'Attained' | 'Partially Attained' | 'Not Attained' = 'Not Attained';

    if (directAttainmentPct >= co.target_threshold) {
      level = 3;
      status = 'Attained';
    } else if (directAttainmentPct >= Math.max(0, co.target_threshold - 15)) {
      level = 2;
      status = 'Partially Attained';
    } else if (directAttainmentPct >= Math.max(0, co.target_threshold - 30)) {
      level = 1;
      status = 'Partially Attained';
    }

    return {
      co_id: co.co_id,
      subject_id: co.subject_id,
      subject_code: co.subject_code,
      subject_name: co.subject_name,
      department_id: co.department_id,
      department_code: co.department_code,
      semester_id: co.semester_id,
      semester_number: co.semester_number,
      semester_name: co.semester_name,
      offering_id: co.offering_id,
      academic_session: co.academic_session,
      co_code: co.co_code,
      description: co.description,
      target_threshold: co.target_threshold,
      target_students_pct: co.target_students_pct,
      total_students: totalStudents,
      attained_students: attainedStudents,
      marks_obtained_sum: Number(marksObtainedSum.toFixed(1)),
      max_marks_sum: Number(maxMarksSum.toFixed(1)),
      attainment_pct: directAttainmentPct,
      average_score: avgScore,
      attainment_level: level,
      status,
      assessment_type: 'Direct Assessment',
      questions,
      mappings,
    };
  });
}

export function calculateStudentCOAttainment(filters: {
  studentId?: number;
  subjectIds?: number[];
  semesterId?: number;
  departmentId?: number;
  offeringId?: number;
}): StudentCOAttainmentRow[] {
  let sql = `
    SELECT st.id as student_id, st.name as student_name, st.usn,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           sub.semester_id, sem.number as semester_number,
           co.id as co_id, co.code as co_code, co.description as co_description, co.target_threshold,
           ROUND(SUM(qm.marks_obtained), 1) as marks_obtained,
           ROUND(SUM(q.max_marks), 1) as max_marks
    FROM co_question_marks qm
    JOIN co_questions q ON q.id = qm.question_id
    JOIN course_outcomes co ON co.id = q.co_id
    JOIN subjects sub ON sub.id = co.subject_id
    JOIN semesters sem ON sem.id = sub.semester_id
    LEFT JOIN curriculum_offerings off ON off.subject_id = sub.id
    JOIN students st ON st.id = qm.student_id
    WHERE 1=1
  `;
  const params: number[] = [];

  if (filters.studentId) {
    sql += ' AND st.id = ?';
    params.push(filters.studentId);
  }
  if (filters.subjectIds && filters.subjectIds.length > 0) {
    sql += ` AND co.subject_id IN (${filters.subjectIds.map(() => '?').join(',')})`;
    params.push(...filters.subjectIds);
  }
  if (filters.semesterId) {
    sql += ' AND sub.semester_id = ?';
    params.push(filters.semesterId);
  }
  if (filters.departmentId) {
    sql += ' AND sub.department_id = ?';
    params.push(filters.departmentId);
  }
  if (filters.offeringId) {
    sql += ' AND off.id = ?';
    params.push(filters.offeringId);
  }

  sql += ' GROUP BY st.id, co.id ORDER BY sem.number ASC, sub.code ASC, co.code ASC, st.usn ASC';

  const qRows = db.prepare(sql).all(...params) as Array<{
    student_id: number;
    student_name: string;
    usn: string;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_id: number;
    semester_number: number;
    co_id: number;
    co_code: string;
    co_description: string;
    target_threshold: number;
    marks_obtained: number;
    max_marks: number;
  }>;

  const resultMap = new Map<string, StudentCOAttainmentRow>();
  for (const r of qRows) {
    const pct = r.max_marks > 0 ? Number(((r.marks_obtained / r.max_marks) * 100).toFixed(1)) : 0;
    resultMap.set(`${r.student_id}-${r.co_id}`, {
      ...r,
      attainment_pct: pct,
      status: pct >= r.target_threshold ? 'Attained' : 'Not Attained',
    });
  }

  // Fallback for COs derived from imported assessment_records + co_mappings (when no question marks exist)
  let fallbackSql = `
    SELECT DISTINCT st.id as student_id, st.name as student_name, st.usn,
           sub.id as subject_id, sub.code as subject_code, sub.name as subject_name,
           ar.semester_id, sem.number as semester_number,
           co.id as co_id, co.code as co_code, co.description as co_description, co.target_threshold
    FROM academic_records ar
    JOIN students st ON st.id = ar.student_id
    JOIN subjects sub ON sub.id = ar.subject_id
    JOIN semesters sem ON sem.id = ar.semester_id
    LEFT JOIN curriculum_offerings off ON off.subject_id = sub.id
    JOIN course_outcomes co ON co.subject_id = sub.id
    WHERE 1=1
  `;
  const fbParams: number[] = [];
  if (filters.studentId) {
    fallbackSql += ' AND st.id = ?';
    fbParams.push(filters.studentId);
  }
  if (filters.subjectIds && filters.subjectIds.length > 0) {
    fallbackSql += ` AND co.subject_id IN (${filters.subjectIds.map(() => '?').join(',')})`;
    fbParams.push(...filters.subjectIds);
  }
  if (filters.semesterId) {
    fallbackSql += ' AND ar.semester_id = ?';
    fbParams.push(filters.semesterId);
  }
  if (filters.departmentId) {
    fallbackSql += ' AND sub.department_id = ?';
    fbParams.push(filters.departmentId);
  }
  if (filters.offeringId) {
    fallbackSql += ' AND off.id = ?';
    fbParams.push(filters.offeringId);
  }
  fallbackSql += ' ORDER BY sem.number ASC, sub.code ASC, co.code ASC, st.usn ASC';

  const candidates = db.prepare(fallbackSql).all(...fbParams) as Array<{
    student_id: number;
    student_name: string;
    usn: string;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_id: number;
    semester_number: number;
    co_id: number;
    co_code: string;
    co_description: string;
    target_threshold: number;
  }>;

  const getMappings = db.prepare(`
    SELECT topic_id, assessment_component, weightage
    FROM co_mappings
    WHERE co_id = ?
  `);
  const getAssessments = db.prepare(`
    SELECT topic_id, ia1, ia2, quiz, assignment, topic_test, average_score
    FROM assessment_records
    WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND term_phase = 'Current'
  `);

  for (const c of candidates) {
    const key = `${c.student_id}-${c.co_id}`;
    if (resultMap.has(key)) continue;

    const studentAssessments = getAssessments.all(c.student_id, c.subject_id, c.semester_id) as Array<{
      topic_id: number;
      ia1: number;
      ia2: number;
      quiz: number;
      assignment: number;
      topic_test: number;
      average_score: number;
    }>;
    if (studentAssessments.length === 0) continue;

    const mappings = getMappings.all(c.co_id) as Array<{
      topic_id: number | null;
      assessment_component: string;
      weightage: number;
    }>;

    let weightedSum = 0;
    let totalWeight = 0;

    if (mappings.length === 0) {
      weightedSum = studentAssessments.reduce((s, r) => s + r.average_score, 0) / studentAssessments.length;
      totalWeight = 1;
    } else {
      for (const m of mappings) {
        const matchingRows = m.topic_id
          ? studentAssessments.filter((r) => r.topic_id === m.topic_id)
          : studentAssessments;
        if (matchingRows.length === 0) continue;
        const compScores = matchingRows.map((r) => {
          if (m.assessment_component === 'IA1') return r.ia1;
          if (m.assessment_component === 'IA2') return r.ia2;
          if (m.assessment_component === 'Quiz') return r.quiz;
          if (m.assessment_component === 'Assignment') return r.assignment;
          if (m.assessment_component === 'Topic_Test') return r.topic_test;
          return r.average_score;
        });
        weightedSum += (compScores.reduce((s, v) => s + v, 0) / compScores.length) * m.weightage;
        totalWeight += m.weightage;
      }
      if (totalWeight === 0) {
        weightedSum = studentAssessments.reduce((s, r) => s + r.average_score, 0) / studentAssessments.length;
        totalWeight = 1;
      }
    }

    const score = Number((weightedSum / totalWeight).toFixed(1));
    resultMap.set(key, {
      student_id: c.student_id,
      student_name: c.student_name,
      usn: c.usn,
      subject_id: c.subject_id,
      subject_code: c.subject_code,
      subject_name: c.subject_name,
      semester_id: c.semester_id,
      semester_number: c.semester_number,
      co_id: c.co_id,
      co_code: c.co_code,
      co_description: c.co_description,
      marks_obtained: score,
      max_marks: 100,
      attainment_pct: score,
      target_threshold: c.target_threshold,
      status: score >= c.target_threshold ? 'Attained' : 'Not Attained',
    });
  }

  return Array.from(resultMap.values()).sort((a, b) =>
    (a.semester_number || 0) - (b.semester_number || 0) ||
    a.subject_code.localeCompare(b.subject_code) ||
    a.co_code.localeCompare(b.co_code) ||
    a.usn.localeCompare(b.usn)
  );
}
