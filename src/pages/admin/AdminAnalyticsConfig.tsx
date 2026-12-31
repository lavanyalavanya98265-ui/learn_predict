import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Save, Cpu, Sliders } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { LoadingState, ErrorBanner } from '../../components/UI';
import { useToast } from '../../context/ToastContext';

interface AnalyticsConfig {
  ia1_weight: number;
  ia2_weight: number;
  quiz_weight: number;
  assignment_weight: number;
  topic_test_weight: number;
  strong_threshold: number;
  moderate_threshold: number;
  high_risk_avg: number;
  medium_risk_avg: number;
  high_variance_std: number;
  default_co_threshold: number;
  ia1_max: number;
  ia2_max: number;
  quiz_max: number;
  assignment_max: number;
  topic_test_max: number;
  missing_value_strategy: 'reject' | 'mean_impute' | 'zero';
  assessment_schema_mode: 'standard' | 'custom';
}

interface MLModelMeta {
  model_type: string;
  version: string;
  features: string[];
  classes: string[];
  train_samples: number;
  test_samples: number;
  test_accuracy: number;
  feature_importances: Array<{ feature: string; importance: number }>;
  confusion_matrix: Record<string, Record<string, number>>;
  trained_at: string;
  fastapi_configured: boolean;
  retraining_required?: boolean;
  compatibility_status?: string;
}

