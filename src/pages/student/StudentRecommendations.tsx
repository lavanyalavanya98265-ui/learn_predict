import React, { useEffect, useState, useCallback, useRef } from 'react';
import { ExternalLink, CheckCircle2, Circle, Library } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, PerformanceIndicator } from '../../components/UI';

interface RecommendationResource {
  id: number;
  title: string;
  resource_type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise';
  description: string;
  external_url: string;
  progress_status: 'pending' | 'completed';
  rank?: number;
  relevance_score?: number;
}

interface RecommendationItem {
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  topic_score: number;
  priority: 'High' | 'Medium' | 'Low';
  reason: string;
  has_matching_resources?: boolean;
  resources: RecommendationResource[];
}

interface EnrolledResource {
  id: number;
  title: string;
  resource_type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise';
  description: string;
  external_url: string;
  created_at?: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  author_name: string;
  progress_status: 'pending' | 'completed';
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function StudentRecommendations() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState<RecommendationItem[]>([]);
  const [enrolledResources, setEnrolledResources] = useState<EnrolledResource[]>([]);
  const [availableSemesters, setAvailableSemesters] = useState<Array<{ id: number; number: number; name: string; is_current: number }>>([]);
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
      const res = await api.get<{
        availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
        recommendations: RecommendationItem[];
        enrolledResources?: EnrolledResource[];
      }>('/student/recommendations', {
        params: { semesterId: semesterFilter },
      });
      setItems(res.data.recommendations || []);
      setEnrolledResources(res.data.enrolledResources || []);
      setAvailableSemesters(res.data.availableSemesters || []);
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

  const toggleResource = async (resourceId: number) => {
    setTogglingId(resourceId);
    try {
      const res = await api.post<{ status: 'completed' | 'pending' }>('/student/progress/toggle', {
        resource_id: resourceId,
      });
      showToast(
        res.data.status === 'completed' ? 'Marked resource as completed.' : 'Marked resource as pending.',
        'success'
      );
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setTogglingId(null);
    }
  };

  if (loading) return <LoadingState message="Personalizing your learning recommendations..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Personalized Learning Recommendations</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Targeted remediation and faculty study materials mapped to your enrolled subjects and weak topics.
          </p>
        </div>
        {availableSemesters.length > 0 && (
          <select
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter recommendations by semester"
          >
            <option value="current">Current Semester</option>
            <option value="all">All Semesters</option>
            {availableSemesters.map((sem) => (
              <option key={sem.id} value={String(sem.id)}>
                {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
              </option>
            ))}
          </select>
        )}
      </div>

      {items.length === 0 && enrolledResources.length === 0 ? (
        <EmptyState
          title="No remediation required right now"
          description="All of your assessed topics are on track for the selected semester, and no additional course resources have been posted yet."
        />
      ) : (
        <>
          {items.length > 0 && (
            <div className="space-y-5">
              {items.map((item) => (
                <div key={item.topic_id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <div className="text-xs font-mono font-semibold text-blue-700">
                    {item.subject_code} · {item.subject_name}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5">{item.topic_name}</h3>
                  <p className="text-xs text-slate-600 mt-1">{item.reason}</p>
                </div>
                <div className="flex sm:flex-col items-center sm:items-end gap-2 shrink-0">
                  <span className="text-xl font-bold font-mono tabular-nums text-red-700">{item.topic_score}%</span>
                  <PerformanceIndicator label={item.priority} />
                </div>
              </div>

              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-500">Ranked Learning Materials</div>
                {item.resources.length === 0 ? (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                    No faculty or admin learning material is linked to <span className="font-semibold">{item.topic_name}</span> yet. Check back once faculty publish material for this topic.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {item.resources.map((res, idx) => {
                      const isDone = res.progress_status === 'completed';
                      return (
                        <div
                          key={res.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-slate-700">#{res.rank ?? idx + 1}</span>
                              <span className="font-semibold text-violet-700">{res.resource_type}</span>
                              {res.relevance_score !== undefined && (
                                <span className="text-[11px] font-mono text-slate-400">
                                  Relevance {res.relevance_score}
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-semibold text-slate-900">{res.title}</div>
                            <p className="text-xs text-slate-600">{res.description}</p>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            {isSafeHttpUrl(res.external_url) && (
                              <a
                                href={res.external_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 rounded-lg whitespace-nowrap"
                              >
                                <span>Open {res.resource_type}</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}

                            <button
                              type="button"
                              disabled={togglingId === res.id}
                              onClick={() => void toggleResource(res.id)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                                isDone
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                                  : 'bg-slate-900 text-white hover:bg-blue-700'
                              }`}
                            >
                              {isDone ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Completed</span>
                                </>
                              ) : (
                                <>
                                  <Circle className="w-3.5 h-3.5" />
                                  <span>Mark Completed</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {enrolledResources.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3 pb-3 border-b border-slate-100">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Library className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Course Learning Materials</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                All study materials published by faculty for your enrolled courses.
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {enrolledResources.map((res) => {
              const isDone = res.progress_status === 'completed';
              return (
                <div
                  key={res.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-blue-700">{res.subject_code}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-slate-700">{res.topic_name}</span>
                      <span className="px-2 py-0.5 rounded bg-violet-50 text-violet-700 font-semibold">
                        {res.resource_type}
                      </span>
                      <span className="text-slate-400">by {res.author_name}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{res.title}</div>
                    {res.description && <p className="text-xs text-slate-600">{res.description}</p>}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {isSafeHttpUrl(res.external_url) && (
                      <a
                        href={res.external_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 rounded-lg whitespace-nowrap"
                      >
                        <span>Open {res.resource_type}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}

                    <button
                      type="button"
                      disabled={togglingId === res.id}
                      onClick={() => void toggleResource(res.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        isDone
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                          : 'bg-slate-900 text-white hover:bg-blue-700'
                      }`}
                    >
                      {isDone ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Completed</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-3.5 h-3.5" />
                          <span>Mark Completed</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
