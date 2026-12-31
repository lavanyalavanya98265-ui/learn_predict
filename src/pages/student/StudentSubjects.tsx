import React, { useEffect, useState, useCallback, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { LoadingState, ErrorBanner, Modal, PerformanceIndicator } from '../../components/UI';

interface TopicDetail {
  topic_id: number;
  topic_name: string;
  unit_number: number;
  description: string;
  ia1: number;
  ia2: number;
  quiz: number;
  assignment: number;
  topic_test: number;
  average_score: number;
  label: 'Strong' | 'Moderate' | 'Weak';
}

interface SubjectAnalysisRow {
  subject_id: number;
  semester_id?: number;
  semester_number?: number;
  subject_code: string;
  subject_name: string;
  credits: number;
  semester_name: string;
  department_code?: string;
  subject_category?: string;
  subject_type?: string;
  regulation?: string;
  enrollment_type?: string;
  enrollment_status?: string;
  attempt_number?: number;
  record_status?: string;
  is_current_semester?: boolean;
  overall_average: number;
  status: 'Strong' | 'Moderate' | 'Weak' | 'Pending';
  strongTopics: TopicDetail[];
  moderateTopics: TopicDetail[];
  weakTopics: TopicDetail[];
  topics: TopicDetail[];
}

export function StudentSubjects() {
  const { syncVersion, modeVersion } = useAuth();
  const [subjects, setSubjects] = useState<SubjectAnalysisRow[]>([]);
  const [currentSubjects, setCurrentSubjects] = useState<SubjectAnalysisRow[]>([]);
  const [completedSubjects, setCompletedSubjects] = useState<SubjectAnalysisRow[]>([]);
  const [availableSemesters, setAvailableSemesters] = useState<Array<{ id: number; number: number; name: string; is_current: number }>>([]);
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [thresholds, setThresholds] = useState({ strong_threshold: 75, moderate_threshold: 60 });
  const [selected, setSelected] = useState<SubjectAnalysisRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<{
        availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
        subjects: SubjectAnalysisRow[];
        currentSubjects?: SubjectAnalysisRow[];
        completedSubjects?: SubjectAnalysisRow[];
        thresholds: { strong_threshold: number; moderate_threshold: number };
      }>('/student/subjects', {
        params: { semesterId: semesterFilter },
      });
      const nextSubjects = res.data.subjects || [];
      setSubjects(nextSubjects);
      setCurrentSubjects(res.data.currentSubjects || nextSubjects);
      setCompletedSubjects(res.data.completedSubjects || []);
      setAvailableSemesters(res.data.availableSemesters || []);
      if (res.data.thresholds) setThresholds(res.data.thresholds);
      setSelected((prev) => {
        if (!prev) return null;
        return (
          nextSubjects.find(
            (s) => s.subject_id === prev.subject_id && (s.semester_id ?? 0) === (prev.semester_id ?? 0)
          ) ?? null
        );
      });
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [semesterFilter]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  if (loading) return <LoadingState message="Analyzing subject and topic mastery..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  const renderSubjectGrid = (list: SubjectAnalysisRow[], emptyText: string) => {
    if (list.length === 0) {
      return (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-xs text-slate-500">
          {emptyText}
        </div>
      );
    }
    return (
      <div className="grid md:grid-cols-2 gap-5">
        {list.map((sub, idx) => (
          <div key={`${sub.subject_id}-${sub.semester_id ?? idx}-${sub.attempt_number ?? 1}`} className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-mono font-semibold text-blue-700">
                    {sub.subject_code} · {sub.semester_name} · {sub.credits} Credits
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{sub.subject_name}</h3>
                  <div className="flex flex-wrap gap-1.5 mt-1.5 text-[11px] text-slate-600">
                    {sub.subject_category && (
                      <span className="px-2 py-0.5 bg-slate-100 rounded border border-slate-200">{sub.subject_category}</span>
                    )}
                    {sub.subject_type && (
                      <span className="px-2 py-0.5 bg-slate-100 rounded border border-slate-200">{sub.subject_type}</span>
                    )}
                    {sub.regulation && (
                      <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded border border-blue-200 font-semibold">{sub.regulation}</span>
                    )}
                    {sub.enrollment_type && (
                      <span className="px-2 py-0.5 bg-violet-50 text-violet-700 rounded border border-violet-200 font-semibold">
                        {sub.enrollment_type}{sub.attempt_number && sub.attempt_number > 1 ? ` #${sub.attempt_number}` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {sub.status === 'Pending' ? '—' : `${sub.overall_average}%`}
                  </div>
                  <PerformanceIndicator label={sub.status} />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <div className="font-semibold text-emerald-700 mb-1">Strong ({sub.strongTopics.length})</div>
                  {sub.strongTopics.length > 0 ? (
                    <ul className="space-y-0.5 text-slate-700">
                      {sub.strongTopics.map((t) => (
                        <li key={t.topic_id}>
                          {t.topic_name} <span className="font-mono text-emerald-700">({t.average_score}%)</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-400">None</span>
                  )}
                </div>
                <div>
                  <div className="font-semibold text-violet-700 mb-1">Moderate ({sub.moderateTopics?.length ?? 0})</div>
                  {sub.moderateTopics && sub.moderateTopics.length > 0 ? (
                    <ul className="space-y-0.5 text-slate-700">
                      {sub.moderateTopics.map((t) => (
                        <li key={t.topic_id}>
                          {t.topic_name} <span className="font-mono text-violet-700">({t.average_score}%)</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-400">None</span>
                  )}
                </div>
                <div>
                  <div className="font-semibold text-red-700 mb-1">Weak ({sub.weakTopics.length})</div>
                  {sub.weakTopics.length > 0 ? (
                    <ul className="space-y-0.5 text-slate-700">
                      {sub.weakTopics.map((t) => (
                        <li key={t.topic_id}>
                          {t.topic_name} <span className="font-mono text-red-700">({t.average_score}%)</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-slate-400">All on track</span>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                Status: <span className="font-semibold text-slate-700">{sub.record_status || sub.enrollment_status || 'Active'}</span>
              </span>
              <button
                type="button"
                onClick={() => setSelected(sub)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900"
              >
                <span>Open Topic-Wise Analysis</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="font-medium text-slate-800">Configured Topic Mastery Benchmarks: </span>
          <span className="font-mono">
            Strong &ge; {thresholds.strong_threshold}% · Moderate {thresholds.moderate_threshold}%–{thresholds.strong_threshold - 1}% · Weak &lt; {thresholds.moderate_threshold}%
          </span>
        </div>
        {availableSemesters.length > 0 && (
          <select
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter subjects by semester"
          >
            <option value="current">Current Semester Only</option>
            <option value="all">All Semesters ({subjects.length})</option>
            {availableSemesters.map((sem) => (
              <option key={sem.id} value={String(sem.id)}>
                {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wider text-slate-600">
          Current Semester &amp; Active Enrollments ({currentSubjects.length})
        </h2>
        {renderSubjectGrid(currentSubjects, 'No active or backlog subjects found for the selected semester filter.')}
      </div>

      {completedSubjects.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
            Completed / Historical Semesters ({completedSubjects.length})
          </h2>
          {renderSubjectGrid(completedSubjects, '')}
        </div>
      )}

      <Modal
        open={Boolean(selected)}
        title={selected ? `${selected.subject_code} · ${selected.subject_name}` : ''}
        onClose={() => setSelected(null)}
        maxWidth="max-w-3xl"
      >
        {selected && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-600 pb-3 border-b border-slate-200">
              <span>{selected.semester_name} · {selected.credits} Credits</span>
              <span className="font-mono font-bold text-slate-900">Subject Average: {selected.overall_average}%</span>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Topic</th>
                    <th className="py-2.5 px-3 text-right">IA1</th>
                    <th className="py-2.5 px-3 text-right">IA2</th>
                    <th className="py-2.5 px-3 text-right">Quiz</th>
                    <th className="py-2.5 px-3 text-right">Assign</th>
                    <th className="py-2.5 px-3 text-right">Test</th>
                    <th className="py-2.5 px-3 text-right">Avg</th>
                    <th className="py-2.5 px-3">Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.topics.map((t) => (
                    <tr key={t.topic_id}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">Unit {t.unit_number} · {t.topic_name}</div>
                        <div className="text-[11px] text-slate-500">{t.description}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{t.ia1}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{t.ia2}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{t.quiz}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{t.assignment}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{t.topic_test}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums">{t.average_score}%</td>
                      <td className="py-2.5 px-3">
                        <PerformanceIndicator label={t.label} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