export function AdminAnalyticsConfig() {
  const { showToast } = useToast();
  const [config, setConfig] = useState<AnalyticsConfig | null>(null);
  const [model, setModel] = useState<MLModelMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [retraining, setRetraining] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [cfgRes, mlRes] = await Promise.all([
        api.get<{ config: AnalyticsConfig }>('/admin/analytics-config'),
        api.get<{ model: MLModelMeta }>('/admin/ml-model'),
      ]);
      setConfig(cfgRes.data.config);
      setModel(mlRes.data.model);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    const weightSum =
      Number(config.ia1_weight) +
      Number(config.ia2_weight) +
      Number(config.quiz_weight) +
      Number(config.assignment_weight) +
      Number(config.topic_test_weight);

    if (Math.abs(weightSum - 1) > 0.05) {
      showToast('Assessment weights should sum to approximately 1.00.', 'error');
      return;
    }
    if (config.strong_threshold <= config.moderate_threshold) {
      showToast('Strong threshold must be higher than Moderate threshold.', 'error');
      return;
    }
    if (config.high_risk_avg >= config.medium_risk_avg) {
      showToast('High risk average threshold must be lower than Medium risk average.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await api.put<{ config: AnalyticsConfig; recalculated: number }>('/admin/analytics-config', config);
      setConfig(res.data.config);
      const mlRes = await api.get<{ model: MLModelMeta }>('/admin/ml-model');
      setModel(mlRes.data.model);
      showToast(`Saved configuration and recalculated ${res.data.recalculated} student records.`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRetrain = async () => {
    setRetraining(true);
    try {
      const res = await api.post<{ model: MLModelMeta }>('/admin/ml-model/retrain');
      setModel((prev) => ({
        ...res.data.model,
        fastapi_configured: prev?.fastapi_configured ?? false,
      }));
      showToast(`ML Classifier retrained (Held-out Accuracy: ${res.data.model.test_accuracy}%).`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setRetraining(false);
    }
  };

  if (loading) return <LoadingState message="Loading ML model diagnostics & analytics configuration..." />;
  if (error || !config || !model) {
    return <ErrorBanner message={error || 'Failed to load analytics configuration.'} onRetry={() => void load()} />;
  }

  const weightSum = (
    Number(config.ia1_weight) +
    Number(config.ia2_weight) +
    Number(config.quiz_weight) +
    Number(config.assignment_weight) +
    Number(config.topic_test_weight)
  ).toFixed(2);

  return (
    <div className="space-y-6">
      {/* Configurable Weights & Thresholds */}
      <form onSubmit={handleSaveConfig} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-5 h-5 text-blue-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Configurable Weights & Academic Thresholds</h2>
              <p className="text-xs text-slate-500">
                Changes automatically recalculate subject averages, Strong/Moderate/Weak labels, and academic support risk indicators across all cohorts.
              </p>
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg shrink-0"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Recalculating...' : 'Save & Recalculate'}
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Assessment Component Weights</h3>
            <span className={`text-xs font-mono font-semibold tabular-nums ${Math.abs(Number(weightSum) - 1) <= 0.05 ? 'text-emerald-700' : 'text-red-700'}`}>
              Total Weight: {weightSum} (Target 1.00)
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            {[
              { key: 'ia1_weight', label: 'IA 1 Weight' },
              { key: 'ia2_weight', label: 'IA 2 Weight' },
              { key: 'quiz_weight', label: 'Quiz Weight' },
              { key: 'assignment_weight', label: 'Assignment Weight' },
              { key: 'topic_test_weight', label: 'Topic Test Weight' },
            ].map((item) => (
              <label key={item.key} className="block">
                <span className="text-xs font-medium text-slate-600">{item.label}</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={config[item.key as keyof AnalyticsConfig]}
                  onChange={(e) =>
                    setConfig({ ...config, [item.key]: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-6 pt-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Topic & Subject Performance Thresholds</h3>
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Strong (&ge; %)</span>
                <input
                  type="number"
                  min="40"
                  max="95"
                  value={config.strong_threshold}
                  onChange={(e) => setConfig({ ...config, strong_threshold: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Moderate (&ge; %)</span>
                <input
                  type="number"
                  min="25"
                  max="90"
                  value={config.moderate_threshold}
                  onChange={(e) => setConfig({ ...config, moderate_threshold: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Default CO Target (%)</span>
                <input
                  type="number"
                  min="30"
                  max="95"
                  value={config.default_co_threshold}
                  onChange={(e) => setConfig({ ...config, default_co_threshold: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Academic Risk Support Thresholds</h3>
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-600">High Risk (&lt; %)</span>
                <input
                  type="number"
                  min="20"
                  max="70"
                  value={config.high_risk_avg}
                  onChange={(e) => setConfig({ ...config, high_risk_avg: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Medium Risk (&lt; %)</span>
                <input
                  type="number"
                  min="35"
                  max="85"
                  value={config.medium_risk_avg}
                  onChange={(e) => setConfig({ ...config, medium_risk_avg: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600">Variance Std (&gt;)</span>
                <input
                  type="number"
                  min="5"
                  max="35"
                  value={config.high_variance_std}
                  onChange={(e) => setConfig({ ...config, high_variance_std: Number(e.target.value) })}
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Institution Mark Scales & ML Compatibility Settings */}
        <div className="pt-4 border-t border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Institution Mark Scales & ML Preprocessing</h3>
              <p className="text-xs text-slate-500">
                Imported marks are automatically rescaled from configured institution max marks to the 0–100 model training pipeline without retraining.
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${
                config.assessment_schema_mode === 'custom'
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              {config.assessment_schema_mode === 'custom'
                ? 'Model Retraining Required'
                : 'ML Compatible (No Retraining Needed)'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
            {[
              { key: 'ia1_max', label: 'IA 1 Max Marks' },
              { key: 'ia2_max', label: 'IA 2 Max Marks' },
              { key: 'quiz_max', label: 'Quiz Max Marks' },
              { key: 'assignment_max', label: 'Assignment Max Marks' },
              { key: 'topic_test_max', label: 'Topic Test Max Marks' },
            ].map((item) => (
              <label key={item.key} className="block">
                <span className="text-xs font-medium text-slate-600">{item.label}</span>
                <input
                  type="number"
                  min="1"
                  max="500"
                  value={config[item.key as keyof AnalyticsConfig]}
                  onChange={(e) =>
                    setConfig({ ...config, [item.key]: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums"
                />
              </label>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="block">
              <span className="text-xs font-medium text-slate-600">Missing Assessment Feature Handling</span>
              <select
                value={config.missing_value_strategy}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    missing_value_strategy: e.target.value as AnalyticsConfig['missing_value_strategy'],
                  })
                }
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="reject">Reject incomplete rows (Strict validation)</option>
                <option value="mean_impute">Impute missing feature from student row mean</option>
                <option value="zero">Fill missing values with 0</option>
              </select>
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-600">Institution Assessment Feature Schema</span>
              <select
                value={config.assessment_schema_mode}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    assessment_schema_mode: e.target.value as AnalyticsConfig['assessment_schema_mode'],
                  })
                }
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="standard">Standard 5 Features (IA1, IA2, Quiz, Assignment, Topic_Test)</option>
                <option value="custom">Custom / Incompatible Schema (Flags Retraining Required)</option>
              </select>
            </label>
          </div>
        </div>
      </form>

      {/* Trained ML Classification Model Diagnostics */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-violet-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">Student Performance Classification ML Model</h2>
              <p className="text-xs text-slate-500">
                {model.model_type} · Trained artifact persisted locally (`learnpredict_model.json`) with optional external FastAPI `.pkl` microservice hook
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleRetrain()}
            disabled={retraining}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-violet-700 bg-violet-50 border border-violet-200 hover:bg-violet-100 rounded-lg shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${retraining ? 'animate-spin' : ''}`} />
            {retraining ? 'Retraining...' : 'Retrain ML Model'}
          </button>
        </div>

        <div
          className={`p-3.5 rounded-lg border text-xs font-medium ${
            model.retraining_required
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {model.compatibility_status ||
            'Compatible: Existing trained pipeline remains valid across Demo Mode and College Mode without retraining.'}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-xs text-slate-500">Held-Out Test Accuracy</div>
            <div className="text-xl font-bold text-emerald-700 tabular-nums mt-1">{model.test_accuracy}%</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{model.test_samples} test / {model.train_samples} train samples</div>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-xs text-slate-500">Input Features</div>
            <div className="text-sm font-semibold text-slate-900 mt-1">{model.features.join(', ')}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Z-score standardized</div>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-xs text-slate-500">Output Classes</div>
            <div className="text-sm font-semibold text-slate-900 mt-1">{model.classes.join(' · ')}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Version {model.version}</div>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-xs text-slate-500">FastAPI Microservice</div>
            <div className="text-sm font-semibold text-slate-900 mt-1">
              {model.fastapi_configured ? 'Connected (FASTAPI_ML_URL)' : 'Local Trained Artifact Active'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Last trained: {new Date(model.trained_at).toLocaleDateString()}</div>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Feature Importance Weights (%)</h3>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={model.feature_importances} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 12 }} />
                  <YAxis type="category" dataKey="feature" width={88} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="importance" name="Importance (%)" fill="#7C3AED" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Held-Out Test Confusion Matrix</h3>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Actual \ Predicted</th>
                    {model.classes.map((cls) => (
                      <th key={cls} className="py-2.5 px-3 text-right">{cls}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {model.classes.map((actual) => (
                    <tr key={actual}>
                      <td className="py-2.5 px-3 font-semibold text-slate-800">{actual}</td>
                      {model.classes.map((pred) => {
                        const val = model.confusion_matrix?.[actual]?.[pred] ?? 0;
                        const isDiag = actual === pred;
                        return (
                          <td
                            key={pred}
                            className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                              isDiag ? 'font-bold text-emerald-700 bg-emerald-50/60' : 'text-slate-600'
                            }`}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
