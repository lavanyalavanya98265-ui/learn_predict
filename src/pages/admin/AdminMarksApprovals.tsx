import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Check, X, CheckCheck, FileSpreadsheet, MessageSquareWarning } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal } from '../../components/UI';

interface FacultyMarksRequest {
  id: number;
  student_id: number;
  subject_id: number;
  topic_id: number;
  student_name: string;
  usn: string;
  section: string;
  department_code: string;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  topic_name: string;
  faculty_name: string;
  faculty_employee_id: string | null;
  submission_type: 'upload' | 'update' | 'manual';
  prev_ia1: number | null;
  prev_ia2: number | null;
  prev_quiz: number | null;
  prev_assignment: number | null;
  prev_topic_test: number | null;
  proposed_ia1: number;
  proposed_ia2: number;
  proposed_quiz: number;
  proposed_assignment: number;
  proposed_topic_test: number;
  proposed_average: number;
  faculty_reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  admin_comment: string;
  reviewer_name: string | null;
  created_at: string;
  reviewed_at: string | null;
}

interface StudentCorrectionRequest {
  id: number;
  student_id: number;
  student_name: string;
  usn: string;
  section: string;
  department_code: string;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  topic_name: string | null;
  assessment_type: 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';
  displayed_marks: number;
  requested_marks: number | null;
  requested_details: string;
  explanation: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  admin_comment: string;
  reviewer_name: string | null;
  current_ia1: number | null;
  current_ia2: number | null;
  current_quiz: number | null;
  current_assignment: number | null;
  current_topic_test: number | null;
  created_at: string;
  reviewed_at: string | null;
}

type ApprovalTab = 'faculty' | 'corrections';
type StatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'all';

