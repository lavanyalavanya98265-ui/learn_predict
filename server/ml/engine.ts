import { db, getAnalyticsConfig, type AnalyticsConfig } from '../db.ts';
import { predictLocalMLSafe } from './classifier.ts';

export type TopicLabel = 'Strong' | 'Moderate' | 'Weak';

export function labelPerformanceScore(score: number, cfg: AnalyticsConfig): TopicLabel {
  if (score >= cfg.strong_threshold) return 'Strong';
  if (score >= cfg.moderate_threshold) return 'Moderate';
  return 'Weak';
}

export interface StudentRiskProfile {
  student_id: number;
  student_name: string;
  usn: string;
  email: string;
  department_code: string;
  semester_name: string;
  section: string;
  overall_average: number;
  consistency_std: number;
  historical_delta: number;
  risk_category: 'Low Risk' | 'Medium Risk' | 'High Risk';
  ml_category: string;
  ml_confidence: number;
  weak_subjects: Array<{ subject_code: string; subject_name: string; average: number }>;
  weak_topics: Array<{ subject_code: string; topic_name: string; score: number }>;
  suggested_intervention: string;
  support_note: string;
}

export function computeAllStudentRiskProfiles(filters?: {
  subjectIds?: number[];
  departmentId?: number;
  semesterId?: number;
  offeringId?: number;
  academicSession?: string;
}): StudentRiskProfile[] {
  const cfg = getAnalyticsConfig();

  let stuSql = `
    SELECT s.id, s.name, s.usn, s.email, s.section,
           d.code as department_code, sem.name as semester_name
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    WHERE 1=1
  `;
  const params: Array<number | string> = [];
  if (filters?.departmentId) {
    stuSql += ' AND s.department_id = ?';
    params.push(filters.departmentId);
  }
  if (filters?.semesterId) {
    stuSql += ' AND (s.semester_id = ? OR EXISTS (SELECT 1 FROM academic_records ar2 WHERE ar2.student_id = s.id AND ar2.semester_id = ?))';
    params.push(filters.semesterId, filters.semesterId);
  }
  stuSql += ' ORDER BY s.usn ASC';

  const students = db.prepare(stuSql).all(...params) as Array<{
    id: number;
    name: string;
    usn: string;
    email: string;
    section: string;
    department_code: string;
    semester_name: string;
  }>;

  let arFilterClause = '';
  const arParams: Array<number | string> = [];
  if (filters?.subjectIds && filters.subjectIds.length > 0) {
    arFilterClause += ` AND ar.subject_id IN (${filters.subjectIds.map(() => '?').join(',')})`;
    arParams.push(...filters.subjectIds);
  }
  if (filters?.semesterId) {
    arFilterClause += ' AND ar.semester_id = ?';
    arParams.push(filters.semesterId);
  }
  if (filters?.offeringId) {
    arFilterClause += ' AND ar.offering_id = ?';
    arParams.push(filters.offeringId);
  }
  if (filters?.academicSession) {
    arFilterClause += " AND COALESCE(NULLIF(ar.academic_session, ''), '2026-27') = ?";
    arParams.push(filters.academicSession);
  }

  const getSubjectRecords = db.prepare(`
    SELECT ar.subject_id, sub.code as subject_code, sub.name as subject_name,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg,
           ar.overall_average
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.student_id = ? ${arFilterClause}
    ORDER BY ar.overall_average ASC
  `);

  let aFilterClause = '';
  const aParams: Array<number | string> = [];
  if (filters?.subjectIds && filters.subjectIds.length > 0) {
    aFilterClause += ` AND a.subject_id IN (${filters.subjectIds.map(() => '?').join(',')})`;
    aParams.push(...filters.subjectIds);
  }
  if (filters?.semesterId) {
    aFilterClause += ' AND a.semester_id = ?';
    aParams.push(filters.semesterId);
  }
  if (filters?.offeringId) {
    aFilterClause += ' AND a.offering_id = ?';
    aParams.push(filters.offeringId);
  }
  if (filters?.academicSession) {
    aFilterClause += " AND COALESCE(NULLIF(a.academic_session, ''), '2026-27') = ?";
    aParams.push(filters.academicSession);
  }

  const getWeakTopics = db.prepare(`
    SELECT sub.code as subject_code, t.name as topic_name, ROUND(AVG(a.average_score), 1) as score
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.term_phase = 'Current' ${aFilterClause}
    GROUP BY a.topic_id
    HAVING score < ?
    ORDER BY score ASC
  `);

  const getPrevCurrent = db.prepare(`
    SELECT
      AVG(CASE WHEN a.term_phase = 'Previous' THEN a.average_score END) as prev_avg,
      AVG(CASE WHEN a.term_phase = 'Current' THEN a.average_score END) as curr_avg
    FROM assessment_records a
    WHERE a.student_id = ? ${aFilterClause}
  `);

  const profiles: StudentRiskProfile[] = [];

  for (const st of students) {
    const recs = getSubjectRecords.all(st.id, ...arParams) as Array<{
      subject_id: number;
      subject_code: string;
      subject_name: string;
      ia1_avg: number;
      ia2_avg: number;
      quiz_avg: number;
      assignment_avg: number;
      topic_test_avg: number;
      overall_average: number;
    }>;

    if (recs.length === 0) continue;

    const n = recs.length;
    const ia1 = recs.reduce((s, r) => s + r.ia1_avg, 0) / n;
    const ia2 = recs.reduce((s, r) => s + r.ia2_avg, 0) / n;
    const quiz = recs.reduce((s, r) => s + r.quiz_avg, 0) / n;
    const assign = recs.reduce((s, r) => s + r.assignment_avg, 0) / n;
    const test = recs.reduce((s, r) => s + r.topic_test_avg, 0) / n;

    const overallAvg = Number((recs.reduce((s, r) => s + r.overall_average, 0) / n).toFixed(1));
    const compVec = [ia1, ia2, quiz, assign, test];
    const compMean = compVec.reduce((s, v) => s + v, 0) / 5;
    const consistencyStd = Number(
      Math.sqrt(compVec.reduce((s, v) => s + (v - compMean) ** 2, 0) / 5).toFixed(1)
    );

    const hist = getPrevCurrent.get(st.id, ...aParams) as { prev_avg: number | null; curr_avg: number | null };
    const historicalDelta =
      hist?.prev_avg != null && hist?.curr_avg != null
        ? Number((hist.curr_avg - hist.prev_avg).toFixed(1))
        : 0;

    let riskCategory: 'Low Risk' | 'Medium Risk' | 'High Risk' = 'Low Risk';
    if (overallAvg < cfg.high_risk_avg || (overallAvg < cfg.medium_risk_avg && historicalDelta < -5)) {
      riskCategory = 'High Risk';
    } else if (overallAvg < cfg.medium_risk_avg || consistencyStd > cfg.high_variance_std || historicalDelta < -6) {
      riskCategory = 'Medium Risk';
    }

    const mlPred = predictLocalMLSafe(
      {
        IA1: ia1,
        IA2: ia2,
        Quiz: quiz,
        Assignment: assign,
        Topic_Test: test,
      },
      { assessment_schema_mode: cfg.assessment_schema_mode }
    );

    const weakSubjects = recs
      .filter((r) => r.overall_average < cfg.moderate_threshold)
      .map((r) => ({ subject_code: r.subject_code, subject_name: r.subject_name, average: r.overall_average }));

    const weakTopics = getWeakTopics.all(st.id, ...aParams, cfg.moderate_threshold) as Array<{
      subject_code: string;
      topic_name: string;
      score: number;
    }>;

    let suggestedIntervention = 'Maintain current study cadence and review advanced enrichment modules.';
    if (riskCategory === 'High Risk') {
      suggestedIntervention =
        'Schedule 1-on-1 faculty mentoring, assign foundational video/PDF materials, and arrange a follow-up diagnostic assessment.';
    } else if (riskCategory === 'Medium Risk') {
      suggestedIntervention =
        weakTopics.length > 0
          ? `Conduct targeted revision on ${weakTopics.slice(0, 2).map((t) => t.topic_name).join(' & ')} and assign additional practice exercises.`
          : 'Monitor assessment consistency across upcoming quizzes and IA tests.';
    }

    profiles.push({
      student_id: st.id,
      student_name: st.name,
      usn: st.usn,
      email: st.email,
      department_code: st.department_code,
      semester_name: st.semester_name,
      section: st.section,
      overall_average: overallAvg,
      consistency_std: consistencyStd,
      historical_delta: historicalDelta,
      risk_category: riskCategory,
      ml_category: mlPred ? mlPred.predicted_category : 'Retraining Required',
      ml_confidence: mlPred ? Number((mlPred.confidence * 100).toFixed(1)) : 0,
      weak_subjects: weakSubjects,
      weak_topics: weakTopics,
      suggested_intervention: suggestedIntervention,
      support_note: 'Academic support indicator derived from assessment thresholds, variance, and historical trend.',
    });
  }

  return profiles;
}

