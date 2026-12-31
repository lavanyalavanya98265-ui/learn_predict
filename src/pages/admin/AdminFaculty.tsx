import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Search, Pencil, Trash2, ShieldAlert, RotateCcw, Mail, ShieldCheck } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal, ConfirmDialog } from '../../components/UI';
import { AccountDetailsModal } from '../../components/AccountDetailsModal';
import { AccountProvisionResultModal, type ProvisionResultInfo } from '../../components/AccountProvisionResultModal';
import {
  FACULTY_DESIGNATION_OPTIONS,
  resolveDesignationValue,
  splitDesignationForForm,
} from '../../constants/designations';

interface FacultyRow {
  id: number;
  user_id?: number | null;
  account_status?: string;
  is_activated?: number;
  must_change_password?: number;
  account_created_at?: string;
  last_email_status?: string | null;
  name: string;
  employee_id: string;
  email: string;
  department_id: number;
  department_code: string;
  department_name: string;
  designation: string;
  specialization?: string;
  assigned_count?: number;
  preferred_limit?: number;
  max_limit?: number;
  preferred_remaining?: number;
  max_remaining?: number;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    department_code?: string;
    semester_number?: number;
    semester_name?: string;
    section?: string;
    academic_session?: string;
  }>;
}

interface AcademicMeta {
  departments: Array<{ id: number; code: string; name: string }>;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    department_id: number;
    department_code?: string;
    semester_name?: string;
    semester_number?: number;
    academic_session?: string;
    regulation?: string;
  }>;
}

