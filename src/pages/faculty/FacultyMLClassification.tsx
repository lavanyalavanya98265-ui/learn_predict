import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Cpu, Sparkles, Eye } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, Modal, PerformanceIndicator } from '../../components/UI';

interface PredictionRow {
  student_id: number;
  student_name: string;
  usn: string;
  section?: string;
  department_code: string;
  semester_name: string;
  semester_number?: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  attempt_number?: number;
  record_status?: string;
  ia1_avg: number;
  ia2_avg: number;
  quiz_avg: number;
  assignment_avg: number;
  topic_test_avg: number;
  overall_average: number;
  predicted_category: string;
  confidence_pct: number;
  probabilities: Record<string, number>;
  feature_contributions: Array<{ feature: string; value: number; contribution: number }>;
  model_source: string;
}

interface MLClassificationResponse {
  model: {
    model_type: string;
    version: string;
    features: string[];
    classes: string[];
    test_accuracy: number;
    train_samples: number;
    test_samples: number;
    fastapi_configured: boolean;
    retraining_required?: boolean;
  };
  predictions: PredictionRow[];
  distribution: Array<{ name: string; count: number }>;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    department_code?: string;
    semester_id?: number;
    semester_number?: number;
    semester_name?: string;
    assigned_section?: string;
  }>;
}

interface LivePrediction {
  predicted_category: string;
  confidence: number;
  probabilities: Record<string, number>;
  feature_contributions: Array<{ feature: string; value: number; contribution: number }>;
  model_source: string;
}

const DIST_COLORS: Record<string, string> = {
  Excellent: '#059669',
  Good: '#2563EB',
  Average: '#7C3AED',
  'Needs Improvement': '#DC2626',
};

