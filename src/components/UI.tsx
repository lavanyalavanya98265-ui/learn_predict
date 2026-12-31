import React from 'react';
import Papa from 'papaparse';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Info,
  X,
} from 'lucide-react';

export function exportToCSV(filename: string, rows: Array<Record<string, unknown>>) {
  const csv = Papa.unparse(rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportToPDF(
  title: string,
  filename: string,
  columns: string[],
  rows: Array<Array<string | number>>,
  subtitle?: string
) {
  const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait' });
  doc.setFillColor(15, 23, 42); // dark navy header
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`LearnPredict · ${title}`, 14, 14);

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  const generatedText = `Generated on ${new Date().toLocaleDateString()} ${subtitle ? `· ${subtitle}` : ''}`;
  doc.text(generatedText, 14, 31);

  autoTable(doc, {
    startY: 36,
    head: [columns],
    body: rows.map((r) => r.map((cell) => String(cell ?? ''))),
    styles: { fontSize: 8, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: 14, right: 14 },
  });

  doc.save(filename);
}

export function StatCard({
  label,
  value,
  subtext,
  accent = 'blue',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  accent?: 'navy' | 'blue' | 'purple' | 'emerald' | 'amber' | 'red';
}) {
  const accentColor = {
    navy: 'text-slate-900',
    blue: 'text-blue-700',
    purple: 'text-violet-700',
    emerald: 'text-emerald-700',
    amber: 'text-amber-700',
    red: 'text-red-700',
  }[accent];

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-2">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className={`text-2xl font-bold tracking-tight tabular-nums font-display ${accentColor}`}>
        {value}
      </div>
      {subtext && <span className="text-xs text-slate-500">{subtext}</span>}
    </div>
  );
}

export function PerformanceIndicator({ label }: { label: string }) {
  if (
    label === 'Excellent' ||
    label === 'Low' ||
    label === 'Low Risk' ||
    label === 'Strong' ||
    label === 'Attained' ||
    label === 'Completed' ||
    label === 'completed'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (label === 'Good' || label === 'In Progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (label === 'Average' || label === 'Moderate') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700 whitespace-nowrap">
        <Info className="w-3.5 h-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (
    label === 'Medium' ||
    label === 'Medium Risk' ||
    label === 'Partially Attained' ||
    label === 'Needs Focus' ||
    label === 'Pending' ||
    label === 'pending'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (
    label === 'Needs Improvement' ||
    label === 'At Risk' ||
    label === 'High' ||
    label === 'High Risk' ||
    label === 'Weak' ||
    label === 'Not Attained'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  return <span className="text-xs font-medium text-slate-600 whitespace-nowrap">{label}</span>;
}

export function LoadingState({ message = 'Loading analytics...' }: { message?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3">
      <div className="w-7 h-7 border-2 border-slate-200 border-t-blue-600 rounded-full animate-spin" />
      <p className="text-sm text-slate-500">{message}</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2.5 text-red-800 text-sm font-medium">
        <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-200 text-red-700 rounded-lg hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
        >
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center flex flex-col items-center gap-2">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-500 max-w-md">{description}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        className={`bg-white border border-slate-200 rounded-xl shadow-2xl w-full ${maxWidth} max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Delete',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
      <p className="text-sm text-slate-600 mb-6">{description}</p>
      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-2 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function SortButton({
  label,
  active,
  onClick,
  align = 'left',
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  align?: 'left' | 'right';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1 text-xs font-semibold tracking-tight hover:text-slate-900 transition-colors ${
        active ? 'text-blue-700' : 'text-slate-600'
      } ${align === 'right' ? 'ml-auto' : ''}`}
    >
      <span>{label}</span>
      <ArrowUpDown className="w-3 h-3 opacity-65" />
    </button>
  );
}