export function AdminFaculty({ onOpenEmailSettings }: { onOpenEmailSettings?: () => void } = {}) {
  const { showToast } = useToast();
  const [facultyList, setFacultyList] = useState<FacultyRow[]>([]);
  const [meta, setMeta] = useState<AcademicMeta>({ departments: [], subjects: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [workloadFilter, setWorkloadFilter] = useState<'all' | 'available' | 'optimal' | 'heavy' | 'suspended'>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<FacultyRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FacultyRow | null>(null);
  const [subjectSearch, setSubjectSearch] = useState('');
  const [deptOnlySubjects, setDeptOnlySubjects] = useState(true);

  const [formState, setFormState] = useState({
    name: '',
    employee_id: '',
    email: '',
    department_id: '',
    designation: 'Assistant Professor',
    custom_designation: '',
    specialization: '',
    subject_ids: [] as number[],
    provisioningMode: 'activation_link' as 'activation_link' | 'temporary_password',
  });
  const [accountDetailsUserId, setAccountDetailsUserId] = useState<number | null>(null);
  const [provisionResult, setProvisionResult] = useState<ProvisionResultInfo | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [fRes, aRes] = await Promise.all([
        api.get<{ faculty: FacultyRow[] }>('/admin/faculty', {
          params: {
            search: search || undefined,
            departmentId: deptFilter || undefined,
          },
        }),
        api.get<AcademicMeta>('/admin/academics'),
      ]);
      setFacultyList(fRes.data.faculty);
      setMeta({ departments: aRes.data.departments, subjects: aRes.data.subjects });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [search, deptFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openAdd = () => {
    setEditing(null);
    setSubjectSearch('');
    setDeptOnlySubjects(true);
    setFormState({
      name: '',
      employee_id: '',
      email: '',
      department_id: meta.departments[0] ? String(meta.departments[0].id) : '',
      designation: 'Assistant Professor',
      custom_designation: '',
      specialization: '',
      subject_ids: [],
      provisioningMode: 'activation_link',
    });
    setFormOpen(true);
  };

  const openEdit = (f: FacultyRow) => {
    setEditing(f);
    setSubjectSearch('');
    setDeptOnlySubjects(true);
    const { selected, custom } = splitDesignationForForm(f.designation);
    setFormState({
      name: f.name,
      employee_id: f.employee_id,
      email: f.email,
      department_id: String(f.department_id),
      designation: selected,
      custom_designation: custom,
      specialization: f.specialization || '',
      subject_ids: Array.from(new Set(f.subjects.map((s) => s.id))),
      provisioningMode: 'activation_link',
    });
    setFormOpen(true);
  };

  const toggleSubject = (sid: number) => {
    setFormState((prev) => {
      if (prev.subject_ids.includes(sid)) {
        return { ...prev, subject_ids: prev.subject_ids.filter((id) => id !== sid) };
      }
      if (prev.subject_ids.length >= 10) {
        showToast('Maximum limit of 10 subjects per faculty reached.', 'error');
        return prev;
      }
      return { ...prev, subject_ids: [...prev.subject_ids, sid] };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedDesignation = resolveDesignationValue(
      formState.designation,
      formState.custom_designation
    );
    if (!resolvedDesignation) {
      showToast('Please enter a custom faculty designation.', 'error');
      return;
    }
    if (formState.subject_ids.length > 10) {
      showToast('Faculty members cannot be assigned more than 10 subjects.', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: formState.name,
        employee_id: formState.employee_id,
        email: formState.email,
        department_id: Number(formState.department_id),
        designation: resolvedDesignation,
        specialization: formState.specialization,
        subject_ids: formState.subject_ids,
        provisioningMode: formState.provisioningMode,
      };
      if (editing) {
        await api.put(`/admin/faculty/${editing.id}`, payload);
        showToast('Faculty assignments updated.', 'success');
      } else {
        const res = await api.post<{
          id: number;
          userId: number;
          activationMode: 'activation_link' | 'temporary_password';
          emailDelivery: ProvisionResultInfo['emailDelivery'];
          fallbackActivationUrl?: string;
          temporaryPassword?: string;
          tempPasswordExpiresAt?: string | null;
          message: string;
        }>('/admin/faculty', payload);
        setProvisionResult({
          userId: res.data.userId,
          name: formState.name.trim(),
          email: formState.email.trim().toLowerCase(),
          role: 'faculty',
          activationMode: res.data.activationMode,
          emailDelivery: res.data.emailDelivery,
          fallbackActivationUrl: res.data.fallbackActivationUrl,
          temporaryPassword: res.data.temporaryPassword,
          tempPasswordExpiresAt: res.data.tempPasswordExpiresAt,
          message: res.data.message,
        });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleResendActivation = async (f: FacultyRow) => {
    if (!f.user_id) return;
    try {
      const res = await api.post<{ message: string; emailDelivery?: { sent: boolean } }>(
        `/admin/accounts/${f.user_id}/resend-activation`,
        { mode: 'activation_link' }
      );
      showToast(res.data.message, res.data.emailDelivery?.sent === false ? 'info' : 'success');
      await loadData();
    } catch (err) {
      const errData = (err as {
        response?: {
          data?: {
            error?: string;
            emailDelivery?: ProvisionResultInfo['emailDelivery'];
            fallbackActivationUrl?: string;
          };
        };
      })?.response?.data;
      if (errData?.emailDelivery && errData?.fallbackActivationUrl) {
        setProvisionResult({
          userId: f.user_id,
          name: f.name,
          email: f.email,
          role: 'faculty',
          activationMode: 'activation_link',
          emailDelivery: errData.emailDelivery,
          fallbackActivationUrl: errData.fallbackActivationUrl,
          message: errData.error || getErrorMessage(err),
        });
        await loadData();
        return;
      }
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await api.delete<{ message?: string }>(`/admin/faculty/${deleteTarget.id}`);
      showToast(res.data?.message || `Updated ${deleteTarget.name}`, 'success');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleAccountStatus = async (f: FacultyRow) => {
    if (!f.user_id) return;
    const isSuspended = f.account_status === 'SUSPENDED';
    try {
      const res = await api.post<{ message: string }>(
        `/admin/accounts/${f.user_id}/${isSuspended ? 'reactivate' : 'suspend'}`
      );
      showToast(res.data.message, 'success');
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, ID, or email..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter faculty by department"
          >
            <option value="">All Departments</option>
            {meta.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </select>
          <select
            value={workloadFilter}
            onChange={(e) => setWorkloadFilter(e.target.value as 'all' | 'available' | 'optimal' | 'heavy' | 'suspended')}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter faculty by workload"
          >
            <option value="all">All Workloads</option>
            <option value="available">Available (0 Subjects)</option>
            <option value="optimal">Active Load (1–8 Subjects)</option>
            <option value="heavy">Above Preferred (9–10 Subjects)</option>
            <option value="suspended">Deactivated</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Faculty</span>
        </button>
      </div>

      {loading ? (
        <LoadingState message="Loading faculty directory..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadData()} />
      ) : facultyList.length === 0 ? (
        <EmptyState
          title="No faculty members found"
          description="Adjust your filters or onboard a new faculty member."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Emp ID</th>
                  <th className="py-3 px-4">Faculty Member</th>
                  <th className="py-3 px-4">Department · Specialization</th>
                  <th className="py-3 px-4">Workload</th>
                  <th className="py-3 px-4">Account · Activation</th>
                  <th className="py-3 px-4">Assigned Subjects</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {facultyList
                  .filter((f) => {
                    const count = f.assigned_count ?? f.subjects.length;
                    const isSusp = f.account_status === 'SUSPENDED';
                    if (workloadFilter === 'available') return !isSusp && count === 0;
                    if (workloadFilter === 'optimal') return !isSusp && count >= 1 && count <= 8;
                    if (workloadFilter === 'heavy') return !isSusp && count > 8;
                    if (workloadFilter === 'suspended') return isSusp;
                    return true;
                  })
                  .map((f) => {
                  const isSuspended = f.account_status === 'SUSPENDED';
                  const isActivated = Number(f.is_activated ?? 1) === 1;
                  const mustChange = Number(f.must_change_password ?? 0) === 1;
                  const createdLabel = f.account_created_at ? f.account_created_at.slice(0, 10) : '—';
                  const assignedCount = f.assigned_count ?? f.subjects.length;
                  const prefLimit = f.preferred_limit ?? 8;
                  const maxLimit = f.max_limit ?? 10;
                  return (
                  <tr key={f.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                      {f.employee_id}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{f.name}</div>
                      <div className="text-xs text-slate-500">{f.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{f.department_code} · {f.designation}</div>
                      {f.specialization && (
                        <div className="text-[11px] text-slate-500">{f.specialization}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900 tabular-nums">
                        {assignedCount} / {prefLimit} pref <span className="text-slate-400 font-normal">· max {maxLimit}</span>
                      </div>
                      <div
                        className={`text-[11px] font-medium ${
                          isSuspended
                            ? 'text-red-700'
                            : assignedCount >= maxLimit
                              ? 'text-red-700'
                              : assignedCount > prefLimit
                                ? 'text-amber-700'
                                : assignedCount === 0
                                  ? 'text-blue-700'
                                  : 'text-emerald-700'
                        }`}
                      >
                        {isSuspended
                          ? 'Deactivated'
                          : assignedCount === 0
                            ? 'Available (0 subjects)'
                            : assignedCount >= maxLimit
                              ? 'At hard limit'
                              : `${maxLimit - assignedCount} slot(s) remaining`}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <div className="font-medium">
                        <span className={isSuspended ? 'text-red-700' : 'text-slate-700'}>
                          FACULTY · {isSuspended ? 'Deactivated' : f.account_status || 'APPROVED'}
                        </span>
                        <span className="text-slate-400"> · </span>
                        <span
                          className={
                            isActivated
                              ? 'text-emerald-700 font-semibold'
                              : mustChange
                                ? 'text-amber-700 font-semibold'
                                : 'text-blue-700 font-semibold'
                          }
                        >
                          {isActivated ? 'Activated' : mustChange ? 'Temp Password' : 'Pending Activation'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        Created {createdLabel}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {f.subjects.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {f.subjects.map((s, idx) => (
                            <span
                              key={`${s.id}-${idx}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[11px]"
                              title={`${s.code} · ${s.name} (Sem ${s.semester_number ?? '?'})`}
                            >
                              <span className="font-mono font-semibold text-blue-700">{s.code}</span>
                              <span className="text-slate-500">S{s.semester_number ?? '?'}</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">No subjects assigned</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {f.user_id && (
                          <button
                            type="button"
                            onClick={() => setAccountDetailsUserId(f.user_id!)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md"
                            title="View account details & email logs"
                            aria-label={`View account details for ${f.name}`}
                          >
                            <ShieldCheck className="w-4 h-4" />
                          </button>
                        )}
                        {f.user_id && !isActivated && !isSuspended && (
                          <button
                            type="button"
                            onClick={() => void handleResendActivation(f)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md"
                            title="Resend activation email"
                            aria-label={`Resend activation email for ${f.name}`}
                          >
                            <Mail className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(f)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
                          title="Edit faculty & subjects"
                          aria-label={`Edit ${f.name}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        {f.user_id && (
                          <button
                            type="button"
                            onClick={() => void handleToggleAccountStatus(f)}
                            className={`p-1.5 rounded-md ${
                              isSuspended
                                ? 'text-blue-600 hover:bg-blue-50'
                                : 'text-amber-600 hover:bg-amber-50'
                            }`}
                            title={isSuspended ? 'Activate faculty account' : 'Deactivate faculty account'}
                            aria-label={isSuspended ? `Activate ${f.name}` : `Deactivate ${f.name}`}
                          >
                            {isSuspended ? (
                              <RotateCcw className="w-4 h-4" />
                            ) : (
                              <ShieldAlert className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(f)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md"
                          title="Remove or deactivate faculty"
                          aria-label={`Delete ${f.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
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

      <Modal
        open={formOpen}
        title={editing ? 'Edit Faculty & Subject Assignments' : 'Add Faculty Member'}
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="Dr. Kavita Rao"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Employee ID</label>
              <input
                type="text"
                required
                value={formState.employee_id}
                onChange={(e) => setFormState({ ...formState, employee_id: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                placeholder="FAC007"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Designation / Profession</label>
              <select
                required
                value={formState.designation}
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    designation: e.target.value,
                    custom_designation: e.target.value === 'Other' ? formState.custom_designation : '',
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                aria-label="Faculty Designation"
              >
                {FACULTY_DESIGNATION_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
              {formState.designation === 'Other' && (
                <input
                  type="text"
                  required
                  value={formState.custom_designation}
                  onChange={(e) => setFormState({ ...formState, custom_designation: e.target.value })}
                  placeholder="Enter custom designation (e.g. Professor of Practice)"
                  className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              )}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
              <select
                required
                value={formState.department_id}
                onChange={(e) => setFormState({ ...formState, department_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {meta.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Specialization</label>
              <input
                type="text"
                value={formState.specialization}
                onChange={(e) => setFormState({ ...formState, specialization: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="e.g. Algorithms, Systems & Cloud"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label className="block text-xs font-semibold text-slate-700">
                Assign Subjects ({formState.subject_ids.length} / 8 preferred · max 10)
              </label>
              <div className="flex items-center gap-3 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deptOnlySubjects}
                    onChange={(e) => setDeptOnlySubjects(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Same department only</span>
                </label>
                <input
                  type="text"
                  value={subjectSearch}
                  onChange={(e) => setSubjectSearch(e.target.value)}
                  placeholder="Filter subjects..."
                  className="px-2 py-1 text-xs border border-slate-300 rounded w-36"
                />
              </div>
            </div>
            {formState.subject_ids.length > 8 && (
              <div className={`text-[11px] mb-2 font-medium ${formState.subject_ids.length >= 10 ? 'text-red-700' : 'text-amber-700'}`}>
                {formState.subject_ids.length >= 10
                  ? 'Maximum workload of 10 subjects reached. Uncheck a subject before assigning another.'
                  : 'Above preferred workload of 8 subjects (hard limit is 10).'}
              </div>
            )}
            <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-lg p-3 space-y-2">
              {meta.subjects
                .filter((sub) => {
                  if (deptOnlySubjects && formState.department_id && String(sub.department_id) !== String(formState.department_id)) {
                    return formState.subject_ids.includes(sub.id);
                  }
                  if (subjectSearch.trim()) {
                    const q = subjectSearch.trim().toLowerCase();
                    return sub.code.toLowerCase().includes(q) || sub.name.toLowerCase().includes(q);
                  }
                  return true;
                })
                .map((sub) => {
                  const checked = formState.subject_ids.includes(sub.id);
                  const disabled = !checked && formState.subject_ids.length >= 10;
                  return (
                    <label
                      key={sub.id}
                      className={`flex items-center gap-2 text-sm ${disabled ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700 cursor-pointer'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleSubject(sub.id)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span className="font-mono text-xs font-semibold text-blue-700">{sub.code}</span>
                      <span className="text-xs font-medium text-slate-900">{sub.name}</span>
                      <span className="text-[11px] text-slate-500 ml-auto">
                        {sub.department_code || ''} {sub.semester_name ? `· ${sub.semester_name}` : ''}
                      </span>
                    </label>
                  );
                })}
            </div>
          </div>

          {!editing && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">Account Onboarding & Password Setup</label>
              <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                <label className="flex items-start gap-2 p-2.5 rounded-lg border bg-white cursor-pointer">
                  <input
                    type="radio"
                    name="faculty-provision-mode"
                    checked={formState.provisioningMode === 'activation_link'}
                    onChange={() => setFormState((p) => ({ ...p, provisioningMode: 'activation_link' }))}
                    className="mt-0.5 text-blue-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-900">Send Activation Email</div>
                    <div className="text-[11px] text-slate-500">Faculty member sets their own password via single-use link.</div>
                  </div>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-lg border bg-white cursor-pointer">
                  <input
                    type="radio"
                    name="faculty-provision-mode"
                    checked={formState.provisioningMode === 'temporary_password'}
                    onChange={() => setFormState((p) => ({ ...p, provisioningMode: 'temporary_password' }))}
                    className="mt-0.5 text-blue-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-900">One-Time Temp Password</div>
                    <div className="text-[11px] text-slate-500">Random 24h password forcing change on first sign-in.</div>
                  </div>
                </label>
              </div>
            </div>
          )}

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
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Faculty'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove or Suspend Faculty Member"
        confirmLabel="Confirm"
        description={`Proceed with removing ${deleteTarget?.name} (${deleteTarget?.employee_id})? If linked courses, resources, or interventions exist, their account will be safely suspended without deleting historical records.`}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <AccountDetailsModal
        userId={accountDetailsUserId}
        open={accountDetailsUserId !== null}
        onClose={() => setAccountDetailsUserId(null)}
        onUpdated={() => void loadData()}
        onOpenEmailSettings={onOpenEmailSettings}
      />

      <AccountProvisionResultModal
        result={provisionResult}
        onClose={() => setProvisionResult(null)}
        onFallbackIssued={(updated) => {
          setProvisionResult(updated);
          void loadData();
        }}
        onOpenEmailSettings={onOpenEmailSettings}
      />
    </div>
  );
}
