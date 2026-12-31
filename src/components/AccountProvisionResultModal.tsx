import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, KeyRound, Link2, Mail, Settings2 } from 'lucide-react';
import { Modal } from './UI';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';

export interface ProvisionResultInfo {
  userId: number;
  name: string;
  email: string;
  role: string;
  activationMode: 'activation_link' | 'temporary_password';
  emailDelivery: {
    sent: boolean;
    status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
    error?: string;
  };
  fallbackActivationUrl?: string;
  temporaryPassword?: string;
  tempPasswordExpiresAt?: string | null;
  message: string;
}

export function AccountProvisionResultModal({
  result,
  onClose,
  onFallbackIssued,
  onOpenEmailSettings,
}: {
  result: ProvisionResultInfo | null;
  onClose: () => void;
  onFallbackIssued?: (updated: ProvisionResultInfo) => void;
  onOpenEmailSettings?: () => void;
}) {
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [generatingFallback, setGeneratingFallback] = useState(false);

  if (!result) return null;

  const handleCopy = () => {
    if (!result.temporaryPassword) return;
    void navigator.clipboard.writeText(result.temporaryPassword);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCopyLink = () => {
    if (!result.fallbackActivationUrl) return;
    void navigator.clipboard.writeText(result.fallbackActivationUrl);
    setCopiedLink(true);
    showToast('Single-use activation link copied to clipboard.', 'success');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleGenerateFallback = async () => {
    setGeneratingFallback(true);
    try {
      const res = await api.post<{
        activationMode: 'temporary_password';
        temporaryPassword: string;
        tempPasswordExpiresAt?: string | null;
        emailDelivery: ProvisionResultInfo['emailDelivery'];
        message: string;
      }>(`/admin/accounts/${result.userId}/resend-activation`, {
        mode: 'temporary_password',
      });
      const updated: ProvisionResultInfo = {
        ...result,
        activationMode: 'temporary_password',
        fallbackActivationUrl: undefined,
        temporaryPassword: res.data.temporaryPassword,
        tempPasswordExpiresAt: res.data.tempPasswordExpiresAt,
        emailDelivery: res.data.emailDelivery,
        message: res.data.message,
      };
      onFallbackIssued?.(updated);
      showToast('One-time temporary password generated.', 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setGeneratingFallback(false);
    }
  };

  return (
    <Modal
      open={Boolean(result)}
      title={`Account Created · ${result.name}`}
      onClose={onClose}
      maxWidth="max-w-lg"
    >
      <div className="space-y-4 text-sm">
        <div
          className={`p-4 rounded-xl border flex items-start gap-3 ${
            result.emailDelivery.sent
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          {result.emailDelivery.sent ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <div className="font-semibold text-xs">
              {result.emailDelivery.sent
                ? 'Email Delivered Successfully'
                : result.emailDelivery.status === 'NOT_CONFIGURED'
                  ? 'Account Saved · Email Not Configured (SMTP Missing)'
                  : 'Account Saved · Email Delivery Failed'}
            </div>
            <p className="text-xs leading-relaxed">{result.message}</p>
          </div>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
          <div>
            <span className="text-slate-500">Login ID / Email:</span>{' '}
            <span className="font-mono font-semibold text-slate-900">{result.email}</span>
          </div>
          <div>
            <span className="text-slate-500">Assigned Role:</span>{' '}
            <span className="uppercase font-semibold text-blue-700">{result.role}</span>
          </div>
          <div>
            <span className="text-slate-500">Onboarding Mode:</span>{' '}
            <span className="font-medium text-slate-800">
              {result.activationMode === 'temporary_password' ? 'One-Time Temporary Password' : 'Activation Email Link'}
            </span>
          </div>
        </div>

        {!result.emailDelivery.sent && result.fallbackActivationUrl && !result.temporaryPassword && (
          <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5" />
                <span>Single-Use Activation Link (Share Directly)</span>
              </div>
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-blue-300 rounded-md text-blue-900 hover:bg-blue-100"
              >
                {copiedLink ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
              </button>
            </div>
            <div className="font-mono text-[11px] text-slate-800 bg-white px-3 py-2 rounded border border-blue-200 break-all select-all">
              {result.fallbackActivationUrl}
            </div>
            <p className="text-[11px] text-blue-800">
              Valid for 24 hours and invalidated immediately after the user sets their password.
            </p>
          </div>
        )}

        {result.temporaryPassword && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                <span>One-Time Temporary Password (Shown Once Only)</span>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-white border border-amber-300 rounded-md text-amber-900 hover:bg-amber-100"
              >
                {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="font-mono text-sm font-bold text-slate-900 bg-white px-3 py-2 rounded border border-amber-200 select-all">
              {result.temporaryPassword}
            </div>
            <p className="text-[11px] text-amber-800">
              This temporary password is displayed only once. The user will be forced to set a new permanent password on first login.
            </p>
          </div>
        )}

        {!result.emailDelivery.sent && (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              Configure SMTP to deliver emails automatically, or issue a one-time password.
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenEmailSettings && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenEmailSettings();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg whitespace-nowrap"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>Configure Email (SMTP)</span>
                </button>
              )}
              {!result.temporaryPassword && (
                <button
                  type="button"
                  disabled={generatingFallback}
                  onClick={() => void handleGenerateFallback()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg whitespace-nowrap disabled:opacity-60"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{generatingFallback ? 'Generating...' : 'Generate Temp Password'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 rounded-lg"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Done</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
