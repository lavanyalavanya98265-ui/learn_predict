import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, Library, Plus, Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingState, Modal } from '../../components/UI';

interface ResourceRow {
  id: number;
  title: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number;
  topic_name: string;
  resource_type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise';
  description: string;
  external_url: string;
  created_at?: string;
}

interface SubjectOption {
  id: number;
  code: string;
  name: string;
  department_id: number;
}

interface TopicOption {
  id: number;
  subject_id: number;
  name: string;
}

const RESOURCE_TYPES: Array<'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise'> = [
  'Video',
  'PDF',
  'Notes',
  'Course',
  'Exercise',
];

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function FacultyResources() {
  const { showToast } = useToast();
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [topics, setTopics] = useState<TopicOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState<number | ''>('');
  const [topicId, setTopicId] = useState<number | ''>('');
  const [resourceType, setResourceType] = useState<'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise'>('Video');
  const [externalUrl, setExternalUrl] = useState('');
  const [description, setDescription] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ResourceRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{
        resources: ResourceRow[];
        subjects: SubjectOption[];
        topics: TopicOption[];
      }>('/faculty/resources');
      setResources(res.data.resources);
      setSubjects(res.data.subjects);
      setTopics(res.data.topics);
      if (res.data.subjects.length > 0 && !subjectId) {
        const firstSubId = res.data.subjects[0].id;
        setSubjectId(firstSubId);
        const firstTopic = res.data.topics.find((t) => t.subject_id === firstSubId);
        if (firstTopic) setTopicId(firstTopic.id);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredTopics = useMemo(
    () => topics.filter((t) => Number(t.subject_id) === Number(subjectId)),
    [topics, subjectId]
  );

  const filteredResources = useMemo(
    () =>
      subjectFilter
        ? resources.filter((r) => Number(r.subject_id) === Number(subjectFilter))
        : resources,
    [resources, subjectFilter]
  );

  const handleSubjectChange = (nextId: number) => {
    setSubjectId(nextId);
    const matching = topics.filter((t) => t.subject_id === nextId);
    setTopicId(matching.length > 0 ? matching[0].id : '');
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectId || !topicId) {
      showToast('Please select an assigned subject and topic.', 'error');
      return;
    }
    if (!isSafeHttpUrl(externalUrl.trim())) {
      showToast('Please enter a valid http:// or https:// resource URL.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post<{ id: number; notifiedStudents: number }>('/faculty/resources', {
        title: title.trim(),
        subject_id: Number(subjectId),
        topic_id: Number(topicId),
        resource_type: resourceType,
        external_url: externalUrl.trim(),
        description: description.trim(),
      });
      showToast(
        `Learning resource published and ${res.data.notifiedStudents} enrolled student(s) notified.`,
        'success'
      );
      setTitle('');
      setExternalUrl('');
      setDescription('');
      setCreateOpen(false);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/faculty/resources/${deleteTarget.id}`);
      showToast('Learning resource removed.', 'success');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  if (loading) return <LoadingState message="Loading course learning resources..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
            <Library className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Course Learning Resources</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Publish study guides, videos, notes, or practice exercises. Enrolled students see new resources and receive an instant notification.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter resources by subject"
          >
            <option value="">All Assigned Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={subjects.length === 0}
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            <span>Publish Resource</span>
          </button>
        </div>
      </div>

      {subjects.length === 0 ? (
        <EmptyState
          title="No subjects assigned yet"
          description="Ask an administrator to assign subjects to your faculty profile before publishing course resources."
        />
      ) : filteredResources.length === 0 ? (
        <EmptyState
          title="No learning resources published"
          description="Publish your first video, notes, or exercise link to help enrolled students master course topics."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {filteredResources.map((r) => (
            <div
              key={r.id}
              className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-blue-700">{r.subject_code}</span>
                  <span className="text-slate-400">·</span>
                  <span className="font-medium text-slate-700">{r.topic_name}</span>
                  <span className="px-2 py-0.5 rounded bg-violet-50 text-violet-700 font-semibold">
                    {r.resource_type}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-900">{r.title}</h3>
                {r.description && <p className="text-xs text-slate-600">{r.description}</p>}
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                {isSafeHttpUrl(r.external_url) && (
                  <a
                    href={r.external_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 border border-blue-200 hover:bg-blue-50 rounded-lg"
                  >
                    <span>Open Link</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setDeleteTarget(r)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="Publish Course Learning Resource"
        onClose={() => setCreateOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
              <select
                required
                value={subjectId}
                onChange={(e) => handleSubjectChange(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
              <select
                required
                value={topicId}
                onChange={(e) => setTopicId(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {filteredTopics.length === 0 ? (
                  <option value="">No topics available</option>
                ) : (
                  filteredTopics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Resource Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Binary Tree Tutorial & Walkthrough"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
              <select
                value={resourceType}
                onChange={(e) => setResourceType(e.target.value as ResourceRow['resource_type'])}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {RESOURCE_TYPES.map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Resource URL</label>
            <input
              type="url"
              required
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="https://example.com/resource"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description / Guidance</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what concepts students will strengthen using this resource..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !topicId}
              className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Publishing...' : 'Publish & Notify Students'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Learning Resource"
        description={`Remove "${deleteTarget?.title ?? ''}" from ${deleteTarget?.subject_code ?? ''}?`}
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
