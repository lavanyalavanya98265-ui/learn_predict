import React, { useState, useMemo, useRef } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
} from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { exportToCSV } from './UI';

export type ImportCategory =
  | 'departments'
  | 'semesters'
  | 'faculty'
  | 'students'
  | 'subjects'
  | 'academic_records'
  | 'course_outcomes'
  | 'topic_mapping';

export type ImportMode = 'add_new' | 'update_existing' | 'upsert' | 'replace_category';

export interface TemplateDef {
  category: ImportCategory;
  label: string;
  description: string;
  stableIdentifier: string;
  requiredFields: string[];
  optionalFields: string[];
  sampleHeaders: string[];
  sampleRows: Array<Record<string, string | number>>;
}

interface ValidationReport {
  category: ImportCategory;
  importMode: ImportMode;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  insertCount: number;
  updateCount: number;
  validRows: Array<{
    rowNumber: number;
    action: 'Insert' | 'Update';
    identifier: string;
    normalized: Record<string, unknown>;
  }>;
  rejectedRows: Array<{
    rowNumber: number;
    rawData: Record<string, unknown>;
    reason: string;
  }>;
  warnings: string[];
}

const FIELD_SYNONYMS: Record<string, string[]> = {
  student_id: ['student_id', 'usn', 'roll_no', 'rollno', 'reg_no', 'regno', 'registration_no', 'id'],
  student_name: ['student_name', 'full_name', 'name', 'student'],
  email: ['email', 'email_id', 'mail', 'institutional_email'],
  department_code: ['department_code', 'dept_code', 'department', 'dept', 'branch', 'program'],
  department_name: ['department_name', 'dept_name', 'name', 'branch_name'],
  head_name: ['head_name', 'hod', 'hod_name', 'chair'],
  semester: ['semester', 'sem', 'semester_number', 'sem_no'],
  semester_number: ['semester_number', 'sem_no', 'semester', 'number'],
  semester_name: ['semester_name', 'sem_name', 'name', 'term_name'],
  section: ['section', 'sec', 'division', 'batch'],
  academic_year: ['academic_year', 'year', 'session', 'ay'],
  is_current: ['is_current', 'current', 'active'],
  faculty_id: ['faculty_id', 'employee_id', 'emp_id', 'staff_id', 'teacher_id'],
  faculty_name: ['faculty_name', 'name', 'teacher_name', 'instructor_name', 'full_name'],
  designation: ['designation', 'title', 'role', 'rank'],
  subject_codes: ['subject_codes', 'subjects', 'courses', 'assigned_subjects'],
  subject_code: ['subject_code', 'course_code', 'sub_code', 'subject', 'code'],
  subject_name: ['subject_name', 'course_name', 'title', 'name'],
  credits: ['credits', 'credit', 'units'],
  topic: ['topic', 'topic_name', 'unit', 'module'],
  IA1: ['ia1', 'ia_1', 'internal_1', 'internal1', 'test_1', 'cie1'],
  IA2: ['ia2', 'ia_2', 'internal_2', 'internal2', 'test_2', 'cie2'],
  Quiz: ['quiz', 'quiz_marks', 'quizzes'],
  Assignment: ['assignment', 'assign', 'assignment_marks'],
  Topic_Test: ['topic_test', 'topictest', 'unit_test', 'class_test', 'test'],
  term_phase: ['term_phase', 'phase', 'term'],
  co_id: ['co_id', 'co_code', 'co', 'outcome_code'],
  co_description: ['co_description', 'description', 'outcome_description'],
  threshold: ['threshold', 'target_threshold', 'target', 'attainment_target'],
  target_students_pct: ['target_students_pct', 'students_pct', 'target_pct'],
  topic_id: ['topic_id', 'topic_code', 'unit_id', 'code'],
  topic_name: ['topic_name', 'topic', 'unit_name'],
  unit_number: ['unit_number', 'unit', 'module_no'],
  assessment_component: ['assessment_component', 'component', 'assessment'],
  weightage: ['weightage', 'weight'],
  password: ['password', 'pass'],
};

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s\-./]+/g, '_');
}

function autoMatchField(targetField: string, uploadedCols: string[]): string {
  const normTarget = normalizeHeader(targetField);
  const exact = uploadedCols.find((c) => normalizeHeader(c) === normTarget);
  if (exact) return exact;
  const syns = FIELD_SYNONYMS[targetField] || [];
  for (const syn of syns) {
    const found = uploadedCols.find((c) => normalizeHeader(c) === syn);
    if (found) return found;
  }
  return '';
}

