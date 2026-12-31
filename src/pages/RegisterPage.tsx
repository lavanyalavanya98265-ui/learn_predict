import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import { LearnPredictLogo } from '../components/Logo';
import { api, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { FACULTY_DESIGNATION_OPTIONS, resolveDesignationValue } from '../constants/designations';

interface RegistrationOptions {
  mode: 'demo' | 'college';
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{
    id: number;
    number: number;
    name: string;
    academic_year_id?: number | null;
    academic_year_label?: string | null;
    academic_session?: string | null;
    year_number?: number | null;
  }>;
  academicYears: Array<{ id: number; label: string; is_current: number; year_number?: number | null }>;
  regulations?: Array<{ id: number; code: string; name: string; effective_from_batch?: string; is_default: number }>;
  sessions?: Array<{ id: number; code: string; name: string; is_current: number; status: string }>;
  admissionBatches?: string[];
}

export function RegisterPage({ onBackToLogin }: { onBackToLogin: () => void }) {
  const { dataMode } = useAuth();
  const { showToast } = useToast();

  const [roleTab, setRoleTab] = useState<'student' | 'faculty'>('student');
  const [options, setOptions] = useState<RegistrationOptions>({
    mode: dataMode,
    departments: [],
    semesters: [],
    academicYears: [],
    regulations: [],
    sessions: [],
    admissionBatches: [],
  });
  const [loadingOpts, setLoadingOpts] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [studentForm, setStudentForm] = useState({
    fullName: '',
    usn: '',
    email: '',
    departmentId: '',
    semesterId: '',
    section: 'A',
    academicYearId: '',
    admissionBatch: '',
    regulation: '',
    academicSession: '',
    password: '',
    confirmPassword: '',
  });

  const [facultyForm, setFacultyForm] = useState({
    fullName: '',
    facultyId: '',
    email: '',
    departmentId: '',
    designation: 'Assistant Professor',
    customDesignation: '',
    password: '',
    confirmPassword: '',
  });

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingOpts(true);
      try {
        const res = await api.get<RegistrationOptions>('/auth/registration-options');
        if (!active) return;
        setOptions(res.data);
        const firstDept = res.data.departments[0] ? String(res.data.departments[0].id) : '';
        const firstSemObj = res.data.semesters[0];
        const firstSem = firstSemObj ? String(firstSemObj.id) : '';
        const curYear =
          res.data.academicYears.find((y) => y.is_current) || res.data.academicYears[0];
        const firstYear = firstSemObj?.academic_year_id
          ? String(firstSemObj.academic_year_id)
          : curYear
            ? String(curYear.id)
            : '';
        const defaultReg =
          res.data.regulations?.find((r) => r.is_default)?.code ||
          res.data.regulations?.[0]?.code ||
          'R2022';
        const defaultSession =
          res.data.sessions?.find((s) => s.is_current)?.code ||
          res.data.sessions?.[0]?.code ||
          firstSemObj?.academic_session ||
          '2026-27';
        const deriveBatchForSem = (semNum?: number) => {
          const offset = Math.max(0, Math.ceil((semNum || 1) / 2) - 1);
          const start = 2026 - offset;
          return `${start}-${start + 4}`;
        };
        const defaultBatch = firstSemObj?.number
          ? deriveBatchForSem(firstSemObj.number)
          : res.data.admissionBatches?.[0] || '2026-2030';

        setStudentForm((prev) => ({
          ...prev,
          departmentId: prev.departmentId || firstDept,
          semesterId: prev.semesterId || firstSem,
          academicYearId: prev.academicYearId || firstYear,
          admissionBatch: prev.admissionBatch || defaultBatch,
          regulation: prev.regulation || defaultReg,
          academicSession: prev.academicSession || defaultSession,
        }));
        setFacultyForm((prev) => ({
          ...prev,
          departmentId: prev.departmentId || firstDept,
        }));
      } catch (err) {
        if (active) setError(getErrorMessage(err));
      } finally {
        if (active) setLoadingOpts(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const switchTab = (next: 'student' | 'faculty') => {
    setRoleTab(next);
    setError('');
    setSuccessMsg('');
  };

  const handleStudentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (studentForm.password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (studentForm.password !== studentForm.confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/auth/register/student', {
        ...studentForm,
        departmentId: Number(studentForm.departmentId),
        semesterId: Number(studentForm.semesterId),
        academicYearId: Number(studentForm.academicYearId),
      });
      setSuccessMsg(res.data.message);
      showToast('Student registration submitted for admin approval.', 'success');
      setStudentForm((prev) => ({
        ...prev,
        fullName: '',
        usn: '',
        email: '',
        password: '',
        confirmPassword: '',
      }));
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleFacultySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const resolvedDesignation = resolveDesignationValue(
      facultyForm.designation,
      facultyForm.customDesignation
    );
    if (!resolvedDesignation) {
      setError('Please select or enter a faculty designation.');
      return;
    }

    if (facultyForm.password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (facultyForm.password !== facultyForm.confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/auth/register/faculty', {
        fullName: facultyForm.fullName,
        facultyId: facultyForm.facultyId,
        email: facultyForm.email,
        departmentId: Number(facultyForm.departmentId),
        designation: resolvedDesignation,
        password: facultyForm.password,
        confirmPassword: facultyForm.confirmPassword,
      });
      setSuccessMsg(res.data.message);
      showToast('Faculty registration submitted for admin approval.', 'success');
      setFacultyForm((prev) => ({
        ...prev,
        fullName: '',
        facultyId: '',
        email: '',
        designation: 'Assistant Professor',
        customDesignation: '',
        password: '',
        confirmPassword: '',
      }));
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const missingAcademicSetup = !loadingOpts && options.departments.length === 0;

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      {/* Left Institutional Navy Panel */}
      <div className="lg:col-span-5 bg-[#0B1426] text-white p-8 sm:p-12 flex flex-col justify-between relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 25%, #2563EB 0%, transparent 45%), radial-gradient(circle at 85% 80%, #7C3AED 0%, transparent 45%)',
          }}
        />
        <div className="relative z-10 flex items-center gap-3.5">
          <LearnPredictLogo size={40} variant="dark" />
          <div>
            <div className="text-xl font-bold tracking-tight font-display">LearnPredict</div>
            <div className="text-xs text-sky-300/90">Smart Learning Analytics System</div>
          </div>
        </div>

        <div className="relative z-10 my-10 space-y-5">
          <h1 className="text-3xl font-bold tracking-tight leading-tight font-display">
            Institutional Account Registration
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Students and faculty can request portal access here. All registrations remain in{' '}
            <span className="font-semibold text-amber-300">PENDING</span> status until verified and approved by an
            authorized administrator.
          </p>
          <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2 text-xs text-slate-300">
            <div className="font-semibold text-white">Governance &amp; Role Security</div>
            <ul className="space-y-1 list-disc list-inside text-slate-300/90">
              <li>Student accounts link automatically to matching academic USN records when available.</li>
              <li>Faculty accounts receive subject assignments from the Admin Portal after approval.</li>
              <li>Admin accounts cannot be self-registered publicly.</li>
            </ul>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          Active Database: {options.mode === 'college' ? 'College Mode' : 'Demo Mode'}
        </div>
      </div>

      {/* Right Registration Form Panel */}
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-7 sm:p-9 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
                Create Portal Account
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Choose your account type and submit details for admin verification.
              </p>
            </div>
            <button
              type="button"
              onClick={onBackToLogin}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Login
            </button>
          </div>

          {/* Student vs Faculty Selector */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => switchTab('student')}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-md text-xs font-semibold transition-colors ${
                roleTab === 'student'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GraduationCap className="w-4 h-4 text-blue-600" />
              Register as Student
            </button>
            <button
              type="button"
              onClick={() => switchTab('faculty')}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-md text-xs font-semibold transition-colors ${
                roleTab === 'faculty'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-4 h-4 text-violet-600" />
              Register as Faculty
            </button>
          </div>

          {missingAcademicSetup && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                No departments or semesters exist in the active College Database yet. An administrator must import or
                create departments first before registrations can be submitted.
              </span>
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-2">
              <div className="flex items-start gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
              <div className="pl-6">
                <button
                  type="button"
                  onClick={onBackToLogin}
                  className="text-emerald-800 font-semibold underline hover:text-emerald-950"
                >
                  Return to Sign In Page
                </button>
              </div>
            </div>
          )}

          {roleTab === 'student' ? (
            <form onSubmit={handleStudentSubmit} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={studentForm.fullName}
                    onChange={(e) => setStudentForm({ ...studentForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="e.g. Ananya Kulkarni"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">USN / Student ID</label>
                  <input
                    type="text"
                    required
                    value={studentForm.usn}
                    onChange={(e) => setStudentForm({ ...studentForm, usn: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="e.g. 1LP24CS101"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={studentForm.email}
                  onChange={(e) => setStudentForm({ ...studentForm, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  placeholder="student@college.edu"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                  <select
                    required
                    value={studentForm.departmentId}
                    onChange={(e) => setStudentForm({ ...studentForm, departmentId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Department</option>
                    {options.departments.map((d) => (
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
                    value={studentForm.semesterId}
                    onChange={(e) => {
                      const semId = e.target.value;
                      const sem = options.semesters.find((s) => String(s.id) === semId);
                      const semNum = sem?.number ?? 1;
                      const offset = Math.max(0, Math.ceil(semNum / 2) - 1);
                      const start = 2026 - offset;
                      const derivedBatch = `${start}-${start + 4}`;
                      setStudentForm((prev) => ({
                        ...prev,
                        semesterId: semId,
                        academicYearId: sem?.academic_year_id ? String(sem.academic_year_id) : prev.academicYearId,
                        admissionBatch: sem ? derivedBatch : prev.admissionBatch,
                      }));
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Semester</option>
                    {options.semesters.map((s) => (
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
                    required
                    value={studentForm.section}
                    onChange={(e) => setStudentForm({ ...studentForm, section: e.target.value })}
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
                    value={studentForm.academicYearId}
                    onChange={(e) => setStudentForm({ ...studentForm, academicYearId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Academic Year</option>
                    {options.academicYears.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.label}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Automatically paired with your chosen engineering semester.
                  </p>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Admission Batch</label>
                  <select
                    value={studentForm.admissionBatch}
                    onChange={(e) => setStudentForm({ ...studentForm, admissionBatch: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(options.admissionBatches && options.admissionBatches.length > 0
                      ? options.admissionBatches
                      : ['2022-2026', '2023-2027', '2024-2028', '2025-2029', '2026-2030']
                    ).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Regulation</label>
                  <select
                    value={studentForm.regulation}
                    onChange={(e) => setStudentForm({ ...studentForm, regulation: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(options.regulations && options.regulations.length > 0
                      ? options.regulations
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
                    value={studentForm.academicSession}
                    onChange={(e) => setStudentForm({ ...studentForm, academicSession: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {(options.sessions && options.sessions.length > 0
                      ? options.sessions
                      : [{ id: 1, code: '2026-27', name: '2026-27', is_current: 1, status: 'Active' }]
                    ).map((s) => (
                      <option key={s.id} value={s.code}>
                        {s.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={studentForm.password}
                      onChange={(e) => setStudentForm({ ...studentForm, password: e.target.value })}
                      className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="Min 6 characters"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={studentForm.confirmPassword}
                    onChange={(e) => setStudentForm({ ...studentForm, confirmPassword: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="Re-enter password"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || missingAcademicSetup}
                className="w-full py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                {submitting ? 'Submitting Student Registration...' : 'Submit Student Registration'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleFacultySubmit} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={facultyForm.fullName}
                    onChange={(e) => setFacultyForm({ ...facultyForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="e.g. Prof. Ravi Shankar"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Faculty ID</label>
                  <input
                    type="text"
                    required
                    value={facultyForm.facultyId}
                    onChange={(e) => setFacultyForm({ ...facultyForm, facultyId: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="e.g. FAC201"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={facultyForm.email}
                  onChange={(e) => setFacultyForm({ ...facultyForm, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  placeholder="faculty@college.edu"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                  <select
                    required
                    value={facultyForm.departmentId}
                    onChange={(e) => setFacultyForm({ ...facultyForm, departmentId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select Department</option>
                    {options.departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} · {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Designation / Profession</label>
                  <select
                    required
                    value={facultyForm.designation}
                    onChange={(e) =>
                      setFacultyForm({
                        ...facultyForm,
                        designation: e.target.value,
                        customDesignation: e.target.value === 'Other' ? facultyForm.customDesignation : '',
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
                  {facultyForm.designation === 'Other' && (
                    <input
                      type="text"
                      required
                      value={facultyForm.customDesignation}
                      onChange={(e) => setFacultyForm({ ...facultyForm, customDesignation: e.target.value })}
                      className="mt-2 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="Enter custom designation (e.g. Professor of Practice)"
                    />
                  )}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={facultyForm.password}
                      onChange={(e) => setFacultyForm({ ...facultyForm, password: e.target.value })}
                      className="w-full px-3 pr-9 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="Min 6 characters"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={facultyForm.confirmPassword}
                    onChange={(e) => setFacultyForm({ ...facultyForm, confirmPassword: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    placeholder="Re-enter password"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting || missingAcademicSetup}
                className="w-full py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                {submitting ? 'Submitting Faculty Registration...' : 'Submit Faculty Registration'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
