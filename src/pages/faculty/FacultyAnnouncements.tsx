import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Megaphone, Plus, Trash2, Users } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingState, Modal } from '../../components/UI';

interface AnnouncementItem {
  id: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  author_name: string;
  target_mode: 'all' | 'section' | 'selected';
  target_section: string;
  target_student_ids_json: string;
  title: string;
  message: string;
  created_at: string;
}

interface SubjectOption {
  id: number;
  code: string;
  name: string;
}

interface EnrolledStudent {
  student_id: number;
  name: string;
  usn: string;
  section: string;
}

export function FacultyAnnouncements() {
  const { showToast } = useToast();
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [enrolledBySubject, setEnrolledBySubject] = useState<Record<number, EnrolledStudent[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [subjectId, setSubjectId] = useState<number | ''>('');
  const [targetMode, setTargetMode] = useState<'all' | 'section' | 'selected'>('all');
  const [targetSection, setTargetSection] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<AnnouncementItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{
        announcements: AnnouncementItem[];
        subjects: SubjectOption[];
        enrolledBySubject: Record<number, EnrolledStudent[]>;
      }>('/faculty/announcements');
      setAnnouncements(res.data.announcements);
      setSubjects(res.data.subjects);
      setEnrolledBySubject(res.data.enrolledBySubject || {});
      if (res.data.subjects.length > 0 && !subjectId) {
        setSubjectId(res.data.subjects[0].id);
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

  const currentEnrolled = useMemo(() => {
    if (!subjectId) return [];
    return enrolledBySubject[Number(subjectId)] || [];
  }, [enrolledBySubject, subjectId]);

  const availableSections = useMemo(() => {
    const set = new Set<string>();
    for (const s of currentEnrolled) {
      if (s.section) set.add(s.section.toUpperCase());
    }
    return Array.from(set).sort();
  }, [currentEnrolled]);

  const handleSubjectChange = (nextId: number) => {
    setSubjectId(nextId);
    setSelectedStudentIds([]);
    const list = enrolledBySubject[nextId] || [];
    const secs = Array.from(new Set(list.map((s) => s.section.toUpperCase()).filter(Boolean))).sort();
    setTargetSection(secs[0] || '');
  };

  const toggleStudentSelection = (studentId: number) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectId) {
      showToast('Please select a subject.', 'error');
      return;
    }
    if (targetMode === 'section' && !targetSection) {
      showToast('Please select a section.', 'error');
      return;
    }
    if (targetMode === 'selected' && selectedStudentIds.length === 0) {
      showToast('Select at least one enrolled student.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await api.post<{ id: number; notifiedStudents: number }>('/faculty/announcements', {
        subject_id: Number(subjectId),
        target_mode: targetMode,
        target_section: targetMode === 'section' ? targetSection : undefined,
        target_student_ids: targetMode === 'selected' ? selectedStudentIds : undefined,
        title: title.trim(),
        message: message.trim(),
      });
      showToast(
        `Announcement published and ${res.data.notifiedStudents} student(s) notified.`,
        'success'
      );
      setTitle('');
      setMessage('');
      setSelectedStudentIds([]);
      setTargetMode('all');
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
      await api.delete(`/faculty/announcements/${deleteTarget.id}`);
      showToast('Announcement deleted.', 'success');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const formatTargetBadge = (a: AnnouncementItem) => {
    if (a.target_mode === 'section') return `Section ${a.target_section}`;
    if (a.target_mode === 'selected') {
      try {
        const ids = JSON.parse(a.target_student_ids_json || '[]') as number[];
        return `${ids.length} Selected Student(s)`;
      } catch {
        return 'Selected Students';
      }
    }
    return 'All Enrolled Students';
  };

  if (loading) return <LoadingState message="Loading course announcements..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">Course Announcements</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Send announcements to all enrolled students, a specific section, or selected students in your assigned subjects.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={subjects.length === 0}
          onClick={() => {
            if (availableSections.length > 0 && !targetSection) setTargetSection(availableSections[0]);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>New Announcement</span>
        </button>
      </div>

      {subjects.length === 0 ? (
        <EmptyState
          title="No assigned subjects"
          description="You can publish announcements once an administrator assigns subjects to your account."
        />
      ) : announcements.length === 0 ? (
        <EmptyState
          title="No announcements sent yet"
          description="Create your first course announcement to notify enrolled students of exam schedules, extra classes, or revision sessions."
        />
      ) : (
        <div className="space-y-3">
          {announcements.map((a) => (
            <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-blue-700">
                      {a.subject_code} · {a.subject_name}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                      <Users className="w-3 h-3" />
                      {formatTargetBadge(a)}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{a.title}</h3>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-xs text-slate-400">
                    {new Date(a.created_at).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(a)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{a.message}</p>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="Publish Course Announcement"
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Audience</label>
              <select
                value={targetMode}
                onChange={(e) => {
                  const nextMode = e.target.value as 'all' | 'section' | 'selected';
                  setTargetMode(nextMode);
                  if (nextMode === 'section' && availableSections.length > 0 && !targetSection) {
                    setTargetSection(availableSections[0]);
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All Enrolled Students ({currentEnrolled.length})</option>
                <option value="section">Specific Section</option>
                <option value="selected">Selected Students</option>
              </select>
            </div>
          </div>

          {targetMode === 'section' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Section</label>
              {availableSections.length > 0 ? (
                <select
                  required
                  value={targetSection}
                  onChange={(e) => setTargetSection(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {availableSections.map((sec) => (
                    <option key={sec} value={sec}>
                      Section {sec}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={targetSection}
                  onChange={(e) => setTargetSection(e.target.value.toUpperCase())}
                  placeholder="e.g., A"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              )}
            </div>
          )}

          {targetMode === 'selected' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Select Enrolled Students ({selectedStudentIds.length} selected)
              </label>
              <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {currentEnrolled.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">No enrolled students found for this subject.</div>
                ) : (
                  currentEnrolled.map((st) => {
                    const checked = selectedStudentIds.includes(st.student_id);
                    return (
                      <label
                        key={st.student_id}
                        className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStudentSelection(st.student_id)}
                            className="rounded border-slate-300 text-blue-700"
                          />
                          <span className="font-medium text-slate-900">{st.name}</span>
                          <span className="font-mono text-slate-500">{st.usn}</span>
                        </span>
                        <span className="text-slate-400">Sec {st.section}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Announcement Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Remedial Lab & IA2 Review Schedule"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Message</label>
            <textarea
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write clear instructions, dates, room details, or study reminders..."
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
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Publishing...' : 'Publish & Notify Students'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Announcement"
        description={`Delete "${deleteTarget?.title ?? ''}"?`}
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
