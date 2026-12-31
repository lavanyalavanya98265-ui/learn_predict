import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Mail,
  RefreshCw,
  Save,
  Send,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ConfirmDialog, ErrorBanner, LoadingState, StatCard } from '../../components/UI';

interface EmailSettingsDto {
  configured: boolean;
  configIssue?: string;
  source: 'database' | 'environment' | 'none';
  providerPreset: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasPassword: boolean;
  smtpFromEmail: string;
  smtpFromName: string;
  smtpFrom: string;
  appBaseUrl: string;
  tempPasswordExpiryHours: number;
  updatedBy: string;
  updatedAt: string | null;
}

interface EmailLogRow {
  id: number;
  recipient_user_id: number | null;
  recipient_email: string;
  email_type: string;
  subject: string;
  status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
  error_message: string;
  created_at: string;
}

interface EmailSettingsPayload {
  settings: EmailSettingsDto;
  envStatus?: Record<string, boolean>;
  logs: EmailLogRow[];
  summary: {
    sentCount: number;
    failedCount: number;
    unconfiguredCount: number;
    pendingAccountsCount: number;
  };
}

const PROVIDER_PRESETS: Array<{
  id: string;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  hint: string;
}> = [
  {
    id: 'gmail',
    label: 'Gmail (Recommended)',
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    hint: 'Enter your Gmail address as SMTP Username and a 16-character Google App Password (Google Account → Security → 2-Step Verification → App passwords). Regular Gmail passwords are rejected by Google.',
  },
  {
    id: 'outlook',
    label: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    secure: false,
    hint: 'Use your institutional Microsoft 365 email and password/app password with SMTP AUTH enabled.',
  },
  {
    id: 'brevo',
    label: 'Brevo (SMTP Relay)',
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    hint: 'Use your Brevo SMTP login email and generated SMTP key as the password.',
  },
  {
    id: 'resend',
    label: 'Resend SMTP',
    host: 'smtp.resend.com',
    port: 465,
    secure: true,
    hint: 'Set Username to "resend" and Password to your Resend API key. Sender domain must be verified in Resend.',
  },
  {
    id: 'custom',
    label: 'Custom SMTP Server',
    host: '',
    port: 587,
    secure: false,
    hint: 'Enter your university or custom mail relay host, port, and credentials.',
  },
];

