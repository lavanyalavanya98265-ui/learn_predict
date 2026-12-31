import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Pencil, Trash2, ExternalLink } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal, ConfirmDialog } from '../../components/UI';

interface ResourceRow {
  id: number;
  title: string;
  department_id: number;
  department_code: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  resource_type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise';
  description: string;
  external_url: string;
}

interface AcademicMeta {
  departments: Array<{ id: number; code: string; name: string }>;
  subjects: Array<{ id: number; code: string; name: string; department_id: number }>;
  topics: Array<{ id: number; subject_id: number; name: string }>;
}

export function AdminResources() {
  const { showToast } = useToast();
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [meta, setMeta] = useState<AcademicMeta>({ departments: [], subjects: [], topics: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [deptFilter, setDeptFilter] = useState('');
  const [subjFilter, setSubjFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ResourceRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResourceRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [formState, setFormState] = useState({
    title: '',
    department_id: '',
    subject_id: '',
    topic_id: '',
    resource_type: 'Video',
    description: '',
    external_url: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rRes, aRes] = await Promise.all([
        api.get<{ resources: ResourceRow[] }>('/admin/resources', {
          params: {
            departmentId: deptFilter || undefined,
            subjectId: subjFilter || undefined,
          },
        }),
        api.get<AcademicMeta>('/admin/academics'),
      ]);
      setResources(rRes.data.resources);
      setMeta({ departments: aRes.data.departments, subjects: aRes.data.subjects, topics: aRes.data.topics });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [deptFilter, subjFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openAdd = () => {
    setEditing(null);
    const firstDept = meta.departments[0];
    const firstSubj = meta.subjects.find((s) => !firstDept || s.department_id === firstDept.id) || meta.subjects[0];
    const firstTopic = meta.topics.find((t) => !firstSubj || t.subject_id === firstSubj.id) || meta.topics[0];
    setFormState({
      title: '',
      department_id: firstDept ? String(firstDept.id) : '',
      subject_id: firstSubj ? String(firstSubj.id) : '',
      topic_id: firstTopic ? String(firstTopic.id) : '',
      resource_type: 'Video',
      description: '',
      external_url: 'https://',
    });
    setFormOpen(true);
  };

  const openEdit = (r: ResourceRow) => {
    setEditing(r);
    setFormState({
      title: r.title,
      department_id: String(r.department_id),
      subject_id: String(r.subject_id),
      topic_id: String(r.topic_id),
      resource_type: r.resource_type,
      description: r.description,
      external_url: r.external_url,
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...formState,
        department_id: Number(formState.department_id),
        subject_id: Number(formState.subject_id),
        topic_id: Number(formState.topic_id),
      };
      if (editing) {
        await api.put(`/admin/resources/${editing.id}`, payload);
        showToast('Learning resource updated.', 'success');
      } else {
        await api.post('/admin/resources', payload);
        showToast('Learning resource published.', 'success');
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/admin/resources/${deleteTarget.id}`);
      showToast('Learning resource deleted.', 'success');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const filteredTopics = meta.topics.filter((t) => String(t.subject_id) === formState.subject_id);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter resources by department"
          >
            <option value="">All Departments</option>
            {meta.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
            ))}
          </select>
          <select
            value={subjFilter}
            onChange={(e) => setSubjFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter resources by subject"
          >
            <option value="">All Subjects</option>
            {meta.subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Learning Resource</span>
        </button>
      </div>

      {loading ? (
        <LoadingState message="Loading curated learning resources..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadData()} />
      ) : resources.length === 0 ? (
        <EmptyState
          title="No learning resources found"
          description="Add videos, PDFs, notes, or exercises mapped to curriculum topics."
        />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {resources.map((r) => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-500">
                  {r.resource_type} · {r.department_code} · {r.subject_code}
                </div>
                <h3 className="text-base font-semibold text-slate-900 leading-snug">{r.title}</h3>
                <div className="text-xs font-medium text-blue-700">Topic: {r.topic_name}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{r.description}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <a
                  href={r.external_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
                >
                  <span>Open Material</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEdit(r)}
                    className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                    aria-label={`Edit ${r.title}`}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(r)}
                    className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded"
                    aria-label={`Delete ${r.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={formOpen}
        title={editing ? 'Edit Learning Resource' : 'Add Learning Resource'}
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Resource Title</label>
            <input
              type="text"
              required
              value={formState.title}
              onChange={(e) => setFormState({ ...formState, title: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
              <select
                value={formState.department_id}
                onChange={(e) => setFormState({ ...formState, department_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {meta.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Resource Type</label>
              <select
                value={formState.resource_type}
                onChange={(e) => setFormState({ ...formState, resource_type: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {['Video', 'PDF', 'Notes', 'Course', 'Exercise'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
              <select
                value={formState.subject_id}
                onChange={(e) => {
                  const nextSubj = e.target.value;
                  const firstTopic = meta.topics.find((t) => String(t.subject_id) === nextSubj);
                  setFormState({
                    ...formState,
                    subject_id: nextSubj,
                    topic_id: firstTopic ? String(firstTopic.id) : '',
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {meta.subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
              <select
                required
                value={formState.topic_id}
                onChange={(e) => setFormState({ ...formState, topic_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {filteredTopics.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">External URL</label>
            <input
              type="url"
              required
              value={formState.external_url}
              onChange={(e) => setFormState({ ...formState, external_url: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              placeholder="https://..."
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              rows={3}
              value={formState.description}
              onChange={(e) => setFormState({ ...formState, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              {saving ? 'Saving...' : editing ? 'Save Resource' : 'Publish Resource'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Learning Resource"
        description={`Delete "${deleteTarget?.title}"? Students will no longer see this material in recommendations.`}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
