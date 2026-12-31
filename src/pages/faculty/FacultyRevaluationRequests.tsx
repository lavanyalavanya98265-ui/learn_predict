import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  RefreshCw,
  Eye,
  MessageSquareWarning,
  ShieldCheck,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal } from '../../components/UI';

interface FacultyRevaluationRequest {
  id: number;
  student_id: number;
  usn: string;
  student_name: string;
  section: string;
  department_code: string;
  department_name: string;
  semester_name: string;
  semester_number: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  topic_id: number | null;
  topic_name: string | null;
  unit_number: number | null;
  assessment_type: 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';
  displayed_marks: number;
  max_marks: number;
  revised_marks: number | null;
  explanation: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  faculty_response: string;
  reviewer_name: string | null;
  current_ia1: number | null;
  current_ia2: number | null;
  current_quiz: number | null;
  current_assignment: number | null;
  current_topic_test: number | null;
  current_average_score: number | null;
  created_at: string;
  reviewed_at: string | null;
}

type StatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'all';

export function FacultyRevaluationRequests() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<FacultyRevaluationRequest[]>([]);
  const [counts, setCounts] = useState({ PENDING: 0, APPROVED: 0, REJECTED: 0 });
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  // Review modal state
  const [selected, setSelected] = useState<FacultyRevaluationRequest | null>(null);
  const [decisionMode, setDecisionMode] = useState<'approve' | 'reject'>('approve');
  const [revisedMarks, setRevisedMarks] = useState('');
  const [facultyComment, setFacultyComment] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const res = await api.get<{
          requests: FacultyRevaluationRequest[];
          counts: { PENDING: number; APPROVED: number; REJECTED: number };
        }>('/faculty/revaluation-requests', {
          params: { status: statusFilter },
        });
        setRequests(res.data.requests);
        setCounts(res.data.counts);
        hasLoadedRef.current = true;
        setError('');
      } catch (err) {
        if (!silent) setError(getErrorMessage(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [statusFilter]
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const openReviewModal = (item: FacultyRevaluationRequest) => {
    setSelected(item);
    setDecisionMode('approve');
    // Explicitly start blank so faculty MUST enter and confirm revised marks
    setRevisedMarks('');
    setFacultyComment('');
    setRejectionReason('');
    setActionError('');
  };

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setActionError('');

    if (revisedMarks.trim() === '') {
      setActionError('Please enter the revised marks explicitly before approving.');
      return;
    }
    const parsed = Number(revisedMarks);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > selected.max_marks) {
      setActionError(`Revised marks must be between 0 and ${selected.max_marks}.`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>(
        `/faculty/revaluation-requests/${selected.id}/approve`,
        {
          revised_marks: parsed,
          faculty_response: facultyComment.trim() || 'Revaluation completed and revised marks saved.',
        }
      );
      showToast(res.data.message || 'Revaluation approved.', 'success');
      setSelected(null);
      await load(true);
    } catch (err) {
      const msg = getErrorMessage(err);
      setActionError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setActionError('');

    const trimmed = rejectionReason.trim();
    if (trimmed.length < 5) {
      setActionError('Please provide a clear rejection reason (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>(
        `/faculty/revaluation-requests/${selected.id}/reject`,
        { reason: trimmed }
      );
      showToast(res.data.message || 'Revaluation rejected.', 'success');
      setSelected(null);
      await load(true);
    } catch (err) {
      const msg = getErrorMessage(err);
      setActionError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Revaluation Requests</h2>
          <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              Showing only student revaluation applications routed to your assigned subjects. Revised marks are saved only when you explicitly confirm them.
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(['PENDING', 'APPROVED', 'REJECTED', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {st === 'all'
                ? `All (${counts.PENDING + counts.APPROVED + counts.REJECTED})`
                : st === 'PENDING'
                  ? `Pending (${counts.PENDING})`
                  : st === 'APPROVED'
                    ? `Approved (${counts.APPROVED})`
                    : `Rejected (${counts.REJECTED})`}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void load(false)}
            className="p-2 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg"
            title="Refresh revaluation requests"
            aria-label="Refresh revaluation requests"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Pending Review</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-amber-700 tabular-nums">{counts.PENDING}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Approved</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-emerald-700 tabular-nums">{counts.APPROVED}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Rejected</span>
            <XCircle className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-2xl font-bold text-red-700 tabular-nums">{counts.REJECTED}</div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load(false)} />}

      {loading && !hasLoadedRef.current ? (
        <LoadingState message="Loading revaluation requests assigned to you..." />
      ) : requests.length === 0 ? (
        <EmptyState
          title="No revaluation requests in this view"
          description="Student revaluation applications for your assigned subjects will appear here automatically."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-3">Student ID</th>
                  <th className="py-3 px-3">Student Name</th>
                  <th className="py-3 px-3">Dept</th>
                  <th className="py-3 px-3">Semester</th>
                  <th className="py-3 px-3">Subject</th>
                  <th className="py-3 px-3">Assessment</th>
                  <th className="py-3 px-3 text-right">Current</th>
                  <th className="py-3 px-3 text-right">Max</th>
                  <th className="py-3 px-3">Reason</th>
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {requests.map((r) => {
                  const tone =
                    r.status === 'APPROVED'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : r.status === 'REJECTED'
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {r.usn}
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap">
                        {r.student_name}
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{r.department_code}</td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">{r.semester_name}</td>
                      <td className="py-3 px-3">
                        <div className="font-mono font-semibold text-blue-700">{r.subject_code}</div>
                        <div className="text-[11px] text-slate-600">{r.subject_name}</div>
                        {r.topic_name && <div className="text-[10px] text-slate-400">{r.topic_name}</div>}
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {r.assessment_type.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {r.displayed_marks}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {r.max_marks}
                      </td>
                      <td className="py-3 px-3 text-slate-600 max-w-[180px] truncate" title={r.explanation}>
                        {r.explanation}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {r.created_at}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${tone}`}>
                          {r.status === 'PENDING' ? 'Pending' : r.status === 'APPROVED' ? 'Approved' : 'Rejected'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openReviewModal(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                        >
                          {r.status === 'PENDING' ? (
                            <>
                              <MessageSquareWarning className="w-3 h-3" />
                              <span>Review</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>Details</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Review / Details Modal */}
      <Modal
        open={Boolean(selected)}
        title={
          selected
            ? `Revaluation Application REV-${String(selected.id).padStart(4, '0')} · ${selected.subject_code}`
            : 'Revaluation Application'
        }
        onClose={() => setSelected(null)}
        maxWidth="max-w-2xl"
      >
        {selected && (
          <div className="space-y-4">
            {/* Details Summary */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs">
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Student</div>
                <div className="font-semibold text-slate-900">{selected.student_name}</div>
                <div className="font-mono text-slate-600">{selected.usn} · Sec {selected.section}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Department &amp; Semester</div>
                <div className="font-medium text-slate-900">{selected.department_code} · {selected.semester_name}</div>
                <div className="text-slate-500 text-[11px]">{selected.department_name}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Subject &amp; Topic</div>
                <div className="font-mono font-semibold text-blue-700">{selected.subject_code}</div>
                <div className="text-slate-700">{selected.topic_name || 'Subject Overall'}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Assessment Type</div>
                <div className="font-semibold text-slate-900">{selected.assessment_type.replace('_', ' ')}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Marks Awarded / Max</div>
                <div className="font-mono font-bold text-slate-900">
                  {selected.displayed_marks} / {selected.max_marks}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase font-semibold text-slate-500">Application Date</div>
                <div className="font-mono text-slate-700">{selected.created_at}</div>
              </div>
            </div>

            {selected.current_ia1 !== null && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] bg-white border border-slate-200 rounded-lg px-3 py-2 text-slate-600 font-mono">
                <span className="font-sans font-semibold text-slate-700">Current Record Scores:</span>
                <span>IA1: {selected.current_ia1}</span>
                <span>IA2: {selected.current_ia2}</span>
                <span>Quiz: {selected.current_quiz}</span>
                <span>Assign: {selected.current_assignment}</span>
                <span>Test: {selected.current_topic_test}</span>
                <span className="font-bold text-slate-900">Avg: {selected.current_average_score}%</span>
              </div>
            )}

            <div className="border border-slate-200 rounded-lg p-3 text-xs">
              <div className="text-[10px] uppercase font-semibold text-slate-500 mb-1">
                Student&apos;s Reason for Revaluation
              </div>
              <p className="text-slate-800 whitespace-pre-wrap">{selected.explanation}</p>
            </div>

            {selected.status === 'PENDING' ? (
              <div className="space-y-4 pt-1">
                <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-lg w-fit">
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionMode('approve');
                      setActionError('');
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      decisionMode === 'approve'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    Approve &amp; Enter Revised Marks
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionMode('reject');
                      setActionError('');
                    }}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      decisionMode === 'reject'
                        ? 'bg-red-600 text-white shadow-sm'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    Reject Application
                  </button>
                </div>

                {actionError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                    {actionError}
                  </div>
                )}

                {decisionMode === 'approve' ? (
                  <form onSubmit={handleApprove} className="space-y-3 border border-emerald-200 bg-emerald-50/40 rounded-lg p-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Revised {selected.assessment_type.replace('_', ' ')} Marks (0 – {selected.max_marks}){' '}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="number"
                        required
                        min={0}
                        max={selected.max_marks}
                        step="0.1"
                        value={revisedMarks}
                        onChange={(e) => {
                          setRevisedMarks(e.target.value);
                          setActionError('');
                        }}
                        placeholder={`Enter confirmed marks (current: ${selected.displayed_marks})`}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                      <p className="text-[11px] text-slate-600 mt-1">
                        Existing marks will only be replaced with the exact value entered above. Student averages and ML analytics will recalculate automatically.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Faculty Remarks (Visible to student)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={facultyComment}
                        onChange={(e) => setFacultyComment(e.target.value)}
                        placeholder="e.g., Re-evaluated answer script and updated total after Q4 verification."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-60"
                      >
                        {submitting ? 'Saving Revised Marks...' : 'Confirm Approval & Save Marks'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={handleReject} className="space-y-3 border border-red-200 bg-red-50/40 rounded-lg p-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-800 mb-1">
                        Rejection Reason (Visible to student) <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        required
                        minLength={5}
                        maxLength={400}
                        rows={3}
                        value={rejectionReason}
                        onChange={(e) => {
                          setRejectionReason(e.target.value);
                          setActionError('');
                        }}
                        placeholder="Explain clearly why the revaluation application is rejected (existing marks will remain unchanged)."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-red-600"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-60"
                      >
                        {submitting ? 'Rejecting...' : 'Confirm Rejection'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <div
                className={`border rounded-lg p-4 text-xs space-y-2 ${
                  selected.status === 'APPROVED'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-950'
                }`}
              >
                <div className="flex items-center justify-between font-semibold">
                  <span>Decision: {selected.status === 'APPROVED' ? 'Approved' : 'Rejected'}</span>
                  <span className="font-mono text-[11px] font-normal">
                    {selected.reviewed_at || ''}
                  </span>
                </div>
                {selected.status === 'APPROVED' && (
                  <div className="font-mono">
                    Marks updated: {selected.displayed_marks} →{' '}
                    <strong>{selected.revised_marks}</strong> / {selected.max_marks}
                  </div>
                )}
                <div>
                  <span className="font-semibold">
                    {selected.status === 'REJECTED' ? 'Rejection Reason: ' : 'Faculty Remarks: '}
                  </span>
                  {selected.faculty_response || '—'}
                </div>
                {selected.reviewer_name && (
                  <div className="text-[11px] opacity-80">Reviewed by: {selected.reviewer_name}</div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
