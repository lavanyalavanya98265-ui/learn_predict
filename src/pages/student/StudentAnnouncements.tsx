import React, { useCallback, useEffect, useState, useRef } from 'react';
import { Megaphone, UserCheck, Users } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, ErrorBanner, LoadingState } from '../../components/UI';

interface StudentAnnouncement {
  id: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  author_name: string;
  target_mode: 'all' | 'section' | 'selected';
  target_section: string;
  title: string;
  message: string;
  created_at: string;
}

export function StudentAnnouncements() {
  const { syncVersion, modeVersion } = useAuth();
  const [announcements, setAnnouncements] = useState<StudentAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<{ announcements: StudentAnnouncement[] }>('/student/announcements');
      setAnnouncements(res.data.announcements);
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

  const targetLabel = (a: StudentAnnouncement) => {
    if (a.target_mode === 'section') return `Section ${a.target_section}`;
    if (a.target_mode === 'selected') return 'Direct Announcement';
    return 'All Enrolled Students';
  };

  if (loading) return <LoadingState message="Loading course announcements..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start gap-3">
        <div className="w-10 h-10 rounded-lg bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
          <Megaphone className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900">Course Announcements</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Updates, schedules, and direct reminders published by faculty for your enrolled courses.
          </p>
        </div>
      </div>

      {announcements.length === 0 ? (
        <EmptyState
          title="No announcements yet"
          description="Course updates and faculty announcements for your enrolled subjects will appear here as soon as they are published."
        />
      ) : (
        <div className="space-y-3">
          {announcements.map((a) => (
            <div key={a.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-blue-700">
                      {a.subject_code} · {a.subject_name}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                      {a.target_mode === 'selected' ? (
                        <UserCheck className="w-3 h-3 text-violet-700" />
                      ) : (
                        <Users className="w-3 h-3" />
                      )}
                      {targetLabel(a)}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{a.title}</h3>
                </div>

                <div className="text-right text-xs text-slate-500">
                  <div className="font-medium text-slate-700">{a.author_name}</div>
                  <div className="text-slate-400">{new Date(a.created_at).toLocaleString()}</div>
                </div>
              </div>

              <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{a.message}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
