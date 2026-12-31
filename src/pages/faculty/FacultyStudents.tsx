import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Search, Eye } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LoadingState,
  ErrorBanner,
  EmptyState,
  Modal,
  PerformanceIndicator,
  SortButton,
} from '../../components/UI';

interface FacultyStudentRow {
  student_id: number;
  student_name: string;
  usn: string;
  email: string;
  section: string;
  department_code: string;
  semester_id: number;
  semester_number?: number;
  semester_name: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  admission_batch?: string;
  regulation?: string;
  academic_session?: string;
  enrollment_type?: string;
  attempt_number?: number;
  record_status?: string;
  overall_average: number;
  performance_category: string;
  risk_level: string;
  has_records?: number;
  account_status?: string;
}

interface SubjectFilterOption {
  id: number;
  code: string;
  name: string;
  department_code?: string;
  semester_number?: number;
  semester_name?: string;
  assigned_section?: string;
  academic_session?: string;
}

interface StudentDetailPayload {
  student: {
    name: string;
    usn: string;
    email: string;
    department_code: string;
    semester_name: string;
    section: string;
    academic_year: string;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
  };
  assessmentHistory: Array<{
    id: number;
    subject_code: string;
    topic_name: string;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
    term_phase: string;
  }>;
  topicPerformance: Array<{
    subject_code: string;
    topic_name: string;
    average_score: number;
  }>;
  mlPrediction?: {
    predicted_category: string;
    confidence: number;
    model_source: string;
    features_used: { IA1: number; IA2: number; Quiz: number; Assignment: number; Topic_Test: number };
  } | null;
  riskProfile?: {
    risk_category: string;
    overall_average: number;
    consistency_std: number;
    historical_delta: number;
    suggested_intervention: string;
    support_note: string;
  } | null;
}

