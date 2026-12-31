import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Eye,
  ShieldAlert,
  RotateCcw,
  UserPlus,
  Clock,
  GraduationCap,
  Users,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { StatCard, LoadingState, ErrorBanner, EmptyState, Modal } from '../../components/UI';
import { AccountProvisionResultModal, type ProvisionResultInfo } from '../../components/AccountProvisionResultModal';

type RoleTab = 'student' | 'faculty';
type StatusFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';

interface AccountRequestRow {
  id: number;
  user_id: number | null;
  request_role: RoleTab;
  full_name: string;
  identifier: string;
  email: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number | null;
  semester_name: string | null;
  section: string;
  academic_year_label: string | null;
  designation: string;
  linked_student_id: number | null;
  linked_student_usn: string | null;
  linked_student_name: string | null;
  linked_faculty_id: number | null;
  linked_faculty_emp_id: string | null;
  linked_faculty_name: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  rejection_reason: string;
  reviewed_by_name: string | null;
  created_at: string;
  approved_at: string | null;
}

interface AdminUserRow {
  id: number;
  name: string;
  email: string;
  account_status: string;
  is_activated?: number;
  must_change_password?: number;
  created_at: string;
}

const STATUS_BADGES: Record<string, string> = {
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  REJECTED: 'bg-red-50 text-red-800 border-red-200',
  SUSPENDED: 'bg-slate-100 text-slate-700 border-slate-300',
};

