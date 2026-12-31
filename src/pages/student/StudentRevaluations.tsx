import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileCheck2,
  Plus,
  RefreshCw,
  Clock,
  CheckCircle2,
  XCircle,
  MessageSquareWarning,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { LoadingState, ErrorBanner, EmptyState } from '../../components/UI';
import {
  RevaluationApplicationModal,
  type RevaluationMetaPayload,
} from '../../components/RevaluationApplicationModal';

export function StudentRevaluations() {
  const { syncVersion, modeVersion } = useAuth();
  const [meta, setMeta] = useState<RevaluationMetaPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const hasLoadedRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<RevaluationMetaPayload>('/student/revaluation-applications');
      setMeta(res.data);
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

  if (loading && !meta) return <LoadingState message="Loading your revaluation applications..." />;
  if (error && !meta) return <ErrorBanner message={error} onRetry={() => void load(false)} />;

  const requests = meta?.requests || [];
  const pendingCount = requests.filter((r) => r.status === 'PENDING').length;
  const approvedCount = requests.filter((r) => r.status === 'APPROVED').length;
  const rejectedCount = requests.filter((r) => r.status === 'REJECTED').length;

  const statusHelperText = (status: string) => {
    if (status === 'APPROVED') return 'Revaluation completed';
    if (status === 'REJECTED') return 'Application rejected';
    return 'Waiting for faculty review';
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">My Revaluation Applications</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Apply for marks revaluation in subjects with awarded marks. Applications go directly to the assigned subject faculty.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load(false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Apply for Revaluation</span>
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Total Applications</span>
            <FileCheck2 className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{requests.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Pending</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-amber-700 tabular-nums">{pendingCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Waiting for faculty review</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Approved</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums">{approvedCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Revaluation completed</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Rejected</span>
            <XCircle className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-2xl font-bold text-red-700 tabular-nums">{rejectedCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Marks remain unchanged</div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load(false)} />}

      {/* Applications Table */}
      {requests.length === 0 ? (
        <EmptyState
          title="No revaluation applications yet"
          description="Click Apply for Revaluation to request a review of your marks for any subject where marks have already been awarded."
          action={
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              <MessageSquareWarning className="w-3.5 h-3.5" />
              <span>Apply for Revaluation</span>
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">App ID</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-3">Assessment</th>
                  <th className="py-3 px-3 text-right">Current Marks</th>
                  <th className="py-3 px-3 text-right">Revised Marks</th>
                  <th className="py-3 px-3">Assigned Faculty</th>
                  <th className="py-3 px-3">Submitted On</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4">Faculty Response / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.map((app) => {
                  const responseText = app.faculty_response || app.admin_comment || '';
                  const tone =
                    app.status === 'APPROVED'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : app.status === 'REJECTED'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';
                  return (
                    <tr key={app.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        REV-{String(app.id).padStart(4, '0')}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-blue-700">{app.subject_code}</div>
                        <div className="text-slate-800 font-medium">{app.subject_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {app.topic_name || 'Subject Overall'} · {app.semester_name}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {String(app.assessment_type).replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {app.displayed_marks}
                        {app.max_marks ? <span className="text-slate-400"> / {app.max_marks}</span> : ''}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {app.status === 'APPROVED' && app.revised_marks !== null && app.revised_marks !== undefined ? (
                          <span className="text-emerald-700">{app.revised_marks}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {app.assigned_faculty_name ? (
                          <div>
                            <div className="font-medium text-slate-900">{app.assigned_faculty_name}</div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {app.assigned_faculty_employee_id}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {app.created_at}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${tone}`}>
                          {app.status === 'PENDING' ? 'Pending' : app.status === 'APPROVED' ? 'Approved' : 'Rejected'}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-0.5">{statusHelperText(app.status)}</div>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        {app.status === 'REJECTED' ? (
                          <div className="text-red-700 font-medium">
                            Rejection reason: {responseText || '—'}
                          </div>
                        ) : app.status === 'APPROVED' ? (
                          <div className="text-emerald-800">
                            {responseText || 'Revaluation completed and revised marks updated.'}
                          </div>
                        ) : (
                          <div className="text-slate-500">Waiting for faculty review</div>
                        )}
                        <div className="text-[10px] text-slate-400 mt-1">
                          Your reason: {app.explanation}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <RevaluationApplicationModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        meta={meta}
        onSubmitted={() => load(true)}
      />
    </div>
  );
}
