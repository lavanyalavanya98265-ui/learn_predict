import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Cpu, Lightbulb, Megaphone } from 'lucide-react';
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
import { StatCard, LoadingState, ErrorBanner, PerformanceIndicator } from '../../components/UI';

interface StudentOverviewData {
  student: {
    name: string;
    usn: string;
    email: string;
    department_code: string;
    department_name: string;
    semester_name: string;
    section: string;
    academic_year_label: string;
    admission_batch?: string;
    regulation?: string;
    academic_session?: string;
    enrollment_status?: string;
  };
  semesterHistory?: Array<{
    id: number;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    academic_session: string;
    regulation: string;
    status: string;
    overall_average: number | null;
  }>;
  availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
  selectedSemesterId?: number | null;
  currentSemesterSubjects?: Array<{
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    enrollment_type: string;
    enrollment_status: string;
    overall_average: number;
    performance_category: string;
  }>;
  completedSemesterSubjects?: Array<{
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    enrollment_type: string;
    enrollment_status: string;
    overall_average: number;
    performance_category: string;
  }>;
  metrics: {
    overallAverage: number;
    performanceCategory: string;
    mlConfidence: number;
    riskLevel: string;
    strongSubjectsCount: number;
    weakSubjectsCount: number;
    totalSubjects: number;
    currentEnrolledCount?: number;
  };
  mlPrediction?: {
    predicted_category: string;
    confidence: number;
    model_source: string;
    features_used: { IA1: number; IA2: number; Quiz: number; Assignment: number; Topic_Test: number };
  } | null;
  riskProfile?: {
    risk_category: string;
    consistency_std: number;
    historical_delta: number;
    suggested_intervention: string;
    support_note: string;
  } | null;
  insights: Array<{
    title: string;
    explanation: string;
    basis: string;
  }>;
  recentAnnouncements?: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    author_name: string;
    title: string;
    message: string;
    created_at: string;
  }>;
  subjectChart: Array<{ code: string; subject: string; semester_name?: string; semester_number?: number; average: number; category: string; statusLabel: string }>;
  componentAverages: Array<{ component: string; score: number }>;
}

