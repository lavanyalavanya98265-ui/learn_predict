import { db, type AnalyticsConfig } from './db.ts';

export type RevaluationAssessmentType = 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';

export interface AssignedFacultyInfo {
  faculty_id: number;
  user_id: number | null;
  name: string;
  employee_id: string;
  email: string;
  designation: string;
  section: string;
}

function parseTopicIds(raw: unknown): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/**
 * Resolves the active faculty member assigned to a subject (and optional student section / topic)
 * using real Admin Faculty Subject Assignments stored in `faculty_subjects`.
 */
export function findAssignedFacultyForSubject(
  subjectId: number,
  studentSection?: string | null,
  topicId?: number | null
): AssignedFacultyInfo | null {
  const rows = db
    .prepare(`
      SELECT fs.faculty_id,
             f.user_id,
             f.name,
             f.employee_id,
             f.email,
             COALESCE(f.designation, '') as designation,
             UPPER(COALESCE(NULLIF(fs.section, ''), 'ALL')) as section,
             fs.topic_ids_json,
             fs.id as assignment_id
      FROM faculty_subjects fs
      JOIN faculty f ON f.id = fs.faculty_id
      WHERE fs.subject_id = ?
        AND COALESCE(fs.status, 'Active') = 'Active'
      ORDER BY fs.id ASC
    `)
    .all(subjectId) as Array<{
    faculty_id: number;
    user_id: number | null;
    name: string;
    employee_id: string;
    email: string;
    designation: string;
    section: string;
    topic_ids_json: string | null;
    assignment_id: number;
  }>;

  if (rows.length === 0) return null;

  const normSection = studentSection ? studentSection.trim().toUpperCase() : '';

  const scored = rows
    .map((r) => {
      const topicIds = parseTopicIds(r.topic_ids_json);
      const secExact = Boolean(normSection && r.section === normSection);
      const secAll = r.section === 'ALL';
      const secMatch = !normSection || secExact || secAll;
      const topicExact = Boolean(topicId && topicIds.length > 0 && topicIds.includes(topicId));
      const topicAll = topicIds.length === 0;
      const topicMatch = !topicId || topicExact || topicAll;

      let score = 0;
      if (secMatch && topicMatch) {
        score = 10 + (secExact ? 4 : 1) + (topicExact ? 2 : 1);
      } else if (secMatch) {
        score = 5 + (secExact ? 2 : 0);
      }
      return { r, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.r.assignment_id - b.r.assignment_id);

  if (scored.length === 0) return null;
  const best = scored[0].r;
  return {
    faculty_id: best.faculty_id,
    user_id: best.user_id,
    name: best.name,
    employee_id: best.employee_id,
    email: best.email,
    designation: best.designation,
    section: best.section,
  };
}

export function getAssessmentMaxMark(assessmentType: RevaluationAssessmentType, cfg: AnalyticsConfig): number {
  switch (assessmentType) {
    case 'IA1':
      return cfg.ia1_max;
    case 'IA2':
      return cfg.ia2_max;
    case 'Quiz':
      return cfg.quiz_max;
    case 'Assignment':
      return cfg.assignment_max;
    case 'Topic_Test':
      return cfg.topic_test_max;
    case 'Overall':
    default:
      return 100;
  }
}

export function getMarkFromAssessmentRow(
  rec: {
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
  },
  assessmentType: RevaluationAssessmentType
): number {
  switch (assessmentType) {
    case 'IA1':
      return Number(rec.ia1 ?? 0);
    case 'IA2':
      return Number(rec.ia2 ?? 0);
    case 'Quiz':
      return Number(rec.quiz ?? 0);
    case 'Assignment':
      return Number(rec.assignment ?? 0);
    case 'Topic_Test':
      return Number(rec.topic_test ?? 0);
    case 'Overall':
    default:
      return Number(rec.average_score ?? 0);
  }
}

export function getMarkFromAcademicSummaryRow(
  ar: {
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
  },
  assessmentType: RevaluationAssessmentType
): number {
  switch (assessmentType) {
    case 'IA1':
      return Number(ar.ia1_avg ?? 0);
    case 'IA2':
      return Number(ar.ia2_avg ?? 0);
    case 'Quiz':
      return Number(ar.quiz_avg ?? 0);
    case 'Assignment':
      return Number(ar.assignment_avg ?? 0);
    case 'Topic_Test':
      return Number(ar.topic_test_avg ?? 0);
    case 'Overall':
    default:
      return Number(ar.overall_average ?? 0);
  }
}