export function getRankedRecommendationsForStudent(studentId: number, options?: { semesterId?: number }) {
  const cfg = getAnalyticsConfig();
  const semClause = options?.semesterId ? ' AND a.semester_id = ?' : '';
  const queryParams: number[] = options?.semesterId
    ? [studentId, options.semesterId, cfg.moderate_threshold]
    : [studentId, cfg.moderate_threshold];

  const weakTopicRows = db.prepare(`
    SELECT a.subject_id, sub.code as subject_code, sub.name as subject_name, a.semester_id,
           a.topic_id, t.name as topic_name, ROUND(AVG(a.average_score), 1) as topic_score
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.term_phase = 'Current' ${semClause}
    GROUP BY a.topic_id
    HAVING topic_score < ?
    ORDER BY topic_score ASC
  `).all(...queryParams) as Array<{
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_id: number;
    topic_id: number;
    topic_name: string;
    topic_score: number;
  }>;

  const getResourcesForTopic = db.prepare(`
    SELECT lr.*, COALESCE(lp.status, 'pending') as progress_status, lp.completed_at
    FROM learning_resources lr
    LEFT JOIN learning_progress lp ON lp.resource_id = lr.id AND lp.student_id = ?
    WHERE lr.topic_id = ?
  `);

  const typePriority: Record<string, number> = {
    Video: 1,
    PDF: 2,
    Notes: 3,
    Exercise: 4,
    Course: 5,
  };

  return weakTopicRows.map((wt) => {
    const rawResources = getResourcesForTopic.all(studentId, wt.topic_id) as Array<{
      id: number;
      title: string;
      resource_type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise';
      description: string;
      external_url: string;
      progress_status: 'pending' | 'completed';
      completed_at: string | null;
    }>;

    // Rank: pending items first, then structured pedagogical sequence (Video -> PDF -> Notes -> Exercise -> Course)
    const ranked = rawResources
      .map((r, idx) => {
        const statusBonus = r.progress_status === 'pending' ? 10 : 0;
        const typeScore = 6 - (typePriority[r.resource_type] ?? 5);
        const relevanceScore = Number((cfg.moderate_threshold - wt.topic_score + statusBonus + typeScore).toFixed(1));
        return {
          ...r,
          rank: idx + 1,
          relevance_score: relevanceScore,
        };
      })
      .sort((a, b) => b.relevance_score - a.relevance_score)
      .map((r, idx) => ({ ...r, rank: idx + 1 }));

    const priority: 'High' | 'Medium' = wt.topic_score < cfg.high_risk_avg ? 'High' : 'Medium';
    const reason = `Your ${wt.topic_name} score is ${wt.topic_score}% in ${wt.subject_name}, which is ${(cfg.moderate_threshold - wt.topic_score).toFixed(1)} points below the ${cfg.moderate_threshold}% proficiency threshold.`;

    return {
      subject_id: wt.subject_id,
      subject_code: wt.subject_code,
      subject_name: wt.subject_name,
      semester_id: wt.semester_id,
      topic_id: wt.topic_id,
      topic_name: wt.topic_name,
      topic_score: wt.topic_score,
      priority,
      reason,
      resources: ranked,
      has_matching_resources: ranked.length > 0,
    };
  });
}

