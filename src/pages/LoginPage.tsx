import React, { useState } from 'react';
import axios from 'axios';
import { Eye, EyeOff, Lock, Mail, ArrowRight, UserPlus, Send } from 'lucide-react';
import { LearnPredictLogo } from '../components/Logo';
import { useAuth, type UserRole } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api, getErrorMessage } from '../services/api';

const DEMO_ACCOUNTS: Record<UserRole, { label: string; email: string; password: string; note: string }> = {
  admin: {
    label: 'Admin',
    email: 'admin@learnpredict.com',
    password: 'Admin@123',
    note: 'System-wide governance, departments, faculty, students & analytics',
  },
  faculty: {
    label: 'Faculty',
    email: 'faculty@learnpredict.com',
    password: 'Faculty@123',
    note: 'Upload marks, identify at-risk students & evaluate CO attainment',
  },
  student: {
    label: 'Student',
    email: 'student@learnpredict.com',
    password: 'Student@123',
    note: 'Track assessment averages, weak topics & learning resources',
  },
};

export function LoginPage({
  onCreateAccount,
  onForgotPassword,
}: {
  onCreateAccount?: () => void;
  onForgotPassword?: () => void;
}) {
  const { login, dataMode } = useAuth();
  const { showToast } = useToast();

  const [role, setRole] = useState<UserRole>('admin');
  const [email, setEmail] = useState(DEMO_ACCOUNTS.admin.email);
  const [password, setPassword] = useState(DEMO_ACCOUNTS.admin.password);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [canResendActivation, setCanResendActivation] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState('');

  const selectRole = (nextRole: UserRole) => {
    setRole(nextRole);
    if (dataMode === 'demo' || nextRole === 'admin') {
      setEmail(DEMO_ACCOUNTS[nextRole].email);
      setPassword(DEMO_ACCOUNTS[nextRole].password);
    } else {
      setEmail('');
      setPassword('');
    }
    setError('');
    setCanResendActivation(false);
    setResendMessage('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setCanResendActivation(false);
    setResendMessage('');
    setLoading(true);
    try {
      const user = await login(email, password, role);
      showToast(`Signed in as ${user.name}`, 'success');
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg);
      if (axios.isAxiosError(err)) {
        const payload = err.response?.data as { canResendActivation?: boolean; code?: string } | undefined;
        if (payload?.canResendActivation || payload?.code === 'ACCOUNT_NOT_ACTIVATED') {
          setCanResendActivation(true);
        }
      }
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleResendActivation = async () => {
    if (!email.trim()) return;
    setResending(true);
    setResendMessage('');
    try {
      const res = await api.post<{ message: string }>('/auth/resend-activation', { email: email.trim() });
      setResendMessage(res.data.message);
      showToast('Activation email request processed.', 'success');
    } catch (err) {
      const msg = getErrorMessage(err);
      setResendMessage(msg);
      showToast(msg, 'error');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      {/* Left Institutional Navy Showcase */}
      <div className="lg:col-span-6 bg-[#0B1426] text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 25%, #2563EB 0%, transparent 45%), radial-gradient(circle at 85% 80%, #7C3AED 0%, transparent 45%)',
          }}
        />
        <div className="relative z-10 flex items-center gap-3.5">
          <LearnPredictLogo size={42} variant="dark" />
          <div>
            <div className="text-xl font-bold tracking-tight font-display">LearnPredict</div>
            <div className="text-xs text-sky-300/90">Smart Learning Analytics System</div>
          </div>
        </div>

        <div className="relative z-10 my-12 max-w-lg space-y-6">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight text-balance font-display">
            Student Classification and Outcome Attainment Analytics
          </h1>
          <p className="text-slate-300 text-base leading-relaxed">
            Unify internal assessment scores, topic-level mastery tracking, Course Outcome attainment,
            and personalized remedial guidance across departments.
          </p>

          <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-800">
            <div>
              <div className="text-2xl font-bold text-sky-300 tabular-nums font-display">54+</div>
              <div className="text-xs text-slate-400 mt-0.5">Student Profiles</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-blue-300 tabular-nums font-display">4 Depts</div>
              <div className="text-xs text-slate-400 mt-0.5">Multi-Semester</div>
            </div>
            <div>
              <div className="text-2xl font-bold text-violet-300 tabular-nums font-display">CO 1–3</div>
              <div className="text-xs text-slate-400 mt-0.5">OBE Attainment</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          Academic Analytics Platform · Role-Based Access Control
        </div>
      </div>

      {/* Right Sign-In Panel */}
      <div className="lg:col-span-6 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-7 sm:p-9 space-y-6">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
              Sign in to your portal
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Select your institutional role and enter your credentials.
            </p>
          </div>

          {/* Role Switcher */}
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 rounded-lg">
            {(['admin', 'faculty', 'student'] as UserRole[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => selectRole(r)}
                className={`py-2 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  role === r
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {DEMO_ACCOUNTS[r].label}
              </button>
            ))}
          </div>

          <p className="text-xs text-slate-500 -mt-2">{DEMO_ACCOUNTS[role].note}</p>

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 space-y-2.5">
              <div>{error}</div>
              {canResendActivation && (
                <div className="pt-1 border-t border-red-200/70 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-red-800">Need a fresh activation link?</span>
                  <button
                    type="button"
                    disabled={resending}
                    onClick={() => void handleResendActivation()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-md disabled:opacity-60"
                  >
                    <Send className="w-3 h-3" />
                    <span>{resending ? 'Sending...' : 'Resend Activation Email'}</span>
                  </button>
                </div>
              )}
              {resendMessage && (
                <div className="text-[11px] text-slate-700 bg-white/80 border border-slate-200 rounded p-2">
                  {resendMessage}
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                Institutional Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="name@learnpredict.com"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700">
                  Password
                </label>
                {onForgotPassword && (
                  <button
                    type="button"
                    onClick={onForgotPassword}
                    className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                  >
                    Forgot Password?
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  placeholder="Enter password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              <span>{loading ? 'Signing in...' : `Continue as ${DEMO_ACCOUNTS[role].label}`}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {onCreateAccount && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-600">New student or faculty member?</div>
              <button
                type="button"
                onClick={onCreateAccount}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Create Account
              </button>
            </div>
          )}

          {/* Mode & Credentials Reference */}
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-500">
                {dataMode === 'college' ? 'College Mode Active' : 'Demo Credentials'}
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  dataMode === 'college'
                    ? 'bg-purple-50 text-purple-700 border border-purple-200'
                    : 'bg-sky-50 text-sky-700 border border-sky-200'
                }`}
              >
                {dataMode === 'college' ? 'College Database' : 'Demo Database'}
              </span>
            </div>

            {dataMode === 'college' ? (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1">
                <p>
                  <span className="font-semibold text-slate-800">Admin:</span>{' '}
                  <span className="font-mono">admin@learnpredict.com</span>
                </p>
                <p>
                  Admin-created faculty and student accounts activate using their email link or one-time temporary password.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-1.5 text-xs">
                {(['admin', 'faculty', 'student'] as UserRole[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => selectRole(r)}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-colors ${
                      role === r
                        ? 'border-blue-200 bg-blue-50/70 text-slate-900'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                    }`}
                  >
                    <span className="font-semibold">{DEMO_ACCOUNTS[r].label}</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {DEMO_ACCOUNTS[r].email} · {DEMO_ACCOUNTS[r].password}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