export function AdminEmailSettings() {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<EmailSettingsPayload | null>(null);

  const [providerPreset, setProviderPreset] = useState('gmail');
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [smtpFromEmail, setSmtpFromEmail] = useState('');
  const [smtpFromName, setSmtpFromName] = useState('LearnPredict');
  const [appBaseUrl, setAppBaseUrl] = useState('');
  const [tempPasswordExpiryHours, setTempPasswordExpiryHours] = useState(24);

  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [testing, setTesting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [testRecipientEmail, setTestRecipientEmail] = useState(user?.email || '');
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<EmailSettingsPayload>('/admin/email-settings');
      setData(res.data);
      const s = res.data.settings;
      if (s.smtpHost) {
        setProviderPreset(s.providerPreset || 'gmail');
        setSmtpHost(s.smtpHost || 'smtp.gmail.com');
        setSmtpPort(s.smtpPort || 587);
        setSmtpSecure(Boolean(s.smtpSecure));
        setSmtpUser(s.smtpUser || '');
        setSmtpFromEmail(s.smtpFromEmail || s.smtpUser || '');
        setSmtpFromName(s.smtpFromName || 'LearnPredict');
      }
      setAppBaseUrl(s.appBaseUrl || (typeof window !== 'undefined' ? window.location.origin : ''));
      setTempPasswordExpiryHours(s.tempPasswordExpiryHours || 24);
      setSmtpPass('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const applyPreset = (presetId: string) => {
    setProviderPreset(presetId);
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (preset.host) {
      setSmtpHost(preset.host);
    }
    setSmtpPort(preset.port);
    setSmtpSecure(preset.secure);
    if (presetId === 'resend') {
      setSmtpUser('resend');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setTestResult(null);
    try {
      const res = await api.put<{ message: string; settings: EmailSettingsDto }>('/admin/email-settings', {
        providerPreset,
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser,
        smtpPass: smtpPass || undefined,
        smtpFromEmail: smtpFromEmail || smtpUser,
        smtpFromName: smtpFromName || 'LearnPredict',
        appBaseUrl,
        tempPasswordExpiryHours: Number(tempPasswordExpiryHours),
      });
      showToast(res.data.message, 'success');
      setSmtpPass('');
      await loadSettings();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyConnection = async () => {
    setVerifying(true);
    setTestResult(null);
    try {
      const res = await api.post<{ ok: boolean; message: string }>('/admin/email-settings/verify', {
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser,
        smtpPass: smtpPass || undefined,
        smtpFromEmail: smtpFromEmail || smtpUser,
        smtpFromName: smtpFromName || 'LearnPredict',
      });
      setTestResult({ ok: true, message: res.data.message });
      showToast(res.data.message, 'success');
    } catch (err) {
      const msg = getErrorMessage(err);
      setTestResult({ ok: false, message: msg });
      showToast(msg, 'error');
    } finally {
      setVerifying(false);
    }
  };

  const handleTestSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.post<{ ok: boolean; message: string }>('/admin/email-settings/test', {
        testRecipientEmail,
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser,
        smtpPass: smtpPass || undefined,
        smtpFromEmail: smtpFromEmail || smtpUser,
        smtpFromName: smtpFromName || 'LearnPredict',
      });
      setTestResult({ ok: true, message: res.data.message });
      showToast(res.data.message, 'success');
      await loadSettings();
    } catch (err) {
      const msg = getErrorMessage(err);
      setTestResult({ ok: false, message: msg });
      showToast(msg, 'error');
      await loadSettings();
    } finally {
      setTesting(false);
    }
  };

  const handleRetryPending = async () => {
    setRetrying(true);
    try {
      const res = await api.post<{ ok: boolean; message: string }>('/admin/email-settings/retry-pending');
      showToast(res.data.message, res.data.ok ? 'success' : 'info');
      await loadSettings();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setRetrying(false);
    }
  };

  const handleClear = async () => {
    try {
      const res = await api.delete<{ message: string }>('/admin/email-settings');
      showToast(res.data.message, 'info');
      setClearConfirmOpen(false);
      setSmtpPass('');
      await loadSettings();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  if (loading) return <LoadingState message="Loading email & SMTP settings..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load settings.'} onRetry={() => void loadSettings()} />;

  const activePreset = PROVIDER_PRESETS.find((p) => p.id === providerPreset) || PROVIDER_PRESETS[0];
  const { settings, summary, logs, envStatus } = data;

  return (
    <div className="space-y-6">
      {/* Status Banner */}
      <div
        className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          settings.configured
            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
            : 'bg-amber-50 border-amber-200 text-amber-950'
        }`}
      >
        <div className="flex items-start gap-3">
          {settings.configured ? (
            <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div>
            <div className="text-sm font-bold">
              {settings.configured
                ? `Email Delivery Ready (${settings.source === 'database' ? 'Saved Admin SMTP Configuration' : 'Environment Variables'})`
                : 'Mail Delivery Not Configured (SMTP Missing)'}
            </div>
            <p className="text-xs mt-0.5 opacity-90">
              {settings.configured
                ? `Active relay: ${settings.smtpHost}:${settings.smtpPort} · Sender: ${settings.smtpFrom}`
                : settings.configIssue ||
                  'Configure Gmail (Recommended), Outlook, Brevo, Resend, or Custom SMTP below — or set SMTP_HOST, SMTP_PORT, SMTP_USERNAME, SMTP_PASSWORD, SMTP_FROM_EMAIL, and SMTP_FROM_NAME in server environment variables.'}
            </p>
          </div>
        </div>

        {summary.pendingAccountsCount > 0 && settings.configured && (
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetryPending()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
            <span>
              {retrying
                ? 'Sending...'
                : `Send Activation to ${summary.pendingAccountsCount} Pending Account${summary.pendingAccountsCount === 1 ? '' : 's'}`}
            </span>
          </button>
        )}
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="SMTP Status"
          value={settings.configured ? 'Configured' : 'Missing'}
          subtext={settings.configured ? settings.smtpHost : 'Save SMTP credentials below'}
          accent={settings.configured ? 'emerald' : 'amber'}
        />
        <StatCard
          label="Emails Sent"
          value={summary.sentCount}
          subtext="Delivered via SMTP"
          accent="blue"
        />
        <StatCard
          label="Failed / Unsent"
          value={summary.failedCount + summary.unconfiguredCount}
          subtext={`${summary.failedCount} failed · ${summary.unconfiguredCount} unconfigured`}
          accent={summary.failedCount > 0 ? 'red' : 'amber'}
        />
        <StatCard
          label="Pending Activation"
          value={summary.pendingAccountsCount}
          subtext="Approved users awaiting password setup"
          accent="blue"
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Configuration Form */}
        <form
          onSubmit={handleSave}
          className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Server className="w-4 h-4 text-blue-600" />
                <span>SMTP Provider Configuration</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Credentials are encrypted on the server and power activation links, temporary passwords, and password resets.
              </p>
            </div>
            {settings.source === 'database' && (
              <button
                type="button"
                onClick={() => setClearConfirmOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-lg border border-red-200 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {/* Provider Presets */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Provider Quick Preset</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors ${
                    providerPreset === p.id
                      ? 'bg-blue-50 border-blue-600 text-blue-800'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-start gap-2 text-xs text-slate-600">
              <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <span>{activePreset.hint}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
            <div className="sm:col-span-6">
              <label className="block text-xs font-semibold text-slate-700 mb-1">SMTP Host (SMTP_HOST) *</label>
              <input
                type="text"
                required
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Port (SMTP_PORT) *</label>
              <input
                type="number"
                required
                min={1}
                max={65535}
                value={smtpPort}
                onChange={(e) => {
                  const nextPort = Number(e.target.value);
                  setSmtpPort(nextPort);
                  if (nextPort === 465) setSmtpSecure(true);
                  else if (nextPort === 587) setSmtpSecure(false);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Encryption</label>
              <select
                value={smtpSecure ? 'ssl' : 'starttls'}
                onChange={(e) => setSmtpSecure(e.target.value === 'ssl')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="starttls">STARTTLS (587)</option>
                <option value="ssl">SSL / TLS (465)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">SMTP Username (SMTP_USERNAME) *</label>
              <input
                type="text"
                value={smtpUser}
                onChange={(e) => {
                  const val = e.target.value;
                  setSmtpUser(val);
                  if (!smtpFromEmail && val.includes('@')) {
                    setSmtpFromEmail(val);
                  }
                }}
                placeholder="your-email@gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">SMTP Password / App Password *</label>
                {settings.hasPassword && (
                  <span className="text-[11px] font-semibold text-emerald-700">Saved on Server</span>
                )}
              </div>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder={settings.hasPassword ? 'Leave blank to keep saved password' : 'Enter 16-char Google App Password or API Key'}
                  className="w-full px-3 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Toggle SMTP password visibility"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">From Name (SMTP_FROM_NAME)</label>
              <input
                type="text"
                value={smtpFromName}
                onChange={(e) => setSmtpFromName(e.target.value)}
                placeholder="LearnPredict"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">From Email (SMTP_FROM_EMAIL)</label>
              <input
                type="email"
                value={smtpFromEmail}
                onChange={(e) => setSmtpFromEmail(e.target.value)}
                placeholder="your-email@gmail.com"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Temp Password Expiry (Hrs)</label>
              <input
                type="number"
                min={1}
                max={168}
                value={tempPasswordExpiryHours}
                onChange={(e) => setTempPasswordExpiryHours(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Public App URL (Used Inside Activation & Reset Links)
            </label>
            <input
              type="url"
              value={appBaseUrl}
              onChange={(e) => setAppBaseUrl(e.target.value)}
              placeholder="https://your-app-url.run.app"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={verifying || testing}
              onClick={() => void handleVerifyConnection()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors"
            >
              <ShieldCheck className="w-4 h-4 text-blue-600" />
              <span>{verifying ? 'Verifying...' : 'Verify SMTP Connection'}</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save SMTP Settings'}</span>
            </button>
          </div>
        </form>

        {/* Live Test Email Card & Setup Guide */}
        <div className="xl:col-span-5 space-y-5">
          <form onSubmit={handleTestSend} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Send className="w-4 h-4 text-blue-600" />
                <span>Verify &amp; Send Test Email</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tests authentication with your SMTP server and delivers a real verification message to the recipient inbox.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Test Recipient Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={testRecipientEmail}
                  onChange={(e) => setTestRecipientEmail(e.target.value)}
                  placeholder="admin@college.edu"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={testing || verifying}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>{testing ? 'Verifying & Sending...' : 'Send Test Email'}</span>
            </button>

            {testResult && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start gap-2.5 ${
                  testResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <span className="leading-relaxed">{testResult.message}</span>
              </div>
            )}
          </form>

          {/* How to configure credentials card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-bold text-slate-900">Quick Setup Guide (Gmail Recommended)</div>
            <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>Enable <strong>2-Step Verification</strong> on your Google Account.</li>
              <li>Open <strong>Google Account → Security → App passwords</strong> and generate a 16-character password for Mail.</li>
              <li>Enter your Gmail address as <strong>SMTP Username</strong> and <strong>From Email</strong>, paste the 16-character App Password, and click <strong>Save SMTP Settings</strong>.</li>
              <li>Click <strong>Send Test Email</strong> to verify live inbox delivery before creating accounts.</li>
            </ol>
            {envStatus && (
              <div className="pt-2 border-t border-slate-100">
                <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                  Server Environment Variables Detected
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                  {Object.entries(envStatus).map(([k, isSet]) => (
                    <span
                      key={k}
                      className={`px-2 py-0.5 rounded border ${
                        isSet
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      {k}: {isSet ? 'set' : 'unset'}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {summary.pendingAccountsCount > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-bold text-slate-900">
                Pending Unactivated Accounts ({summary.pendingAccountsCount})
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Accounts created before SMTP was configured can receive their activation link right away once SMTP passes the test above.
              </p>
              <button
                type="button"
                disabled={retrying || !settings.configured}
                onClick={() => void handleRetryPending()}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
                <span>{retrying ? 'Sending Emails...' : 'Send Activation Emails to All Pending Accounts'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Recent Email Delivery Logs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Recent Email Delivery History</h3>
            <p className="text-xs text-slate-500">Latest 25 account activation, password reset, temporary password, and test emails.</p>
          </div>
          <button
            type="button"
            onClick={() => void loadSettings()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No email delivery attempts recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">Recipient</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Details / Error</th>
                  <th className="py-2.5 px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono text-slate-800">{log.recipient_email}</td>
                    <td className="py-2.5 px-4 text-slate-700 capitalize">{log.email_type.replace('_', ' ')}</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`font-semibold ${
                          log.status === 'SENT'
                            ? 'text-emerald-700'
                            : log.status === 'NOT_CONFIGURED'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 max-w-md">
                      {log.error_message || log.subject}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                      {log.created_at.slice(0, 16)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Reset Saved SMTP Settings"
        description="Remove the database-saved SMTP credentials? Outgoing email will stop unless server environment SMTP variables are configured."
        confirmLabel="Clear Settings"
        onConfirm={() => void handleClear()}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
}
