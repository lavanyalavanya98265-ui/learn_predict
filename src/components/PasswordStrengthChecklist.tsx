import React from 'react';
import { Check, Circle } from 'lucide-react';

export function isPasswordStrong(password: string): boolean {
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

export function PasswordStrengthChecklist({
  password,
  confirmPassword,
}: {
  password: string;
  confirmPassword?: string;
}) {
  const checks = [
    { label: 'At least 8 characters', ok: password.length >= 8 },
    { label: 'One uppercase letter (A–Z)', ok: /[A-Z]/.test(password) },
    { label: 'One lowercase letter (a–z)', ok: /[a-z]/.test(password) },
    { label: 'One number (0–9)', ok: /[0-9]/.test(password) },
    { label: 'One special character (!@#$%^&*)', ok: /[^A-Za-z0-9]/.test(password) },
  ];

  if (confirmPassword !== undefined) {
    checks.push({
      label: 'Passwords match',
      ok: password.length > 0 && password === confirmPassword,
    });
  }

  return (
    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 grid sm:grid-cols-2 gap-1.5">
      {checks.map((c) => (
        <div
          key={c.label}
          className={`flex items-center gap-1.5 text-[11px] font-medium ${
            c.ok ? 'text-emerald-700' : 'text-slate-500'
          }`}
        >
          {c.ok ? (
            <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          ) : (
            <Circle className="w-3 h-3 text-slate-300 shrink-0" />
          )}
          <span>{c.label}</span>
        </div>
      ))}
    </div>
  );
}