export function FacultyMLClassification() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<MLClassificationResponse | null>(null);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const [selectedRow, setSelectedRow] = useState<PredictionRow | null>(null);

  // Live simulator inputs
  const [sim, setSim] = useState({ IA1: '78', IA2: '82', Quiz: '74', Assignment: '85', Topic_Test: '79' });
  const [simResult, setSimResult] = useState<LivePrediction | null>(null);
  const [simulating, setSimulating] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<MLClassificationResponse>('/faculty/ml-classification', {
        params: {
          subjectId: subjectFilter || undefined,
          semesterId: semesterFilter || undefined,
        },
      });
      setData(res.data);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [subjectFilter, semesterFilter]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimulating(true);
    try {
      const res = await api.post<{ prediction: LivePrediction }>('/faculty/ml-predict', {
        IA1: Number(sim.IA1),
        IA2: Number(sim.IA2),
        Quiz: Number(sim.Quiz),
        Assignment: Number(sim.Assignment),
        Topic_Test: Number(sim.Topic_Test),
      });
      setSimResult(res.data.prediction);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSimulating(false);
    }
  };

  if (loading) return <LoadingState message="Running trained ML classification diagnostics..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load ML classification.'} onRetry={() => void load()} />;

  const semesterOptions = Array.from(
    new Map(
      data.subjects
        .filter((s) => s.semester_id && s.semester_name)
        .map((s) => [s.semester_id!, { id: s.semester_id!, number: s.semester_number ?? 0, name: s.semester_name! }])
    ).values()
  ).sort((a, b) => a.number - b.number);

  return (
    <div className="space-y-6">
      {/* Model Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-violet-50 text-violet-700 shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">ML Student Performance Classification</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Model: <span className="font-semibold text-slate-700">{data.model.model_type}</span> · Held-out Test Accuracy:{' '}
              <span className="font-mono font-bold text-emerald-700">{data.model.test_accuracy}%</span> · Features:{' '}
              {data.model.features.join(', ')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {semesterOptions.length > 0 && (
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              aria-label="Filter ML classification by semester"
            >
              <option value="">All Semesters</option>
              {semesterOptions.map((sem) => (
                <option key={sem.id} value={sem.id}>{sem.name}</option>
              ))}
            </select>
          )}
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter ML classification by subject"
          >
            <option value="">All Assigned Subjects</option>
            {data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
                {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number ?? '?'} · Sec ${s.assigned_section || 'ALL'})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {data.model.retraining_required && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800">
          <span className="font-semibold">Model Retraining Required:</span> Institutional assessment schema is currently set to Custom/Incompatible mode. Existing model predictions are paused so unverified classifications are never generated. Switch back to Standard 5-feature schema or retrain the classifier in Analytics &amp; ML Config.
        </div>
      )}

      {/* Distribution + Live Classifier */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-1">Classification Distribution</h3>
          <p className="text-xs text-slate-500 mb-4">Predicted student distribution across assigned subjects</p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.distribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="count" name="Enrollments" radius={[4, 4, 0, 0]}>
                  {data.distribution.map((entry) => (
                    <Cell key={entry.name} fill={DIST_COLORS[entry.name] || '#2563EB'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-2 mb-1">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <h3 className="text-base font-semibold text-slate-900">Live ML Inference Simulator</h3>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            Test any assessment vector [IA1, IA2, Quiz, Assignment, Topic Test] against the trained ML model
          </p>
          <form onSubmit={handleSimulate} className="space-y-4">
            <div className="grid grid-cols-5 gap-2">
              {(['IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test'] as const).map((field) => (
                <label key={field} className="block">
                  <span className="text-[11px] font-semibold text-slate-600">{field.replace('_', ' ')}</span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    required
                    value={sim[field]}
                    onChange={(e) => setSim({ ...sim, [field]: e.target.value })}
                    className="mt-1 w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono tabular-nums"
                  />
                </label>
              ))}
            </div>
            <div className="flex items-center justify-between gap-3">
              <button
                type="submit"
                disabled={simulating}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
              >
                {simulating ? 'Predicting...' : 'Run ML Prediction'}
              </button>

              {simResult && (
                <div className="flex items-center gap-3 text-xs">
                  <PerformanceIndicator label={simResult.predicted_category} />
                  <span className="font-mono font-semibold text-slate-700">
                    {(simResult.confidence * 100).toFixed(1)}% confidence
                  </span>
                </div>
              )}
            </div>

            {simResult && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-4 gap-2 text-xs">
                {Object.entries(simResult.probabilities).map(([cls, prob]) => (
                  <div key={cls}>
                    <div className="text-slate-500 truncate">{cls}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">{(prob * 100).toFixed(1)}%</div>
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      </div>

      {/* Classification Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            Individual Student Classification Results ({data.predictions.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4 text-right">IA1</th>
                <th className="py-3 px-4 text-right">IA2</th>
                <th className="py-3 px-4 text-right">Quiz</th>
                <th className="py-3 px-4 text-right">Assign</th>
                <th className="py-3 px-4 text-right">Test</th>
                <th className="py-3 px-4">ML Prediction</th>
                <th className="py-3 px-4 text-right">Conf %</th>
                <th className="py-3 px-4 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.predictions.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-sm text-slate-500">
                    No student assessment records found for your assigned subjects yet.
                  </td>
                </tr>
              ) : (
                data.predictions.map((row) => (
                  <tr key={`${row.student_id}-${row.subject_id}-${row.attempt_number ?? 1}`} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{row.student_name}</div>
                      <div className="text-xs font-mono text-slate-500">
                        {row.usn}{row.section ? ` · Sec ${row.section}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div><span className="font-mono font-semibold">{row.subject_code}</span> · {row.subject_name}</div>
                      <div className="text-[11px] text-slate-500">{row.department_code} · {row.semester_name}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.ia1_avg}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.ia2_avg}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.quiz_avg}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.assignment_avg}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.topic_test_avg}</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={row.predicted_category} /></td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">{row.confidence_pct}%</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedRow(row)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 rounded-md"
                      >
                        <Eye className="w-3.5 h-3.5" /> Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Individual ML Result Modal */}
      <Modal
        open={Boolean(selectedRow)}
        title={selectedRow ? `ML Classification Breakdown · ${selectedRow.student_name} (${selectedRow.subject_code})` : ''}
        onClose={() => setSelectedRow(null)}
        maxWidth="max-w-xl"
      >
        {selectedRow && (
          <div className="space-y-5 text-sm">
            <div className="flex items-center justify-between p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div>
                <div className="text-xs text-slate-500">Predicted Performance Category</div>
                <div className="mt-1"><PerformanceIndicator label={selectedRow.predicted_category} /></div>
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Model Confidence</div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">{selectedRow.confidence_pct}%</div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Class Probabilities</h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {Object.entries(selectedRow.probabilities || {}).map(([cls, prob]) => (
                  <div key={cls} className="p-2.5 border border-slate-200 rounded-lg">
                    <div className="text-[11px] text-slate-500 truncate">{cls}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums">{(Number(prob) * 100).toFixed(1)}%</div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Input Assessment Scores & Model Contributions</h4>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {(selectedRow.feature_contributions || []).map((fc) => (
                  <div key={fc.feature} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">{fc.feature.replace('_', ' ')}</span>
                    <div className="flex items-center gap-4 font-mono tabular-nums">
                      <span className="text-slate-600">Score: {fc.value}%</span>
                      <span className={fc.contribution >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                        {fc.contribution >= 0 ? `+${fc.contribution}` : fc.contribution}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="text-[11px] text-slate-500">Source: {selectedRow.model_source}</div>
          </div>
        )}
      </Modal>
    </div>
  );
}
