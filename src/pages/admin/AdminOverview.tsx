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
  LineChart,
  Line,
  Legend,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { StatCard, LoadingState, ErrorBanner } from '../../components/UI';

interface AdminOverviewData {
  metrics: {
    totalStudents: number;
    totalFaculty: number;
    totalDepartments: number;
    totalSubjects: number;
    totalAcademicRecords: number;
    avgPerformance: number;
    studentsRequiringImprovement: number;
    highRiskCount: number;
    overallCoAttainment: number;
    mlAccuracy: number;
  };
  limits?: { preferred: number; max: number };
  departmentDistribution: Array<{ department: string; fullName: string; students: number; avgPerformance: number }>;
  subjectPerformance: Array<{ code: string; subject: string; average: number; enrolled: number }>;
  semesterPerformance: Array<{ semester: string; semesterNumber: number; average: number; students: number }>;
  semesterDistribution?: Array<{
    semester: string;
    semesterNumber: number;
    yearLabel: string;
    students: number;
    subjects: number;
    average: number;
  }>;
  facultyWorkload?: Array<{
    id: number;
    employee_id: string;
    name: string;
    email: string;
    designation: string;
    specialization: string;
    department_code: string;
    department_name: string;
    account_status: string;
    assigned_count: number;
    preferred_limit: number;
    max_limit: number;
    preferred_remaining: number;
    max_remaining: number;
    status: string;
  }>;
  availableFaculty?: Array<{
    id: number;
    employee_id: string;
    name: string;
    designation: string;
    specialization: string;
    department_code: string;
  }>;
  unassignedSubjects?: Array<{
    id: number;
    code: string;
    name: string;
    credits: number;
    subject_category: string;
    regulation: string;
    department_code: string;
    semester_number: number;
    semester_name: string;
    enrolled_count: number;
  }>;
  classificationDistribution: Array<{ name: string; count: number; color: string }>;
  riskDistribution: Array<{ name: string; count: number; color: string }>;
  resourceStats: { totalResources: number; completedCount: number; activeLearners: number };
  improvementTrends: Array<{ department: string; previousAvg: number; currentAvg: number }>;
  recentActivities: Array<{ id: number; actor_name: string; actor_role: string; action: string; details: string; created_at: string }>;
}

