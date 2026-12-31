import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  Search,
  Plus,
  Pencil,
  Upload,
  Download,
  History,
  Save,
  BookOpen,
  Users,
  CheckCircle2,
  AlertTriangle,
  BarChart3,
  ShieldCheck,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LoadingState,
  ErrorBanner,
  EmptyState,
  Modal,
  PerformanceIndicator,
  exportToCSV,
} from '../../components/UI';

interface AssignedSubject {
  id: number;
  code: string;
  name: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  academic_year_id: number | null;
  academic_year_label: string;
  academic_session: string;
  regulation: string;
  section_label: string;
  topic_ids: number[];
  enrolled_count: number;
  graded_students_count: number;
  records_count: number;
  average_score: number;
  last_updated_at: string | null;
  last_updated_by: string | null;
  last_updated_role: string | null;
}

interface EnrolledStudent {
  id: number;
  user_id: number | null;
  name: string;
  usn: string;
  email: string;
  section: string;
  department_id: number;
  department_code: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
}

interface MarksRecord {
  id: number;
  student_id: number;
  subject_id: number;
  topic_id: number;
  semester_id: number;
  academic_year_id: number;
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
  department_code: string;
  semester_name: string;
  subject_code: string;
  subject_name: string;
  topic_name: string;
  unit_number: number;
  subject_overall_average: number;
  performance_category: string;
  risk_level: string;
}

interface StudentSummary {
  id: number;
  student_id: number;
  subject_id: number;
  student_name: string;
  usn: string;
  section: string;
  subject_code: string;
  subject_name: string;
  overall_average: number;
  performance_category: string;
  risk_level: string;
}

interface TopicOption {
  id: number;
  subject_id: number;
  name: string;
  unit_number: number;
  subject_code: string;
}

interface AnalyticsData {
  enrolledStudents: number;
  gradedStudents: number;
  completionPct: number;
  subjectAverage: number;
  atRiskCount: number;
  highPerformersCount: number;
  componentAverages: {
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
  };
  tierDistribution: Array<{ category: string; count: number }>;
  weakTopics: Array<{
    topic_id: number;
    topic_name: string;
    subject_code: string;
    avg_score: number;
    below_count: number;
  }>;
}

interface MaxMarks {
  ia1_max: number;
  ia2_max: number;
  quiz_max: number;
  assignment_max: number;
  topic_test_max: number;
}

interface AuditLogRow {
  id: number;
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

interface MarksApiResponse {
  assignedSubjects: AssignedSubject[];
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{ id: number; number: number; name: string; academic_year_label: string }>;
  selectedSubjectId: number | null;
  students: EnrolledStudent[];
  records: MarksRecord[];
  studentSummaries: StudentSummary[];
  topics: TopicOption[];
  analytics: AnalyticsData;
  maxMarks: MaxMarks;
}

type ViewTab = 'records' | 'roster' | 'bulk' | 'upload' | 'audit';

export function FacultyMarksManagement() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();

  const [data, setData] = useState<MarksApiResponse | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [activeTab, setActiveTab] = useState<ViewTab>('records');
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [termPhase, setTermPhase] = useState<'Current' | 'Previous' | 'all'>('Current');
  const [search, setSearch] = useState('');

  const hasLoadedRef = useRef(false);

  // Add Marks Modal
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState({
    student_id: '',
    subject_id: '',
    topic_id: '',
    term_phase: 'Current' as 'Current' | 'Previous',
    ia1: '0',
    ia2: '0',
    quiz: '0',
    assignment: '0',
    topic_test: '0',
    reason: 'Faculty internal assessment entry',
  });

  // Edit Marks Modal
  const [editTarget, setEditTarget] = useState<MarksRecord | null>(null);
  const [editForm, setEditForm] = useState({
    ia1: '',
    ia2: '',
    quiz: '',
    assignment: '',
    topic_test: '',
    reason: '',
  });
  const [saving, setSaving] = useState(false);

  // Bulk inline editor
  const [bulkEdits, setBulkEdits] = useState<
    Record<number, { ia1: string; ia2: string; quiz: string; assignment: string; topic_test: string }>
  >({});
  const [bulkReason, setBulkReason] = useState('Faculty bulk marks verification');
  const [savingBulk, setSavingBulk] = useState(false);

