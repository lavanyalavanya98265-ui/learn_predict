import React, { useEffect, useState, useCallback } from 'react';
import { CheckCircle2, Copy, KeyRound, Link2, Mail, RefreshCw, AlertTriangle, Settings2 } from 'lucide-react';
import { Modal, LoadingState, ErrorBanner } from './UI';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';

interface AccountDetailsResponse {
  account: {
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'faculty' | 'student';
    account_status: string;
    is_activated: boolean;
    must_change_password: boolean;
    temp_password_expires_at: string | null;
    activated_at: string | null;
    approved_at: string | null;
    created_at: string;
    profile: Record<string, unknown> | null;
  };
  emailLogs: Array<{
    id: number;
    email_type: string;
    subject: string;
    status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
    error_message: string;
    created_at: string;
  }>;
  activities: Array<{
    id: number;
    action: string;
    details: string;
    created_at: string;
  }>;
}

export function AccountDetailsModal({
  userId,
  open,
  onClose,
  onUpdated,
  onOpenEmailSettings,
}: {
  userId: number | null;
  open: boolean;
  onClose: () => void;
  onUpdated?: () => void;
  onOpenEmailSettings?: () => void;
}) {
  const { showToast } = useToast();
  const [data, setData] = useState<AccountDetailsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyMode, setBusyMode] = useState<'activation_link' | 'temporary_password' | null>(null);
  const [issuedTempPwd, setIssuedTempPwd] = useState<string | null>(null);
  const [fallbackActivationUrl, setFallbackActivationUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const load = useCallback(async () => {
    if (!userId || !open) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.get<AccountDetailsResponse>(`/admin/accounts/${userId}/details`);
      setData(res.data);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [userId, open]);

  useEffect(() => {
    setIssuedTempPwd(null);
    setFallbackActivationUrl(null);
    setCopied(false);
    setCopiedLink(false);
    void load();
  }, [load]);

  const handleTrigger = async (mode: 'activation_link' | 'temporary_password') => {
    if (!userId) return;
    setBusyMode(mode);
    setIssuedTempPwd(null);
    setFallbackActivationUrl(null);
    try {
      const res = await api.post<{
        message: string;
        temporaryPassword?: string;
        emailDelivery?: { sent: boolean; status: string };
      }>(`/admin/accounts/${userId}/resend-activation`, { mode });
      if (res.data.temporaryPassword) {
        setIssuedTempPwd(res.data.temporaryPassword);
      }
      showToast(res.data.message, res.data.emailDelivery?.sent === false ? 'info' : 'success');
      await load();
      onUpdated?.();
    } catch (err) {
      const errData = (err as {
        response?: {
          data?: {
            error?: string;
            fallbackActivationUrl?: string;
          };
        };
      })?.response?.data;
      if (errData?.fallbackActivationUrl) {
        setFallbackActivationUrl(errData.fallbackActivationUrl);
        await load();
        onUpdated?.();
      }
      showToast(getErrorMessage(err), 'error');
    } finally {
      setBusyMode(null);
    }
  };

  const copyTempPwd = () => {
    if (!issuedTempPwd) return;
    void navigator.clipboard.writeText(issuedTempPwd);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyFallbackLink = () => {
    if (!fallbackActivationUrl) return;
    void navigator.clipboard.writeText(fallbackActivationUrl);
    setCopiedLink(true);
    showToast('Single-use activation link copied to clipboard.', 'success');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <Modal
      open={open}
      title={data ? `Account Details · ${data.account.name}` : 'Account Details'}
      onClose={onClose}
      maxWidth="max-w-2xl"
    >
      {loading ? (
        <LoadingState message="Loading account security & delivery logs..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : data ? (
        <div className="space-y-5 text-sm">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <div className="text-xs text-slate-500">Full Name</div>
              <div className="font-semibold text-slate-900">{data.account.name}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Email / Login ID</div>
              <div className="font-mono text-xs text-slate-800 truncate">{data.account.email}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Role</div>
              <div className="font-semibold uppercase text-xs text-blue-700">{data.account.role}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Account Status</div>
              <div className="font-semibold text-slate-900">{data.account.account_status}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Activation Status</div>
              <div
                className={`font-semibold text-xs ${
                  data.account.is_activated
                    ? 'text-emerald-700'
                    : data.account.must_change_password
                      ? 'text-amber-700'
                      : 'text-blue-700'
                }`}
              >
                {data.account.is_activated
                  ? 'Activated'
                  : data.account.must_change_password
                    ? 'Temp Password Pending Change'
                    : 'Pending Activation'}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Created Date</div>
              <div className="font-mono text-xs text-slate-700 tabular-nums">
                {data.account.created_at ? data.account.created_at.slice(0, 16).replace('T', ' ') : '—'}
              </div>
            </div>
            {data.account.profile && (
              <>
                <div>
                  <div className="text-xs text-slate-500">Identifier</div>
                  <div className="font-mono font-semibold text-slate-800">
                    {String(data.account.profile.identifier || '—')}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Department</div>
                  <div className="text-slate-800">
                    {String(data.account.profile.department_code || '')} ·{' '}
                    {String(data.account.profile.department_name || '')}
                  </div>
                </div>
              </>
            )}
            <div>
              <div className="text-xs text-slate-500">Activated At</div>
              <div className="font-mono text-xs text-slate-700 tabular-nums">
                {data.account.activated_at ? data.account.activated_at.slice(0, 16).replace('T', ' ') : 'Not yet activated'}
              </div>
            </div>
          </div>

          {issuedTempPwd && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-amber-900">
                  One-Time Temporary Password (Shown Once Only)
                </div>
                <button
                  type="button"
                  onClick={copyTempPwd}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-amber-300 rounded-md text-amber-900 hover:bg-amber-100"
                >
                  {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="font-mono text-sm font-bold text-slate-900 bg-white px-3 py-2 rounded border border-amber-200 select-all">
                {issuedTempPwd}
              </div>
              <p className="text-[11px] text-amber-800">
                Share securely. The user must replace this password immediately after signing in.
              </p>
            </div>
          )}

          {fallbackActivationUrl && !issuedTempPwd && (
            <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Single-Use Activation Link (Email Not Delivered)</span>
                </div>
                <button
                  type="button"
                  onClick={copyFallbackLink}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-blue-300 rounded-md text-blue-900 hover:bg-blue-100"
                >
                  {copiedLink ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                </button>
              </div>
              <div className="font-mono text-[11px] text-slate-800 bg-white px-3 py-2 rounded border border-blue-200 break-all select-all">
                {fallbackActivationUrl}
              </div>
            </div>
          )}

          {data.account.account_status === 'APPROVED' && !data.account.is_activated && (
            <div className="flex flex-wrap items-center gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => void handleTrigger('activation_link')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>{busyMode === 'activation_link' ? 'Sending...' : 'Resend Activation Email'}</span>
              </button>
              <button
                type="button"
                disabled={busyMode !== null}
                onClick={() => void handleTrigger('temporary_password')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg disabled:opacity-60"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>
                  {busyMode === 'temporary_password' ? 'Generating...' : 'Issue Temporary Password Fallback'}
                </span>
              </button>
              {onOpenEmailSettings &&
                data.emailLogs.some((l) => l.status === 'NOT_CONFIGURED' || l.status === 'FAILED') && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenEmailSettings();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg"
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                    <span>Configure Email (SMTP)</span>
                  </button>
                )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Email Delivery History</h4>
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Refresh</span>
              </button>
            </div>
            {data.emailLogs.length === 0 ? (
              <p className="text-xs text-slate-500">No email notifications recorded for this account yet.</p>
            ) : (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.emailLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-800">{log.email_type.replace('_', ' ')}</div>
                          {log.error_message && (
                            <div className="text-[11px] text-red-600 flex items-center gap-1 mt-0.5">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{log.error_message}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-3">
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
                        <td className="py-2 px-3 font-mono text-slate-500 tabular-nums">
                          {log.created_at.slice(0, 16)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
