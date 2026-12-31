import React, { useEffect, useState, useCallback } from 'react';
import { ClipboardCheck, ExternalLink, Plus, Edit3 } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal, PerformanceIndicator } from '../../components/UI';

interface InterventionItem {
  id: number;
  student_id: number;
  subject_id: number;
  risk_level: string;
  recommended_action: string;
  notes: string;
  status: 'Pending' | 'In Progress' | 'Completed';
  updated_at: string;
  student_name: string;
  usn: string;
  email: string;
  department_code: string;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  overall_average: number;
  weak_topics: Array<{ topic_id: number; topic_name: string; score: number }>;
  relevant_resources: Array<{ id: number; title: string; resource_type: string; external_url: string; topic_name: string }>;
}

interface ResourceMeta {
  subjects: Array<{ id: number; code: string; name: string }>;
  topics: Array<{ id: number; subject_id: number; name: string }>;
}

export function FacultyInterventions() {
  const { showToast } = useToast();
  const [rows, setRows] = useState<InterventionItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Edit intervention modal
  const [editing, setEditing] = useState<InterventionItem | null>(null);
  const [editForm, setEditForm] = useState({
    status: 'Pending' as 'Pending' | 'In Progress' | 'Completed',
    recommended_action: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  // Add learning material modal (when weak topic lacks material)
  const [meta, setMeta] = useState<ResourceMeta>({ subjects: [], topics: [] });
  const [resourceOpen, setResourceOpen] = useState(false);
  const [resForm, setResForm] = useState({
    title: '',
    subject_id: '',
    topic_id: '',
    resource_type: 'Video',
    description: '',
    external_url: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [intRes, resMeta] = await Promise.all([
        api.get<{ interventions: InterventionItem[] }>('/faculty/interventions', {
          params: { status: statusFilter || undefined },
        }),
        api.get<ResourceMeta>('/faculty/resources'),
      ]);
      setRows(intRes.data.interventions);
      setMeta({ subjects: resMeta.data.subjects, topics: resMeta.data.topics });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = (item: InterventionItem) => {
    setEditing(item);
    setEditForm({
      status: item.status,
      recommended_action: item.recommended_action,
      notes: item.notes || '',
    });
  };

  const handleSaveIntervention = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await api.put(`/faculty/interventions/${editing.id}`, editForm);
      showToast(`Intervention marked as ${editForm.status}.`, 'success');
      setEditing(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openAddResource = (subjectId?: number, topicId?: number) => {
    const chosenSub = subjectId ?? meta.subjects[0]?.id ?? 0;
    const matchingTopic = topicId ?? meta.topics.find((t) => t.subject_id === chosenSub)?.id ?? 0;
    setResForm({
      title: '',
      subject_id: chosenSub ? String(chosenSub) : '',
      topic_id: matchingTopic ? String(matchingTopic) : '',
      resource_type: 'Video',
      description: '',
      external_url: '',
    });
    setResourceOpen(true);
  };

  const handleCreateResource = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/faculty/resources', {
        ...resForm,
        subject_id: Number(resForm.subject_id),
        topic_id: Number(resForm.topic_id),
      });
      showToast('Learning resource published for students.', 'success');
      setResourceOpen(false);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const topicsForSelectedSub = meta.topics.filter((t) => t.subject_id === Number(resForm.subject_id));

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ClipboardCheck className="w-5 h-5 text-blue-700" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Faculty Academic Interventions</h2>
            <p className="text-xs text-slate-500">
              Track mentoring actions, weak topics, and recommended materials for struggling students
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white"
            aria-label="Filter interventions by status"
          >
            <option value="">All Statuses</option>
            <option value="Pending">Pending</option>
            <option value="In Progress">In Progress</option>
            <option value="Completed">Completed</option>
          </select>

          <button
            type="button"
            onClick={() => openAddResource()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Learning Material
          </button>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading faculty intervention plans..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No interventions match this filter"
          description="Struggling students in your assigned subjects automatically receive tracked intervention plans."
        />
      ) : (
        <div className="space-y-4">
          {rows.map((item) => (
            <div key={item.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-sm font-bold text-slate-900">{item.student_name}</h3>
                    <span className="text-xs font-mono text-slate-500">{item.usn}</span>
                    <PerformanceIndicator label={item.risk_level} />
                    <PerformanceIndicator label={item.status} />
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    <span className="font-mono font-semibold text-blue-700">{item.subject_code}</span> · {item.subject_name} · Avg:{' '}
                    <span className="font-mono font-bold text-slate-900 tabular-nums">{item.overall_average}%</span>
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => openEdit(item)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg shrink-0"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Update Status & Notes
                </button>
              </div>

              <div className="grid md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
                <div>
                  <div className="font-semibold text-slate-700 mb-1">Weak Topics & Suggested Action</div>
                  {item.weak_topics.length > 0 ? (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {item.weak_topics.map((wt) => (
                        <span key={wt.topic_id} className="px-2 py-1 rounded bg-red-50 text-red-800 font-medium">
                          {wt.topic_name} ({wt.score}%)
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-slate-500 mb-2">General foundational reinforcement needed</div>
                  )}
                  <p className="text-slate-700 leading-relaxed">{item.recommended_action}</p>
                  {item.notes && (
                    <p className="mt-2 text-slate-600 bg-slate-50 border border-slate-200 rounded p-2">
                      <span className="font-semibold">Faculty Notes:</span> {item.notes}
                    </p>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-semibold text-slate-700">Linked Learning Resources</span>
                    {item.weak_topics[0] && (
                      <button
                        type="button"
                        onClick={() => openAddResource(item.subject_id, item.weak_topics[0].topic_id)}
                        className="text-blue-700 hover:underline font-semibold"
                      >
                        + Add Resource
                      </button>
                    )}
                  </div>
                  {item.relevant_resources.length > 0 ? (
                    <div className="space-y-1.5">
                      {item.relevant_resources.map((r) => (
                        <a
                          key={r.id}
                          href={r.external_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate">{r.title}</div>
                            <div className="text-[11px] text-slate-500">{r.resource_type} · {r.topic_name}</div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-2" />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800">
                      No learning material linked to these weak topics yet. Click &ldquo;+ Add Resource&rdquo; to publish one.
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Edit Intervention Modal */}
      <Modal
        open={Boolean(editing)}
        title={editing ? `Update Intervention · ${editing.student_name} (${editing.subject_code})` : ''}
        onClose={() => setEditing(null)}
      >
        <form onSubmit={handleSaveIntervention} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Intervention Status</label>
            <select
              value={editForm.status}
              onChange={(e) => setEditForm({ ...editForm, status: e.target.value as typeof editForm.status })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Pending">Pending</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Recommended Action</label>
            <textarea
              rows={2}
              required
              value={editForm.recommended_action}
              onChange={(e) => setEditForm({ ...editForm, recommended_action: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Faculty Mentoring Notes</label>
            <textarea
              rows={3}
              placeholder="Record meeting outcome, assigned remedial exercises, or follow-up date..."
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Learning Resource Modal */}
      <Modal open={resourceOpen} title="Add Learning Resource for Weak Topic" onClose={() => setResourceOpen(false)}>
        <form onSubmit={handleCreateResource} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
              <select
                value={resForm.subject_id}
                onChange={(e) => {
                  const sid = e.target.value;
                  const firstTopic = meta.topics.find((t) => t.subject_id === Number(sid));
                  setResForm({ ...resForm, subject_id: sid, topic_id: firstTopic ? String(firstTopic.id) : '' });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                required
              >
                {meta.subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
              <select
                value={resForm.topic_id}
                onChange={(e) => setResForm({ ...resForm, topic_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                required
              >
                {topicsForSelectedSub.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Resource Title</label>
              <input
                type="text"
                required
                placeholder="e.g., B-Trees Step-by-Step Lecture"
                value={resForm.title}
                onChange={(e) => setResForm({ ...resForm, title: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
              <select
                value={resForm.resource_type}
                onChange={(e) => setResForm({ ...resForm, resource_type: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {['Video', 'PDF', 'Notes', 'Exercise', 'Course'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">External URL (https://...)</label>
            <input
              type="url"
              required
              placeholder="https://nptel.ac.in/..."
              value={resForm.external_url}
              onChange={(e) => setResForm({ ...resForm, external_url: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={resForm.description}
              onChange={(e) => setResForm({ ...resForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setResourceOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Publish Resource
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
