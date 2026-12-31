import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { StatCard, LoadingState, ErrorBanner, EmptyState, PerformanceIndicator } from '../../components/UI';

interface StudentCORow {
  subject_id?: number;
  subject_code: string;
  subject_name: string;
  co_id: number;
  co_code: string;
  co_description: string;
  marks_obtained: number;
  max_marks: number;
  attainment_pct: number;
  target_threshold: number;
  status: 'Attained' | 'Not Attained';
}

interface StudentCOResponse {
  methodology: string;
  availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
  selectedSemesterId?: number | null;
  summary: {
    totalCount: number;
    attainedCount: number;
    notAttainedCount: number;
    avgAttainmentPct: number;
  };
  studentAttainment: StudentCORow[];
}

export function StudentCOAttainment() {
  const { syncVersion, modeVersion } = useAuth();
  const [data, setData] = useState<StudentCOResponse | null>(null);
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<StudentCOResponse>('/student/co-attainment', {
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

  if (loading) return <LoadingState message="Calculating your Course Outcome attainment..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load CO attainment.'} onRetry={() => void load()} />;

  const chartData = data.studentAttainment.map((r) => ({
    label: `${r.subject_code} ${r.co_code}`,
    attainment: r.attainment_pct,
    target: r.target_threshold,
  }));

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">My Course Outcome (CO) Attainment · {data.methodology}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Computed solely via Direct Assessment: (Your marks obtained on mapped questions / Total max marks) × 100.
          </p>
        </div>
        {(data.availableSemesters?.length ?? 0) > 0 && (
          <select
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter CO attainment by semester"
          >
            <option value="current">Current Semester</option>
            <option value="all">All Semesters</option>
            {(data.availableSemesters || []).map((sem) => (
              <option key={sem.id} value={String(sem.id)}>
                {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
              </option>
            ))}
          </select>
        )}
      </div>

      {data.studentAttainment.length === 0 ? (
        <EmptyState
          title="No CO question marks recorded for this semester"
          description="Once faculty record question-level assessment scores for your subjects in the selected semester, your Direct Assessment CO attainment will appear here."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <StatCard label="Mapped COs" value={data.summary.totalCount} subtext="Across enrolled courses" accent="navy" />
            <StatCard label="Average Attainment" value={`${data.summary.avgAttainmentPct}%`} subtext="Direct score mean" accent="blue" />
            <StatCard label="COs Attained" value={data.summary.attainedCount} subtext="Met target threshold" accent="emerald" />
            <StatCard
              label="Needs Focus"
              value={data.summary.notAttainedCount}
              subtext="Below target threshold"
              accent={data.summary.notAttainedCount > 0 ? 'amber' : 'emerald'}
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-base font-semibold text-slate-900 mb-1">Personal CO Attainment Overview</h3>
            <p className="text-xs text-slate-500 mb-4">Your attainment % per Course Outcome compared against target benchmark</p>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <ReferenceLine y={60} stroke="#7C3AED" strokeDasharray="4 4" />
                  <Bar dataKey="attainment" name="Attainment (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="py-3 px-4">Subject · CO</th>
                    <th className="py-3 px-4">Outcome Description</th>
                    <th className="py-3 px-4 text-right">Marks Obtained</th>
                    <th className="py-3 px-4 text-right">Target %</th>
                    <th className="py-3 px-4 text-right">Your Attainment %</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.studentAttainment.map((r, idx) => (
                    <tr key={`${r.subject_id || r.subject_code}-${r.co_id}-${idx}`}>
                      <td className="py-3 px-4 font-mono text-xs font-bold text-blue-700 whitespace-nowrap">
                        {r.subject_code} · {r.co_code}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 max-w-md">{r.co_description}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        {r.marks_obtained} / {r.max_marks}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">&ge;{r.target_threshold}%</td>
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{r.attainment_pct}%</td>
                      <td className="py-3 px-4"><PerformanceIndicator label={r.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
