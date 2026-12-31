import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, LogOut, ShieldCheck, UserCheck } from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useAuth, type AuthUser } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { LearnPredictLogo } from '../components/Logo';
import { PasswordStrengthChecklist, isPasswordStrong } from '../components/PasswordStrengthChecklist';

export function AccountSettings({ forcedChangeMode = false }: { forcedChangeMode?: boolean }) {
  const { user, updateSession, logout } = useAuth();
  const { showToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!user) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!isPasswordStrong(newPassword)) {
      setError('New password must satisfy all complexity requirements.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New Password and Confirm New Password do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setError('New password must be different from your current password.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.post<{ token: string; user: AuthUser; message: string }>('/auth/change-password', {
        currentPassword,
        newPassword,
        confirmPassword,
      });
      updateSession(res.data.token, res.data.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccessMsg(res.data.message);
      showToast('Password updated successfully.', 'success');
    } catch (err) {
      const msg = getErrorMessage(err);
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const passwordForm = (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {successMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div>
        <label htmlFor="settings-curr-pwd" className="block text-xs font-semibold text-slate-700 mb-1.5">
          {forcedChangeMode ? 'Temporary Password' : 'Current Password'}
        </label>
        <div className="relative">
          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            id="settings-curr-pwd"
            type={showPasswords ? 'text' : 'password'}
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder={forcedChangeMode ? 'Enter temporary password' : 'Enter current password'}
            className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="button"
            onClick={() => setShowPasswords((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
            aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
          >
            {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="settings-new-pwd" className="block text-xs font-semibold text-slate-700 mb-1.5">
            New Password
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="settings-new-pwd"
              type={showPasswords ? 'text' : 'password'}
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Create strong password"
              className="w-full pl-10 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        <div>
          <label htmlFor="settings-confirm-pwd" className="block text-xs font-semibold text-slate-700 mb-1.5">
            Confirm New Password
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="settings-confirm-pwd"
              type={showPasswords ? 'text' : 'password'}
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className="w-full pl-10 pr-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>
      </div>

      <PasswordStrengthChecklist password={newPassword} confirmPassword={confirmPassword} />

      <div className="flex items-center justify-end gap-3 pt-1">
        {forcedChangeMode && (
          <button
            type="button"
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
        >
          {saving ? 'Updating...' : forcedChangeMode ? 'Save Password & Enter Portal' : 'Update Password'}
        </button>
      </div>
    </form>
  );

  if (forcedChangeMode) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-7 sm:p-9 space-y-6 shadow-sm">
          <div className="flex items-center gap-3 pb-4 border-b border-slate-200">
            <LearnPredictLogo size={36} />
            <div>
              <h1 className="text-xl font-bold text-slate-900 font-display">Set Your Permanent Password</h1>
              <p className="text-xs text-slate-500">
                {user.name} · <span className="font-mono">{user.email}</span> ·{' '}
                <span className="uppercase font-semibold">{user.role}</span>
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
            You signed in using a one-time temporary password. You must set a new permanent password before accessing your LearnPredict dashboard.
          </div>

          {passwordForm}
        </div>
      </div>
    );
  }

  const profile = user.profile as Record<string, unknown> | null | undefined;
  const identifier = profile ? String(profile.usn || profile.employee_id || '') : '';
  const deptName = profile ? String(profile.department_name || profile.department_code || '') : '';

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100">
          <UserCheck className="w-4 h-4 text-blue-600" />
          <h2 className="text-sm font-bold text-slate-900">Account Overview</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <div>
            <div className="text-xs text-slate-500">Full Name</div>
            <div className="font-semibold text-slate-900">{user.name}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Institutional Email</div>
            <div className="font-mono text-xs text-slate-800 mt-0.5">{user.email}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Portal Role</div>
            <div className="font-semibold text-blue-700 uppercase text-xs mt-0.5">{user.role}</div>
          </div>
          {identifier && (
            <div>
              <div className="text-xs text-slate-500">{user.role === 'student' ? 'USN' : 'Employee ID'}</div>
              <div className="font-mono font-semibold text-slate-900">{identifier}</div>
            </div>
          )}
          {deptName && (
            <div>
              <div className="text-xs text-slate-500">Department</div>
              <div className="font-medium text-slate-800">{deptName}</div>
            </div>
          )}
          {user.role === 'faculty' && Boolean(profile?.designation) && (
            <div>
              <div className="text-xs text-slate-500">Designation</div>
              <div className="font-medium text-slate-800">{String(profile?.designation)}</div>
            </div>
          )}
          <div>
            <div className="text-xs text-slate-500">Account Status</div>
            <div className="text-xs font-semibold text-emerald-700 mt-0.5">
              Active · {user.is_activated === false ? 'Pending Activation' : 'Verified'}
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Change Password</h2>
              <p className="text-xs text-slate-500">
                Updating your password secures your account and invalidates older sessions on other devices.
              </p>
            </div>
          </div>
        </div>

        {passwordForm}
      </div>
    </div>
  );
}