export function AdminOverview() {
  const { syncVersion, modeVersion } = useAuth();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [workloadFilter, setWorkloadFilter] = useState<'all' | 'assigned' | 'available' | 'high'>('all');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<AdminOverviewData>('/admin/overview');
      setData(res.data);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  if (loading) return <LoadingState message="Loading institutional analytics..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load overview.'} onRetry={() => void load()} />;

  const { metrics } = data;

  return (
    <div className="space-y-6">
      {metrics.totalStudents === 0 && metrics.totalDepartments === 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-900">
          <div className="font-semibold">College Database Is Empty</div>
          <p className="text-xs text-blue-800 mt-0.5">
            Open <span className="font-semibold">Data Management</span> in the sidebar to upload your college departments, semesters, faculty, students, subjects, topics, and academic records.
          </p>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <StatCard label="Total Students" value={metrics.totalStudents} subtext="Active cohorts" accent="navy" />
        <StatCard label="Total Faculty" value={metrics.totalFaculty} subtext="Assigned educators" accent="blue" />
        <StatCard label="Total Departments" value={metrics.totalDepartments} subtext={`${metrics.totalSubjects} subjects`} accent="purple" />
        <StatCard label="Academic Records" value={metrics.totalAcademicRecords} subtext="Subject enrollments" accent="blue" />
        <StatCard label="Average Performance" value={`${metrics.avgPerformance}%`} subtext="Institutional mean" accent="emerald" />
        <StatCard label="Requiring Support" value={metrics.studentsRequiringImprovement} subtext="Medium + High risk" accent="amber" />
        <StatCard label="High Risk Students" value={metrics.highRiskCount} subtext="Priority mentoring" accent="red" />
        <StatCard label="Direct CO Attainment" value={`${metrics.overallCoAttainment}%`} subtext="Direct OBE rate" accent="purple" />
        <StatCard label="ML Model Accuracy" value={`${metrics.mlAccuracy}%`} subtext="Held-out evaluation" accent="emerald" />
        <StatCard label="Learning Completions" value={data.resourceStats.completedCount} subtext={`${data.resourceStats.activeLearners} active learners`} accent="blue" />
      </div>

      {/* Charts Row 1: ML Classification & Risk Distribution */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">ML Student Classification Distribution</h2>
            <p className="text-xs text-slate-500 mt-0.5">Predictions across Excellent, Good, Average, and Needs Improvement tiers</p>
          </div>
          <div className="h-64 flex items-center">
            <ResponsiveContainer width="60%" height="100%">
              <PieChart>
                <Pie
                  data={data.classificationDistribution}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={82}
                  paddingAngle={2}
                >
                  {data.classificationDistribution.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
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

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Academic Risk Support Distribution</h2>
            <p className="text-xs text-slate-500 mt-0.5">Academic support indicators derived from performance, consistency, and historical trend</p>
          </div>
          <div className="h-64 flex items-center">
            <ResponsiveContainer width="60%" height="100%">
              <PieChart>
                <Pie
                  data={data.riskDistribution}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={82}
                  paddingAngle={2}
                >
                  {data.riskDistribution.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="w-[40%] space-y-2.5 pr-2">
              {data.riskDistribution.map((item) => (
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

      {/* Charts Row 2: Department Distribution & Improvement Trends */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Department-Wise Student Distribution</h2>
            <p className="text-xs text-slate-500 mt-0.5">Student headcount and average performance by department</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.departmentDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="department" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                <Bar dataKey="students" name="Students" fill="#1E3A8A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="avgPerformance" name="Avg Marks (%)" fill="#7C3AED" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Department Improvement Trends</h2>
            <p className="text-xs text-slate-500 mt-0.5">Previous baseline vs Current term average across departments</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.improvementTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="department" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="previousAvg" name="Previous Term (%)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="currentAvg" name="Current Term (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Charts Row 3: Subject & Semester */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Subject-Wise Performance</h2>
            <p className="text-xs text-slate-500 mt-0.5">Average percentage marks across all active subjects</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.subjectPerformance} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis type="category" dataKey="code" width={64} tick={{ fontSize: 12, fill: '#0F172A' }} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                <Bar dataKey="average" name="Average (%)" fill="#2563EB" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Semester-Wise Performance</h2>
            <p className="text-xs text-slate-500 mt-0.5">Cohort academic average trend across active semesters</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data.semesterPerformance}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="semester" tick={{ fontSize: 12, fill: '#475569' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#475569' }} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                <Line
                  type="monotone"
                  dataKey="average"
                  name="Cohort Avg (%)"
                  stroke="#7C3AED"
                  strokeWidth={2.5}
                  dot={{ r: 4, fill: '#7C3AED' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Semester-Wise Student & Subject Distribution (Sem 1-8) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Semester-Wise Student Distribution (Sem 1–8)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              4-year engineering distribution covering Year 1 (Sem 1–2) through Year 4 (Sem 7–8)
            </p>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {metrics.totalStudents} students · {metrics.totalSubjects} subjects
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {(data.semesterDistribution || data.semesterPerformance.map((s) => ({
            semester: s.semester,
            semesterNumber: s.semesterNumber,
            yearLabel: s.semesterNumber <= 2 ? '1st Year' : s.semesterNumber <= 4 ? '2nd Year' : s.semesterNumber <= 6 ? '3rd Year' : '4th Year',
            students: s.students,
            subjects: 0,
            average: s.average,
          }))).map((sem) => (
            <div key={sem.semesterNumber} className="border border-slate-200 rounded-lg p-3 bg-slate-50/40">
              <div className="text-[11px] font-medium text-slate-500">{sem.yearLabel}</div>
              <div className="text-xs font-semibold text-slate-900 mt-0.5">{sem.semester}</div>
              <div className="text-xl font-bold text-blue-900 tabular-nums mt-2">{sem.students}</div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {sem.subjects} subjects · {sem.average > 0 ? `${sem.average}%` : 'No marks'}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Faculty Workload & Operational Allocation Panels */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Faculty Workload &amp; Capacity</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Preferred target &le; {data.limits?.preferred ?? 8} subjects · Hard limit {data.limits?.max ?? 10} subjects per faculty
              </p>
            </div>
            <select
              value={workloadFilter}
              onChange={(e) => setWorkloadFilter(e.target.value as 'all' | 'assigned' | 'available' | 'high')}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter faculty workload"
            >
              <option value="all">All Faculty ({(data.facultyWorkload || []).length})</option>
              <option value="assigned">Teaching ({(data.facultyWorkload || []).filter((f) => f.assigned_count > 0).length})</option>
              <option value="available">Available / 0 Subjects ({(data.availableFaculty || []).length})</option>
              <option value="high">At/Above Preferred 8+ ({(data.facultyWorkload || []).filter((f) => f.assigned_count >= 8).length})</option>
            </select>
          </div>

          <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                <tr>
                  <th className="py-2.5 px-3">Faculty</th>
                  <th className="py-2.5 px-3">Dept · Specialization</th>
                  <th className="py-2.5 px-3 text-right">Subjects</th>
                  <th className="py-2.5 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.facultyWorkload || [])
                  .filter((f) => {
                    if (workloadFilter === 'assigned') return f.assigned_count > 0;
                    if (workloadFilter === 'available') return f.assigned_count === 0 && f.account_status !== 'SUSPENDED';
                    if (workloadFilter === 'high') return f.assigned_count >= 8;
                    return true;
                  })
                  .map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{f.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{f.employee_id} · {f.designation}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        <div className="font-semibold text-slate-700">{f.department_code}</div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[200px]">{f.specialization || 'General'}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className="font-semibold text-slate-900">{f.assigned_count}</span>
                        <span className="text-slate-400"> / {f.max_limit}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            f.status === 'Suspended'
                              ? 'text-red-700'
                              : f.status === 'At Max Limit'
                                ? 'text-red-700'
                                : f.status === 'Above Preferred'
                                  ? 'text-amber-700'
                                  : f.status === 'Available'
                                    ? 'text-blue-700'
                                    : 'text-emerald-700'
                          }`}
                        >
                          {f.status}
                        </span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          {/* Available Faculty Members */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Available Faculty Members</h2>
                <p className="text-xs text-slate-500">Active faculty currently with 0 assigned subjects</p>
              </div>
              <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                {(data.availableFaculty || []).length} ready
              </span>
            </div>
            {(data.availableFaculty || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-3">All active faculty members currently have assigned subjects.</p>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {(data.availableFaculty || []).map((af) => (
                  <div key={af.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{af.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {af.employee_id} · {af.department_code} · {af.specialization || af.designation}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap">0 / 10</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Unassigned Subjects */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Unassigned Subjects</h2>
                <p className="text-xs text-slate-500">Electives or active subjects awaiting faculty allocation</p>
              </div>
              <span className="font-mono text-xs font-semibold text-amber-700 tabular-nums">
                {(data.unassignedSubjects || []).length} open
              </span>
            </div>
            {(data.unassignedSubjects || []).length === 0 ? (
              <p className="text-xs text-slate-500 py-3">Every active subject currently has at least one assigned faculty member.</p>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {(data.unassignedSubjects || []).map((us) => (
                  <div key={us.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        <span className="font-mono font-semibold text-blue-700 mr-1.5">{us.code}</span>
                        {us.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {us.department_code} · Sem {us.semester_number} · {us.subject_category} ({us.credits} cr)
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {us.enrolled_count} enrolled
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Activities */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Recent Activities</h2>
        <div className="divide-y divide-slate-100">
          {data.recentActivities.map((act) => (
            <div key={act.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
              <div>
                <div className="text-sm font-medium text-slate-900">
                  {act.action} <span className="text-slate-400">·</span>{' '}
                  <span className="text-slate-600 font-normal">{act.details}</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {act.actor_name} · {act.actor_role}
                </div>
              </div>
              <span className="text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
                {act.created_at}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