export function FacultyStudents() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [rows, setRows] = useState<FacultyStudentRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectFilterOption[]>([]);
  const [semesters, setSemesters] = useState<Array<{ id: number; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const [search, setSearch] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [sortKey, setSortKey] = useState<'usn' | 'student_name' | 'overall_average'>('overall_average');
  const [sortAsc, setSortAsc] = useState(true);

  const [detail, setDetail] = useState<StudentDetailPayload | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<{
        students: FacultyStudentRow[];
        subjects: SubjectFilterOption[];
        semesters: Array<{ id: number; name: string }>;
      }>('/faculty/students', {
        params: {
          search: search || undefined,
          subjectId: subjectId || undefined,
          semesterId: semesterId || undefined,
        },
      });
      setRows(res.data.students);
      setSubjects(res.data.subjects);
      setSemesters(res.data.semesters);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, subjectId, semesterId]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'number' && typeof bv === 'number') return sortAsc ? av - bv : bv - av;
      return sortAsc ? String(av).localeCompare(String(bv)) : String(bv).localeCompare(String(av));
    });
    return copy;
  }, [rows, sortKey, sortAsc]);

  const toggleSort = (key: 'usn' | 'student_name' | 'overall_average') => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const openProfile = async (studentId: number) => {
    try {
      const res = await api.get<StudentDetailPayload>(`/faculty/students/${studentId}`);
      setDetail(res.data);
      setDetailOpen(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search student name or USN..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <select
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          aria-label="Filter by subject"
        >
          <option value="">All Assigned Subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.code} · {s.name}
              {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number ?? '?'} · Sec ${s.assigned_section || 'ALL'})` : ''}
            </option>
          ))}
        </select>
        <select
          value={semesterId}
          onChange={(e) => setSemesterId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          aria-label="Filter by semester"
        >
          <option value="">All Semesters</option>
          {semesters.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <LoadingState message="Loading assigned student performance..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : sorted.length === 0 ? (
        <EmptyState
          title="No student records found"
          description="Try selecting a different subject or semester filter."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70">
                  <th className="py-3 px-4"><SortButton label="USN" active={sortKey === 'usn'} onClick={() => toggleSort('usn')} /></th>
                  <th className="py-3 px-4"><SortButton label="Student" active={sortKey === 'student_name'} onClick={() => toggleSort('student_name')} /></th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Dept · Sem</th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Subject</th>
                  <th className="py-3 px-4 text-right"><SortButton label="Average" active={sortKey === 'overall_average'} onClick={() => toggleSort('overall_average')} align="right" /></th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Category</th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Risk</th>
                  <th className="py-3 px-4 text-right text-xs font-semibold text-slate-600">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {sorted.map((r) => (
                  <tr key={`${r.student_id}-${r.subject_id}-${r.semester_id}-${r.attempt_number ?? 1}`} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-medium whitespace-nowrap">{r.usn}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.student_name}</div>
                      <div className="text-[11px] text-slate-500">
                        Sec {r.section}
                        {r.academic_session ? ` · ${r.academic_session}` : ''}
                        {r.regulation ? ` · ${r.regulation}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">{r.department_code} · {r.semester_name}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div>{r.subject_code} · {r.subject_name}</div>
                      {(r.enrollment_type && r.enrollment_type !== 'Regular') || (r.record_status && r.record_status !== 'Active') ? (
                        <div className="text-[11px] text-amber-700 font-medium">
                          {r.enrollment_type || 'Regular'}
                          {r.attempt_number && r.attempt_number > 1 ? ` (Attempt #${r.attempt_number})` : ''}
                          {r.record_status ? ` · ${r.record_status}` : ''}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                      {r.has_records === 0 ? <span className="text-slate-400">—</span> : `${r.overall_average}%`}
                    </td>
                    <td className="py-3 px-4"><PerformanceIndicator label={r.performance_category} /></td>
                    <td className="py-3 px-4">
                      {r.has_records === 0 ? (
                        <span className="text-xs text-slate-400">Pending marks</span>
                      ) : (
                        <PerformanceIndicator label={r.risk_level} />
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openProfile(r.student_id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 rounded-md"
                      >
                        <Eye className="w-3.5 h-3.5" /> View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={detailOpen}
        title={detail ? `${detail.student.name} · ${detail.student.usn}` : 'Student Profile'}
        onClose={() => setDetailOpen(false)}
        maxWidth="max-w-3xl"
      >
        {detail && (
          <div className="space-y-6">
            <div className="text-xs text-slate-600 pb-3 border-b border-slate-200">
              {detail.student.department_code} · {detail.student.semester_name} · Section {detail.student.section}
              {detail.student.admission_batch ? ` · Batch ${detail.student.admission_batch}` : ''}
              {detail.student.regulation ? ` · ${detail.student.regulation}` : ''}
              {detail.student.academic_session ? ` · ${detail.student.academic_session}` : ''}
              {' · '}
              {detail.student.email}
            </div>

            {(detail.mlPrediction || detail.riskProfile) && (
              <div className="grid sm:grid-cols-2 gap-3">
                {detail.mlPrediction && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      ML Performance Classification
                    </div>
                    <div className="flex items-center justify-between">
                      <PerformanceIndicator label={detail.mlPrediction.predicted_category} />
                      <span className="text-xs font-mono font-semibold text-slate-700">
                        {(detail.mlPrediction.confidence * 100).toFixed(1)}% confidence
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      IA1 {detail.mlPrediction.features_used.IA1.toFixed(1)} · IA2 {detail.mlPrediction.features_used.IA2.toFixed(1)} · Quiz {detail.mlPrediction.features_used.Quiz.toFixed(1)} · Assign {detail.mlPrediction.features_used.Assignment.toFixed(1)} · Test {detail.mlPrediction.features_used.Topic_Test.toFixed(1)}
                    </div>
                  </div>
                )}
                {detail.riskProfile && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Academic Risk Support Indicator
                    </div>
                    <div className="flex items-center justify-between">
                      <PerformanceIndicator label={detail.riskProfile.risk_category} />
                      <span className="text-xs font-mono text-slate-600">
                        Std {detail.riskProfile.consistency_std} · Trend {detail.riskProfile.historical_delta >= 0 ? `+${detail.riskProfile.historical_delta}%` : `${detail.riskProfile.historical_delta}%`}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">{detail.riskProfile.suggested_intervention}</div>
                  </div>
                )}
              </div>
            )}

            <div>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">Topic-Wise Performance (Current Term)</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-2 px-3">Subject</th>
                      <th className="py-2 px-3">Topic</th>
                      <th className="py-2 px-3 text-right">Score</th>
                      <th className="py-2 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.topicPerformance.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 px-3 text-center text-slate-500">
                          No current-term topic assessments uploaded yet.
                        </td>
                      </tr>
                    ) : (
                      detail.topicPerformance.map((tp, i) => (
                        <tr key={i}>
                          <td className="py-2 px-3 font-mono font-semibold">{tp.subject_code}</td>
                          <td className="py-2 px-3 text-slate-900">{tp.topic_name}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">{tp.average_score}%</td>
                          <td className="py-2 px-3">
                            <PerformanceIndicator label={tp.average_score >= 65 ? 'Strong' : 'Needs Focus'} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">Assessment History</h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Phase</th>
                      <th className="py-2 px-3">Subject · Topic</th>
                      <th className="py-2 px-3 text-right">IA1</th>
                      <th className="py-2 px-3 text-right">IA2</th>
                      <th className="py-2 px-3 text-right">Quiz</th>
                      <th className="py-2 px-3 text-right">Assign</th>
                      <th className="py-2 px-3 text-right">Test</th>
                      <th className="py-2 px-3 text-right">Avg</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {detail.assessmentHistory.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-4 px-3 text-center text-slate-500">
                          No assessment history recorded for this student yet.
                        </td>
                      </tr>
                    ) : (
                      detail.assessmentHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="py-2 px-3 text-slate-500">{h.term_phase}</td>
                          <td className="py-2 px-3 text-slate-900">{h.subject_code} · {h.topic_name}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{h.ia1}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{h.ia2}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{h.quiz}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{h.assignment}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{h.topic_test}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{h.average_score}%</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
