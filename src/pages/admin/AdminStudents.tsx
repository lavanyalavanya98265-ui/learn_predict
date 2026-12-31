import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Plus, Search, Pencil, Trash2, Eye, ShieldAlert, RotateCcw, Mail, ShieldCheck } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LoadingState,
  ErrorBanner,
  EmptyState,
  Modal,
  ConfirmDialog,
  PerformanceIndicator,
  SortButton,
} from '../../components/UI';
import { AccountDetailsModal } from '../../components/AccountDetailsModal';
import { AccountProvisionResultModal, type ProvisionResultInfo } from '../../components/AccountProvisionResultModal';

interface StudentRow {
  id: number;
  user_id?: number | null;
  account_status?: string;
  is_activated?: number;
  must_change_password?: number;
  account_created_at?: string;
  last_email_status?: string | null;
  name: string;
  usn: string;
  email: string;
  section: string;
  admission_batch?: string;
  regulation?: string;
  academic_session?: string;
  enrollment_status?: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  academic_year_id: number;
  academic_year: string;
  average_marks: number;
  subjects_count: number;
  performance_category: string;
  risk_level: string;
}

interface AcademicMeta {
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{ id: number; number: number; name: string; academic_year_id?: number | null; academic_year_label?: string | null; year_number?: number | null }>;
  academicYears: Array<{ id: number; label: string; is_current: number; year_number?: number | null }>;
  regulations?: Array<{ id: number; code: string; name: string; is_default: number }>;
  sessions?: Array<{ id: number; code: string; name: string; is_current: number }>;
}

interface StudentProfileData {
  student: StudentRow;
  academicRecords: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
    performance_category: string;
    risk_level: string;
  }>;
  topicBreakdown: Array<{
    id: number;
    subject_code: string;
    topic_name: string;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
  }>;
  semesterHistory?: Array<{
    id: number;
    semester_number: number;
    semester_name: string;
    academic_year_label?: string | null;
    academic_session: string;
    regulation: string;
    section: string;
    status: string;
    sgpa: number | null;
    overall_average: number | null;
    promoted_by?: string | null;
    promoted_at?: string | null;
  }>;
  enrollments?: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    department_code: string;
    semester_number: number;
    semester_name: string;
    academic_session: string;
    enrollment_type: string;
    attempt_number: number;
    status: string;
    subject_category?: string | null;
  }>;
}

