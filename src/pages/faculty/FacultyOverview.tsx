import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { StatCard, LoadingState, ErrorBanner } from '../../components/UI';

interface FacultyOverviewData {
  profile: {
    name: string;
    employee_id: string;
    department_code: string;
    department_name: string;
    designation: string;
  } | null;
  assignedSubjects: Array<{
    id: number;
    code: string;
    name: string;
    department_code: string;
    semester_number?: number;
    semester_name: string;
    academic_year_label?: string;
    academic_session?: string;
    regulation?: string;
    assigned_section?: string;
  }>;
  semesters?: Array<{ id: number; number: number; name: string }>;
  metrics: {
    totalStudents: number;
    totalSubjects: number;
    avgPerformance: number;
    excellentCount: number;
    needsImprovementCount: number;
    highRiskCount: number;
  };
  subjectChart: Array<{ code: string; subject: string; department_code?: string; semester_number?: number; average: number; ia1: number; ia2: number; students: number }>;
  classificationDistribution: Array<{ name: string; count: number; color: string }>;
  recentActivities: Array<{ id: number; actor_name: string; actor_role: string; action: string; details: string; created_at: string }>;
}

export function FacultyOverview() {
  const { syncVersion, modeVersion } = useAuth();
  const [data, setData] = useState<FacultyOverviewData | null>(null);
  const [semesterId, setSemesterId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<FacultyOverviewData>('/faculty/overview', {
        params: { semesterId: semesterId || undefined },
      });
      setData(res.data);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [semesterId]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  if (loading) return <LoadingState message="Loading faculty analytics..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load overview.'} onRetry={() => void load()} />;

  const { metrics } = data;

  return (
    <div className="space-y-6">
      {data.profile && (
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">{data.profile.name}</h2>
              <p className="text-xs text-slate-500">
                {data.profile.employee_id} · {data.profile.designation} · {data.profile.department_name}
              </p>
            </div>
            {(data.semesters?.length ?? 0) > 0 && (
              <select
                value={semesterId}
                onChange={(e) => setSemesterId(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                aria-label="Filter overview by semester"
              >
                <option value="">All Assigned Semesters</option>
                {(data.semesters || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.assignedSubjects.length === 0 ? (
              <span className="text-xs text-slate-500">No assigned subjects for this filter.</span>
            ) : (
              data.assignedSubjects.map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-700"
                >
                  <span className="font-mono font-bold text-blue-700">{s.code}</span>
                  <span>·</span>
                  <span>{s.department_code}</span>
                  <span>·</span>
                  <span>Sem {s.semester_number ?? s.semester_name}</span>
                  {s.assigned_section && (
                    <>
                      <span>·</span>
                      <span className="font-mono text-slate-600">Sec {s.assigned_section}</span>
                    </>
                  )}
                  {s.academic_session && (
                    <span className="text-[11px] text-slate-400">({s.academic_session})</span>
                  )}
                </span>
              ))
            )}
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        <StatCard label="Assigned Students" value={metrics.totalStudents} accent="navy" />
        <StatCard label="Assigned Subjects" value={metrics.totalSubjects} accent="blue" />
        <StatCard label="Avg Performance" value={`${metrics.avgPerformance}%`} accent="purple" />
        <StatCard label="ML Excellent" value={metrics.excellentCount} subtext="Predicted tier" accent="emerald" />
        <StatCard label="Requiring Support" value={metrics.needsImprovementCount} subtext="Average / Med risk" accent="amber" />
        <StatCard label="High-Risk Support" value={metrics.highRiskCount} subtext="Priority mentoring" accent="red" />
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-1">Subject-Wise Class Performance</h3>
          <p className="text-xs text-slate-500 mb-4">Overall average vs IA1 and IA2 scores across your courses</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.subjectChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="ia1" name="IA1 (%)" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="ia2" name="IA2 (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                <Bar dataKey="average" name="Overall Avg (%)" fill="#7C3AED" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-1">ML Classification Tiers</h3>
          <p className="text-xs text-slate-500 mb-4">Trained classifier distribution across your assigned student cohorts</p>
          <div className="h-64 flex items-center">
            <ResponsiveContainer width="60%" height="100%">
              <PieChart>
                <Pie
                  data={data.classificationDistribution}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={80}
                  paddingAngle={2}
                >
                  {data.classificationDistribution.map((e) => (
                    <Cell key={e.name} fill={e.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div className="w-[40%] space-y-2.5 pr-2">
              {data.classificationDistribution.map((item) => (
                <div key={item.name} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                    <span className="text-slate-700 truncate">{item.name}</span>
                  </div>
                  <span className="font-semibold text-slate-900 tabular-nums">{item.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Activities */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-base font-semibold text-slate-900 mb-4">Recent Academic Activities</h3>
        <div className="divide-y divide-slate-100">
          {data.recentActivities.map((act) => (
            <div key={act.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <div>
                <div className="text-sm font-medium text-slate-900">
                  {act.action} <span className="text-slate-400">·</span>{' '}
                  <span className="font-normal text-slate-600">{act.details}</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{act.actor_name}</div>
              </div>
              <span className="text-xs text-slate-400 font-mono tabular-nums">{act.created_at}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
