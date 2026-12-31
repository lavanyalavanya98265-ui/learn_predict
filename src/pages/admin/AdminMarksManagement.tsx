import React, { useEffect, useState, useCallback, useRef } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  Eye,
  Upload,
  Download,
  History,
  Save,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LoadingState,
  ErrorBanner,
  EmptyState,
  Modal,
  ConfirmDialog,
  PerformanceIndicator,
  exportToCSV,
} from '../../components/UI';
import { AdminFacultySubmissionsPanel } from './AdminFacultySubmissionsPanel';

interface MarksRecord {
  id: number;
  student_id: number;
  subject_id: number;
  topic_id: number;
  semester_id: number;
  academic_year_id: number;
  offering_id?: number | null;
  academic_session?: string;
  attempt_number?: number;
  record_status?: string;
  subject_category?: string;
  regulation?: string;
  enrollment_type?: string;
  ia1: number;
  ia2: number;
  quiz: number;
  assignment: number;
  topic_test: number;
  average_score: number;
  term_phase: 'Current' | 'Previous';
  source: string;
  recorded_at: string;
  student_name: string;
  usn: string;
  section: string;
  department_id: number;
  department_code: string;
  semester_number: number;
  semester_name: string;
  academic_year_label: string;
  subject_code: string;
  subject_name: string;
  topic_name: string;
  unit_number: number;
  subject_overall_average: number;
  performance_category: string;
  risk_level: string;
}

interface MarksFiltersMeta {
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{ id: number; number: number; name: string; academic_year_id: number | null; academic_year_label: string | null; year_number: number | null }>;
  academicYears: Array<{ id: number; label: string; year_number: number; is_current: number }>;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    department_id: number;
    semester_id: number;
    department_code: string;
    semester_name: string;
    semester_number?: number;
    academic_session?: string;
    regulation?: string;
  }>;
  offerings?: Array<{
    id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    department_code: string;
    semester_number: number;
    academic_session: string;
    regulation: string;
  }>;
  sessions?: Array<{ id: number; code: string; name: string; is_current: number }>;
  topics: Array<{ id: number; subject_id: number; name: string; unit_number: number }>;
  students: Array<{ id: number; name: string; usn: string; department_id: number; semester_id: number; academic_year_id: number; department_code: string; semester_name: string }>;
  maxMarks: {
    ia1_max: number;
    ia2_max: number;
    quiz_max: number;
    assignment_max: number;
    topic_test_max: number;
  };
}

interface AuditLogRow {
  id: number;
  assessment_record_id: number | null;
  student_id: number;
  student_name: string;
  usn: string;
  subject_code: string;
  subject_name: string;
  topic_name: string | null;
  semester_name: string;
  action_type: string;
  actor_name: string;
  actor_role: string;
  previous_marks_json: string;
  new_marks_json: string;
  reason: string;
  created_at: string;
}

interface StudentMarksDetail {
  student: {
    id: number;
    name: string;
    usn: string;
    email: string;
    section: string;
    department_code: string;
    department_name: string;
    semester_name: string;
    academic_year_label: string;
  };
  assessmentRecords: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    topic_name: string;
    semester_name: string;
    term_phase: string;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
    source: string;
    recorded_at: string;
  }>;
  academicSummaries: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
    performance_category: string;
    risk_level: string;
  }>;
  auditLogs: Array<{
    id: number;
    subject_code: string;
    topic_name: string | null;
    action_type: string;
    actor_name: string;
    previous_marks_json: string;
    new_marks_json: string;
    reason: string;
    created_at: string;
  }>;
}

interface EditableMarkTarget {
  id: number;
  student_id?: number;
  student_name: string;
  usn: string;
  subject_code: string;
  topic_name: string;
  semester_name: string;
  ia1: number;
  ia2: number;
  quiz: number;
  assignment: number;
  topic_test: number;
}

type ViewMode = 'records' | 'bulk' | 'submissions' | 'audit';