export function AdminStudents({ onOpenEmailSettings }: { onOpenEmailSettings?: () => void } = {}) {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [meta, setMeta] = useState<AcademicMeta>({
    departments: [],
    semesters: [],
    academicYears: [],
    regulations: [],
    sessions: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [regFilter, setRegFilter] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [enrollStatusFilter, setEnrollStatusFilter] = useState('');
  const [semesterCounts, setSemesterCounts] = useState<{
    overall: Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;
    department: Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;
  }>({ overall: [], department: [] });
  const [sortKey, setSortKey] = useState<'usn' | 'name' | 'average_marks'>('usn');
  const [sortAsc, setSortAsc] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudentRow | null>(null);
  const [saving, setSaving] = useState(false);

  const [formState, setFormState] = useState({
    name: '',
    usn: '',
    email: '',
    department_id: '',
    semester_id: '',
    section: 'A',
    academic_year_id: '',
    admission_batch: '2024-2028',
    regulation: 'R2022',
    academic_session: '2026-27',
    enrollment_status: 'Active',
    provisioningMode: 'activation_link' as 'activation_link' | 'temporary_password',
  });

  const [deleteTarget, setDeleteTarget] = useState<StudentRow | null>(null);
  const [profileData, setProfileData] = useState<StudentProfileData | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [accountDetailsUserId, setAccountDetailsUserId] = useState<number | null>(null);
  const [provisionResult, setProvisionResult] = useState<ProvisionResultInfo | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [sRes, aRes] = await Promise.all([
        api.get<{
          students: StudentRow[];
          semesterCounts?: {
            overall: Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;
            department: Array<{ semester_id: number; semester_number: number; semester_name: string; student_count: number }>;
          };
        }>('/admin/students', {
          params: {
            search: search || undefined,
            departmentId: deptFilter || undefined,
            semesterId: semFilter || undefined,
            academicYearId: yearFilter || undefined,
            section: sectionFilter || undefined,
            regulation: regFilter || undefined,
            admissionBatch: batchFilter || undefined,
            academicSession: sessionFilter || undefined,
            enrollmentStatus: enrollStatusFilter || undefined,
          },
        }),
        api.get<AcademicMeta>('/admin/academics'),
      ]);
      setStudents(sRes.data.students);
      if (sRes.data.semesterCounts) {
        setSemesterCounts(sRes.data.semesterCounts);
      }
      setMeta({
        departments: aRes.data.departments,
        semesters: aRes.data.semesters,
        academicYears: aRes.data.academicYears,
        regulations: aRes.data.regulations || [],
        sessions: aRes.data.sessions || [],
      });
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, deptFilter, semFilter, yearFilter, sectionFilter, regFilter, batchFilter, sessionFilter, enrollStatusFilter]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void loadData(true);
  }, [syncVersion, modeVersion, loadData]);

  const sortedStudents = useMemo(() => {
    const copy = [...students];
    copy.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortAsc ? av - bv : bv - av;
      }
      return sortAsc
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });
    return copy;
  }, [students, sortKey, sortAsc]);

  const toggleSort = (key: 'usn' | 'name' | 'average_marks') => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const deriveBatchForSemNum = (semNumber?: number) => {
    const offset = Math.max(0, Math.ceil((semNumber || 1) / 2) - 1);
    const start = 2026 - offset;
    return `${start}-${start + 4}`;
  };

  const openAdd = () => {
    setEditing(null);
    const firstSem = meta.semesters[0];
    const currentYear = meta.academicYears.find((y) => y.is_current) || meta.academicYears[0];
    const defaultReg = meta.regulations?.find((r) => r.is_default)?.code || meta.regulations?.[0]?.code || 'R2022';
    const defaultSess = meta.sessions?.find((s) => s.is_current)?.code || meta.sessions?.[0]?.code || '2026-27';
    setFormState({
      name: '',
      usn: '',
      email: '',
      department_id: meta.departments[0] ? String(meta.departments[0].id) : '',
      semester_id: firstSem ? String(firstSem.id) : '',
      section: 'A',
      academic_year_id: firstSem?.academic_year_id
        ? String(firstSem.academic_year_id)
        : currentYear
          ? String(currentYear.id)
          : '',
      admission_batch: deriveBatchForSemNum(firstSem?.number ?? 1),
      regulation: defaultReg,
      academic_session: defaultSess,
      enrollment_status: 'Active',
      provisioningMode: 'activation_link',
    });
    setFormOpen(true);
  };

  const openEdit = (row: StudentRow) => {
    setEditing(row);
    setFormState({
      name: row.name,
      usn: row.usn,
      email: row.email,
      department_id: String(row.department_id),
      semester_id: String(row.semester_id),
      section: row.section,
      academic_year_id: String(row.academic_year_id),
      admission_batch: row.admission_batch || '2024-2028',
      regulation: row.regulation || 'R2022',
      academic_session: row.academic_session || '2026-27',
      enrollment_status: row.enrollment_status || 'Active',
      provisioningMode: 'activation_link',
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
        semester_id: Number(formState.semester_id),
        academic_year_id: Number(formState.academic_year_id),
      };
      if (editing) {
        await api.put(`/admin/students/${editing.id}`, payload);
        showToast('Student profile updated.', 'success');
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
        }>('/admin/students', payload);
        setProvisionResult({
          userId: res.data.userId,
          name: formState.name.trim(),
          email: formState.email.trim().toLowerCase(),
          role: 'student',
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

  const handleResendActivation = async (s: StudentRow) => {
    if (!s.user_id) return;
    try {
      const res = await api.post<{ message: string; emailDelivery?: { sent: boolean } }>(
        `/admin/accounts/${s.user_id}/resend-activation`,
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
          userId: s.user_id,
          name: s.name,
          email: s.email,
          role: 'student',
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
      const res = await api.delete<{ action?: string; message?: string }>(`/admin/students/${deleteTarget.id}`);
      showToast(res.data?.message || `Updated ${deleteTarget.name}`, 'success');
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleToggleAccountStatus = async (s: StudentRow) => {
    if (!s.user_id) return;
    const isSuspended = s.account_status === 'SUSPENDED';
    try {
      const res = await api.post<{ message: string }>(
        `/admin/accounts/${s.user_id}/${isSuspended ? 'reactivate' : 'suspend'}`
      );
      showToast(res.data.message, 'success');
      await loadData();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const openProfile = async (id: number) => {
    try {
      const res = await api.get<StudentProfileData>(`/admin/students/${id}`);
      setProfileData(res.data);
      setProfileOpen(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, USN, or email..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by department"
          >
            <option value="">All Departments</option>
            {meta.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </select>
          <select
            value={semFilter}
            onChange={(e) => setSemFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by semester"
          >
            <option value="">All Semesters</option>
            {meta.semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by academic year"
          >
            <option value="">All Academic Years</option>
            {meta.academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label}
              </option>
            ))}
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by section"
          >
            <option value="">All Sections</option>
            <option value="A">Section A</option>
            <option value="B">Section B</option>
            <option value="C">Section C</option>
          </select>
          <select
            value={regFilter}
            onChange={(e) => setRegFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by regulation"
          >
            <option value="">All Regulations</option>
            {(meta.regulations || []).map((r) => (
              <option key={r.id} value={r.code}>
                {r.code}
              </option>
            ))}
          </select>
          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by academic session"
          >
            <option value="">All Sessions</option>
            {(meta.sessions || []).map((s) => (
              <option key={s.id} value={s.code}>
                {s.code}
              </option>
            ))}
          </select>
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by admission batch"
          >
            <option value="">All Batches</option>
            {['2022-2026', '2023-2027', '2024-2028', '2025-2029', '2026-2030'].map((b) => (
              <option key={b} value={b}>
                Batch {b}
              </option>
            ))}
          </select>
          <select
            value={enrollStatusFilter}
            onChange={(e) => setEnrollStatusFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            aria-label="Filter by enrollment status"
          >
            <option value="">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Graduated">Graduated</option>
            <option value="Detained">Detained</option>
            <option value="Dropped">Dropped</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Add Student</span>
        </button>
      </div>

      {/* Semester-Wise Student Counts (Sem 1–8) */}
      {semesterCounts.overall.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-600 mr-1">
            {deptFilter
              ? `${meta.departments.find((d) => String(d.id) === deptFilter)?.code || 'Dept'} Semesters:`
              : 'All Semesters:'}
          </span>
          <button
            type="button"
            onClick={() => setSemFilter('')}
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors ${
              !semFilter
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            All (
            {(deptFilter ? semesterCounts.department : semesterCounts.overall).reduce(
              (acc, r) => acc + r.student_count,
              0
            )}
            )
          </button>
          {(deptFilter ? semesterCounts.department : semesterCounts.overall).map((sc) => {
            const active = semFilter === String(sc.semester_id);
            return (
              <button
                key={sc.semester_id}
                type="button"
                onClick={() => setSemFilter(active ? '' : String(sc.semester_id))}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors tabular-nums ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Sem {sc.semester_number}: <strong className="font-mono">{sc.student_count}</strong>
              </button>
            );
          })}
          {(search || deptFilter || semFilter || yearFilter || sectionFilter || regFilter || batchFilter || sessionFilter || enrollStatusFilter) && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDeptFilter('');
                setSemFilter('');
                setYearFilter('');
                setSectionFilter('');
                setRegFilter('');
                setBatchFilter('');
                setSessionFilter('');
                setEnrollStatusFilter('');
              }}
              className="ml-auto text-xs font-medium text-blue-700 hover:underline"
            >
              Reset Filters
            </button>
          )}
        </div>
      )}

      {loading ? (
        <LoadingState message="Loading student directory..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadData()} />
      ) : sortedStudents.length === 0 ? (
        <EmptyState
          title="No students match your filters"
          description="Try clearing your search query or enroll a new student."
          action={
            <button
              type="button"
              onClick={openAdd}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              Add Student
            </button>
          }
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70">
                  <th className="py-3 px-4">
                    <SortButton label="USN" active={sortKey === 'usn'} onClick={() => toggleSort('usn')} />
                  </th>
                  <th className="py-3 px-4">
                    <SortButton label="Student" active={sortKey === 'name'} onClick={() => toggleSort('name')} />
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Department · Sem</th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Account · Activation</th>
                  <th className="py-3 px-4 text-right">
                    <SortButton
                      label="Average"
                      active={sortKey === 'average_marks'}
                      onClick={() => toggleSort('average_marks')}
                      align="right"
                    />
                  </th>
                  <th className="py-3 px-4 text-xs font-semibold text-slate-600">Classification</th>
                  <th className="py-3 px-4 text-right text-xs font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {sortedStudents.map((s) => {
                  const isSuspended = s.account_status === 'SUSPENDED';
                  const isActivated = Number(s.is_activated ?? 1) === 1;
                  const mustChange = Number(s.must_change_password ?? 0) === 1;
                  const createdLabel = s.account_created_at ? s.account_created_at.slice(0, 10) : '—';
                  return (
                  <tr key={s.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {s.usn}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{s.name}</div>
                      <div className="text-xs text-slate-500">{s.email}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      <div>{s.department_code} · {s.semester_name} · Sec {s.section}</div>
                      <div className="text-[11px] text-slate-400">
                        {s.academic_year} · {s.admission_batch || '2024-2028'} · {s.regulation || 'R2022'} · {s.academic_session || '2026-27'}
                      </div>
                      {s.enrollment_status && s.enrollment_status !== 'Active' && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-700 border border-amber-200">
                          {s.enrollment_status}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <div className="font-medium">
                        <span className={isSuspended ? 'text-red-700' : 'text-slate-700'}>
                          STUDENT · {isSuspended ? 'Deactivated' : s.account_status || 'APPROVED'}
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
                    <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {s.subjects_count > 0 ? `${s.average_marks}%` : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <PerformanceIndicator label={s.performance_category} />
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void openProfile(s.id)}
                          className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                          title="View academic profile"
                          aria-label={`View profile for ${s.name}`}
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {s.user_id && (
                          <button
                            type="button"
                            onClick={() => setAccountDetailsUserId(s.user_id!)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                            title="View account details & email logs"
                            aria-label={`View account details for ${s.name}`}
                          >
                            <ShieldCheck className="w-4 h-4" />
                          </button>
                        )}
                        {s.user_id && !isActivated && !isSuspended && (
                          <button
                            type="button"
                            onClick={() => void handleResendActivation(s)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                            title="Resend activation email"
                            aria-label={`Resend activation email for ${s.name}`}
                          >
                            <Mail className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                          title="Edit student"
                          aria-label={`Edit ${s.name}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        {s.user_id && (
                          <button
                            type="button"
                            onClick={() => void handleToggleAccountStatus(s)}
                            className={`p-1.5 rounded-md transition-colors ${
                              isSuspended
                                ? 'text-blue-600 hover:bg-blue-50'
                                : 'text-amber-600 hover:bg-amber-50'
                            }`}
                            title={isSuspended ? 'Activate student account' : 'Deactivate student account'}
                            aria-label={isSuspended ? `Activate ${s.name}` : `Deactivate ${s.name}`}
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
                          onClick={() => setDeleteTarget(s)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                          title="Remove or deactivate student"
                          aria-label={`Delete ${s.name}`}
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

      {/* Add/Edit Student Modal */}
      <Modal
        open={formOpen}
        title={editing ? 'Edit Student Details' : 'Enroll New Student'}
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Student Name</label>
              <input
                type="text"
                required
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. Riya Sharma"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">USN</label>
              <input
                type="text"
                required
                value={formState.usn}
                onChange={(e) => setFormState({ ...formState, usn: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                placeholder="e.g. 1LP24CS055"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
            <input
              type="email"
              required
              value={formState.email}
              onChange={(e) => setFormState({ ...formState, email: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              placeholder="student@learnpredict.com"
            />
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Semester (1–8)</label>
              <select
                required
                value={formState.semester_id}
                onChange={(e) => {
                  const semId = e.target.value;
                  const sem = meta.semesters.find((s) => String(s.id) === semId);
                  setFormState((prev) => ({
                    ...prev,
                    semester_id: semId,
                    academic_year_id: sem?.academic_year_id ? String(sem.academic_year_id) : prev.academic_year_id,
                    admission_batch: !editing && sem ? deriveBatchForSemNum(sem.number) : prev.admission_batch,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {meta.semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.academic_year_label ? `(${s.academic_year_label})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Section</label>
              <select
                value={formState.section}
                onChange={(e) => setFormState({ ...formState, section: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="A">Section A</option>
                <option value="B">Section B</option>
                <option value="C">Section C</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Engineering Academic Year</label>
              <select
                required
                value={formState.academic_year_id}
                onChange={(e) => setFormState({ ...formState, academic_year_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {meta.academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Automatically aligned to the selected semester and syncs subject enrollments on save.
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admission Batch</label>
              <input
                type="text"
                value={formState.admission_batch}
                onChange={(e) => setFormState({ ...formState, admission_batch: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                placeholder="2024-2028"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Regulation</label>
              <select
                value={formState.regulation}
                onChange={(e) => setFormState({ ...formState, regulation: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(meta.regulations && meta.regulations.length > 0
                  ? meta.regulations
                  : [
                      { id: 1, code: 'R2022', name: 'R2022', is_default: 1 },
                      { id: 2, code: 'R2024', name: 'R2024', is_default: 0 },
                    ]
                ).map((r) => (
                  <option key={r.id} value={r.code}>
                    {r.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Academic Session</label>
              <select
                value={formState.academic_session}
                onChange={(e) => setFormState({ ...formState, academic_session: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(meta.sessions && meta.sessions.length > 0
                  ? meta.sessions
                  : [{ id: 1, code: '2026-27', name: '2026-27', is_current: 1 }]
                ).map((s) => (
                  <option key={s.id} value={s.code}>
                    {s.code}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Enrollment Status</label>
              <select
                value={formState.enrollment_status}
                onChange={(e) => setFormState({ ...formState, enrollment_status: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Active">Active</option>
                <option value="Graduated">Graduated</option>
                <option value="Detained">Detained</option>
                <option value="Dropped">Dropped</option>
              </select>
            </div>
          </div>

          {!editing && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">Account Onboarding & Password Setup</label>
              <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                <label className="flex items-start gap-2 p-2.5 rounded-lg border bg-white cursor-pointer">
                  <input
                    type="radio"
                    name="student-provision-mode"
                    checked={formState.provisioningMode === 'activation_link'}
                    onChange={() => setFormState((p) => ({ ...p, provisioningMode: 'activation_link' }))}
                    className="mt-0.5 text-blue-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-900">Send Activation Email</div>
                    <div className="text-[11px] text-slate-500">Student sets their own password via single-use link.</div>
                  </div>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-lg border bg-white cursor-pointer">
                  <input
                    type="radio"
                    name="student-provision-mode"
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
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Student'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Profile Modal */}
      <Modal
        open={profileOpen}
        title={profileData ? `${profileData.student.name} · ${profileData.student.usn}` : 'Student Profile'}
        onClose={() => setProfileOpen(false)}
        maxWidth="max-w-3xl"
      >
        {profileData && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200 text-sm">
              <div>
                <div className="text-xs text-slate-500">Department</div>
                <div className="font-semibold text-slate-900">{profileData.student.department_code}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Semester & Section</div>
                <div className="font-semibold text-slate-900">
                  {profileData.student.semester_name} · Sec {profileData.student.section}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Academic Year</div>
                <div className="font-semibold text-slate-900 font-mono">{profileData.student.academic_year}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Email</div>
                <div className="font-medium text-slate-700 truncate">{profileData.student.email}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <span className="text-slate-500">Batch:</span>{' '}
                <strong className="font-mono text-slate-900">{profileData.student.admission_batch || '2024-2028'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Regulation:</span>{' '}
                <strong className="font-mono text-slate-900">{profileData.student.regulation || 'R2022'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Session:</span>{' '}
                <strong className="font-mono text-slate-900">{profileData.student.academic_session || '2026-27'}</strong>
              </div>
              <div>
                <span className="text-slate-500">Status:</span>{' '}
                <strong className="text-slate-900">{profileData.student.enrollment_status || 'Active'}</strong>
              </div>
            </div>

            {profileData.semesterHistory && profileData.semesterHistory.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-slate-900 mb-2">Semester Progression History</h4>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold text-slate-600">Semester</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Session</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Regulation</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Overall Avg</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">SGPA</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {profileData.semesterHistory.map((sh) => (
                        <tr key={sh.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">{sh.semester_name}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{sh.academic_session}</td>
                          <td className="py-2 px-3 font-mono text-slate-600">{sh.regulation}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {sh.overall_average !== null && sh.overall_average !== undefined ? `${sh.overall_average}%` : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                            {sh.sgpa !== null && sh.sgpa !== undefined ? sh.sgpa : '—'}
                          </td>
                          <td className="py-2 px-3">
                            <PerformanceIndicator label={sh.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {profileData.enrollments && profileData.enrollments.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-slate-900 mb-2">Subject Enrollments ({profileData.enrollments.length})</h4>
                <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-semibold text-slate-600">Sem</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Subject</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Type</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Session</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {profileData.enrollments.map((enr) => (
                        <tr key={enr.id}>
                          <td className="py-2 px-3 font-mono text-slate-600">Sem {enr.semester_number}</td>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            <span className="font-mono text-blue-700">{enr.subject_code}</span> · {enr.subject_name}
                          </td>
                          <td className="py-2 px-3 text-slate-600">
                            {enr.enrollment_type} (Att #{enr.attempt_number})
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">{enr.academic_session}</td>
                          <td className="py-2 px-3 capitalize font-medium text-slate-700">{enr.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">Subject Performance Summary</h4>
              {profileData.academicRecords.length === 0 ? (
                <p className="text-xs text-slate-500">No assessment records available yet.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold text-slate-600">Subject</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">IA1</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">IA2</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Quiz</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Assign</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Test</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Average</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {profileData.academicRecords.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {r.subject_code} · {r.subject_name}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.ia1_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.ia2_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.quiz_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.assignment_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{r.topic_test_avg}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{r.overall_average}%</td>
                          <td className="py-2 px-3">
                            <PerformanceIndicator label={r.performance_category} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {profileData.topicBreakdown.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold text-slate-900 mb-2">Topic-Level Assessments</h4>
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold text-slate-600">Subject</th>
                        <th className="py-2 px-3 font-semibold text-slate-600">Topic</th>
                        <th className="py-2 px-3 text-right font-semibold text-slate-600">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {profileData.topicBreakdown.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2 px-3 font-mono text-slate-700">{t.subject_code}</td>
                          <td className="py-2 px-3 text-slate-900">{t.topic_name}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                            {t.average_score}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove or Suspend Student"
        confirmLabel="Confirm"
        description={`Proceed with removing ${deleteTarget?.name} (${deleteTarget?.usn})? If historical assessment records exist, their account will be safely suspended instead of deleting academic analytics.`}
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
