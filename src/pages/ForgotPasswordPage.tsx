import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Mail, Send, AlertCircle } from 'lucide-react';
import { LearnPredictLogo } from '../components/Logo';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';

export function ForgotPasswordPage({ onBackToLogin }: { onBackToLogin: () => void }) {
  const { showToast } = useToast();
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSentMessage('');
    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/auth/forgot-password', { email });
      setSentMessage(res.data.message);
      showToast('Password reset instructions processed.', 'success');
    } catch (err) {
      const status = (err as { response?: { data?: { status?: string } } })?.response?.data?.status;
      const msg =
        status === 'NOT_CONFIGURED'
          ? 'Outgoing email is not configured yet. Please ask an administrator to configure SMTP in Admin Portal → Email & SMTP Settings.'
          : getErrorMessage(err);
      setError(msg);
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
          <h1 className="text-3xl font-bold tracking-tight leading-tight font-display">
            Recover Access Safely
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Enter the email address registered with your Admin, Faculty, or Student account. We will send a single-use, time-limited password reset link.
          </p>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          Time-Limited Single-Use Tokens · LearnPredict Security
        </div>
      </div>

      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-7 sm:p-9 space-y-6">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
              Forgot Password
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Works for Admin, Faculty, and Student accounts.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs font-medium text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {sentMessage ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="text-xs text-emerald-900 leading-relaxed">{sentMessage}</div>
              </div>
              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Sign In</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="forgot-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Registered Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@learnpredict.com"
                    className="w-full pl-10 pr-4 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Send className="w-4 h-4" />
                <span>{submitting ? 'Sending...' : 'Send Reset Link'}</span>
              </button>

              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Sign In</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