export function AdminMarksApprovals() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<ApprovalTab>('faculty');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');

  const [facultyRequests, setFacultyRequests] = useState<FacultyMarksRequest[]>([]);
  const [facultyCounts, setFacultyCounts] = useState({ PENDING: 0, APPROVED: 0, REJECTED: 0 });
  const [correctionRequests, setCorrectionRequests] = useState<StudentCorrectionRequest[]>([]);
  const [correctionCounts, setCorrectionCounts] = useState({ PENDING: 0, APPROVED: 0, REJECTED: 0 });

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hasLoadedRef = useRef(false);

  // Faculty Approve / Edit Modal
  const [reviewFacultyTarget, setReviewFacultyTarget] = useState<FacultyMarksRequest | null>(null);
  const [reviewMarks, setReviewMarks] = useState({
    ia1: '',
    ia2: '',
    quiz: '',
    assignment: '',
    topic_test: '',
    admin_comment: '',
  });

  // Reject Modal (shared for single faculty / bulk faculty / correction request)
  const [rejectModal, setRejectModal] = useState<{
    type: 'faculty' | 'faculty_bulk' | 'correction';
    id?: number;
    title: string;
  } | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Approve Student Correction Modal
  const [approveCorrectionTarget, setApproveCorrectionTarget] = useState<StudentCorrectionRequest | null>(null);
  const [correctionForm, setCorrectionForm] = useState({
    updated_marks: '',
    admin_comment: '',
  });

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [facRes, corrRes] = await Promise.all([
        api.get<{ requests: FacultyMarksRequest[]; counts: { PENDING: number; APPROVED: number; REJECTED: number } }>(
          '/admin/marks-requests',
          { params: { status: statusFilter } }
        ),
        api.get<{ requests: StudentCorrectionRequest[]; counts: { PENDING: number; APPROVED: number; REJECTED: number } }>(
          '/admin/correction-requests',
          { params: { status: statusFilter } }
        ),
      ]);
      setFacultyRequests(facRes.data.requests);
      setFacultyCounts(facRes.data.counts);
      setCorrectionRequests(corrRes.data.requests);
      setCorrectionCounts(corrRes.data.counts);
      if (!silent) setSelectedIds([]);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void loadData(true);
  }, [syncVersion, modeVersion, loadData]);

  const pendingVisibleFaculty = facultyRequests.filter((r) => r.status === 'PENDING');

  const handleQuickApproveFaculty = async (reqItem: FacultyMarksRequest) => {
    setBusy(true);
    try {
      const res = await api.post<{ message: string }>(`/admin/marks-requests/${reqItem.id}/approve`, {});
      showToast(res.data.message, 'success');
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openFacultyReviewModal = (reqItem: FacultyMarksRequest) => {
    setReviewFacultyTarget(reqItem);
    setReviewMarks({
      ia1: String(reqItem.proposed_ia1),
      ia2: String(reqItem.proposed_ia2),
      quiz: String(reqItem.proposed_quiz),
      assignment: String(reqItem.proposed_assignment),
      topic_test: String(reqItem.proposed_topic_test),
      admin_comment: 'Verified and approved by administrator',
    });
  };

  const handleConfirmFacultyReviewApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewFacultyTarget) return;
    setBusy(true);
    try {
      const res = await api.post<{ message: string }>(`/admin/marks-requests/${reviewFacultyTarget.id}/approve`, {
        ia1: Number(reviewMarks.ia1),
        ia2: Number(reviewMarks.ia2),
        quiz: Number(reviewMarks.quiz),
        assignment: Number(reviewMarks.assignment),
        topic_test: Number(reviewMarks.topic_test),
        admin_comment: reviewMarks.admin_comment,
      });
      showToast(res.data.message, 'success');
      setReviewFacultyTarget(null);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkApproveSelected = async () => {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      const res = await api.post<{ message: string }>('/admin/marks-requests/bulk-decision', {
        ids: selectedIds,
        decision: 'APPROVE',
      });
      showToast(res.data.message, 'success');
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModal || !rejectReason.trim()) return;
    setBusy(true);
    try {
      if (rejectModal.type === 'faculty' && rejectModal.id) {
        const res = await api.post<{ message: string }>(`/admin/marks-requests/${rejectModal.id}/reject`, {
          reason: rejectReason.trim(),
        });
        showToast(res.data.message, 'success');
      } else if (rejectModal.type === 'faculty_bulk') {
        const res = await api.post<{ message: string }>('/admin/marks-requests/bulk-decision', {
          ids: selectedIds,
          decision: 'REJECT',
          reason: rejectReason.trim(),
        });
        showToast(res.data.message, 'success');
      } else if (rejectModal.type === 'correction' && rejectModal.id) {
        const res = await api.post<{ message: string }>(`/admin/correction-requests/${rejectModal.id}/reject`, {
          reason: rejectReason.trim(),
        });
        showToast(res.data.message, 'success');
      }
      setRejectModal(null);
      setRejectReason('');
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openApproveCorrection = (item: StudentCorrectionRequest) => {
    setApproveCorrectionTarget(item);
    setCorrectionForm({
      updated_marks: item.requested_marks !== null ? String(item.requested_marks) : String(item.displayed_marks),
      admin_comment: 'Reviewed evaluation sheet and updated official marks.',
    });
  };

  const handleConfirmApproveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveCorrectionTarget) return;
    setBusy(true);
    try {
      const res = await api.post<{ message: string }>(`/admin/correction-requests/${approveCorrectionTarget.id}/approve`, {
        updated_marks: Number(correctionForm.updated_marks),
        admin_comment: correctionForm.admin_comment,
      });
      showToast(res.data.message, 'success');
      setApproveCorrectionTarget(null);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const statusTextClass = (status: string) => {
    if (status === 'APPROVED') return 'text-emerald-700 font-semibold';
    if (status === 'REJECTED') return 'text-red-700 font-semibold';
    return 'text-amber-700 font-semibold';
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('faculty')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === 'faculty' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
            <span>Faculty Marks Submissions ({facultyCounts.PENDING} Pending)</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('corrections')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === 'corrections' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquareWarning className="w-3.5 h-3.5 text-amber-600" />
            <span>Student Correction Requests ({correctionCounts.PENDING} Pending)</span>
          </button>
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
              {st === 'all' ? 'All History' : st}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading marks approval queue..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadData()} />
      ) : tab === 'faculty' ? (
        <div className="space-y-4">
          {selectedIds.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-blue-900">
                {selectedIds.length} pending faculty submission(s) selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleBulkApproveSelected()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  Approve Selected
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setRejectReason('');
                    setRejectModal({
                      type: 'faculty_bulk',
                      title: `Reject ${selectedIds.length} Selected Marks Submission(s)`,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                  Reject Selected
                </button>
              </div>
            </div>
          )}

          {facultyRequests.length === 0 ? (
            <EmptyState
              title="No faculty marks submissions in this view"
              description="When faculty upload spreadsheets or submit marks edits for assigned subjects, they appear here for verification."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-3 px-3 w-8">
                        <input
                          type="checkbox"
                          disabled={pendingVisibleFaculty.length === 0}
                          checked={
                            pendingVisibleFaculty.length > 0 &&
                            pendingVisibleFaculty.every((r) => selectedIds.includes(r.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds(pendingVisibleFaculty.map((r) => r.id));
                            else setSelectedIds([]);
                          }}
                          aria-label="Select all pending submissions"
                        />
                      </th>
                      <th className="py-3 px-4">Faculty &amp; Type</th>
                      <th className="py-3 px-4">Student &amp; Subject</th>
                      <th className="py-3 px-4">Previous Official</th>
                      <th className="py-3 px-4">Proposed Marks</th>
                      <th className="py-3 px-4 text-right">Avg</th>
                      <th className="py-3 px-4">Status &amp; Notes</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {facultyRequests.map((r) => {
                      const isPending = r.status === 'PENDING';
                      return (
                        <tr key={r.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3">
                            {isPending && (
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(r.id)}
                                onChange={(e) => {
                                  setSelectedIds((prev) =>
                                    e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id)
                                  );
                                }}
                                aria-label={`Select submission #${r.id}`}
                              />
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{r.faculty_name}</div>
                            <div className="text-[11px] text-slate-500 uppercase">
                              {r.submission_type} · {r.created_at.slice(0, 16)}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {r.student_name} <span className="font-mono text-slate-500">({r.usn})</span>
                            </div>
                            <div className="text-[11px] text-slate-600">
                              <span className="font-mono font-semibold text-blue-700">{r.subject_code}</span> · {r.topic_name} ·{' '}
                              {r.semester_name}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                            {r.prev_ia1 !== null
                              ? `${r.prev_ia1} / ${r.prev_ia2} / ${r.prev_quiz} / ${r.prev_assignment} / ${r.prev_topic_test}`
                              : 'New Entry'}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] font-semibold text-slate-900">
                            {r.proposed_ia1} / {r.proposed_ia2} / {r.proposed_quiz} / {r.proposed_assignment} /{' '}
                            {r.proposed_topic_test}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                            {r.proposed_average}%
                          </td>
                          <td className="py-3 px-4 max-w-xs">
                            <div className={statusTextClass(r.status)}>{r.status}</div>
                            <div className="text-[11px] text-slate-500 truncate">{r.admin_comment || r.faculty_reason}</div>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {isPending ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleQuickApproveFaculty(r)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                                  title="Approve and publish marks"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => openFacultyReviewModal(r)}
                                  className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-md"
                                >
                                  Review
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setRejectReason('');
                                    setRejectModal({
                                      type: 'faculty',
                                      id: r.id,
                                      title: `Reject Submission · ${r.student_name} (${r.subject_code})`,
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-md"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {r.reviewer_name ? `By ${r.reviewer_name}` : 'Reviewed'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : correctionRequests.length === 0 ? (
        <EmptyState
          title="No student marks correction requests in this view"
          description="Requests submitted by students from their Academic Performance dashboard will appear here."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject &amp; Component</th>
                  <th className="py-3 px-4 text-right">Displayed</th>
                  <th className="py-3 px-4 text-right">Requested</th>
                  <th className="py-3 px-4">Student Explanation</th>
                  <th className="py-3 px-4">Status &amp; Decision</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {correctionRequests.map((c) => {
                  const isPending = c.status === 'PENDING';
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{c.student_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {c.usn} · {c.department_code} · {c.semester_name}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          <span className="font-mono font-semibold text-blue-700">{c.subject_code}</span> ·{' '}
                          {c.assessment_type.replace('_', ' ')}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {c.topic_name || c.subject_name} · {c.created_at.slice(0, 16)}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">{c.displayed_marks}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                        {c.requested_marks !== null ? c.requested_marks : 'See details'}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="text-slate-700">{c.explanation}</div>
                        {c.requested_details && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{c.requested_details}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className={statusTextClass(c.status)}>{c.status}</div>
                        {c.admin_comment && <div className="text-[11px] text-slate-500 mt-0.5">{c.admin_comment}</div>}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {isPending ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openApproveCorrection(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve &amp; Update
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setRejectReason('');
                                setRejectModal({
                                  type: 'correction',
                                  id: c.id,
                                  title: `Decline Correction Request · ${c.student_name} (${c.subject_code})`,
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-md"
                            >
                              <X className="w-3.5 h-3.5" />
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            {c.reviewer_name ? `By ${c.reviewer_name}` : 'Reviewed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Faculty Review & Approve Modal */}
      <Modal
        open={Boolean(reviewFacultyTarget)}
        title={
          reviewFacultyTarget
            ? `Review & Approve Marks · ${reviewFacultyTarget.student_name} (${reviewFacultyTarget.subject_code})`
            : 'Review Marks'
        }
        onClose={() => setReviewFacultyTarget(null)}
      >
        {reviewFacultyTarget && (
          <form onSubmit={handleConfirmFacultyReviewApprove} className="space-y-4">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
              <div>
                Submitted by <span className="font-semibold text-slate-900">{reviewFacultyTarget.faculty_name}</span> for{' '}
                <span className="font-semibold text-slate-900">{reviewFacultyTarget.topic_name}</span>
              </div>
              {reviewFacultyTarget.faculty_reason && (
                <div className="text-slate-500">Note: {reviewFacultyTarget.faculty_reason}</div>
              )}
            </div>

            <div className="grid grid-cols-5 gap-2">
              {[
                { key: 'ia1', label: 'IA1' },
                { key: 'ia2', label: 'IA2' },
                { key: 'quiz', label: 'Quiz' },
                { key: 'assignment', label: 'Assign' },
                { key: 'topic_test', label: 'Test' },
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">{f.label}</label>
                  <input
                    type="number"
                    required
                    min={0}
                    step="0.5"
                    value={reviewMarks[f.key as keyof typeof reviewMarks]}
                    onChange={(e) => setReviewMarks({ ...reviewMarks, [f.key]: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Verification Note</label>
              <input
                type="text"
                value={reviewMarks.admin_comment}
                onChange={(e) => setReviewMarks({ ...reviewMarks, admin_comment: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewFacultyTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                {busy ? 'Publishing...' : 'Approve & Publish Marks'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Approve Student Correction Modal */}
      <Modal
        open={Boolean(approveCorrectionTarget)}
        title={
          approveCorrectionTarget
            ? `Approve Marks Correction · ${approveCorrectionTarget.student_name}`
            : 'Approve Marks Correction'
        }
        onClose={() => setApproveCorrectionTarget(null)}
      >
        {approveCorrectionTarget && (
          <form onSubmit={handleConfirmApproveCorrection} className="space-y-4">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
              <div className="font-semibold text-slate-900">
                {approveCorrectionTarget.subject_code} · {approveCorrectionTarget.assessment_type.replace('_', ' ')} (
                {approveCorrectionTarget.topic_name || approveCorrectionTarget.semester_name})
              </div>
              <div>
                Currently Displayed: <span className="font-mono font-semibold">{approveCorrectionTarget.displayed_marks}</span>{' '}
                · Student Requested:{' '}
                <span className="font-mono font-semibold">
                  {approveCorrectionTarget.requested_marks ?? approveCorrectionTarget.requested_details}
                </span>
              </div>
              <div className="text-slate-500">Explanation: {approveCorrectionTarget.explanation}</div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Verified Official {approveCorrectionTarget.assessment_type.replace('_', ' ')} Mark
              </label>
              <input
                type="number"
                required
                min={0}
                step="0.5"
                value={correctionForm.updated_marks}
                onChange={(e) => setCorrectionForm({ ...correctionForm, updated_marks: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Response Note</label>
              <input
                type="text"
                required
                value={correctionForm.admin_comment}
                onChange={(e) => setCorrectionForm({ ...correctionForm, admin_comment: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveCorrectionTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                {busy ? 'Applying...' : 'Approve & Update Official Marks'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Shared Rejection Reason Modal */}
      <Modal
        open={Boolean(rejectModal)}
        title={rejectModal?.title || 'Reject Request'}
        onClose={() => setRejectModal(null)}
      >
        <form onSubmit={handleConfirmReject} className="space-y-4">
          <p className="text-xs text-slate-600">
            Official student marks will remain unchanged. Provide a clear reason that will be sent to the requester.
          </p>
          <textarea
            required
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejection..."
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRejectModal(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
            >
              {busy ? 'Submitting...' : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