export function AdminAccountRequests({ onOpenEmailSettings }: { onOpenEmailSettings?: () => void } = {}) {
  const { showToast } = useToast();
  const [roleTab, setRoleTab] = useState<RoleTab>('student');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [requests, setRequests] = useState<AccountRequestRow[]>([]);
  const [counts, setCounts] = useState({ pendingStudents: 0, pendingFaculty: 0, totalPending: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const [detailTarget, setDetailTarget] = useState<AccountRequestRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AccountRequestRow | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Admin provisioning modal (Admin-only)
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [admins, setAdmins] = useState<AdminUserRow[]>([]);
  const [adminForm, setAdminForm] = useState({
    name: '',
    email: '',
    provisioningMode: 'activation_link' as 'activation_link' | 'temporary_password',
  });
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [adminProvisionResult, setAdminProvisionResult] = useState<ProvisionResultInfo | null>(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{
        requests: AccountRequestRow[];
        counts: { pendingStudents: number; pendingFaculty: number; totalPending: number };
      }>('/admin/account-requests', {
        params: { role: roleTab, status: statusFilter },
      });
      setRequests(res.data.requests);
      setCounts(res.data.counts);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [roleTab, statusFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const loadAdmins = useCallback(async () => {
    try {
      const res = await api.get<{ admins: AdminUserRow[] }>('/admin/admins');
      setAdmins(res.data.admins);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  }, [showToast]);

  const handleApprove = async (row: AccountRequestRow) => {
    setBusyId(row.id);
    try {
      const res = await api.post<{ message: string }>(`/admin/account-requests/${row.id}/approve`);
      showToast(res.data.message || `${row.full_name} approved.`, 'success');
      setDetailTarget(null);
      await loadRequests();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setBusyId(rejectTarget.id);
    try {
      const res = await api.post<{ message: string }>(`/admin/account-requests/${rejectTarget.id}/reject`, {
        reason: rejectReason,
      });
      showToast(res.data.message || 'Registration request rejected.', 'success');
      setRejectTarget(null);
      setRejectReason('');
      setDetailTarget(null);
      await loadRequests();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSuspendOrReactivate = async (row: AccountRequestRow, nextAction: 'suspend' | 'reactivate') => {
    if (!row.user_id) return;
    setBusyId(row.id);
    try {
      const res = await api.post<{ message: string }>(`/admin/accounts/${row.user_id}/${nextAction}`);
      showToast(res.data.message, 'success');
      setDetailTarget(null);
      await loadRequests();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingAdmin(true);
    try {
      const res = await api.post<{
        id: number;
        activationMode: 'activation_link' | 'temporary_password';
        emailDelivery: ProvisionResultInfo['emailDelivery'];
        fallbackActivationUrl?: string;
        temporaryPassword?: string;
        tempPasswordExpiresAt?: string | null;
        message: string;
      }>('/admin/admins', adminForm);
      setAdminProvisionResult({
        userId: res.data.id,
        name: adminForm.name.trim(),
        email: adminForm.email.trim().toLowerCase(),
        role: 'admin',
        activationMode: res.data.activationMode,
        emailDelivery: res.data.emailDelivery,
        fallbackActivationUrl: res.data.fallbackActivationUrl,
        temporaryPassword: res.data.temporaryPassword,
        tempPasswordExpiresAt: res.data.tempPasswordExpiresAt,
        message: res.data.message,
      });
      setAdminForm({ name: '', email: '', provisioningMode: 'activation_link' });
      await loadAdmins();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCreatingAdmin(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="Pending Student Requests"
          value={counts.pendingStudents}
          subtext="Awaiting identity verification"
          accent={counts.pendingStudents > 0 ? 'amber' : 'emerald'}
        />
        <StatCard
          label="Pending Faculty Requests"
          value={counts.pendingFaculty}
          subtext="Awaiting faculty approval"
          accent={counts.pendingFaculty > 0 ? 'amber' : 'emerald'}
        />
        <StatCard
          label="Total Pending Queue"
          value={counts.totalPending}
          subtext="Admin accounts managed internally"
          accent="blue"
        />
      </div>

      {/* Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setRoleTab('student')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                roleTab === 'student' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" />
              <span>Student Requests ({counts.pendingStudents})</span>
            </button>
            <button
              type="button"
              onClick={() => setRoleTab('faculty')}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                roleTab === 'faculty' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Faculty Requests ({counts.pendingFaculty})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] as StatusFilter[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  statusFilter === st
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setAdminModalOpen(true);
            void loadAdmins();
          }}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>Manage Admin Accounts</span>
        </button>
      </div>

      {/* Table */}
      {loading ? (
        <LoadingState message="Loading account registration requests..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadRequests()} />
      ) : requests.length === 0 ? (
        <EmptyState
          title={`No ${statusFilter === 'ALL' ? '' : statusFilter.toLowerCase() + ' '}${roleTab} requests`}
          description="Publicly submitted registration requests appear here for administrator review before portal access is granted."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">{roleTab === 'student' ? 'USN' : 'Faculty ID'}</th>
                  <th className="py-3 px-4">Applicant</th>
                  <th className="py-3 px-4">Academic / Dept Profile</th>
                  <th className="py-3 px-4">Database Link</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {requests.map((r) => {
                  const isBusy = busyId === r.id;
                  const linked = Boolean(r.linked_student_id || r.linked_faculty_id);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        {r.identifier}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{r.full_name}</div>
                        <div className="text-xs text-slate-500">{r.email}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {r.request_role === 'student'
                          ? `${r.department_code} · ${r.semester_name || 'Sem'} · Sec ${r.section} (${r.academic_year_label || '—'})`
                          : `${r.department_code} · ${r.designation}`}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {linked ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium">
                            Matched Record
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            New Profile
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold border ${
                            STATUS_BADGES[r.status] || STATUS_BADGES.PENDING
                          }`}
                        >
                          {r.status === 'PENDING' && <Clock className="w-3 h-3" />}
                          {r.status}
                        </span>
                        {r.status === 'REJECTED' && r.rejection_reason && (
                          <div className="text-[11px] text-red-600 mt-1 max-w-[200px] truncate" title={r.rejection_reason}>
                            {r.rejection_reason}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailTarget(r)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md"
                            title="View Details"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {(r.status === 'PENDING' || r.status === 'REJECTED') && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleApprove(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          )}

                          {r.status === 'PENDING' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setRejectTarget(r);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md disabled:opacity-50"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          )}

                          {r.status === 'APPROVED' && r.user_id && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSuspendOrReactivate(r, 'suspend')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md disabled:opacity-50"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>Suspend</span>
                            </button>
                          )}

                          {r.status === 'SUSPENDED' && r.user_id && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSuspendOrReactivate(r, 'reactivate')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reactivate</span>
                            </button>
                          )}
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

      {/* Details Modal */}
      <Modal
        open={Boolean(detailTarget)}
        title={detailTarget ? `Registration Details · ${detailTarget.full_name}` : 'Request Details'}
        onClose={() => setDetailTarget(null)}
      >
        {detailTarget && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <div>
                <div className="text-xs text-slate-500">Role</div>
                <div className="font-semibold capitalize">{detailTarget.request_role}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Status</div>
                <div className="font-semibold">{detailTarget.status}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{detailTarget.request_role === 'student' ? 'USN / Student ID' : 'Faculty ID'}</div>
                <div className="font-mono font-semibold">{detailTarget.identifier}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Email</div>
                <div className="font-medium truncate">{detailTarget.email}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Department</div>
                <div className="font-medium">{detailTarget.department_code} · {detailTarget.department_name}</div>
              </div>
              {detailTarget.request_role === 'student' ? (
                <div>
                  <div className="text-xs text-slate-500">Semester · Section · Year</div>
                  <div className="font-medium">
                    {detailTarget.semester_name} · Sec {detailTarget.section} · {detailTarget.academic_year_label}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="text-xs text-slate-500">Designation</div>
                  <div className="font-medium">{detailTarget.designation}</div>
                </div>
              )}
            </div>

            {detailTarget.rejection_reason && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                <span className="font-semibold">Rejection Reason:</span> {detailTarget.rejection_reason}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              {(detailTarget.status === 'PENDING' || detailTarget.status === 'REJECTED') && (
                <button
                  type="button"
                  onClick={() => void handleApprove(detailTarget)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  Approve Account
                </button>
              )}
              {detailTarget.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={() => {
                    setRejectTarget(detailTarget);
                    setRejectReason('');
                  }}
                  className="px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
                >
                  Reject
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Reason Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        title={rejectTarget ? `Reject ${rejectTarget.full_name}` : 'Reject Registration'}
        onClose={() => setRejectTarget(null)}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleReject} className="space-y-4">
          <p className="text-xs text-slate-600">
            Provide a reason for rejecting <span className="font-semibold text-slate-900">{rejectTarget?.full_name}</span> ({rejectTarget?.identifier}). They will see this message if they attempt to sign in.
          </p>
          <textarea
            required
            rows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. USN does not match official department enrollment list."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRejectTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busyId !== null}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg"
            >
              Confirm Rejection
            </button>
          </div>
        </form>
      </Modal>

      {/* Admin Provisioning Modal (Admin-only) */}
      <Modal
        open={adminModalOpen}
        title="Administrator Accounts (Restricted)"
        onClose={() => setAdminModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-5">
          <p className="text-xs text-slate-600">
            Admin accounts cannot be requested via public registration. Only existing authorized administrators can provision additional admin accounts here.
          </p>

          <form onSubmit={handleCreateAdmin} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="text-xs font-semibold text-slate-800">Create New Administrator</div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                placeholder="Full Name"
                value={adminForm.name}
                onChange={(e) => setAdminForm({ ...adminForm, name: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
              <input
                type="email"
                required
                placeholder="admin@learnpredict.com"
                value={adminForm.email}
                onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-prov-mode"
                    checked={adminForm.provisioningMode === 'activation_link'}
                    onChange={() => setAdminForm({ ...adminForm, provisioningMode: 'activation_link' })}
                  />
                  <span>Activation Email Link</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="admin-prov-mode"
                    checked={adminForm.provisioningMode === 'temporary_password'}
                    onChange={() => setAdminForm({ ...adminForm, provisioningMode: 'temporary_password' })}
                  />
                  <span>One-Time Temp Password</span>
                </label>
              </div>
              <button
                type="submit"
                disabled={creatingAdmin}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{creatingAdmin ? 'Creating...' : 'Create Admin Account'}</span>
              </button>
            </div>
          </form>

          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">Activation</th>
                  <th className="py-2.5 px-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {admins.map((adm) => {
                  const isAct = Number(adm.is_activated ?? 1) === 1;
                  return (
                    <tr key={adm.id}>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{adm.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{adm.email}</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-semibold ${
                            isAct ? 'text-emerald-700' : adm.must_change_password ? 'text-amber-700' : 'text-blue-700'
                          }`}
                        >
                          {adm.account_status} · {isAct ? 'Activated' : adm.must_change_password ? 'Temp Password' : 'Pending'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-500 tabular-nums">
                        {adm.created_at ? adm.created_at.slice(0, 10) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>

      <AccountProvisionResultModal
        result={adminProvisionResult}
        onClose={() => setAdminProvisionResult(null)}
        onFallbackIssued={(updated) => {
          setAdminProvisionResult(updated);
          void loadAdmins();
        }}
        onOpenEmailSettings={onOpenEmailSettings}
      />
    </div>
  );
}