export function DynamicImporter({
  template,
  onImported,
}: {
  template: TemplateDef;
  onImported: () => void;
}) {
  const { showToast } = useToast();
  const { refreshDataMode } = useAuth();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [uploadedColumns, setUploadedColumns] = useState<string[]>([]);
  const [columnMap, setColumnMap] = useState<Record<string, string>>({});
  const [importMode, setImportMode] = useState<ImportMode>('upsert');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [validation, setValidation] = useState<ValidationReport | null>(null);

  const allSystemFields = useMemo(
    () => [...template.requiredFields, ...template.optionalFields],
    [template]
  );

  const resetImportState = () => {
    setFileName('');
    setRawRows([]);
    setUploadedColumns([]);
    setColumnMap({});
    setValidation(null);
    setConfirmReplace(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const downloadCsvTemplate = () => {
    exportToCSV(`template_${template.category}.csv`, template.sampleRows);
    showToast(`Downloaded CSV template for ${template.label}.`, 'success');
  };

  const downloadExcelTemplate = () => {
    const ws = XLSX.utils.json_to_sheet(template.sampleRows, { header: template.sampleHeaders });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, template.label.slice(0, 28));
    XLSX.writeFile(wb, `template_${template.category}.xlsx`);
    showToast(`Downloaded Excel template for ${template.label}.`, 'success');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    setFileName(file.name);
    setValidation(null);

    const processParsedRows = (rows: Array<Record<string, unknown>>) => {
      const cleaned = rows.filter((r) =>
        Object.values(r).some((v) => v !== undefined && v !== null && String(v).trim() !== '')
      );
      if (cleaned.length === 0) {
        showToast('Uploaded file does not contain any non-empty rows.', 'error');
        return;
      }
      const cols = Array.from(new Set(cleaned.flatMap((r) => Object.keys(r))));
      const nextMap: Record<string, string> = {};
      for (const sysField of allSystemFields) {
        nextMap[sysField] = autoMatchField(sysField, cols);
      }
      setUploadedColumns(cols);
      setRawRows(cleaned);
      setColumnMap(nextMap);
      showToast(`Parsed ${cleaned.length} rows from "${file.name}". Review mapping and validate.`, 'info');
    };

    if (ext === 'csv') {
      Papa.parse<Record<string, unknown>>(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          processParsedRows(results.data || []);
        },
        error: () => {
          showToast('Failed to parse CSV file.', 'error');
        },
      });
    } else if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const data = new Uint8Array(ev.target?.result as ArrayBuffer);
          const wb = XLSX.read(data, { type: 'array' });
          const firstSheet = wb.SheetNames[0];
          const sheet = wb.Sheets[firstSheet];
          const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
          processParsedRows(jsonRows);
        } catch {
          showToast('Failed to read Excel workbook.', 'error');
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      showToast('Unsupported file format. Please upload .xlsx, .xls, or .csv.', 'error');
    }
  };

  const buildMappedRows = () => {
    return rawRows.map((row) => {
      const mapped: Record<string, unknown> = {};
      for (const sysField of allSystemFields) {
        const sourceCol = columnMap[sysField];
        if (sourceCol && Object.prototype.hasOwnProperty.call(row, sourceCol)) {
          mapped[sysField] = row[sourceCol];
        }
      }
      return mapped;
    });
  };

  const handleValidate = async () => {
    if (rawRows.length === 0) return;
    setValidating(true);
    try {
      const mappedRows = buildMappedRows();
      const res = await api.post<ValidationReport>('/admin/data/validate', {
        category: template.category,
        importMode,
        rows: mappedRows,
      });
      setValidation(res.data);
      if (res.data.invalidCount === 0) {
        showToast(`Validation passed: ${res.data.validCount} valid record(s) ready to import.`, 'success');
      } else {
        showToast(
          `Validation found ${res.data.validCount} valid and ${res.data.invalidCount} rejected record(s).`,
          'info'
        );
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!validation || validation.validCount === 0) return;
    if (importMode === 'replace_category' && !confirmReplace) {
      showToast('Please confirm replacing the selected dataset category.', 'error');
      return;
    }

    setCommitting(true);
    try {
      const mappedRows = buildMappedRows();
      const res = await api.post<{
        insertedCount: number;
        updatedCount: number;
        rejectedCount: number;
        status: string;
        backupId: number | null;
      }>('/admin/data/commit', {
        category: template.category,
        importMode,
        fileName,
        rows: mappedRows,
        confirmReplace,
      });

      showToast(
        `${template.label}: ${res.data.insertedCount} inserted, ${res.data.updatedCount} updated, ${res.data.rejectedCount} rejected.`,
        res.data.rejectedCount > 0 ? 'info' : 'success'
      );
      resetImportState();
      await refreshDataMode();
      onImported();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCommitting(false);
    }
  };

  const downloadRejectedCsv = () => {
    if (!validation || validation.rejectedRows.length === 0) return;
    const rows = validation.rejectedRows.map((r) => ({
      row_number: r.rowNumber,
      error_reason: r.reason,
      ...r.rawData,
    }));
    exportToCSV(`rejected_${template.category}_${Date.now()}.csv`, rows);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      {/* Header & Template Downloads */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-blue-600" />
            <h3 className="text-base font-semibold text-slate-900">
              Dynamic Excel / CSV Import — {template.label}
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {template.description} Stable identifier:{' '}
            <span className="font-mono font-semibold text-slate-700">{template.stableIdentifier}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" />
            CSV Template
          </button>
          <button
            type="button"
            onClick={downloadExcelTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
          >
            <Download className="w-3.5 h-3.5" />
            Excel (.xlsx) Template
          </button>
        </div>
      </div>

      {/* Mode + File Dropzone */}
      <div className="grid md:grid-cols-12 gap-4 items-stretch">
        <div className="md:col-span-5 space-y-2">
          <label className="block text-xs font-semibold text-slate-700">Import Mode</label>
          <select
            value={importMode}
            onChange={(e) => {
              setImportMode(e.target.value as ImportMode);
              setValidation(null);
              setConfirmReplace(false);
            }}
            className="w-full px-3 py-2.5 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          >
            <option value="add_new">A. Add New Only (Reject existing identifiers)</option>
            <option value="update_existing">B. Update Existing Only (Match by {template.stableIdentifier})</option>
            <option value="upsert">C. Upsert (Insert new + Update matching)</option>
            <option value="replace_category">D. Replace Selected Dataset (Auto-backup first)</option>
          </select>
          <p className="text-[11px] text-slate-500">
            Required fields: <span className="font-mono">{template.requiredFields.join(', ')}</span>
          </p>
        </div>

        <div className="md:col-span-7">
          <label className="block text-xs font-semibold text-slate-700 mb-2">
            Upload Excel (.xlsx, .xls) or CSV (.csv)
          </label>
          <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-lg border border-dashed border-slate-300 bg-slate-50/70">
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileUpload}
              className="hidden"
              id={`import-file-${template.category}`}
            />
            <label
              htmlFor={`import-file-${template.category}`}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 rounded-lg cursor-pointer transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              Choose File
            </label>
            <div className="flex-1 min-w-0">
              {fileName ? (
                <div className="text-xs">
                  <span className="font-semibold text-slate-900">{fileName}</span>{' '}
                  <span className="text-slate-500">({rawRows.length} rows detected)</span>
                </div>
              ) : (
                <span className="text-xs text-slate-500">
                  Any column naming convention supported via mapping below.
                </span>
              )}
            </div>
            {fileName && (
              <button
                type="button"
                onClick={resetImportState}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Column Mapping Panel */}
      {rawRows.length > 0 && (
        <div className="border border-slate-200 rounded-lg p-4 space-y-4 bg-slate-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Step 1 · Map Uploaded Columns to System Fields
              </h4>
              <p className="text-[11px] text-slate-500">
                Auto-matched where column names match common college headers. Adjust any mapping below before validating.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleValidate()}
              disabled={validating}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${validating ? 'animate-spin' : ''}`} />
              {validating ? 'Validating...' : 'Validate & Preview Records'}
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {allSystemFields.map((sysField) => {
              const isReq = template.requiredFields.includes(sysField);
              return (
                <div key={sysField} className="bg-white border border-slate-200 rounded-lg p-2.5">
                  <label className="flex items-center justify-between text-[11px] font-semibold text-slate-700 mb-1">
                    <span className="font-mono">{sysField}</span>
                    <span className={isReq ? 'text-red-600' : 'text-slate-400'}>
                      {isReq ? 'Required' : 'Optional'}
                    </span>
                  </label>
                  <select
                    value={columnMap[sysField] || ''}
                    onChange={(e) => {
                      setColumnMap((prev) => ({ ...prev, [sysField]: e.target.value }));
                      setValidation(null);
                    }}
                    className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="">-- Not mapped --</option>
                    {uploadedColumns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {/* Raw Uploaded File Preview (first 5 rows) */}
          <div>
            <p className="text-[11px] font-semibold text-slate-600 mb-1.5">
              Raw File Preview (first {Math.min(5, rawRows.length)} of {rawRows.length} rows)
            </p>
            <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                  <tr>
                    {uploadedColumns.slice(0, 8).map((c) => (
                      <th key={c} className="px-3 py-2 font-semibold">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rawRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      {uploadedColumns.slice(0, 8).map((c) => (
                        <td key={c} className="px-3 py-1.5 text-slate-700 truncate max-w-[180px]">
                          {String(r[c] ?? '')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Validation & Confirmation Results */}
      {validation && (
        <div className="border border-slate-200 rounded-lg p-4 space-y-4 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {validation.validCount} Valid ({validation.insertCount} Insert · {validation.updateCount} Update)
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  validation.invalidCount > 0
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
              >
                <XCircle className="w-3.5 h-3.5" />
                {validation.invalidCount} Rejected
              </span>
            </div>

            {validation.invalidCount > 0 && (
              <button
                type="button"
                onClick={downloadRejectedCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
              >
                <Download className="w-3.5 h-3.5" />
                Download Rejected Rows (.csv)
              </button>
            )}
          </div>

          {validation.warnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 space-y-1">
              {validation.warnings.map((w, i) => (
                <div key={i} className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {/* Valid Preview Table */}
          {validation.validRows.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-slate-700">
                Validated Records Preview ({Math.min(15, validation.validRows.length)} of {validation.validRows.length})
              </h4>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Action</th>
                      <th className="px-3 py-2">Identifier</th>
                      <th className="px-3 py-2">Mapped Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validation.validRows.slice(0, 15).map((r) => (
                      <tr key={r.rowNumber}>
                        <td className="px-3 py-2 font-mono text-slate-500">#{r.rowNumber}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              r.action === 'Insert'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-blue-50 text-blue-700'
                            }`}
                          >
                            {r.action}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-semibold text-slate-800">{r.identifier}</td>
                        <td className="px-3 py-2 text-slate-600 truncate max-w-md">
                          {Object.entries(r.normalized)
                            .filter(([k]) => k !== 'password')
                            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(';') : String(v)}`)
                            .join(' · ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Rejected Rows Table */}
          {validation.rejectedRows.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-xs font-semibold text-red-700">
                Rejected Records ({validation.rejectedRows.length})
              </h4>
              <div className="overflow-x-auto border border-red-200 rounded-lg max-h-56 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-red-50 border-b border-red-200 text-red-700 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">Error Reason</th>
                      <th className="px-3 py-2">Row Values</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100">
                    {validation.rejectedRows.slice(0, 50).map((r) => (
                      <tr key={r.rowNumber}>
                        <td className="px-3 py-2 font-mono text-red-600">#{r.rowNumber}</td>
                        <td className="px-3 py-2 font-medium text-red-800">{r.reason}</td>
                        <td className="px-3 py-2 text-slate-600 truncate max-w-md">
                          {JSON.stringify(r.rawData)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Replace Confirmation & Final Commit */}
          {importMode === 'replace_category' && (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmReplace}
                onChange={(e) => setConfirmReplace(e.target.checked)}
                className="mt-0.5 rounded border-red-400 text-red-600 focus:ring-red-600"
              />
              <span>
                <strong>Confirm Category Replacement:</strong> An automatic snapshot backup of the active database will be saved before replacing only <strong>{template.label}</strong>.
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={resetImportState}
              className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleCommit()}
              disabled={
                committing ||
                validation.validCount === 0 ||
                (importMode === 'replace_category' && !confirmReplace)
              }
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              {committing
                ? 'Importing...'
                : `Confirm & Import ${validation.validCount} Valid Record(s)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
