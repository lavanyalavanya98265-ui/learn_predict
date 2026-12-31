import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Lock, AlertCircle, ShieldCheck } from 'lucide-react';
import { LearnPredictLogo } from '../components/Logo';
import { PasswordStrengthChecklist, isPasswordStrong } from '../components/PasswordStrengthChecklist';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';

interface TokenValidationResponse {
  valid: boolean;
  type: 'activation' | 'password_reset';
  user: {
    name: string;
    email: string;
    role: 'admin' | 'faculty' | 'student';
  };
}

export function TokenActionPage({
  mode,
  token,
  onDone,
  onForgotPassword,
}: {
  mode: 'activate' | 'reset-password';
  token: string;
  onDone: () => void;
  onForgotPassword: () => void;
}) {
  const { showToast } = useToast();
  const isActivation = mode === 'activate';
  const tokenType = isActivation ? 'activation' : 'password_reset';

  const [validating, setValidating] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<TokenValidationResponse | null>(null);
  const [validationError, setValidationError] = useState('');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [completedMsg, setCompletedMsg] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      setValidating(true);
      setValidationError('');
      try {
        const res = await api.get<TokenValidationResponse>('/auth/validate-token', {
          params: { token, type: tokenType },
        });
        if (active) setTokenInfo(res.data);
      } catch (err) {
        if (active) setValidationError(getErrorMessage(err));
      } finally {
        if (active) setValidating(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, tokenType]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');

    if (!isPasswordStrong(password)) {
      setSubmitError('Please meet all password strength requirements below.');
      return;
    }
    if (password !== confirmPassword) {
      setSubmitError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isActivation ? '/auth/activate-account' : '/auth/reset-password';
      const res = await api.post<{ message: string }>(endpoint, {
        token,
        password,
        confirmPassword,
      });
      setCompletedMsg(res.data.message);
      showToast(res.data.message, 'success');
    } catch (err) {
      const msg = getErrorMessage(err);
      setSubmitError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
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

        <div className="relative z-10 my-10 space-y-4 max-w-md">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-300 uppercase tracking-wider">
            <ShieldCheck className="w-4 h-4" />
            <span>{isActivation ? 'Account Activation' : 'Password Recovery'}</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight leading-tight font-display">
            {isActivation ? 'Set Your LearnPredict Password' : 'Reset Your Account Password'}
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            {isActivation
              ? 'Create a strong personal password to activate your account and access your academic analytics portal.'
              : 'Choose a new strong password for your account. Once updated, all prior dashboard sessions are signed out automatically.'}
          </p>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          Single-Use Encrypted Verification Link · LearnPredict Security
        </div>
      </div>

      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-7 sm:p-9 space-y-6">
          {validating ? (
            <div className="py-12 text-center space-y-3">
              <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <div className="text-sm font-medium text-slate-600">Verifying security link...</div>
            </div>
          ) : validationError ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl bg-red-50 border border-red-200 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-bold text-red-900">
                    {isActivation ? 'Activation Link Unavailable' : 'Reset Link Unavailable'}
                  </h2>
                  <p className="text-xs text-red-700 mt-1 leading-relaxed">{validationError}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onDone}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0B1426] hover:bg-blue-700 rounded-lg transition-colors"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Return to Sign In</span>
                </button>
                {!isActivation && (
                  <button
                    type="button"
                    onClick={onForgotPassword}
                    className="px-4 py-2.5 text-sm font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
                  >
                    Request New Reset Link
                  </button>
                )}
              </div>
            </div>
          ) : completedMsg ? (
            <div className="space-y-5">
              <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-bold text-emerald-900">
                    {isActivation ? 'Account Activated' : 'Password Reset Complete'}
                  </h2>
                  <p className="text-xs text-emerald-800 mt-1 leading-relaxed">{completedMsg}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onDone}
                className="w-full py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                Proceed to Sign In
              </button>
            </div>
          ) : (
            <>
              <div>
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
                  {isActivation ? 'Set Your Password' : 'Create New Password'}
                </h2>
                {tokenInfo && (
                  <p className="text-xs text-slate-600 mt-1.5">
                    Account: <span className="font-semibold text-slate-900">{tokenInfo.user.name}</span> ·{' '}
                    <span className="font-mono">{tokenInfo.user.email}</span> ·{' '}
                    <span className="uppercase font-semibold text-blue-700">{tokenInfo.user.role}</span>
                  </p>
                )}
              </div>

              {submitError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {submitError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label htmlFor="token-new-pwd" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    {isActivation ? 'Create Password' : 'New Password'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="token-new-pwd"
                      type={showPwd ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="Enter a strong password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPwd((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showPwd ? 'Hide password' : 'Show password'}
                    >
                      {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="token-confirm-pwd" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="token-confirm-pwd"
                      type={showPwd ? 'text' : 'password'}
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      placeholder="Re-enter your password"
                    />
                  </div>
                </div>

                <PasswordStrengthChecklist password={password} confirmPassword={confirmPassword} />

                <div className="flex items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={onDone}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2.5 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    {submitting
                      ? 'Saving...'
                      : isActivation
                        ? 'Activate Account'
                        : 'Reset Password'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
