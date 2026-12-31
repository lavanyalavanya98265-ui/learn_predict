import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Clock,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { Modal, exportToCSV } from '../../components/UI';

const REQUIRED_COLUMNS = [
  'student_id',
  'student_name',
  'usn',
  'department',
  'semester',
  'subject',
  'topic',
  'IA1',
  'IA2',
  'Quiz',
  'Assignment',
  'Topic_Test',
];

interface ParsedRow {
  rowNum: number;
  student_id: string;
  student_name: string;
  usn: string;
  department: string;
  semester: string;
  subject: string;
  topic: string;
  IA1: string;
  IA2: string;
  Quiz: string;
  Assignment: string;
  Topic_Test: string;
  status: 'Valid' | 'Missing Values' | 'Invalid Marks' | 'Duplicate';
  issue: string;
}

interface MarksSubmission {
  id: number;
  student_name: string;
  usn: string;
  section: string;
  department_code?: string;
  semester_number?: number;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  academic_session?: string;
  topic_name: string;
  submission_type: string;
  prev_ia1: number | null;
  prev_ia2: number | null;
  prev_quiz: number | null;
  prev_assignment: number | null;
  prev_topic_test: number | null;
  proposed_ia1: number;
  proposed_ia2: number;
  proposed_quiz: number;
  proposed_assignment: number;
  proposed_topic_test: number;
  proposed_average: number;
  faculty_reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  admin_comment: string;
  reviewer_name: string | null;
  created_at: string;
  reviewed_at: string | null;
}

interface SubmissionsPayload {
  submissions: MarksSubmission[];
  officialRecords: Array<{
    id: number;
    student_id: number;
    subject_id: number;
    topic_id: number;
    semester_id: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
  }>;
  assignedSubjects: Array<{
    id: number;
    code: string;
    name: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    department_code?: string;
    section?: string;
    academic_session?: string;
    regulation?: string;
  }>;
  topics: Array<{ id: number; subject_id: number; name: string; unit_number: number }>;
  enrolledStudents: Array<{
    id: number;
    name: string;
    usn: string;
    semester_id: number;
    subject_id: number;
    section?: string;
    enrollment_type?: string;
  }>;
  maxMarks: {
    ia1_max: number;
    ia2_max: number;
    quiz_max: number;
    assignment_max: number;
    topic_test_max: number;
  };
}

const SAMPLE_TEMPLATE_ROWS = [
  {
    student_id: 1,
    student_name: 'Aarav Patel',
    usn: '1LP24CS001',
    department: 'CSE',
    semester: 5,
    subject: 'CS501',
    topic: 'Gradient Descent & Optimization',
    IA1: 74,
    IA2: 78,
    Quiz: 80,
    Assignment: 85,
    Topic_Test: 76,
  },
  {
    student_id: 2,
    student_name: 'Diya Verma',
    usn: '1LP24CS002',
    department: 'CSE',
    semester: 5,
    subject: 'CS501',
    topic: 'SVM & Kernel Methods',
    IA1: 82,
    IA2: 85,
    Quiz: 88,
    Assignment: 90,
    Topic_Test: 84,
  },
];

