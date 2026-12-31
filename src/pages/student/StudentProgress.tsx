import React, { useEffect, useState, useCallback, useRef } from 'react';
import { ExternalLink, CheckCircle2 } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { StatCard, LoadingState, ErrorBanner } from '../../components/UI';

interface ProgressData {
  availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
  selectedSemesterId?: number | null;
  semesterHistory?: Array<{
    id: number;
    semester_name: string;
    academic_session: string;
    regulation: string;
    status: string;
    overall_average: number | null;
  }>;
  summary: {
    overallPrevious: number;
    overallCurrent: number;
    improvementPct: number;
    completedCount: number;
    pendingCount: number;
  };
  subjectProgress: Array<{
    subject_code: string;
    subject_name: string;
    semester_name?: string;
    previous_avg: number;
    current_avg: number;
    delta: number;
  }>;
  completedResources: Array<{
    id: number;
    resource_id: number;
    completed_at: string;
    title: string;
    resource_type: string;
    external_url: string;
    subject_code: string;
    subject_name: string;
    topic_name: string;
  }>;
  pendingResources: Array<{
    resource_id: number;
    title: string;
    resource_type: string;
    description: string;
    external_url: string;
    subject_code: string;
    subject_name: string;
    topic_name: string;
    topic_score: number;
  }>;
  activityHistory: Array<{
    id: number;
    action: string;
    details: string;
    created_at: string;
  }>;
}

export function StudentProgress() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<ProgressData | null>(null);
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<ProgressData>('/student/progress', {
        params: { semesterId: semesterFilter },
      });
      setData(res.data);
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

  const markComplete = async (resourceId: number) => {
    setTogglingId(resourceId);
    try {
      await api.post('/student/progress/toggle', { resource_id: resourceId });
      showToast('Resource status updated.', 'success');
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) return <LoadingState message="Loading your learning progress..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load progress.'} onRetry={() => void load()} />;

  const { summary } = data;
  const impPrefix = summary.improvementPct >= 0 ? '+' : '';

  return (
    <div className="space-y-6">
      {(data.availableSemesters?.length ?? 0) > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Academic Progress &amp; Term Comparison</h2>
            <p className="text-xs text-slate-500">Compare baseline vs current assessment averages by semester</p>
          </div>
          <select
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter progress by semester"
          >
            <option value="current">Current Semester</option>
            <option value="all">All Semesters</option>
            {(data.availableSemesters || []).map((sem) => (
              <option key={sem.id} value={String(sem.id)}>
                {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <StatCard label="Previous Baseline" value={`${summary.overallPrevious}%`} subtext="Early-term average" accent="navy" />
        <StatCard label="Current Performance" value={`${summary.overallCurrent}%`} subtext="Latest term average" accent="blue" />
        <StatCard
          label="Net Improvement"
          value={`${impPrefix}${summary.improvementPct}%`}
          subtext="Relative score growth"
          accent={summary.improvementPct >= 0 ? 'emerald' : 'red'}
        />
        <StatCard label="Completed Materials" value={summary.completedCount} subtext="Modules finished" accent="purple" />
        <StatCard label="Pending Materials" value={summary.pendingCount ?? data.pendingResources.length} subtext="Remaining modules" accent="amber" />
      </div>

      {/* Subject-wise Progress Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-slate-900">Subject-Wise Progress</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">Previous baseline vs current assessment averages across subjects</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.subjectProgress}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="subject_code" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="previous_avg" name="Previous (%)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="current_avg" name="Current (%)" fill="#7C3AED" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Pending & Completed Resources */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-4">
            Pending Learning Resources ({data.pendingResources.length})
          </h3>
          {data.pendingResources.length === 0 ? (
            <p className="text-xs text-slate-500">
              All assigned topic resources are completed!
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.pendingResources.map((r) => (
                <div key={r.resource_id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">{r.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {r.resource_type} · {r.subject_code} · {r.topic_name} ({r.topic_score}%)
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={r.external_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                    >
                      Open <ExternalLink className="w-3 h-3" />
                    </a>
                    <button
                      type="button"
                      disabled={togglingId === r.resource_id}
                      onClick={() => void markComplete(r.resource_id)}
                      className="px-2.5 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-md"
                    >
                      Complete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-4">
            Completed Learning Resources ({data.completedResources.length})
          </h3>
          {data.completedResources.length === 0 ? (
            <p className="text-xs text-slate-500">
              No resources marked completed yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data.completedResources.map((r) => (
                <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">{r.title}</span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {r.resource_type} · {r.subject_code} · {r.topic_name}
                    </div>
                  </div>
                  <a
                    href={r.external_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1 shrink-0"
                  >
                    <span>Review</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Activity History */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-base font-semibold text-slate-900 mb-4">Learning Activity History</h3>
        {data.activityHistory.length === 0 ? (
          <p className="text-xs text-slate-500">No recent learning activity logged yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {data.activityHistory.map((act) => (
              <div key={act.id} className="py-3 flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900">{act.action}</div>
                  <div className="text-xs text-slate-500 mt-0.5">{act.details}</div>
                </div>
                <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
                  {act.created_at}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {(data.semesterHistory?.length ?? 0) > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-3">Completed Semester Progression Snapshots</h3>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {data.semesterHistory!.map((h) => (
              <div key={h.id} className="px-4 py-3 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{h.semester_name}</span>
                  <span className="text-slate-500 ml-2">{h.academic_session} · {h.regulation} · {h.status}</span>
                </div>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {h.overall_average !== null ? `${h.overall_average}%` : '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