  // Upload CSV/Excel state
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadRows, setUploadRows] = useState<Array<Record<string, unknown>>>([]);
  const [uploadReason, setUploadReason] = useState('Faculty spreadsheet marks upload');
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<{
    insertedCount: number;
    updatedCount: number;
    skippedCount: number;
    unauthorizedCount: number;
    errors: Array<{ row: number; reason: string }>;
  } | null>(null);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError('');
      }
      try {
        const [marksRes, auditRes] = await Promise.all([
          api.get<MarksApiResponse>('/faculty/marks', {
            params: {
              departmentId: deptFilter || undefined,
              semesterId: semFilter || undefined,
              subjectId: selectedSubjectId || undefined,
              termPhase,
              search: search || undefined,
            },
          }),
          api.get<{ logs: AuditLogRow[] }>('/faculty/marks/audit', {
            params: {
              subjectId: selectedSubjectId || undefined,
              limit: 120,
            },
          }),
        ]);
        setData(marksRes.data);
        setAuditLogs(auditRes.data.logs);
        hasLoadedRef.current = true;
        setError('');

        // Auto-select the first assigned subject once on initial load so upload/add are immediately ready
        if (!selectedSubjectId && marksRes.data.assignedSubjects.length > 0 && !deptFilter && !semFilter) {
          setSelectedSubjectId(String(marksRes.data.assignedSubjects[0].id));
        }
      } catch (err) {
        if (!silent) setError(getErrorMessage(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [deptFilter, semFilter, selectedSubjectId, termPhase, search]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void loadData(true);
  }, [syncVersion, modeVersion, loadData]);

  const assignedSubjects = data?.assignedSubjects || [];
  const filteredSubjects = useMemo(() => {
    return assignedSubjects.filter((s) => {
      if (deptFilter && String(s.department_id) !== deptFilter) return false;
      if (semFilter && String(s.semester_id) !== semFilter) return false;
      return true;
    });
  }, [assignedSubjects, deptFilter, semFilter]);

  const activeSubject = useMemo(
    () => assignedSubjects.find((s) => String(s.id) === selectedSubjectId) || null,
    [assignedSubjects, selectedSubjectId]
  );

  const maxMarks: MaxMarks = data?.maxMarks || {
    ia1_max: 100,
    ia2_max: 100,
    quiz_max: 100,
    assignment_max: 100,
    topic_test_max: 100,
  };

  const studentsById = useMemo(() => {
    const map = new Map<string, EnrolledStudent[]>();
    for (const s of data?.students || []) {
      const key = String(s.subject_id);
      const list = map.get(key) || [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  }, [data?.students]);

  const topicsBySubjectId = useMemo(() => {
    const map = new Map<string, TopicOption[]>();
    for (const t of data?.topics || []) {
      const key = String(t.subject_id);
      const list = map.get(key) || [];
      list.push(t);
      map.set(key, list);
    }
    return map;
  }, [data?.topics]);

  const gradedByStudentSubject = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of data?.records || []) {
      const key = `${r.student_id}:${r.subject_id}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [data?.records]);

  const summaryByStudentSubject = useMemo(() => {
    const map = new Map<string, StudentSummary>();
    for (const sr of data?.studentSummaries || []) {
      map.set(`${sr.student_id}:${sr.subject_id}`, sr);
    }
    return map;
  }, [data?.studentSummaries]);

  const openAddModal = (presetStudentId?: number, presetSubjectId?: number) => {
    const subId = presetSubjectId
      ? String(presetSubjectId)
      : selectedSubjectId || (filteredSubjects[0] ? String(filteredSubjects[0].id) : '');
    const subStudents = studentsById.get(subId) || [];
    const stuId = presetStudentId ? String(presetStudentId) : subStudents[0] ? String(subStudents[0].id) : '';
    const subTopics = topicsBySubjectId.get(subId) || [];
    const topId = subTopics[0] ? String(subTopics[0].id) : '';

    setAddForm({
      student_id: stuId,
      subject_id: subId,
      topic_id: topId,
      term_phase: 'Current',
      ia1: '0',
      ia2: '0',
      quiz: '0',
      assignment: '0',
      topic_test: '0',
      reason: 'Faculty internal assessment entry',
    });
    setAddOpen(true);
  };

  const handleSaveAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.student_id || !addForm.subject_id || !addForm.topic_id) {
      showToast('Select an enrolled student, assigned subject, and topic.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await api.post<{ message: string }>('/faculty/marks', {
        student_id: Number(addForm.student_id),
        subject_id: Number(addForm.subject_id),
        topic_id: Number(addForm.topic_id),
        term_phase: addForm.term_phase,
        ia1: Number(addForm.ia1),
        ia2: Number(addForm.ia2),
        quiz: Number(addForm.quiz),
        assignment: Number(addForm.assignment),
        topic_test: Number(addForm.topic_test),
        reason: addForm.reason,
      });
      showToast(res.data.message || 'Marks saved.', 'success');
      setAddOpen(false);
      await loadData(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openEditModal = (rec: MarksRecord) => {
    setEditTarget(rec);
    setEditForm({
      ia1: String(rec.ia1),
      ia2: String(rec.ia2),
      quiz: String(rec.quiz),
      assignment: String(rec.assignment),
      topic_test: String(rec.topic_test),
      reason: '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setSaving(true);
    try {
      const res = await api.put<{ message: string }>(`/faculty/marks/${editTarget.id}`, {
        ia1: Number(editForm.ia1),
        ia2: Number(editForm.ia2),
        quiz: Number(editForm.quiz),
        assignment: Number(editForm.assignment),
        topic_test: Number(editForm.topic_test),
        reason: editForm.reason.trim() || 'Faculty updated marks',
      });
      showToast(res.data.message || 'Marks updated.', 'success');
      setEditTarget(null);
      await loadData(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const dirtyBulkCount = Object.keys(bulkEdits).length;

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
        [rec.id]: { ...current, [field]: value },
      };
    });
  };

  const handleCommitBulkEdits = async () => {
    const entries = Object.entries(bulkEdits);
    if (entries.length === 0) return;
    setSavingBulk(true);
    try {
      const rows = entries.map(([recId, vals]) => ({
        recordId: Number(recId),
        ia1: Number(vals.ia1),
        ia2: Number(vals.ia2),
        quiz: Number(vals.quiz),
        assignment: Number(vals.assignment),
        topic_test: Number(vals.topic_test),
      }));
      const res = await api.post<{ message: string; errors: Array<{ row: number; reason: string }> }>(
        '/faculty/marks/bulk-update',
        {
          selectedSubjectId: selectedSubjectId ? Number(selectedSubjectId) : undefined,
          reason: bulkReason.trim() || 'Faculty inline bulk marks update',
          rows,
        }
      );
      showToast(res.data.message, res.data.errors?.length ? 'info' : 'success');
      setBulkEdits({});
      await loadData(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSavingBulk(false);
    }
  };

  const handleDownloadTemplate = () => {
    if (!activeSubject) {
      showToast('Select an assigned subject first to download its roster template.', 'info');
      return;
    }
    const enrolled = studentsById.get(String(activeSubject.id)) || [];
    const subTopics = topicsBySubjectId.get(String(activeSubject.id)) || [];
    const defaultTopic = subTopics[0]?.name || 'Unit 1';
    const templateRows =
      enrolled.length > 0
        ? enrolled.map((st) => ({
            usn: st.usn,
            student_name: st.name,
            subject_code: activeSubject.code,
            topic: defaultTopic,
            IA1: 0,
            IA2: 0,
            Quiz: 0,
            Assignment: 0,
            Topic_Test: 0,
          }))
        : [
            {
              usn: '1LP24CS001',
              student_name: 'Student Name',
              subject_code: activeSubject.code,
              topic: defaultTopic,
              IA1: 0,
              IA2: 0,
              Quiz: 0,
              Assignment: 0,
              Topic_Test: 0,
            },
          ];
    exportToCSV(`${activeSubject.code}_marks_template.csv`, templateRows);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);
    setUploadResult(null);

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.csv')) {
      Papa.parse<Record<string, unknown>>(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          setUploadRows(results.data || []);
        },
        error: () => {
          showToast('Failed to parse CSV file.', 'error');
        },
      });
    } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const wb = XLSX.read(evt.target?.result, { type: 'array' });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
          setUploadRows(json);
        } catch {
          showToast('Failed to parse Excel workbook.', 'error');
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      showToast('Please upload a .csv, .xlsx, or .xls file.', 'error');
    }
    e.target.value = '';
  };

  const getField = (row: Record<string, unknown>, keys: string[]): string => {
    for (const k of keys) {
      const found = Object.keys(row).find((rk) => rk.trim().toLowerCase() === k.toLowerCase());
      if (found && row[found] !== undefined && row[found] !== null) {
        return String(row[found]).trim();
      }
    }
    return '';
  };

  const uploadPreview = useMemo(() => {
    return uploadRows.map((row, idx) => {
      const usn = getField(row, ['usn', 'student_id', 'student id']);
      const subjectCode = getField(row, ['subject_code', 'subject code', 'subject']);
      const topic = getField(row, ['topic', 'topic_name', 'unit']);
      const ia1 = Number(getField(row, ['IA1', 'ia1', 'internal 1']));
      const ia2 = Number(getField(row, ['IA2', 'ia2', 'internal 2']));
      const quiz = Number(getField(row, ['Quiz', 'quiz']));
      const assignment = Number(getField(row, ['Assignment', 'assignment', 'assign']));
      const topic_test = Number(getField(row, ['Topic_Test', 'topic_test', 'topic test', 'test']));

      const issues: string[] = [];
      if (!usn) issues.push('Missing USN');
      if (activeSubject && subjectCode && subjectCode.toUpperCase() !== activeSubject.code.toUpperCase()) {
        issues.push(`Wrong subject (${subjectCode} ≠ ${activeSubject.code})`);
      }
      if (!Number.isFinite(ia1) || ia1 < 0 || ia1 > maxMarks.ia1_max) issues.push(`IA1 0–${maxMarks.ia1_max}`);
      if (!Number.isFinite(ia2) || ia2 < 0 || ia2 > maxMarks.ia2_max) issues.push(`IA2 0–${maxMarks.ia2_max}`);
      if (!Number.isFinite(quiz) || quiz < 0 || quiz > maxMarks.quiz_max) issues.push(`Quiz 0–${maxMarks.quiz_max}`);
      if (!Number.isFinite(assignment) || assignment < 0 || assignment > maxMarks.assignment_max) {
        issues.push(`Assign 0–${maxMarks.assignment_max}`);
      }
      if (!Number.isFinite(topic_test) || topic_test < 0 || topic_test > maxMarks.topic_test_max) {
        issues.push(`Test 0–${maxMarks.topic_test_max}`);
      }

      return {
        rowNum: idx + 1,
        usn,
        subject_code: subjectCode || activeSubject?.code || '',
        topic,
        ia1,
        ia2,
        quiz,
        assignment,
        topic_test,
        issues,
      };
    });
  }, [uploadRows, activeSubject, maxMarks]);

  const handleSubmitUpload = async () => {
    if (!activeSubject) {
      showToast('Select an assigned subject before uploading marks.', 'error');
      return;
    }
    if (uploadPreview.length === 0) return;

    setUploading(true);
    setUploadResult(null);
    try {
      const res = await api.post<{
        message: string;
        insertedCount: number;
        updatedCount: number;
        skippedCount: number;
        unauthorizedCount: number;
        errors: Array<{ row: number; reason: string }>;
      }>('/faculty/marks/bulk-update', {
        selectedSubjectId: activeSubject.id,
        reason: uploadReason.trim() || `Spreadsheet upload for ${activeSubject.code}`,
        rows: uploadPreview.map((r) => ({
          usn: r.usn,
          subject_code: r.subject_code,
          topic: r.topic,
          ia1: r.ia1,
          ia2: r.ia2,
          quiz: r.quiz,
          assignment: r.assignment,
          topic_test: r.topic_test,
        })),
      });
      setUploadResult({
        insertedCount: res.data.insertedCount,
        updatedCount: res.data.updatedCount,
        skippedCount: res.data.skippedCount,
        unauthorizedCount: res.data.unauthorizedCount,
        errors: res.data.errors || [],
      });
      showToast(res.data.message, res.data.errors?.length ? 'info' : 'success');
      await loadData(true);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setUploading(false);
    }
  };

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

  if (loading && !data) {
    return <LoadingState message="Loading assigned subjects and student marks..." />;
  }

  if (error && !data) {
    return <ErrorBanner message={error} onRetry={() => void loadData(false)} />;
  }

  if (assignedSubjects.length === 0) {
    return (
      <EmptyState
        title="No subjects assigned yet"
        description="Once the Admin assigns departments, semesters, and subjects to your profile, you can enter, edit, and upload marks here."
      />
    );
  }

  const analytics = data!.analytics;
  const records = data?.records || [];
  const enrolledStudents = data?.students || [];
  const addSubjectStudents = studentsById.get(addForm.subject_id) || [];
  const addSubjectTopics = topicsBySubjectId.get(addForm.subject_id) || [];

  return (
    <div className="space-y-5">
      {/* Header & Access Scope Notice */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">Subject-Wise Marks Management</h2>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                Scoped strictly to your assigned departments, semesters, and subjects. Every change is audit-logged and synced to student portals.
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={deptFilter}
              onChange={(e) => {
                setDeptFilter(e.target.value);
                setSelectedSubjectId('');
              }}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter assigned department"
            >
              <option value="">All Assigned Depts</option>
              {(data?.departments || []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {d.name}
                </option>
              ))}
            </select>
            <select
              value={semFilter}
              onChange={(e) => {
                setSemFilter(e.target.value);
                setSelectedSubjectId('');
              }}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter assigned semester"
            >
              <option value="">All Assigned Semesters</option>
              {(data?.semesters || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openAddModal()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Enter Marks</span>
            </button>
          </div>
        </div>

        {/* Assigned Subjects Selector */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedSubjectId('')}
            className={`px-3 py-2 rounded-lg border text-left transition-colors ${
              selectedSubjectId === ''
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <div className="text-xs font-semibold">All Assigned ({filteredSubjects.length})</div>
            <div className={`text-[10px] ${selectedSubjectId === '' ? 'text-slate-300' : 'text-slate-500'}`}>
              Combined overview
            </div>
          </button>
          {filteredSubjects.map((sub) => {
            const active = selectedSubjectId === String(sub.id);
            return (
              <button
                key={sub.id}
                type="button"
                onClick={() => setSelectedSubjectId(String(sub.id))}
                className={`px-3 py-2 rounded-lg border text-left transition-colors max-w-[260px] ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300 hover:bg-blue-50/40'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <BookOpen className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-blue-100' : 'text-blue-600'}`} />
                  <span className="font-mono text-xs font-bold">{sub.code}</span>
                  <span className={`text-[10px] ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                    {sub.department_code} · Sem {sub.semester_number}
                  </span>
                </div>
                <div className={`text-[11px] truncate mt-0.5 ${active ? 'text-white' : 'text-slate-600'}`}>
                  {sub.name}
                </div>
                <div className={`text-[10px] mt-0.5 tabular-nums ${active ? 'text-blue-100' : 'text-slate-500'}`}>
                  {sub.graded_students_count}/{sub.enrolled_count} graded · Avg {sub.average_score}% · Sec {sub.section_label}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Subject-Wise Analytics KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Enrolled Students</span>
            <Users className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{analytics.enrolledStudents}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {activeSubject ? `${activeSubject.code} · Section ${activeSubject.section_label}` : 'Across filtered subjects'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Graded Completion</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{analytics.completionPct}%</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {analytics.gradedStudents} of {analytics.enrolledStudents} students recorded
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Subject Average</span>
            <BarChart3 className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{analytics.subjectAverage}%</div>
          <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
            IA1 {analytics.componentAverages.ia1} · IA2 {analytics.componentAverages.ia2} · Q {analytics.componentAverages.quiz}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>Needs Attention</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">{analytics.atRiskCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {analytics.highPerformersCount} scoring ≥ 75%
          </div>
        </div>
      </div>

      {analytics.weakTopics.length > 0 && activeSubject && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700">Lowest Topic Averages ({activeSubject.code}):</span>
          {analytics.weakTopics.slice(0, 4).map((t) => (
            <span
              key={t.topic_id}
              className="px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-slate-700 tabular-nums"
            >
              {t.topic_name}: <strong className="text-slate-900">{t.avg_score}%</strong>
              {t.below_count > 0 && <span className="text-amber-700 ml-1">({t.below_count} low)</span>}
            </span>
          ))}
        </div>
      )}

      {/* Mode Switcher & Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {[
            { id: 'records', label: `Marks (${records.length})` },
            { id: 'roster', label: `Enrolled Roster (${enrolledStudents.length})` },
            { id: 'bulk', label: 'Bulk Edit' },
            { id: 'upload', label: 'Excel / CSV Upload' },
            { id: 'audit', label: `Audit Log (${auditLogs.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id as ViewTab)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search student name or USN..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={termPhase}
            onChange={(e) => setTermPhase(e.target.value as 'Current' | 'Previous' | 'all')}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter term phase"
          >
            <option value="Current">Current Term</option>
            <option value="Previous">Previous Term</option>
            <option value="all">All Terms</option>
          </select>
          <button
            type="button"
            disabled={records.length === 0}
            onClick={() =>
              exportToCSV(
                `${activeSubject ? activeSubject.code : 'faculty_assigned'}_marks.csv`,
                records.map((r) => ({
                  USN: r.usn,
                  Student_Name: r.student_name,
                  Section: r.section,
                  Department: r.department_code,
                  Semester: r.semester_name,
                  Subject_Code: r.subject_code,
                  Topic: r.topic_name,
                  Term_Phase: r.term_phase,
                  IA1: r.ia1,
                  IA2: r.ia2,
                  Quiz: r.quiz,
                  Assignment: r.assignment,
                  Topic_Test: r.topic_test,
                  Average: r.average_score,
                }))
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadData(false)} />}

      {/* Tab Content */}
      {activeTab === 'records' && (
        records.length === 0 ? (
          <EmptyState
            title="No assessment marks recorded yet"
            description="Click Enter Marks or upload an Excel/CSV sheet to record IA1, IA2, Quiz, Assignment, and Topic Test scores for your assigned subject."
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-3">Subject · Topic</th>
                    <th className="py-3 px-2 text-right">IA1</th>
                    <th className="py-3 px-2 text-right">IA2</th>
                    <th className="py-3 px-2 text-right">Quiz</th>
                    <th className="py-3 px-2 text-right">Assign</th>
                    <th className="py-3 px-2 text-right">Test</th>
                    <th className="py-3 px-3 text-right">Avg</th>
                    <th className="py-3 px-3">Performance</th>
                    <th className="py-3 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {records.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{r.student_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {r.usn} · Sec {r.section}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-semibold text-blue-700">{r.subject_code}</div>
                        <div className="text-[11px] text-slate-600">
                          Unit {r.unit_number}: {r.topic_name}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.ia1}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.ia2}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.quiz}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.assignment}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{r.topic_test}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                        {r.average_score}%
                      </td>
                      <td className="py-2.5 px-3">
                        <PerformanceIndicator label={r.performance_category} />
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEditModal(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {activeTab === 'roster' && (
        enrolledStudents.length === 0 ? (
          <EmptyState
            title="No enrolled students found"
            description="No students match the currently selected subject and search filter."
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-3">USN</th>
                    <th className="py-3 px-3">Subject</th>
                    <th className="py-3 px-3">Dept / Sem</th>
                    <th className="py-3 px-3 text-right">Entries</th>
                    <th className="py-3 px-3 text-right">Overall Avg</th>
                    <th className="py-3 px-3">Category</th>
                    <th className="py-3 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {enrolledStudents.map((st) => {
                    const key = `${st.id}:${st.subject_id}`;
                    const count = gradedByStudentSubject.get(key) || 0;
                    const sum = summaryByStudentSubject.get(key);
                    return (
                      <tr key={key} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold text-slate-900">{st.name}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {st.usn} · Sec {st.section}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono font-semibold text-blue-700">{st.subject_code}</span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {st.department_code} · {st.semester_name}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {count > 0 ? (
                            <span className="text-emerald-700 font-semibold">{count} topic{count === 1 ? '' : 's'}</span>
                          ) : (
                            <span className="text-amber-700 font-medium">Pending</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                          {sum ? `${sum.overall_average}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          {sum ? <PerformanceIndicator label={sum.performance_category} /> : <span className="text-slate-400">—</span>}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => openAddModal(st.id, st.subject_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Marks</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {activeTab === 'bulk' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex-1">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Audit Reason ({dirtyBulkCount} modified row{dirtyBulkCount === 1 ? '' : 's'})
              </label>
              <input
                type="text"
                value={bulkReason}
                onChange={(e) => setBulkReason(e.target.value)}
                className="w-full max-w-md px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                placeholder="Reason for bulk marks update"
              />
            </div>
            <div className="flex items-center gap-2">
              {dirtyBulkCount > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkEdits({})}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Discard
                </button>
              )}
              <button
                type="button"
                disabled={dirtyBulkCount === 0 || savingBulk}
                onClick={() => void handleCommitBulkEdits()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingBulk ? 'Saving...' : `Save Bulk Changes (${dirtyBulkCount})`}</span>
              </button>
            </div>
          </div>

          {records.length === 0 ? (
            <EmptyState
              title="No marks rows to edit"
              description="Enter initial marks or upload a CSV/Excel file first to enable inline bulk editing."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-3 px-4">Student</th>
                      <th className="py-3 px-3">Subject · Topic</th>
                      <th className="py-3 px-2 text-right">IA1 ({maxMarks.ia1_max})</th>
                      <th className="py-3 px-2 text-right">IA2 ({maxMarks.ia2_max})</th>
                      <th className="py-3 px-2 text-right">Quiz ({maxMarks.quiz_max})</th>
                      <th className="py-3 px-2 text-right">Assign ({maxMarks.assignment_max})</th>
                      <th className="py-3 px-2 text-right">Test ({maxMarks.topic_test_max})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {records.slice(0, 120).map((r) => {
                      const draft = bulkEdits[r.id];
                      return (
                        <tr key={r.id} className={draft ? 'bg-blue-50/50' : 'hover:bg-slate-50/60'}>
                          <td className="py-2 px-4">
                            <div className="font-medium text-slate-900">{r.student_name}</div>
                            <div className="font-mono text-[11px] text-slate-500">{r.usn}</div>
                          </td>
                          <td className="py-2 px-3">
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
                            return (
                              <td key={field} className="py-2 px-2 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  max={maxVal}
                                  step="0.5"
                                  value={draft ? draft[field] : String(r[field])}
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
          )}
        </div>
      )}

      {activeTab === 'upload' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Upload Subject Marks (Excel / CSV)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeSubject ? (
                  <>
                    Locked to assigned subject{' '}
                    <strong className="text-blue-700 font-mono">{activeSubject.code}</strong> ({activeSubject.name}). Rows for other subjects or unenrolled students are rejected automatically.
                  </>
                ) : (
                  'Select one assigned subject from the bar above to enable template download and validated upload.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!activeSubject}
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Roster Template</span>
              </button>
              <label
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                  activeSubject ? 'bg-blue-600 hover:bg-blue-700' : 'bg-slate-400 cursor-not-allowed'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Select CSV / Excel</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  disabled={!activeSubject}
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {uploadFileName && (
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                File: <strong className="text-slate-900">{uploadFileName}</strong> · {uploadPreview.length} rows parsed
              </span>
              <input
                type="text"
                value={uploadReason}
                onChange={(e) => setUploadReason(e.target.value)}
                placeholder="Audit reason..."
                className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white w-64"
              />
            </div>
          )}

          {uploadPreview.length > 0 && (
            <>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">USN</th>
                      <th className="py-2 px-3">Subject</th>
                      <th className="py-2 px-3">Topic</th>
                      <th className="py-2 px-2 text-right">IA1</th>
                      <th className="py-2 px-2 text-right">IA2</th>
                      <th className="py-2 px-2 text-right">Quiz</th>
                      <th className="py-2 px-2 text-right">Assign</th>
                      <th className="py-2 px-2 text-right">Test</th>
                      <th className="py-2 px-3">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {uploadPreview.slice(0, 50).map((row) => (
                      <tr key={row.rowNum} className={row.issues.length > 0 ? 'bg-red-50/60' : ''}>
                        <td className="py-2 px-3 font-mono text-slate-500">{row.rowNum}</td>
                        <td className="py-2 px-3 font-mono">{row.usn || '—'}</td>
                        <td className="py-2 px-3 font-mono">{row.subject_code || '—'}</td>
                        <td className="py-2 px-3">{row.topic || 'Default'}</td>
                        <td className="py-2 px-2 text-right font-mono">{Number.isFinite(row.ia1) ? row.ia1 : '—'}</td>
                        <td className="py-2 px-2 text-right font-mono">{Number.isFinite(row.ia2) ? row.ia2 : '—'}</td>
                        <td className="py-2 px-2 text-right font-mono">{Number.isFinite(row.quiz) ? row.quiz : '—'}</td>
                        <td className="py-2 px-2 text-right font-mono">{Number.isFinite(row.assignment) ? row.assignment : '—'}</td>
                        <td className="py-2 px-2 text-right font-mono">{Number.isFinite(row.topic_test) ? row.topic_test : '—'}</td>
                        <td className="py-2 px-3">
                          {row.issues.length === 0 ? (
                            <span className="text-emerald-700 font-semibold">Valid</span>
                          ) : (
                            <span className="text-red-700">{row.issues.join(', ')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setUploadRows([]);
                    setUploadFileName('');
                    setUploadResult(null);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={uploading || !activeSubject}
                  onClick={() => void handleSubmitUpload()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
                >
                  {uploading ? 'Validating & Saving...' : `Save Marks (${uploadPreview.length} rows)`}
                </button>
              </div>
            </>
          )}

          {uploadResult && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2 text-xs">
              <div className="flex flex-wrap gap-4 font-semibold">
                <span className="text-emerald-700">Added: {uploadResult.insertedCount}</span>
                <span className="text-blue-700">Updated: {uploadResult.updatedCount}</span>
                <span className="text-amber-700">Skipped: {uploadResult.skippedCount}</span>
                {uploadResult.unauthorizedCount > 0 && (
                  <span className="text-red-700">Unauthorized: {uploadResult.unauthorizedCount}</span>
                )}
              </div>
              {uploadResult.errors.length > 0 && (
                <ul className="list-disc pl-5 text-red-700 space-y-0.5 max-h-40 overflow-y-auto">
                  {uploadResult.errors.map((err, i) => (
                    <li key={i}>
                      Row {err.row}: {err.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'audit' && (
        auditLogs.length === 0 ? (
          <EmptyState
            title="No audit log entries yet"
            description="Marks entries, edits, and spreadsheet uploads for your assigned subjects will appear here with actor and change history."
          />
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2 text-xs font-semibold text-slate-700">
              <History className="w-4 h-4 text-blue-600" />
              <span>Marks Change History (Assigned Subjects Only)</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/50">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-3">Actor</th>
                    <th className="py-3 px-3">Action</th>
                    <th className="py-3 px-4">Student &amp; Subject</th>
                    <th className="py-3 px-3">Previous</th>
                    <th className="py-3 px-3">Updated</th>
                    <th className="py-3 px-4">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {log.created_at}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{log.actor_name}</div>
                        <div className="text-[10px] text-slate-500 uppercase">{log.actor_role}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-blue-700 whitespace-nowrap">
                        {log.action_type.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">
                          {log.student_name} <span className="font-mono text-slate-500">({log.usn})</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {log.subject_code} · {log.topic_name || 'Topic'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                        {formatAuditMarks(log.previous_marks_json)}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] font-semibold text-slate-900">
                        {formatAuditMarks(log.new_marks_json)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 max-w-xs">{log.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* Enter Marks Modal */}
      <Modal open={addOpen} title="Enter Subject Marks" onClose={() => setAddOpen(false)} maxWidth="max-w-xl">
        <form onSubmit={handleSaveAdd} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Subject</label>
              <select
                required
                value={addForm.subject_id}
                onChange={(e) => {
                  const nextSubId = e.target.value;
                  const nextStudents = studentsById.get(nextSubId) || [];
                  const nextTopics = topicsBySubjectId.get(nextSubId) || [];
                  setAddForm({
                    ...addForm,
                    subject_id: nextSubId,
                    student_id: nextStudents[0] ? String(nextStudents[0].id) : '',
                    topic_id: nextTopics[0] ? String(nextTopics[0].id) : '',
                  });
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {assignedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} ({s.department_code} Sem {s.semester_number})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Enrolled Student</label>
              <select
                required
                value={addForm.student_id}
                onChange={(e) => setAddForm({ ...addForm, student_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {addSubjectStudents.length === 0 ? (
                  <option value="">No enrolled students</option>
                ) : (
                  addSubjectStudents.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.usn} · {st.name} (Sec {st.section})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Topic / Unit</label>
              <select
                required
                value={addForm.topic_id}
                onChange={(e) => setAddForm({ ...addForm, topic_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {addSubjectTopics.length === 0 ? (
                  <option value="">No topics available</option>
                ) : (
                  addSubjectTopics.map((t) => (
                    <option key={t.id} value={t.id}>
                      Unit {t.unit_number}: {t.name}
                    </option>
                  ))
                )}
              </select>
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
                  {f.label} <span className="text-slate-400">/{f.max}</span>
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
            <label className="block text-xs font-semibold text-slate-700 mb-1">Audit Note</label>
            <input
              type="text"
              value={addForm.reason}
              onChange={(e) => setAddForm({ ...addForm, reason: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              placeholder="e.g. IA1 & Quiz marks published"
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
              disabled={saving || !addForm.student_id || !addForm.topic_id}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Marks'}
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
              <span className="font-semibold text-slate-900">{editTarget.usn}</span> · Sec {editTarget.section} ·{' '}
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Reason for Update</label>
              <input
                type="text"
                required
                value={editForm.reason}
                onChange={(e) => setEditForm({ ...editForm, reason: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                placeholder="e.g. Recounted IA2 answer script"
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
                {saving ? 'Updating...' : 'Update Marks'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