export function FacultyUpload() {
  const { showToast } = useToast();
  const [fileName, setFileName] = useState('');
  const [missingColumns, setMissingColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    status?: string;
    submittedCount: number;
    updateRequestsCount: number;
    skippedCount: number;
    message?: string;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);

  const [metaData, setMetaData] = useState<SubmissionsPayload | null>(null);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');

  // Single-student proposal modal
  const [proposeOpen, setProposeOpen] = useState(false);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [proposalForm, setProposalForm] = useState({
    subject_id: '',
    student_id: '',
    topic_id: '',
    ia1: '',
    ia2: '',
    quiz: '',
    assignment: '',
    topic_test: '',
    reason: '',
  });

  const loadSubmissions = useCallback(async () => {
    setLoadingSubs(true);
    try {
      const res = await api.get<SubmissionsPayload>('/faculty/marks-submissions');
      setMetaData(res.data);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setLoadingSubs(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadSubmissions();
  }, [loadSubmissions]);

  const maxMarks = metaData?.maxMarks ?? {
    ia1_max: 100,
    ia2_max: 100,
    quiz_max: 100,
    assignment_max: 100,
    topic_test_max: 100,
  };

  const validateParsedObjects = (rawObjects: Array<Record<string, unknown>>) => {
    setImportResult(null);
    if (rawObjects.length === 0) {
      setMissingColumns(REQUIRED_COLUMNS);
      setRows([]);
      showToast('The uploaded file has no data rows.', 'error');
      return;
    }

    const headers = Object.keys(rawObjects[0]).map((h) => h.trim());
    const missing = REQUIRED_COLUMNS.filter((col) => !headers.includes(col));
    setMissingColumns(missing);

    if (missing.length > 0) {
      setRows([]);
      showToast(`Missing required columns: ${missing.join(', ')}`, 'error');
      return;
    }

    const seenKeys = new Set<string>();
    const validated: ParsedRow[] = rawObjects.map((raw, idx) => {
      const getVal = (k: string) => String(raw[k] ?? '').trim();
      const row: ParsedRow = {
        rowNum: idx + 1,
        student_id: getVal('student_id'),
        student_name: getVal('student_name'),
        usn: getVal('usn').toUpperCase(),
        department: getVal('department'),
        semester: getVal('semester'),
        subject: getVal('subject'),
        topic: getVal('topic'),
        IA1: getVal('IA1'),
        IA2: getVal('IA2'),
        Quiz: getVal('Quiz'),
        Assignment: getVal('Assignment'),
        Topic_Test: getVal('Topic_Test'),
        status: 'Valid',
        issue: '',
      };

      const requiredValues = [
        row.usn || row.student_id,
        row.subject,
        row.topic,
        row.IA1,
        row.IA2,
        row.Quiz,
        row.Assignment,
        row.Topic_Test,
      ];

      if (requiredValues.some((v) => v === '')) {
        row.status = 'Missing Values';
        row.issue = 'Contains empty required fields';
        return row;
      }

      const markFields = [
        { label: 'IA1', val: Number(row.IA1), max: maxMarks.ia1_max },
        { label: 'IA2', val: Number(row.IA2), max: maxMarks.ia2_max },
        { label: 'Quiz', val: Number(row.Quiz), max: maxMarks.quiz_max },
        { label: 'Assignment', val: Number(row.Assignment), max: maxMarks.assignment_max },
        { label: 'Topic_Test', val: Number(row.Topic_Test), max: maxMarks.topic_test_max },
      ];

      const badMark = markFields.find((m) => Number.isNaN(m.val) || m.val < 0 || m.val > m.max);
      if (badMark) {
        row.status = 'Invalid Marks';
        row.issue = `${badMark.label} must be between 0 and ${badMark.max}`;
        return row;
      }

      const dedupKey = `${row.usn}|${row.subject.toUpperCase()}|${row.topic.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) {
        row.status = 'Duplicate';
        row.issue = 'Duplicate student/subject/topic row in file';
        return row;
      }
      seenKeys.add(dedupKey);

      return row;
    });

    setRows(validated);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const lower = file.name.toLowerCase();

    try {
      if (lower.endsWith('.csv')) {
        Papa.parse<Record<string, unknown>>(file, {
          header: true,
          skipEmptyLines: true,
          complete: (results) => validateParsedObjects(results.data),
          error: (err) => showToast(`CSV parse error: ${err.message}`, 'error'),
        });
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheet = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheet];
        const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
        validateParsedObjects(json);
      } else {
        showToast('Please upload a .csv or .xlsx file.', 'error');
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const validRows = rows.filter((r) => r.status === 'Valid');
  const invalidCount = rows.filter((r) => r.status !== 'Valid').length;

  const handleConfirmSubmit = async () => {
    if (validRows.length === 0) return;
    setImporting(true);
    try {
      const res = await api.post<{
        status: string;
        submittedCount: number;
        updateRequestsCount: number;
        skippedCount: number;
        message: string;
        errors: Array<{ row: number; reason: string }>;
      }>('/faculty/upload-assessments', {
        rows: validRows,
        reason: `Batch upload (${fileName || 'Spreadsheet'})`,
      });
      setImportResult(res.data);
      showToast(
        res.data.message || `${res.data.submittedCount} marks record(s) queued for Admin approval.`,
        res.data.skippedCount > 0 ? 'info' : 'success'
      );
      await loadSubmissions();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setImporting(false);
    }
  };

  // Helpers for single-student proposal modal
  const selectedSubject = useMemo(
    () => metaData?.assignedSubjects.find((s) => String(s.id) === proposalForm.subject_id) ?? null,
    [metaData, proposalForm.subject_id]
  );

  const subjectStudents = useMemo(() => {
    if (!metaData || !proposalForm.subject_id) return [];
    const sid = Number(proposalForm.subject_id);
    return metaData.enrolledStudents.filter((st) => st.subject_id === sid);
  }, [metaData, proposalForm.subject_id]);

  const subjectTopics = useMemo(() => {
    if (!metaData || !proposalForm.subject_id) return [];
    const sid = Number(proposalForm.subject_id);
    return metaData.topics.filter((t) => t.subject_id === sid);
  }, [metaData, proposalForm.subject_id]);

  const matchingOfficialRecord = useMemo(() => {
    if (!metaData || !proposalForm.subject_id || !proposalForm.student_id || !proposalForm.topic_id) return null;
    return (
      metaData.officialRecords.find(
        (r) =>
          r.subject_id === Number(proposalForm.subject_id) &&
          r.student_id === Number(proposalForm.student_id) &&
          r.topic_id === Number(proposalForm.topic_id)
      ) ?? null
    );
  }, [metaData, proposalForm.subject_id, proposalForm.student_id, proposalForm.topic_id]);

  const openProposeModal = () => {
    if (!metaData || metaData.assignedSubjects.length === 0) {
      showToast('No subjects are currently assigned to your faculty profile.', 'error');
      return;
    }
    const firstSubj = metaData.assignedSubjects[0];
    const firstStu = metaData.enrolledStudents.find((st) => st.subject_id === firstSubj.id);
    const firstTopic = metaData.topics.find((t) => t.subject_id === firstSubj.id);
    const existing =
      firstStu && firstTopic
        ? metaData.officialRecords.find(
            (r) => r.subject_id === firstSubj.id && r.student_id === firstStu.id && r.topic_id === firstTopic.id
          )
        : undefined;

    setProposalForm({
      subject_id: String(firstSubj.id),
      student_id: firstStu ? String(firstStu.id) : '',
      topic_id: firstTopic ? String(firstTopic.id) : '',
      ia1: existing ? String(existing.ia1) : '',
      ia2: existing ? String(existing.ia2) : '',
      quiz: existing ? String(existing.quiz) : '',
      assignment: existing ? String(existing.assignment) : '',
      topic_test: existing ? String(existing.topic_test) : '',
      reason: '',
    });
    setProposeOpen(true);
  };

  const prefillOfficial = (nextSubjId: string, nextStuId: string, nextTopicId: string) => {
    const rec = metaData?.officialRecords.find(
      (r) =>
        r.subject_id === Number(nextSubjId) &&
        r.student_id === Number(nextStuId) &&
        r.topic_id === Number(nextTopicId)
    );
    setProposalForm((prev) => ({
      ...prev,
      subject_id: nextSubjId,
      student_id: nextStuId,
      topic_id: nextTopicId,
      ia1: rec ? String(rec.ia1) : prev.ia1,
      ia2: rec ? String(rec.ia2) : prev.ia2,
      quiz: rec ? String(rec.quiz) : prev.quiz,
      assignment: rec ? String(rec.assignment) : prev.assignment,
      topic_test: rec ? String(rec.topic_test) : prev.topic_test,
    }));
  };

  const handleProposalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubject) return;
    setSubmittingProposal(true);
    try {
      const res = await api.post<{ message: string }>('/faculty/marks-submissions', {
        student_id: Number(proposalForm.student_id),
        subject_id: Number(proposalForm.subject_id),
        topic_id: Number(proposalForm.topic_id),
        semester_id: selectedSubject.semester_id,
        ia1: Number(proposalForm.ia1),
        ia2: Number(proposalForm.ia2),
        quiz: Number(proposalForm.quiz),
        assignment: Number(proposalForm.assignment),
        topic_test: Number(proposalForm.topic_test),
        reason: proposalForm.reason.trim() || 'Faculty marks submission',
      });
      showToast(res.data.message, 'success');
      setProposeOpen(false);
      await loadSubmissions();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSubmittingProposal(false);
    }
  };

  const filteredSubmissions = useMemo(() => {
    const list = metaData?.submissions ?? [];
    if (statusFilter === 'ALL') return list;
    return list.filter((s) => s.status === statusFilter);
  }, [metaData, statusFilter]);

  const pendingCount = (metaData?.submissions ?? []).filter((s) => s.status === 'PENDING').length;

  return (
    <div className="space-y-6">
      {/* Governance Notice */}
      <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Admin-Approved Marks Governance
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              You may submit or propose marks updates strictly for your assigned offerings (
              {metaData?.assignedSubjects
                .map((s) =>
                  s.department_code
                    ? `${s.code} · ${s.department_code} Sem ${s.semester_number} · Sec ${s.section || 'ALL'}`
                    : s.code
                )
                .join(', ') || 'None'}
              ). All submissions enter{' '}
              <span className="font-semibold text-amber-800">PENDING</span> status and update official student dashboards once approved by the Administrator.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openProposeModal}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 rounded-lg whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Propose Student Marks
        </button>
      </div>

      {/* Upload Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Upload Marks Batch for Admin Approval</h3>
            <p className="text-xs text-slate-500 mt-1">
              Supports CSV and Excel (.xlsx). Configured max scales: IA1 ({maxMarks.ia1_max}), IA2 ({maxMarks.ia2_max}), Quiz ({maxMarks.quiz_max}), Assignment ({maxMarks.assignment_max}), Topic Test ({maxMarks.topic_test_max}).
            </p>
          </div>
          <button
            type="button"
            onClick={() => exportToCSV('learnpredict_assessment_template.csv', SAMPLE_TEMPLATE_ROWS)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download Sample CSV Template
          </button>
        </div>

        <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-xl p-8 cursor-pointer bg-slate-50/50 transition-colors">
          <Upload className="w-8 h-8 text-blue-600 mb-2" />
          <span className="text-sm font-semibold text-slate-900">
            {fileName ? `Selected: ${fileName}` : 'Choose a CSV or XLSX file to preview'}
          </span>
          <span className="text-xs text-slate-500 mt-1 text-center">
            Required columns: student_id, student_name, usn, department, semester, subject, topic, IA1, IA2, Quiz, Assignment, Topic_Test
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
        </label>

        {missingColumns.length > 0 && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 font-medium">
            Missing required columns: <span className="font-mono">{missingColumns.join(', ')}</span>
          </div>
        )}
      </div>

      {/* Validation & Preview */}
      {rows.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
              <span className="text-slate-700">Total Rows: <span className="font-mono">{rows.length}</span></span>
              <span className="text-emerald-700">Valid: <span className="font-mono">{validRows.length}</span></span>
              <span className="text-amber-700">Flagged / Skipped: <span className="font-mono">{invalidCount}</span></span>
            </div>

            <button
              type="button"
              disabled={validRows.length === 0 || importing}
              onClick={() => void handleConfirmSubmit()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{importing ? 'Submitting...' : `Submit ${validRows.length} Records for Admin Approval`}</span>
            </button>
          </div>

          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold sticky top-0">
                <tr>
                  <th className="py-2.5 px-3">#</th>
                  <th className="py-2.5 px-3">USN</th>
                  <th className="py-2.5 px-3">Student</th>
                  <th className="py-2.5 px-3">Subject · Topic</th>
                  <th className="py-2.5 px-3 text-right">IA1</th>
                  <th className="py-2.5 px-3 text-right">IA2</th>
                  <th className="py-2.5 px-3 text-right">Quiz</th>
                  <th className="py-2.5 px-3 text-right">Assign</th>
                  <th className="py-2.5 px-3 text-right">Test</th>
                  <th className="py-2.5 px-3">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.rowNum} className={r.status !== 'Valid' ? 'bg-red-50/40' : ''}>
                    <td className="py-2 px-3 font-mono text-slate-500">{r.rowNum}</td>
                    <td className="py-2 px-3 font-mono font-medium">{r.usn || '—'}</td>
                    <td className="py-2 px-3 text-slate-900">{r.student_name || '—'}</td>
                    <td className="py-2 px-3 text-slate-700">{r.subject} · {r.topic}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{r.IA1}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{r.IA2}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{r.Quiz}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{r.Assignment}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">{r.Topic_Test}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {r.status === 'Valid' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Valid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700 font-semibold" title={r.issue}>
                          <AlertTriangle className="w-3.5 h-3.5" /> {r.status}: {r.issue}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Server Submission Summary */}
      {importResult && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-600" />
            <h3 className="text-sm font-semibold text-slate-900">Approval Queue Summary</h3>
          </div>
          {importResult.message && <p className="text-xs text-slate-600">{importResult.message}</p>}
          <div className="flex flex-wrap gap-6 text-sm">
            <div>Queued for Approval (Pending): <span className="font-mono font-bold text-amber-700">{importResult.submittedCount}</span></div>
            <div>Update Proposals: <span className="font-mono font-bold text-blue-700">{importResult.updateRequestsCount}</span></div>
            <div>Rejected by Server: <span className="font-mono font-bold text-red-700">{importResult.skippedCount}</span></div>
          </div>
          {importResult.errors.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1 text-xs text-red-700">
              {importResult.errors.map((err, i) => (
                <div key={i}>Row {err.row}: {err.reason}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* My Marks Submission Requests Tracker */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              My Marks Submission Requests {pendingCount > 0 && `(${pendingCount} Pending)`}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Track administrator approval status and review notes for your submitted marks and updates.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-slate-100 p-1 rounded-lg text-xs font-semibold">
              {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1 rounded-md transition-colors ${
                    statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadSubmissions()}
              className="p-2 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg"
              title="Refresh submissions"
              aria-label="Refresh marks submissions"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {loadingSubs ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading submission history...</div>
        ) : filteredSubmissions.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No marks submission requests match this filter yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject · Topic</th>
                  <th className="py-3 px-4">Proposed Marks (IA1/IA2/Q/A/TT)</th>
                  <th className="py-3 px-4 text-right">Avg</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Admin Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubmissions.map((sub) => (
                  <tr key={sub.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{sub.student_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {sub.usn} · Sec {sub.section} · {sub.semester_name}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-blue-700">
                        {sub.subject_code}
                        {sub.department_code ? ` (${sub.department_code})` : ''}
                      </div>
                      <div className="text-slate-700">{sub.topic_name}</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {sub.proposed_ia1} / {sub.proposed_ia2} / {sub.proposed_quiz} / {sub.proposed_assignment} / {sub.proposed_topic_test}
                      {sub.prev_ia1 !== null && (
                        <div className="text-[11px] text-slate-400">
                          Prev: {sub.prev_ia1} / {sub.prev_ia2} / {sub.prev_quiz} / {sub.prev_assignment} / {sub.prev_topic_test}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                      {sub.proposed_average}%
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          sub.status === 'APPROVED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : sub.status === 'REJECTED'
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {sub.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">
                      {sub.admin_comment || (sub.status === 'PENDING' ? 'Awaiting administrator review' : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Propose Single Student Marks Modal */}
      <Modal
        open={proposeOpen}
        title="Propose Student Marks (Requires Admin Approval)"
        onClose={() => setProposeOpen(false)}
      >
        <form onSubmit={handleProposalSubmit} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Subject</label>
              <select
                required
                value={proposalForm.subject_id}
                onChange={(e) => {
                  const nextSubjId = e.target.value;
                  const firstStu = metaData?.enrolledStudents.find((st) => st.subject_id === Number(nextSubjId));
                  const firstTopic = metaData?.topics.find((t) => t.subject_id === Number(nextSubjId));
                  prefillOfficial(
                    nextSubjId,
                    firstStu ? String(firstStu.id) : '',
                    firstTopic ? String(firstTopic.id) : ''
                  );
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {metaData?.assignedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name}
                    {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number} · Sec ${s.section || 'ALL'})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Authorized Semester &amp; Section</label>
              <input
                type="text"
                readOnly
                value={
                  selectedSubject
                    ? `${selectedSubject.semester_name}${selectedSubject.section ? ` · Sec ${selectedSubject.section}` : ''}${selectedSubject.academic_session ? ` · ${selectedSubject.academic_session}` : ''}`
                    : '—'
                }
                className="w-full px-3 py-2 text-sm bg-slate-100 text-slate-700 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Student</label>
              <select
                required
                value={proposalForm.student_id}
                onChange={(e) => prefillOfficial(proposalForm.subject_id, e.target.value, proposalForm.topic_id)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select Student</option>
                {subjectStudents.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.usn} · {st.name}{st.section ? ` (Sec ${st.section})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
              <select
                required
                value={proposalForm.topic_id}
                onChange={(e) => prefillOfficial(proposalForm.subject_id, proposalForm.student_id, e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select Topic</option>
                {subjectTopics.map((t) => (
                  <option key={t.id} value={t.id}>
                    Unit {t.unit_number} · {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {matchingOfficialRecord && (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
              Current Official Marks: <span className="font-mono font-semibold">
                IA1 {matchingOfficialRecord.ia1} · IA2 {matchingOfficialRecord.ia2} · Quiz {matchingOfficialRecord.quiz} · Assign {matchingOfficialRecord.assignment} · Test {matchingOfficialRecord.topic_test}
              </span> ({matchingOfficialRecord.average_score}%)
            </div>
          )}

          <div className="grid grid-cols-5 gap-2">
            {[
              { key: 'ia1' as const, label: `IA1 (/${maxMarks.ia1_max})`, max: maxMarks.ia1_max },
              { key: 'ia2' as const, label: `IA2 (/${maxMarks.ia2_max})`, max: maxMarks.ia2_max },
              { key: 'quiz' as const, label: `Quiz (/${maxMarks.quiz_max})`, max: maxMarks.quiz_max },
              { key: 'assignment' as const, label: `Assign (/${maxMarks.assignment_max})`, max: maxMarks.assignment_max },
              { key: 'topic_test' as const, label: `Test (/${maxMarks.topic_test_max})`, max: maxMarks.topic_test_max },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">{f.label}</label>
                <input
                  type="number"
                  required
                  min={0}
                  max={f.max}
                  step="0.5"
                  value={proposalForm[f.key]}
                  onChange={(e) => setProposalForm({ ...proposalForm, [f.key]: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Submission Reason / Notes</label>
            <textarea
              rows={2}
              required
              value={proposalForm.reason}
              onChange={(e) => setProposalForm({ ...proposalForm, reason: e.target.value })}
              placeholder="e.g. Updated IA2 re-evaluation marks for Unit 2"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProposeOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingProposal}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {submittingProposal ? 'Submitting...' : 'Submit for Admin Approval'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
