import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Search, Sliders, Eye, ShieldAlert } from 'lucide-react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal, PerformanceIndicator } from '../../components/UI';

interface RiskProfile {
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

interface WeakestTopic {
  subject_code: string;
  subject_name: string;
  topic_name: string;
  topic_average: number;
  weak_count: number;
  total_assessed: number;
}

interface AnalyticsConfig {
  strong_threshold: number;
  moderate_threshold: number;
  high_risk_avg: number;
  medium_risk_avg: number;
  high_variance_std: number;
}

interface RiskAnalysisResponse {
  profiles: RiskProfile[];
  riskDistribution: Array<{ name: string; count: number; color: string }>;
  weakestTopics: WeakestTopic[];
  config: AnalyticsConfig;
}

export function FacultyWeakStudents() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<RiskAnalysisResponse | null>(null);
  const [search, setSearch] = useState('');
  const [riskFilter, setRiskFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const [selected, setSelected] = useState<RiskProfile | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgForm, setCfgForm] = useState<AnalyticsConfig>({
    strong_threshold: 75,
    moderate_threshold: 60,
    high_risk_avg: 50,
    medium_risk_avg: 65,
    high_variance_std: 16,
  });

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<RiskAnalysisResponse>('/faculty/risk-analysis', {
        params: {
          search: search || undefined,
          risk: riskFilter || undefined,
        },
      });
      setData(res.data);
      setCfgForm(res.data.config);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, riskFilter]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.put('/faculty/analytics-config', cfgForm);
      showToast('Thresholds updated and risk profiles recalculated.', 'success');
      setConfigOpen(false);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  if (loading && !data) return <LoadingState message="Analyzing student risk & weak topics..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load risk analysis.'} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      {/* Disclaimer & Threshold Button */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Academic Risk Support & Weak Topic Analysis</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Risk tiers (Low, Medium, High Risk) are strictly academic support indicators based on assessment averages (&lt;{data.config.high_risk_avg}% / &lt;{data.config.medium_risk_avg}%), variance (&gt;{data.config.high_variance_std}), and term trend — not medical or psychological diagnoses.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setConfigOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shrink-0"
        >
          <Sliders className="w-3.5 h-3.5" />
          Configure Thresholds
        </button>
      </div>

      {/* Charts: Risk Pie & Weakest Topics Bar */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-1">Student Risk Distribution</h3>
          <p className="text-xs text-slate-500 mb-4">Academic support distribution across assigned subjects</p>
          <div className="h-56 flex items-center">
            <ResponsiveContainer width="60%" height="100%">
              <PieChart>
                <Pie
                  data={data.riskDistribution}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                >
                  {data.riskDistribution.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div className="w-[40%] space-y-2.5 pr-2">
              {data.riskDistribution.map((item) => (
                <div key={item.name} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                    <span className="text-slate-700">{item.name}</span>
                  </div>
                  <span className="font-semibold text-slate-900 tabular-nums">{item.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-1">Weakest Topics Across Assigned Cohorts</h3>
          <p className="text-xs text-slate-500 mb-4">
            Lowest-scoring topics below the {data.config.moderate_threshold}% proficiency benchmark
          </p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.weakestTopics.slice(0, 6)} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="topic_name" width={125} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="topic_average" name="Topic Avg (%)" fill="#D97706" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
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
          value={riskFilter}
          onChange={(e) => setRiskFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          aria-label="Filter by risk category"
        >
          <option value="">All Risk Categories</option>
          <option value="High Risk">High Risk</option>
          <option value="Medium Risk">Medium Risk</option>
          <option value="Low Risk">Low Risk</option>
        </select>
      </div>

      {/* Risk Table */}
      {data.profiles.length === 0 ? (
        <EmptyState title="No matching student profiles" description="Adjust your search or risk filter to inspect other students." />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4 text-right">Overall Avg</th>
                  <th className="py-3 px-4 text-right">Consistency Std</th>
                  <th className="py-3 px-4 text-right">Trend Delta</th>
                  <th className="py-3 px-4">Risk Category</th>
                  <th className="py-3 px-4">Weak Topics</th>
                  <th className="py-3 px-4">Suggested Support</th>
                  <th className="py-3 px-4 text-right">Profile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.profiles.map((p) => (
                  <tr key={p.student_id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">{p.student_name}</div>
                      <div className="text-xs font-mono text-slate-500">
                        {p.usn} · {p.department_code} · {p.semester_name}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums">{p.overall_average}%</td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">{p.consistency_std}</td>
                    <td className={`py-3.5 px-4 text-right font-mono tabular-nums text-xs font-semibold ${p.historical_delta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {p.historical_delta >= 0 ? `+${p.historical_delta}%` : `${p.historical_delta}%`}
                    </td>
                    <td className="py-3.5 px-4"><PerformanceIndicator label={p.risk_category} /></td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      {p.weak_topics.length > 0
                        ? p.weak_topics.slice(0, 2).map((t) => `${t.topic_name} (${t.score}%)`).join(', ')
                        : 'None below threshold'}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 max-w-xs">{p.suggested_intervention}</td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected(p)}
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

      {/* Individual Risk Profile Modal */}
      <Modal
        open={Boolean(selected)}
        title={selected ? `Academic Support Profile · ${selected.student_name}` : ''}
        onClose={() => setSelected(null)}
        maxWidth="max-w-2xl"
      >
        {selected && (
          <div className="space-y-5 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Risk Indicator</div>
                <div className="mt-1"><PerformanceIndicator label={selected.risk_category} /></div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Overall Average</div>
                <div className="font-mono font-bold text-slate-900 mt-1 tabular-nums">{selected.overall_average}%</div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Consistency Std</div>
                <div className="font-mono font-bold text-slate-900 mt-1 tabular-nums">{selected.consistency_std}</div>
              </div>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-[11px] text-slate-500">Term Delta</div>
                <div className="font-mono font-bold text-slate-900 mt-1 tabular-nums">
                  {selected.historical_delta >= 0 ? `+${selected.historical_delta}%` : `${selected.historical_delta}%`}
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-3.5">
                <h4 className="text-xs font-semibold text-slate-700 mb-2">Weak Subjects</h4>
                {selected.weak_subjects.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {selected.weak_subjects.map((ws) => (
                      <li key={ws.subject_code} className="flex justify-between">
                        <span>{ws.subject_code} · {ws.subject_name}</span>
                        <span className="font-mono font-semibold text-red-700">{ws.average}%</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No subjects below moderate threshold.</p>
                )}
              </div>

              <div className="border border-slate-200 rounded-lg p-3.5">
                <h4 className="text-xs font-semibold text-slate-700 mb-2">Weak Topics</h4>
                {selected.weak_topics.length > 0 ? (
                  <ul className="space-y-1 text-xs">
                    {selected.weak_topics.map((wt, idx) => (
                      <li key={idx} className="flex justify-between">
                        <span>{wt.subject_code}: {wt.topic_name}</span>
                        <span className="font-mono font-semibold text-amber-700">{wt.score}%</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No topics below moderate threshold.</p>
                )}
              </div>
            </div>

            <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 space-y-1">
              <div className="font-semibold">Suggested Faculty Intervention</div>
              <p>{selected.suggested_intervention}</p>
              <p className="text-[11px] text-blue-700 pt-1">{selected.support_note}</p>
            </div>
          </div>
        )}
      </Modal>

      {/* Configure Thresholds Modal */}
      <Modal open={configOpen} title="Configure Performance & Risk Thresholds" onClose={() => setConfigOpen(false)}>
        <form onSubmit={handleSaveThresholds} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Strong Topic (&ge; %)</span>
              <input
                type="number"
                value={cfgForm.strong_threshold}
                onChange={(e) => setCfgForm({ ...cfgForm, strong_threshold: Number(e.target.value) })}
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Moderate Topic (&ge; %)</span>
              <input
                type="number"
                value={cfgForm.moderate_threshold}
                onChange={(e) => setCfgForm({ ...cfgForm, moderate_threshold: Number(e.target.value) })}
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">High Risk (&lt; %)</span>
              <input
                type="number"
                value={cfgForm.high_risk_avg}
                onChange={(e) => setCfgForm({ ...cfgForm, high_risk_avg: Number(e.target.value) })}
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-700">Medium Risk (&lt; %)</span>
              <input
                type="number"
                value={cfgForm.medium_risk_avg}
                onChange={(e) => setCfgForm({ ...cfgForm, medium_risk_avg: Number(e.target.value) })}
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-slate-700">Consistency Variance Std Dev Trigger (&gt;)</span>
            <input
              type="number"
              value={cfgForm.high_variance_std}
              onChange={(e) => setCfgForm({ ...cfgForm, high_variance_std: Number(e.target.value) })}
              className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </label>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setConfigOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Apply & Recalculate
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