export function AdminMarksManagement() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [viewMode, setViewMode] = useState<ViewMode>('records');
  const [records, setRecords] = useState<MarksRecord[]>([]);
  const [meta, setMeta] = useState<MarksFiltersMeta | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [offeringFilter, setOfferingFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [recordStatusFilter, setRecordStatusFilter] = useState('');
  const [enrollmentTypeFilter, setEnrollmentTypeFilter] = useState('');
  const [termPhase, setTermPhase] = useState<'Current' | 'Previous' | 'all'>('Current');

  // Add / Edit Modals
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    student_id: '',
    subject_id: '',
    topic_id: '',
    topic_name: '',
    semester_id: '',
    term_phase: 'Current' as 'Current' | 'Previous',
    ia1: '0',
    ia2: '0',
    quiz: '0',
    assignment: '0',
    topic_test: '0',
    reason: '',
  });
  const [editTarget, setEditTarget] = useState<EditableMarkTarget | null>(null);
  const [editForm, setEditForm] = useState({
    ia1: '',
    ia2: '',
    quiz: '',
    assignment: '',
    topic_test: '',
    reason: '',
  });
  const [saving, setSaving] = useState(false);

  // Delete Confirm
  const [deleteTarget, setDeleteTarget] = useState<EditableMarkTarget | null>(null);

  // Individual Student Marks Modal
  const [studentDetail, setStudentDetail] = useState<StudentMarksDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [inspectStudentId, setInspectStudentId] = useState('');
  const hasLoadedRef = useRef(false);

  // Bulk inline editor state: recordId -> marks draft
  const [bulkEdits, setBulkEdits] = useState<
    Record<number, { ia1: string; ia2: string; quiz: string; assignment: string; topic_test: string }>
  >({});
  const [bulkReason, setBulkReason] = useState('Bulk assessment verification');
  const [savingBulk, setSavingBulk] = useState(false);

  // Upload CSV/Excel Modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadRows, setUploadRows] = useState<Array<Record<string, unknown>>>([]);
  const [uploadReason, setUploadReason] = useState('Admin spreadsheet upload');
  const [uploadResult, setUploadResult] = useState<{
    insertedCount: number;
    updatedCount: number;
    skippedCount: number;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadMarks = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [marksRes, auditRes] = await Promise.all([
        api.get<{ records: MarksRecord[]; filters: MarksFiltersMeta }>('/admin/marks', {
          params: {
            search: search || undefined,
            departmentId: deptFilter || undefined,
            semesterId: semFilter || undefined,
            academicYearId: yearFilter || undefined,
            subjectId: subjectFilter || undefined,
            offeringId: offeringFilter || undefined,
            academicSession: sessionFilter || undefined,
            recordStatus: recordStatusFilter || undefined,
            enrollmentType: enrollmentTypeFilter || undefined,
            termPhase,
          },
        }),
        api.get<{ logs: AuditLogRow[] }>('/admin/marks/audit', {
          params: {
            subjectId: subjectFilter || undefined,
            limit: 120,
          },
        }),
      ]);
      setRecords(marksRes.data.records);
      setMeta(marksRes.data.filters);
      setAuditLogs(auditRes.data.logs);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, deptFilter, semFilter, yearFilter, subjectFilter, offeringFilter, sessionFilter, recordStatusFilter, enrollmentTypeFilter, termPhase]);

  useEffect(() => {
    void loadMarks(false);
  }, [loadMarks]);

  const refreshStudentDetailIfOpen = useCallback(async (studentId: number) => {
    try {
      const res = await api.get<StudentMarksDetail>(`/admin/marks/student/${studentId}`);
      setStudentDetail(res.data);
    } catch {
      // Ignore silent refresh error
    }
  }, []);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void loadMarks(true);
    if (detailOpen && studentDetail) {
      void refreshStudentDetailIfOpen(studentDetail.student.id);
    }
  }, [syncVersion, modeVersion, loadMarks, detailOpen, studentDetail?.student.id, refreshStudentDetailIfOpen]);

  const pickDefaultSubjectForStudent = useCallback(
    (studentIdStr: string) => {
      const stu = meta?.students.find((s) => String(s.id) === studentIdStr);
      const matchingSub = stu
        ? meta?.subjects.find((sub) => sub.department_id === stu.department_id && sub.semester_id === stu.semester_id) ||
          meta?.subjects.find((sub) => sub.department_id === stu.department_id)
        : undefined;
      const fallbackSub = matchingSub || meta?.subjects[0];
      const firstTopic = fallbackSub ? meta?.topics.find((t) => t.subject_id === fallbackSub.id) : undefined;
      return {
        subjectId: fallbackSub ? String(fallbackSub.id) : '',
        semesterId: fallbackSub ? String(fallbackSub.semester_id) : stu ? String(stu.semester_id) : '',
        topicId: firstTopic ? String(firstTopic.id) : '',
      };
    },
    [meta]
  );

  const openAddModal = (presetStudentId?: number) => {
    const targetStu =
      (presetStudentId ? meta?.students.find((s) => s.id === presetStudentId) : undefined) || meta?.students[0];
    const studentIdStr = targetStu ? String(targetStu.id) : '';
    const defaults = pickDefaultSubjectForStudent(studentIdStr);
    setAddForm({
      student_id: studentIdStr,
      subject_id: defaults.subjectId,
      topic_id: defaults.topicId,
      topic_name: '',
      semester_id: defaults.semesterId,
      term_phase: 'Current',
      ia1: '75',
      ia2: '75',
      quiz: '75',
      assignment: '75',
      topic_test: '75',
      reason: 'Official marks entry',
    });
    setAddOpen(true);
  };

  const openEditModal = (rec: EditableMarkTarget) => {
    setEditTarget(rec);
    setEditForm({
      ia1: String(rec.ia1),
      ia2: String(rec.ia2),
      quiz: String(rec.quiz),
      assignment: String(rec.assignment),
      topic_test: String(rec.topic_test),
      reason: 'Admin marks update',
    });
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const savedStudentId = Number(addForm.student_id);
      const res = await api.post<{ analyticsStatus?: { mlWarning?: string } }>('/admin/marks', {
        student_id: savedStudentId,
        subject_id: Number(addForm.subject_id),
        topic_id: addForm.topic_id ? Number(addForm.topic_id) : undefined,
        topic_name: !addForm.topic_id ? addForm.topic_name : undefined,
        semester_id: addForm.semester_id ? Number(addForm.semester_id) : undefined,
        term_phase: addForm.term_phase,
        ia1: Number(addForm.ia1),
        ia2: Number(addForm.ia2),
        quiz: Number(addForm.quiz),
        assignment: Number(addForm.assignment),
        topic_test: Number(addForm.topic_test),
        reason: addForm.reason,
      });
      showToast('Marks saved and ML/CO analytics updated.', 'success');
      if (res.data.analyticsStatus?.mlWarning) {
        showToast(res.data.analyticsStatus.mlWarning, 'info');
      }
      setAddOpen(false);
      await loadMarks(true);
      if (detailOpen && studentDetail && studentDetail.student.id === savedStudentId) {
        await refreshStudentDetailIfOpen(savedStudentId);
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    try {
      const res = await api.put<{ analyticsStatus?: { mlWarning?: string } }>(`/admin/marks/${editTarget.id}`, {
        ia1: Number(editForm.ia1),
        ia2: Number(editForm.ia2),
        quiz: Number(editForm.quiz),
        assignment: Number(editForm.assignment),
        topic_test: Number(editForm.topic_test),
        reason: editForm.reason,
      });
      showToast(`Updated marks for ${editTarget.student_name} (${editTarget.subject_code}).`, 'success');
      if (res.data.analyticsStatus?.mlWarning) {
        showToast(res.data.analyticsStatus.mlWarning, 'info');
      }
      setEditTarget(null);
      await loadMarks(true);
      if (detailOpen && studentDetail) {
        await refreshStudentDetailIfOpen(studentDetail.student.id);
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/admin/marks/${deleteTarget.id}`, {
        params: { reason: 'Removed incorrect assessment record via Admin Marks Management' },
      });
      showToast('Assessment record deleted and student analytics refreshed.', 'success');
      setDeleteTarget(null);
      await loadMarks(true);
      if (detailOpen && studentDetail) {
        await refreshStudentDetailIfOpen(studentDetail.student.id);
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const openStudentMarks = async (studentId: number) => {
    try {
      const res = await api.get<StudentMarksDetail>(`/admin/marks/student/${studentId}`);
      setStudentDetail(res.data);
      setDetailOpen(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleBulkCellChange = (
    rec: MarksRecord,
    field: 'ia1' | 'ia2' | 'quiz' | 'assignment' | 'topic_test',
    value: string
  ) => {
    setBulkEdits((prev) => {
      const current = prev[rec.id] || {
        ia1: String(rec.ia1),
        ia2: String(rec.ia2),
        quiz: String(rec.quiz),
        assignment: String(rec.assignment),
        topic_test: String(rec.topic_test),
      };
      return {
        ...prev,
        [rec.id]: {
          ...current,
          [field]: value,
        },
      };
    });
  };

  const dirtyBulkCount = Object.keys(bulkEdits).length;

  const handleCommitBulkEdits = async () => {
    if (dirtyBulkCount === 0) return;
    setSavingBulk(true);
    try {
      const updates = Object.entries(bulkEdits).map(([idStr, vals]) => ({
        id: Number(idStr),
        ia1: Number(vals.ia1),
        ia2: Number(vals.ia2),
        quiz: Number(vals.quiz),
        assignment: Number(vals.assignment),
        topic_test: Number(vals.topic_test),
      }));
      const res = await api.post<{ message: string }>('/admin/marks/bulk-update', {
        updates,
        reason: bulkReason || 'Admin bulk inline edit',
        strict: true,
      });
      showToast(res.data.message, 'success');
      setBulkEdits({});
      await loadMarks();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);
    setUploadResult(null);

    try {
      let parsed: Array<Record<string, unknown>> = [];
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        const res = Papa.parse<Record<string, unknown>>(text, { header: true, skipEmptyLines: true });
        parsed = res.data;
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        parsed = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      }
      setUploadRows(parsed);
    } catch {
      showToast('Unable to parse spreadsheet file. Verify CSV/XLSX formatting.', 'error');
    }
  };

  const handleSubmitUpload = async () => {
    if (uploadRows.length === 0) return;
    setUploading(true);
    try {
      const res = await api.post<{
        insertedCount: number;
        updatedCount: number;
        skippedCount: number;
        errors: Array<{ row: number; reason: string }>;
        message: string;
      }>('/admin/marks/bulk-update', {
        updates: uploadRows,
        reason: uploadReason || `Uploaded ${uploadFileName}`,
        strict: false,
      });
      setUploadResult({
        insertedCount: res.data.insertedCount,
        updatedCount: res.data.updatedCount,
        skippedCount: res.data.skippedCount,
        errors: res.data.errors || [],
      });
      showToast(res.data.message, 'success');
      await loadMarks();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

  const maxMarks = meta?.maxMarks || {
    ia1_max: 100,
    ia2_max: 100,
    quiz_max: 100,
    assignment_max: 100,
    topic_test_max: 100,
  };

  const topicsForSelectedAddSubject = meta?.topics.filter((t) => String(t.subject_id) === addForm.subject_id) || [];

  const formatAuditMarks = (jsonStr: string) => {
    try {
      const obj = JSON.parse(jsonStr) as Record<string, unknown>;
      if (obj.deleted) return 'Deleted';
      if (Object.keys(obj).length === 0) return '— (New Entry)';
      return `IA1 ${obj.ia1} · IA2 ${obj.ia2} · Quiz ${obj.quiz} · Assign ${obj.assignment} · Test ${obj.topic_test}`;
    } catch {
      return jsonStr;
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Action Bar & Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit">
            {[
              { id: 'records', label: `All Marks (${records.length})` },
              { id: 'bulk', label: 'Bulk Marks Editor' },
              { id: 'submissions', label: 'Faculty Submissions' },
              { id: 'audit', label: `Audit History (${auditLogs.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id as ViewMode)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  viewMode === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(meta?.students?.length ?? 0) > 0 && (
              <div className="inline-flex items-center gap-1.5">
                <select
                  value={inspectStudentId}
                  onChange={(e) => {
                    const val = e.target.value;
                    setInspectStudentId(val);
                    if (val) void openStudentMarks(Number(val));
                  }}
                  className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white max-w-[220px]"
                  aria-label="Inspect any student marks"
                >
                  <option value="">Inspect Student Marks...</option>
                  {(meta?.students || []).map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.usn} · {st.name} ({st.department_code} {st.semester_name})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setUploadRows([]);
                setUploadFileName('');
                setUploadResult(null);
                setUploadOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload CSV / Excel</span>
            </button>
            <button
              type="button"
              onClick={() =>
                exportToCSV(
                  'admin_academic_marks.csv',
                  records.map((r) => ({
                    USN: r.usn,
                    Student_Name: r.student_name,
                    Department: r.department_code,
                    Semester: r.semester_name,
                    Academic_Year: r.academic_year_label,
                    Academic_Session: r.academic_session || '2026-27',
                    Regulation: r.regulation || 'R2022',
                    Subject_Code: r.subject_code,
                    Subject_Name: r.subject_name,
                    Topic: r.topic_name,
                    Enrollment_Type: r.enrollment_type || 'Regular',
                    Attempt: r.attempt_number ?? 1,
                    Record_Status: r.record_status || 'Active',
                    Term_Phase: r.term_phase,
                    IA1: r.ia1,
                    IA2: r.ia2,
                    Quiz: r.quiz,
                    Assignment: r.assignment,
                    Topic_Test: r.topic_test,
                    Average: r.average_score,
                    Category: r.performance_category,
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Marks</span>
            </button>
          </div>
        </div>

        {/* Multi-Dimensional Filter Controls */}
        {viewMode !== 'audit' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, USN, subject..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by department"
            >
              <option value="">All Departments</option>
              {(meta?.departments || []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>

            <select
              value={semFilter}
              onChange={(e) => setSemFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by semester"
            >
              <option value="">All 8 Semesters</option>
              {(meta?.semesters || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} {s.academic_year_label ? `(${s.academic_year_label})` : ''}
                </option>
              ))}
            </select>

            <select
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by academic year"
            >
              <option value="">All Academic Years</option>
              {(meta?.academicYears || []).map((ay) => (
                <option key={ay.id} value={ay.id}>
                  {ay.label}
                </option>
              ))}
            </select>

            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by subject"
            >
              <option value="">All Subjects</option>
              {(meta?.subjects || []).map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.code} · {sub.name} ({sub.department_code} · Sem {sub.semester_number ?? '?'})
                </option>
              ))}
            </select>

            <select
              value={offeringFilter}
              onChange={(e) => setOfferingFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by curriculum offering"
            >
              <option value="">All Curriculum Offerings</option>
              {(meta?.offerings || []).map((off) => (
                <option key={off.id} value={off.id}>
                  {off.department_code} · Sem {off.semester_number} · {off.subject_code} ({off.academic_session})
                </option>
              ))}
            </select>

            <select
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by academic session"
            >
              <option value="">All Sessions</option>
              {(meta?.sessions || []).map((s) => (
                <option key={s.id} value={s.code}>
                  Session {s.code}
                </option>
              ))}
            </select>

            <select
              value={recordStatusFilter}
              onChange={(e) => setRecordStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by record status"
            >
              <option value="">All Record Statuses</option>
              <option value="Active">Active</option>
              <option value="Completed">Completed (Historical)</option>
              <option value="Backlog">Backlog</option>
            </select>

            <select
              value={enrollmentTypeFilter}
              onChange={(e) => setEnrollmentTypeFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by enrollment type"
            >
              <option value="">All Enrollment Types</option>
              <option value="Regular">Regular</option>
              <option value="Backlog">Backlog</option>
              <option value="Improvement">Improvement</option>
            </select>

            <select
              value={termPhase}
              onChange={(e) => setTermPhase(e.target.value as 'Current' | 'Previous' | 'all')}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by term phase"
            >
              <option value="Current">Current Term</option>
              <option value="Previous">Previous Term</option>
              <option value="all">All Phases</option>
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            Configured Max Marks: IA1 ({maxMarks.ia1_max}) · IA2 ({maxMarks.ia2_max}) · Quiz ({maxMarks.quiz_max}) · Assignment ({maxMarks.assignment_max}) · Topic Test ({maxMarks.topic_test_max})
          </span>
          <span>Direct Admin edits immediately update official records, ML predictions, CO attainment, and notify students.</span>
        </div>
      </div>

      {loading ? (
        <LoadingState message="Loading official student marks..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadMarks()} />
      ) : viewMode === 'records' ? (
        records.length === 0 ? (
          <EmptyState
            title="No academic marks match these filters"
            description="Adjust your department, semester, or subject filters, or add new student marks."
            action={
              <button
                type="button"
                onClick={() => openAddModal()}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg"
              >
                Add Student Marks
              </button>
            }
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Subject &amp; Topic</th>
                    <th className="py-3 px-3 text-right">IA1</th>
                    <th className="py-3 px-3 text-right">IA2</th>
                    <th className="py-3 px-3 text-right">Quiz</th>
                    <th className="py-3 px-3 text-right">Assign</th>
                    <th className="py-3 px-3 text-right">Test</th>
                    <th className="py-3 px-3 text-right">Avg</th>
                    <th className="py-3 px-4">ML Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {records.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{r.student_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {r.usn} · {r.department_code} · {r.semester_name}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">
                          <span className="font-mono font-semibold text-blue-700">{r.subject_code}</span> · {r.topic_name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {r.subject_name} · {r.term_phase} · {r.academic_session || '2026-27'} · {r.enrollment_type || 'Regular'} (Att #{r.attempt_number ?? 1}) ·{' '}
                          <span className={r.record_status === 'Completed' ? 'text-emerald-700 font-semibold' : r.record_status === 'Backlog' ? 'text-amber-700 font-semibold' : ''}>
                            {r.record_status || 'Active'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">{r.ia1}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">{r.ia2}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">{r.quiz}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">{r.assignment}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">{r.topic_test}</td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {r.average_score}%
                      </td>
                      <td className="py-3 px-4">
                        <PerformanceIndicator label={r.performance_category} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void openStudentMarks(r.student_id)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded"
                            title="View full student marks & history"
                            aria-label={`View marks for ${r.student_name}`}
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(r)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                            title="Edit marks"
                            aria-label={`Edit marks for ${r.student_name}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                            title="Delete marks record"
                            aria-label={`Delete marks record #${r.id}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : viewMode === 'bulk' ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex-1">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Bulk Update Audit Reason ({dirtyBulkCount} modified row{dirtyBulkCount === 1 ? '' : 's'})
              </label>
              <input
                type="text"
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                className="w-full max-w-md px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                placeholder="Reason for bulk marks modification"
              />
            </div>
            <div className="flex items-center gap-2">
              {dirtyBulkCount > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkEdits({})}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Discard Changes
                </button>
              )}
              <button
                type="button"
                disabled={dirtyBulkCount === 0 || savingBulk}
                onClick={() => void handleCommitBulkEdits()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingBulk ? 'Saving...' : `Save Bulk Changes (${dirtyBulkCount})`}</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Subject · Topic</th>
                    <th className="py-3 px-2 text-right">IA1 ({maxMarks.ia1_max})</th>
                    <th className="py-3 px-2 text-right">IA2 ({maxMarks.ia2_max})</th>
                    <th className="py-3 px-2 text-right">Quiz ({maxMarks.quiz_max})</th>
                    <th className="py-3 px-2 text-right">Assign ({maxMarks.assignment_max})</th>
                    <th className="py-3 px-2 text-right">Test ({maxMarks.topic_test_max})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {records.slice(0, 120).map((r) => {
                    const draft = bulkEdits[r.id];
                    const isDirty = Boolean(draft);
                    return (
                      <tr key={r.id} className={isDirty ? 'bg-blue-50/50' : 'hover:bg-slate-50/60'}>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">{r.student_name}</div>
                          <div className="font-mono text-[11px] text-slate-500">{r.usn}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-mono font-semibold text-blue-700">{r.subject_code}</div>
                          <div className="text-[11px] text-slate-600">{r.topic_name}</div>
                        </td>
                        {(['ia1', 'ia2', 'quiz', 'assignment', 'topic_test'] as const).map((field) => {
                          const maxVal =
                            field === 'ia1'
                              ? maxMarks.ia1_max
                              : field === 'ia2'
                                ? maxMarks.ia2_max
                                : field === 'quiz'
                                  ? maxMarks.quiz_max
                                  : field === 'assignment'
                                    ? maxMarks.assignment_max
                                    : maxMarks.topic_test_max;
                          const val = draft ? draft[field] : String(r[field]);
                          return (
                            <td key={field} className="py-2 px-2 text-right">
                              <input
                                type="number"
                                min={0}
                                max={maxVal}
                                step="0.5"
                                value={val}
                                onChange={(e) => handleBulkCellChange(r, field, e.target.value)}
                                className="w-20 px-2 py-1 text-right font-mono text-xs border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : viewMode === 'submissions' ? (
        <AdminFacultySubmissionsPanel
          departments={meta?.departments || []}
          semesters={meta?.semesters || []}
          refreshKey={syncVersion + modeVersion}
          onInspectSubjectMarks={(subId) => {
            setSubjectFilter(String(subId));
            setViewMode('records');
          }}
        />
      ) : auditLogs.length === 0 ? (
        <EmptyState
          title="No marks audit entries recorded yet"
          description="Every direct admin add, edit, deletion, bulk import, and approved faculty or student correction request is logged here."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2 text-xs font-semibold text-slate-700">
            <History className="w-4 h-4 text-blue-600" />
            <span>Marks Modification Audit Trail</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/50">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Student &amp; Subject</th>
                  <th className="py-3 px-4">Previous Marks</th>
                  <th className="py-3 px-4">Updated Marks</th>
                  <th className="py-3 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {log.created_at}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{log.actor_name}</div>
                      <div className="text-[11px] text-slate-500 uppercase">{log.actor_role}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                      {log.action_type.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">
                        {log.student_name} <span className="font-mono text-slate-500">({log.usn})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {log.subject_code} · {log.topic_name || 'Topic'} · {log.semester_name}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {formatAuditMarks(log.previous_marks_json)}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] font-semibold text-slate-900">
                      {formatAuditMarks(log.new_marks_json)}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">{log.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add Marks Modal */}
      <Modal open={addOpen} title="Add Official Student Marks" onClose={() => setAddOpen(false)} maxWidth="max-w-xl">
        <form onSubmit={handleSaveAdd} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Student</label>
              <select
                required
                value={addForm.student_id}
                onChange={(e) => {
                  const nextStudentId = e.target.value;
                  const defaults = pickDefaultSubjectForStudent(nextStudentId);
                  setAddForm({
                    ...addForm,
                    student_id: nextStudentId,
                    subject_id: defaults.subjectId,
                    semester_id: defaults.semesterId,
                    topic_id: defaults.topicId,
                  });
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {(meta?.students || []).map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.usn} · {st.name} ({st.department_code} · {st.semester_name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
              <select
                required
                value={addForm.subject_id}
                onChange={(e) => {
                  const nextSubId = e.target.value;
                  const sub = meta?.subjects.find((s) => String(s.id) === nextSubId);
                  const firstTopic = meta?.topics.find((t) => String(t.subject_id) === nextSubId);
                  setAddForm({
                    ...addForm,
                    subject_id: nextSubId,
                    semester_id: sub ? String(sub.semester_id) : addForm.semester_id,
                    topic_id: firstTopic ? String(firstTopic.id) : '',
                  });
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {(() => {
                  const selectedStu = meta?.students.find((s) => String(s.id) === addForm.student_id);
                  const allSubs = meta?.subjects || [];
                  const cohortSubs = selectedStu
                    ? allSubs.filter(
                        (sub) => sub.department_id === selectedStu.department_id && sub.semester_id === selectedStu.semester_id
                      )
                    : [];
                  const cohortIds = new Set(cohortSubs.map((s) => s.id));
                  const otherSubs = allSubs.filter((sub) => !cohortIds.has(sub.id));
                  return (
                    <>
                      {cohortSubs.length > 0 && (
                        <optgroup label="Student's Current Semester Subjects">
                          {cohortSubs.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              {sub.code} · {sub.name} ({sub.semester_name})
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherSubs.length > 0 && (
                        <optgroup label={cohortSubs.length > 0 ? 'Other Department / Semester Subjects' : 'All Subjects'}>
                          {otherSubs.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              {sub.code} · {sub.name} ({sub.department_code} · {sub.semester_name})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </>
                  );
                })()}
              </select>
            </div>
          </div>

          {(() => {
            const matchedSem = meta?.semesters.find((s) => String(s.id) === addForm.semester_id);
            const selectedStu = meta?.students.find((s) => String(s.id) === addForm.student_id);
            if (!matchedSem && !selectedStu) return null;
            return (
              <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600">
                {selectedStu && (
                  <span>
                    Cohort: <strong className="text-slate-900">{selectedStu.department_code} · {selectedStu.semester_name}</strong>
                  </span>
                )}
                {matchedSem && (
                  <span>
                    · Target Semester: <strong className="text-blue-700">{matchedSem.name}</strong>
                    {matchedSem.academic_year_label ? ` (${matchedSem.academic_year_label})` : ''}
                  </span>
                )}
              </div>
            );
          })()}

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
              <select
                value={addForm.topic_id}
                onChange={(e) => setAddForm({ ...addForm, topic_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {topicsForSelectedAddSubject.map((t) => (
                  <option key={t.id} value={t.id}>
                    Unit {t.unit_number}: {t.name}
                  </option>
                ))}
                <option value="">+ Enter New Topic Name</option>
              </select>
              {!addForm.topic_id && (
                <input
                  type="text"
                  required
                  value={addForm.topic_name}
                  onChange={(e) => setAddForm({ ...addForm, topic_name: e.target.value })}
                  placeholder="New topic title..."
                  className="mt-2 w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Term Phase</label>
              <select
                value={addForm.term_phase}
                onChange={(e) => setAddForm({ ...addForm, term_phase: e.target.value as 'Current' | 'Previous' })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Current">Current</option>
                <option value="Previous">Previous</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-2">
            {[
              { key: 'ia1', label: 'IA1', max: maxMarks.ia1_max },
              { key: 'ia2', label: 'IA2', max: maxMarks.ia2_max },
              { key: 'quiz', label: 'Quiz', max: maxMarks.quiz_max },
              { key: 'assignment', label: 'Assign', max: maxMarks.assignment_max },
              { key: 'topic_test', label: 'Test', max: maxMarks.topic_test_max },
            ].map((f) => (
              <div key={f.key}>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {f.label} <span className="text-slate-400">(0–{f.max})</span>
                </label>
                <input
                  type="number"
                  required
                  min={0}
                  max={f.max}
                  step="0.5"
                  value={addForm[f.key as keyof typeof addForm] as string}
                  onChange={(e) => setAddForm({ ...addForm, [f.key]: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Audit Reason</label>
            <input
              type="text"
              value={addForm.reason}
              onChange={(e) => setAddForm({ ...addForm, reason: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              placeholder="e.g. Official IA1 & Lab entry"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Official Marks'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Marks Modal */}
      <Modal
        open={Boolean(editTarget)}
        title={editTarget ? `Edit Marks · ${editTarget.student_name} (${editTarget.subject_code})` : 'Edit Marks'}
        onClose={() => setEditTarget(null)}
      >
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <span className="font-semibold text-slate-900">{editTarget.usn}</span> · {editTarget.semester_name} ·{' '}
              <span className="font-medium text-slate-800">{editTarget.topic_name}</span>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {[
                { key: 'ia1', label: 'IA1', max: maxMarks.ia1_max },
                { key: 'ia2', label: 'IA2', max: maxMarks.ia2_max },
                { key: 'quiz', label: 'Quiz', max: maxMarks.quiz_max },
                { key: 'assignment', label: 'Assign', max: maxMarks.assignment_max },
                { key: 'topic_test', label: 'Test', max: maxMarks.topic_test_max },
              ].map((f) => (
                <div key={f.key}>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    {f.label} <span className="text-slate-400">/{f.max}</span>
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    max={f.max}
                    step="0.5"
                    value={editForm[f.key as keyof typeof editForm]}
                    onChange={(e) => setEditForm({ ...editForm, [f.key]: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Reason for Marks Change</label>
              <input
                type="text"
                required
                value={editForm.reason}
                onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                placeholder="e.g. Verified re-evaluation sheet"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
              >
                {saving ? 'Updating...' : 'Update Official Marks'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Individual Student Marks & Audit Modal */}
      <Modal
        open={detailOpen}
        title={studentDetail ? `${studentDetail.student.name} · ${studentDetail.student.usn}` : 'Student Marks Detail'}
        onClose={() => setDetailOpen(false)}
        maxWidth="max-w-4xl"
      >
        {studentDetail && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pb-3 border-b border-slate-200">
              <div>
                <div className="text-slate-500">Department</div>
                <div className="font-semibold text-slate-900">{studentDetail.student.department_code}</div>
              </div>
              <div>
                <div className="text-slate-500">Semester &amp; Section</div>
                <div className="font-semibold text-slate-900">
                  {studentDetail.student.semester_name} · Sec {studentDetail.student.section}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Academic Year</div>
                <div className="font-semibold text-slate-900">{studentDetail.student.academic_year_label}</div>
              </div>
              <div>
                <div className="text-slate-500">Email</div>
                <div className="font-medium text-slate-700 truncate">{studentDetail.student.email}</div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                  Subject Summaries &amp; ML Classification
                </h4>
                <button
                  type="button"
                  onClick={() => openAddModal(studentDetail.student.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Marks for Student</span>
                </button>
              </div>
              {studentDetail.academicSummaries.length === 0 ? (
                <div className="text-xs text-slate-500 border border-slate-200 rounded-lg p-4 bg-slate-50">
                  No official marks have been recorded for this student yet. Click &ldquo;Add Marks for Student&rdquo; above to enter marks.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="py-2 px-3">Subject</th>
                        <th className="py-2 px-3 text-right">IA1</th>
                        <th className="py-2 px-3 text-right">IA2</th>
                        <th className="py-2 px-3 text-right">Quiz</th>
                        <th className="py-2 px-3 text-right">Assign</th>
                        <th className="py-2 px-3 text-right">Test</th>
                        <th className="py-2 px-3 text-right">Overall</th>
                        <th className="py-2 px-3">ML Category</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentDetail.academicSummaries.map((ar) => (
                        <tr key={ar.id}>
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {ar.subject_code} · {ar.subject_name}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{ar.ia1_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{ar.ia2_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{ar.quiz_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{ar.assignment_avg}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">{ar.topic_test_avg}</td>
                          <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">{ar.overall_average}%</td>
                          <td className="py-2 px-3">
                            <PerformanceIndicator label={ar.performance_category} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {studentDetail.assessmentRecords.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-2">
                  Topic-Wise Assessment Records ({studentDetail.assessmentRecords.length})
                </h4>
                <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2 px-3">Subject · Topic</th>
                        <th className="py-2 px-2 text-right">IA1</th>
                        <th className="py-2 px-2 text-right">IA2</th>
                        <th className="py-2 px-2 text-right">Quiz</th>
                        <th className="py-2 px-2 text-right">Assign</th>
                        <th className="py-2 px-2 text-right">Test</th>
                        <th className="py-2 px-2 text-right">Avg</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentDetail.assessmentRecords.map((rec) => {
                        const target: EditableMarkTarget = {
                          id: rec.id,
                          student_id: studentDetail.student.id,
                          student_name: studentDetail.student.name,
                          usn: studentDetail.student.usn,
                          subject_code: rec.subject_code,
                          topic_name: rec.topic_name,
                          semester_name: rec.semester_name,
                          ia1: rec.ia1,
                          ia2: rec.ia2,
                          quiz: rec.quiz,
                          assignment: rec.assignment,
                          topic_test: rec.topic_test,
                        };
                        return (
                          <tr key={rec.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3">
                              <span className="font-mono font-semibold text-blue-700">{rec.subject_code}</span> · {rec.topic_name}
                              <span className="text-[11px] text-slate-400 ml-1">({rec.semester_name})</span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">{rec.ia1}</td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">{rec.ia2}</td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">{rec.quiz}</td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">{rec.assignment}</td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">{rec.topic_test}</td>
                            <td className="py-2 px-2 text-right font-mono font-bold tabular-nums">{rec.average_score}%</td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(target)}
                                  className="p-1 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                                  title="Edit topic marks"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(target)}
                                  className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded"
                                  title="Delete topic marks"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {studentDetail.auditLogs.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-slate-800 uppercase tracking-wide mb-2">
                  Recent Marks Audit Trail
                </h4>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {studentDetail.auditLogs.map((l) => (
                    <div key={l.id} className="text-xs border border-slate-200 rounded-lg p-2.5 bg-slate-50/70">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {l.subject_code} · {l.topic_name || 'Assessment'} ({l.action_type.replace(/_/g, ' ')})
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">{l.created_at}</span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-1">
                        By {l.actor_name} · {l.reason || 'Official marks update'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Upload CSV / Excel Marks Modal */}
      <Modal
        open={uploadOpen}
        title="Upload CSV / Excel Academic Marks"
        onClose={() => setUploadOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
            <div className="text-xs text-slate-600">
              Columns: <span className="font-mono text-slate-800">usn, subject_code, topic, IA1, IA2, Quiz, Assignment, Topic_Test</span>
            </div>
            <button
              type="button"
              onClick={() =>
                exportToCSV('admin_marks_upload_template.csv', [
                  {
                    usn: '1LP24CS001',
                    subject_code: 'CS501',
                    topic: 'Gradient Descent & Optimization',
                    IA1: 82,
                    IA2: 85,
                    Quiz: 80,
                    Assignment: 88,
                    Topic_Test: 84,
                    term_phase: 'Current',
                  },
                ])
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50"
            >
              <Download className="w-3.5 h-3.5" />
              Sample CSV
            </button>
          </div>

          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={(e) => void handleUploadFile(e)}
            className="block w-full text-xs text-slate-600 file:mr-4 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
          />

          {uploadRows.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-medium text-slate-700">
                Loaded <span className="font-mono font-bold">{uploadRows.length}</span> rows from{' '}
                <span className="font-mono">{uploadFileName}</span>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Audit Reason</label>
                <input
                  type="text"
                  value={uploadReason}
                  onChange={(e) => setUploadReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div className="max-h-48 overflow-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">USN / ID</th>
                      <th className="py-2 px-3">Subject</th>
                      <th className="py-2 px-3">Topic</th>
                      <th className="py-2 px-3 text-right">IA1</th>
                      <th className="py-2 px-3 text-right">IA2</th>
                      <th className="py-2 px-3 text-right">Quiz</th>
                      <th className="py-2 px-3 text-right">Assign</th>
                      <th className="py-2 px-3 text-right">Test</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {uploadRows.slice(0, 20).map((r, i) => (
                      <tr key={i}>
                        <td className="py-1.5 px-3 font-mono">{String(r.usn || r.student_id || '')}</td>
                        <td className="py-1.5 px-3 font-mono">{String(r.subject_code || r.subject || '')}</td>
                        <td className="py-1.5 px-3">{String(r.topic || r.topic_name || '')}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{String(r.IA1 ?? r.ia1 ?? '')}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{String(r.IA2 ?? r.ia2 ?? '')}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{String(r.Quiz ?? r.quiz ?? '')}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{String(r.Assignment ?? r.assignment ?? '')}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{String(r.Topic_Test ?? r.topic_test ?? '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {uploadResult && (
            <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  Inserted {uploadResult.insertedCount}, Updated {uploadResult.updatedCount}, Skipped{' '}
                  {uploadResult.skippedCount}
                </span>
              </div>
              {uploadResult.errors.length > 0 && (
                <div className="text-red-700 space-y-1 max-h-28 overflow-y-auto">
                  {uploadResult.errors.map((errItem, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Row {errItem.row}: {errItem.reason}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
            >
              Close
            </button>
            <button
              type="button"
              disabled={uploadRows.length === 0 || uploading}
              onClick={() => void handleSubmitUpload()}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
            >
              {uploading ? 'Publishing...' : 'Publish Uploaded Marks'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Official Assessment Record"
        confirmLabel="Delete Record"
        description={`Delete official ${deleteTarget?.subject_code} (${deleteTarget?.topic_name}) marks for ${deleteTarget?.student_name} (${deleteTarget?.usn})? This action logs to the audit trail and recalculates student analytics.`}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