export function StudentOverview({ onNavigate }: { onNavigate?: (section: string) => void }) {
  const { syncVersion, modeVersion } = useAuth();
  const [data, setData] = useState<StudentOverviewData | null>(null);
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    if (!silent) setError('');
    try {
      const res = await api.get<StudentOverviewData>('/student/overview', {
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

  if (loading) return <LoadingState message="Loading your academic overview..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load overview.'} onRetry={() => void load()} />;

  const { student, metrics } = data;

  return (
    <div className="space-y-6">
      {/* Identity Strip & Semester Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 font-display">{student.name}</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            <span className="font-mono text-slate-700 font-semibold">{student.usn}</span> · {student.department_name} · {student.semester_name} · Section {student.section}
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px] text-slate-600">
            {student.academic_year_label && (
              <span className="px-2 py-0.5 bg-slate-100 rounded border border-slate-200">{student.academic_year_label}</span>
            )}
            {student.admission_batch && (
              <span className="px-2 py-0.5 bg-slate-100 rounded border border-slate-200">Batch {student.admission_batch}</span>
            )}
            {student.regulation && (
              <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded border border-blue-200 font-semibold">{student.regulation}</span>
            )}
            {student.academic_session && (
              <span className="px-2 py-0.5 bg-slate-100 rounded border border-slate-200">Session {student.academic_session}</span>
            )}
            {student.enrollment_status && (
              <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded border border-emerald-200 font-semibold">{student.enrollment_status}</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          {(data.availableSemesters?.length ?? 0) > 0 && (
            <div>
              <div className="text-xs text-slate-500 mb-1">Academic Scope</div>
              <select
                value={semesterFilter}
                onChange={(e) => setSemesterFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white"
                aria-label="Select semester view"
              >
                <option value="current">Current Semester Only</option>
                <option value="all">All Semesters (Cumulative)</option>
                {(data.availableSemesters || []).map((sem) => (
                  <option key={sem.id} value={String(sem.id)}>
                    {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <div className="text-xs text-slate-500 mb-1">ML Classification</div>
            <PerformanceIndicator label={metrics.performanceCategory} />
          </div>
          <div>
            <div className="text-xs text-slate-500 mb-1">Academic Risk Indicator</div>
            <PerformanceIndicator label={metrics.riskLevel} />
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard label="Overall Average" value={`${metrics.overallAverage}%`} subtext={`${metrics.totalSubjects} enrolled subjects`} accent="blue" />
        <StatCard
          label="ML Performance Tier"
          value={metrics.performanceCategory}
          subtext={metrics.mlConfidence ? `${metrics.mlConfidence}% model confidence` : 'Trained classifier'}
          accent="purple"
        />
        <StatCard label="Subjects On Track" value={metrics.strongSubjectsCount} subtext="Meeting threshold" accent="emerald" />
        <StatCard label="Subjects Needing Focus" value={metrics.weakSubjectsCount} subtext="Below target threshold" accent={metrics.weakSubjectsCount > 0 ? 'amber' : 'emerald'} />
      </div>

      {/* ML Feature Inputs & Risk Support Banner */}
      {(data.mlPrediction || data.riskProfile) && (
        <div className="grid lg:grid-cols-2 gap-6">
          {data.mlPrediction && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Cpu className="w-4 h-4 text-violet-700" />
                <span>ML Model Assessment Input Summary</span>
              </div>
              <p className="text-xs text-slate-500">
                Predicted <span className="font-semibold text-slate-800">{data.mlPrediction.predicted_category}</span> ({(data.mlPrediction.confidence * 100).toFixed(1)}% confidence) from your mean assessment features:
              </p>
              <div className="grid grid-cols-5 gap-2 pt-1">
                {[
                  { k: 'IA1', v: data.mlPrediction.features_used.IA1 },
                  { k: 'IA2', v: data.mlPrediction.features_used.IA2 },
                  { k: 'Quiz', v: data.mlPrediction.features_used.Quiz },
                  { k: 'Assign', v: data.mlPrediction.features_used.Assignment },
                  { k: 'Test', v: data.mlPrediction.features_used.Topic_Test },
                ].map((f) => (
                  <div key={f.k} className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-center">
                    <div className="text-[11px] text-slate-500">{f.k}</div>
                    <div className="font-mono font-bold text-slate-900 text-xs tabular-nums">{f.v}%</div>
                  </div>
                ))}
              </div>
              <div className="text-[11px] text-slate-400">Source: {data.mlPrediction.model_source}</div>
            </div>
          )}

          {data.riskProfile && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">Academic Support Indicator</span>
                <PerformanceIndicator label={data.riskProfile.risk_category} />
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{data.riskProfile.suggested_intervention}</p>
              <div className="flex items-center gap-4 text-xs font-mono text-slate-500 pt-1">
                <span>Consistency Std: {data.riskProfile.consistency_std}</span>
                <span>Term Delta: {data.riskProfile.historical_delta >= 0 ? `+${data.riskProfile.historical_delta}%` : `${data.riskProfile.historical_delta}%`}</span>
              </div>
              <div className="text-[11px] text-slate-400">{data.riskProfile.support_note}</div>
            </div>
          )}
        </div>
      )}

      {/* Explainable Academic Insights */}
      {data.insights && data.insights.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-amber-600" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">Explainable Academic Insights</h3>
              <p className="text-xs text-slate-500">Data-grounded explanations derived directly from your assessment records</p>
            </div>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            {data.insights.map((ins, i) => (
              <div key={i} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <div className="text-xs font-bold text-slate-900">{ins.title}</div>
                <p className="text-xs text-slate-700 leading-relaxed">{ins.explanation}</p>
                <div className="text-[11px] text-slate-500">{ins.basis}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Course Announcements */}
      {data.recentAnnouncements && data.recentAnnouncements.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-violet-700" />
              <div>
                <h3 className="text-base font-semibold text-slate-900">Recent Course Announcements</h3>
                <p className="text-xs text-slate-500">Latest faculty notices for your enrolled subjects</p>
              </div>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('announcements')}
                className="text-xs font-semibold text-blue-700 hover:underline"
              >
                View all
              </button>
            )}
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            {data.recentAnnouncements.map((ann) => (
              <div key={ann.id} className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <div className="text-[11px] font-mono font-bold text-blue-700">
                  {ann.subject_code} · {ann.author_name}
                </div>
                <div className="text-xs font-bold text-slate-900">{ann.title}</div>
                <p className="text-xs text-slate-600 line-clamp-2">{ann.message}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Empty Academic Records Notice */}
      {data.subjectChart.length === 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 text-sm text-slate-700">
          No assessment records have been uploaded for your courses yet. Once your faculty imports marks, subject averages, topic analysis, ML classification, and CO attainment will appear automatically.
        </div>
      )}

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900">Subject-Wise Average</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">Your current average across enrolled subjects</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.subjectChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="code" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <ReferenceLine y={60} stroke="#D97706" strokeDasharray="4 4" />
                <Bar dataKey="average" name="Average (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900">Assessment Component Profile</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">Mean score across IA1, IA2, Quiz, Assignment, and Topic Tests</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.componentAverages}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="component" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="score" name="Average Score (%)" fill="#7C3AED" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Current vs Completed Semester Breakdown & Progression History */}
      {((data.currentSemesterSubjects?.length ?? 0) > 0 || (data.completedSemesterSubjects?.length ?? 0) > 0 || (data.semesterHistory?.length ?? 0) > 0) && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Current vs Historical Subject Records</h3>
            {(data.currentSemesterSubjects?.length ?? 0) > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-700 mb-2">
                  Current Semester &amp; Active Enrollments ({data.currentSemesterSubjects!.length})
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {data.currentSemesterSubjects!.map((s, idx) => (
                    <div key={`cur-${s.subject_id}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono font-bold text-slate-900">{s.subject_code}</span> · {s.subject_name}
                        <span className="text-slate-400 ml-1">({s.semester_name} · {s.enrollment_type})</span>
                      </div>
                      <span className="font-mono font-bold text-slate-900 tabular-nums">{s.overall_average}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(data.completedSemesterSubjects?.length ?? 0) > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Completed Semesters ({data.completedSemesterSubjects!.length})
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/50">
                  {data.completedSemesterSubjects!.map((s, idx) => (
                    <div key={`hist-${s.subject_id}-${idx}`} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono font-bold text-slate-700">{s.subject_code}</span> · {s.subject_name}
                        <span className="text-slate-400 ml-1">({s.semester_name})</span>
                      </div>
                      <span className="font-mono font-bold text-slate-700 tabular-nums">{s.overall_average}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Semester Progression History</h3>
            {(data.semesterHistory?.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500">
                No prior completed semester snapshots recorded yet. Historical semester records appear automatically after semester progression.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {data.semesterHistory!.map((h) => (
                  <div key={h.id} className="px-3.5 py-3 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-semibold text-slate-900">{h.semester_name}</div>
                      <div className="text-slate-500">
                        {h.academic_session} · {h.regulation} · {h.status}
                      </div>
                    </div>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {h.overall_average !== null ? `${h.overall_average}%` : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