export function generateStudentInsights(studentId: number, options?: { semesterId?: number }) {
  const cfg = getAnalyticsConfig();
  const semArClause = options?.semesterId ? ' AND ar.semester_id = ?' : '';
  const semAClause = options?.semesterId ? ' AND a.semester_id = ?' : '';
  const semHistClause = options?.semesterId ? ' AND semester_id = ?' : '';
  const p: number[] = options?.semesterId ? [studentId, options.semesterId] : [studentId];

  const subjectRecords = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name,
           ar.ia1_avg, ar.ia2_avg, ar.quiz_avg, ar.assignment_avg, ar.topic_test_avg,
           ar.overall_average
    FROM academic_records ar
    JOIN subjects sub ON sub.id = ar.subject_id
    WHERE ar.student_id = ? ${semArClause}
    ORDER BY ar.overall_average ASC
  `).all(...p) as Array<{
    subject_code: string;
    subject_name: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
  }>;

  const topicRecords = db.prepare(`
    SELECT sub.code as subject_code, sub.name as subject_name, t.name as topic_name,
           ROUND(AVG(a.average_score), 1) as score
    FROM assessment_records a
    JOIN subjects sub ON sub.id = a.subject_id
    JOIN topics t ON t.id = a.topic_id
    WHERE a.student_id = ? AND a.term_phase = 'Current' ${semAClause}
    GROUP BY a.topic_id
    ORDER BY score ASC
  `).all(...p) as Array<{
    subject_code: string;
    subject_name: string;
    topic_name: string;
    score: number;
  }>;

  const hist = db.prepare(`
    SELECT
      ROUND(AVG(CASE WHEN term_phase = 'Previous' THEN average_score END), 1) as prev_avg,
      ROUND(AVG(CASE WHEN term_phase = 'Current' THEN average_score END), 1) as curr_avg
    FROM assessment_records
    WHERE student_id = ? ${semHistClause}
  `).get(...p) as { prev_avg: number | null; curr_avg: number | null };

  const insights: Array<{ title: string; explanation: string; basis: string }> = [];

  if (subjectRecords.length >= 2) {
    const weakest = subjectRecords[0];
    const strongest = subjectRecords[subjectRecords.length - 1];
    insights.push({
      title: 'Subject Performance Gap',
      explanation: `Your performance in ${weakest.subject_name} (${weakest.overall_average}%) is ${(strongest.overall_average - weakest.overall_average).toFixed(1)} percentage points lower than your strongest subject, ${strongest.subject_name} (${strongest.overall_average}%).`,
      basis: 'Calculated from weighted subject assessment averages.',
    });
  }

  const weakTopics = topicRecords.filter((t) => t.score < cfg.moderate_threshold);
  if (weakTopics.length > 0) {
    const topWeak = weakTopics.slice(0, 2);
    const listStr = topWeak.map((t) => `${t.topic_name} (${t.score}% in ${t.subject_code})`).join(' and ');
    insights.push({
      title: 'Topic Mastery Gaps Identified',
      explanation: `Your ${listStr} assessment scores are below the ${cfg.moderate_threshold}% threshold and indicate areas that need additional practice.`,
      basis: 'Rule-based comparison against configured topic mastery thresholds.',
    });
  } else if (topicRecords.length > 0) {
    insights.push({
      title: 'Consistent Topic Mastery',
      explanation: `All ${topicRecords.length} assessed topics are currently at or above the ${cfg.moderate_threshold}% proficiency threshold.`,
      basis: 'Rule-based comparison against configured topic mastery thresholds.',
    });
  }

  if (subjectRecords.length > 0) {
    const n = subjectRecords.length;
    const compMeans = [
      { label: 'IA1', val: subjectRecords.reduce((s, r) => s + r.ia1_avg, 0) / n },
      { label: 'IA2', val: subjectRecords.reduce((s, r) => s + r.ia2_avg, 0) / n },
      { label: 'Quiz', val: subjectRecords.reduce((s, r) => s + r.quiz_avg, 0) / n },
      { label: 'Assignment', val: subjectRecords.reduce((s, r) => s + r.assignment_avg, 0) / n },
      { label: 'Topic Test', val: subjectRecords.reduce((s, r) => s + r.topic_test_avg, 0) / n },
    ].sort((a, b) => a.val - b.val);

    const lowComp = compMeans[0];
    const highComp = compMeans[compMeans.length - 1];
    const ml = predictLocalMLSafe(
      {
        IA1: subjectRecords.reduce((s, r) => s + r.ia1_avg, 0) / n,
        IA2: subjectRecords.reduce((s, r) => s + r.ia2_avg, 0) / n,
        Quiz: subjectRecords.reduce((s, r) => s + r.quiz_avg, 0) / n,
        Assignment: subjectRecords.reduce((s, r) => s + r.assignment_avg, 0) / n,
        Topic_Test: subjectRecords.reduce((s, r) => s + r.topic_test_avg, 0) / n,
      },
      { assessment_schema_mode: cfg.assessment_schema_mode }
    );

    if (ml) {
      insights.push({
        title: 'ML Classification & Assessment Pattern',
        explanation: `The trained classification model places your overall profile in "${ml.predicted_category}" (${(ml.confidence * 100).toFixed(1)}% confidence). Across assessment types, your highest average is in ${highComp.label} (${highComp.val.toFixed(1)}%) while ${lowComp.label} (${lowComp.val.toFixed(1)}%) has the most room to improve.`,
        basis: `Predicted by ${ml.model_source} using IA1, IA2, Quiz, Assignment, and Topic Test averages.`,
      });
    } else {
      insights.push({
        title: 'Assessment Pattern (ML Retraining Pending)',
        explanation: `Across assessment types, your highest average is in ${highComp.label} (${highComp.val.toFixed(1)}%) while ${lowComp.label} (${lowComp.val.toFixed(1)}%) has the most room to improve. Custom schema mode is enabled, so ML classification awaits model retraining.`,
        basis: 'Computed directly from IA1, IA2, Quiz, Assignment, and Topic Test averages.',
      });
    }
  }

  if (hist?.prev_avg != null && hist?.curr_avg != null) {
    const diff = Number((hist.curr_avg - hist.prev_avg).toFixed(1));
    const trendWord = diff >= 0 ? `improved by +${diff}%` : `declined by ${diff}%`;
    insights.push({
      title: 'Historical Academic Trend',
      explanation: `Compared to your previous baseline evaluation (${hist.prev_avg}%), your current term average (${hist.curr_avg}%) has ${trendWord}.`,
      basis: 'Calculated from Previous vs Current term assessment records.',
    });
  }

  return insights;
}
