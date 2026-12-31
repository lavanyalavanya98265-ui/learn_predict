import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Plus,
  Trash2,
  UserCheck,
  Pencil,
  AlertTriangle,
  CheckCircle2,
  ArrowUpRight,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, Modal } from '../../components/UI';

type TabKey =
  | 'offerings'
  | 'masters'
  | 'progression'
  | 'regulations'
  | 'departments'
  | 'subjects'
  | 'semesters'
  | 'topics'
  | 'cos'
  | 'years';

interface AssignedFacultySummary {
  id: number;
  employee_id: string;
  name: string;
  section?: string;
  topic_ids_json?: string;
  academic_session?: string;
}

interface AcademicsPayload {
  departments: Array<{ id: number; code: string; name: string; head_name: string; student_count: number; subject_count: number }>;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    department_id: number;
    department_code: string;
    semester_id: number;
    semester_name: string;
    semester_number?: number;
    credits: number;
    regulation?: string;
    academic_session?: string;
    subject_category?: string;
    subject_type?: string;
    effective_batch?: string;
    status?: string;
    assigned_faculty?: AssignedFacultySummary[];
  }>;
  semesters: Array<{
    id: number;
    number: number;
    name: string;
    academic_year_id: number | null;
    academic_year_label: string | null;
    year_number: number | null;
    start_date?: string;
    end_date?: string;
    status?: string;
    academic_session?: string;
    student_count?: number;
    subject_count?: number;
  }>;
  academicYears: Array<{
    id: number;
    label: string;
    year_number?: number | null;
    is_current: number;
    semester_count?: number;
    student_count?: number;
  }>;
  topics: Array<{
    id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    department_code?: string;
    semester_number?: number;
    name: string;
    unit_number: number;
    description: string;
  }>;
  courseOutcomes: Array<{
    id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    department_code?: string;
    semester_number?: number;
    code: string;
    description: string;
    target_threshold: number;
    target_students_pct: number;
  }>;
  subjectMasters?: Array<{
    id: number;
    code: string;
    name: string;
    credits: number;
    subject_type: string;
    description: string;
    offerings_count: number;
    offered_departments: string | null;
  }>;
  curriculumOfferings?: Array<{
    id: number;
    subject_master_id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    subject_type: string;
    department_id: number;
    department_code: string;
    department_name: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    academic_year_label: string | null;
    regulation: string;
    academic_session: string;
    subject_category: string;
    credits: number;
    effective_batch: string;
    status: string;
    enrolled_count: number;
    topics_count: number;
    cos_count: number;
    assigned_faculty?: AssignedFacultySummary[];
  }>;
  regulations?: Array<{
    id: number;
    code: string;
    name: string;
    effective_from_batch: string;
    total_semesters: number;
    is_default: number;
    status: string;
  }>;
  sessions?: Array<{
    id: number;
    code: string;
    name: string;
    start_date: string;
    end_date: string;
    is_current: number;
    status: string;
  }>;
  migrationFlags?: {
    unresolvedCount: number;
    flags: Array<{
      id: number;
      table_name: string;
      record_id: number;
      issue_type: string;
      details: string;
      resolved: number;
    }>;
  };
}

interface CohortStudentRow {
  id: number;
  usn: string;
  name: string;
  department_id: number;
  department_code: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  section: string;
  academic_session?: string;
  regulation?: string;
  enrollment_status?: string;
  average_marks: number;
}

export function AdminAcademics() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<TabKey>('offerings');
  const [data, setData] = useState<AcademicsPayload | null>(null);
  const [facultyList, setFacultyList] = useState<
    Array<{
      id: number;
      employee_id: string;
      name: string;
      department_code: string;
      specialization?: string;
      assigned_count?: number;
      max_limit?: number;
      max_remaining?: number;
      account_status?: string;
    }>
  >([]);
  const [cohortStudents, setCohortStudents] = useState<CohortStudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Reassign modal (per-faculty section + topic_ids)
  const [reassignTarget, setReassignTarget] = useState<AcademicsPayload['subjects'][number] | null>(null);
  const [facultyAssignments, setFacultyAssignments] = useState<
    Record<number, { selected: boolean; section: string; topic_ids: number[] }>
  >({});
  const [savingReassign, setSavingReassign] = useState(false);

  // Edit subject modal
  const [editSubjTarget, setEditSubjTarget] = useState<AcademicsPayload['subjects'][number] | null>(null);
  const [editSubjForm, setEditSubjForm] = useState({
    code: '',
    name: '',
    department_id: '',
    semester_id: '',
    credits: '4',
    regulation: 'R2022',
    academic_session: '2026-27',
    subject_category: 'Core',
    subject_type: 'Theory',
    status: 'Active',
  });
  const [savingSubj, setSavingSubj] = useState(false);

  // Edit semester modal
  const [editSemTarget, setEditSemTarget] = useState<AcademicsPayload['semesters'][number] | null>(null);
  const [editSemForm, setEditSemForm] = useState({
    number: '',
    name: '',
    academic_year_id: '',
    start_date: '',
    end_date: '',
    status: 'Active',
    academic_session: '2026-27',
  });
  const [savingSem, setSavingSem] = useState(false);

  // Curriculum Offerings state
  const [offDeptFilter, setOffDeptFilter] = useState('');
  const [offSemFilter, setOffSemFilter] = useState('');
  const [offRegFilter, setOffRegFilter] = useState('');
  const [offSessFilter, setOffSessFilter] = useState('');
  const [offUnassignedOnly, setOffUnassignedOnly] = useState(false);
  const [offMode, setOffMode] = useState<'master' | 'new'>('master');

  // Subjects / Topics / COs shared filters
  const [catDeptFilter, setCatDeptFilter] = useState('');
  const [catSemFilter, setCatSemFilter] = useState('');
  const [catSearch, setCatSearch] = useState('');
  const [catUnassignedOnly, setCatUnassignedOnly] = useState(false);
  const [offForm, setOffForm] = useState({
    subject_master_id: '',
    code: '',
    name: '',
    department_id: '',
    semester_id: '',
    regulation: 'R2022',
    academic_session: '2026-27',
    subject_category: 'Core',
    subject_type: 'Theory',
    credits: '4',
    effective_batch: '',
    status: 'Active',
    faculty_id: '',
    section: 'ALL',
    create_starter_structure: true,
  });

  // Subject Master form
  const [masterForm, setMasterForm] = useState({
    code: '',
    name: '',
    credits: '4',
    subject_type: 'Theory',
    description: '',
  });
  const [editMasterTarget, setEditMasterTarget] = useState<NonNullable<AcademicsPayload['subjectMasters']>[number] | null>(null);

  // Progression state
  const [progDeptFilter, setProgDeptFilter] = useState('');
  const [progSemFilter, setProgSemFilter] = useState('');
  const [progSessFilter, setProgSessFilter] = useState('');
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);
  const [progTargetSemId, setProgTargetSemId] = useState('');
  const [progTargetSession, setProgTargetSession] = useState('2026-27');
  const [progTargetReg, setProgTargetReg] = useState('');
  const [progGraduateSem8, setProgGraduateSem8] = useState(true);
  const [progBacklogSubjectIds, setProgBacklogSubjectIds] = useState<number[]>([]);
  const [promoting, setPromoting] = useState(false);

  // Regulations & Sessions forms
  const [regForm, setRegForm] = useState({
    code: '',
    name: '',
    effective_from_batch: '2025-2029',
    total_semesters: '8',
    is_default: false,
  });
  const [sessForm, setSessForm] = useState({
    code: '',
    name: '',
    start_date: '',
    end_date: '',
    status: 'Upcoming',
    is_current: false,
  });

  // Quick-add states for base tabs
  const [deptForm, setDeptForm] = useState({ code: '', name: '', head_name: '' });
  const [subjForm, setSubjForm] = useState({ code: '', name: '', department_id: '', semester_id: '', credits: '4' });
  const [semForm, setSemForm] = useState({ number: '', name: '', academic_year_id: '' });
  const [topicForm, setTopicForm] = useState({ subject_id: '', name: '', unit_number: '1', description: '' });
  const [coForm, setCoForm] = useState({ subject_id: '', code: '', description: '', target_threshold: '60', target_students_pct: '65' });
  const [yearForm, setYearForm] = useState({ label: '', is_current: false });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, facRes, stuRes] = await Promise.all([
        api.get<AcademicsPayload>('/admin/academics'),
        api.get<{
          faculty: Array<{
            id: number;
            employee_id: string;
            name: string;
            department_code: string;
            specialization?: string;
            assigned_count?: number;
            max_limit?: number;
            max_remaining?: number;
            account_status?: string;
          }>;
        }>('/admin/faculty'),
        api.get<{ students: CohortStudentRow[] }>('/admin/students'),
      ]);
      setData(res.data);
      setFacultyList(facRes.data.faculty || []);
      setCohortStudents(stuRes.data.students || []);

      const firstDept = res.data.departments[0] ? String(res.data.departments[0].id) : '';
      const firstSem = res.data.semesters[0] ? String(res.data.semesters[0].id) : '';
      const defaultReg = res.data.regulations?.find((r) => r.is_default)?.code || res.data.regulations?.[0]?.code || 'R2022';
      const defaultSess = res.data.sessions?.find((s) => s.is_current)?.code || res.data.sessions?.[0]?.code || '2026-27';

      setSubjForm((p) => ({ ...p, department_id: p.department_id || firstDept, semester_id: p.semester_id || firstSem }));
      setOffForm((p) => ({
        ...p,
        subject_master_id: p.subject_master_id || (res.data.subjectMasters?.[0] ? String(res.data.subjectMasters[0].id) : ''),
        department_id: p.department_id || firstDept,
        semester_id: p.semester_id || firstSem,
        regulation: p.regulation || defaultReg,
        academic_session: p.academic_session || defaultSess,
      }));
      setProgTargetSession((p) => p || defaultSess);
      setTopicForm((p) => ({ ...p, subject_id: p.subject_id || (res.data.subjects[0] ? String(res.data.subjects[0].id) : '') }));
      setCoForm((p) => ({ ...p, subject_id: p.subject_id || (res.data.subjects[0] ? String(res.data.subjects[0].id) : '') }));
      setSemForm((p) => ({ ...p, academic_year_id: p.academic_year_id || (res.data.academicYears[0] ? String(res.data.academicYears[0].id) : '') }));
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    try {
      await fn();
      showToast(successMsg, 'success');
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const filteredOfferings = useMemo(() => {
    const list = data?.curriculumOfferings || [];
    return list.filter((o) => {
      if (offDeptFilter && String(o.department_id) !== offDeptFilter) return false;
      if (offSemFilter && String(o.semester_id) !== offSemFilter) return false;
      if (offRegFilter && o.regulation !== offRegFilter) return false;
      if (offSessFilter && o.academic_session !== offSessFilter) return false;
      if (offUnassignedOnly && (o.assigned_faculty?.length ?? 0) > 0) return false;
      return true;
    });
  }, [data?.curriculumOfferings, offDeptFilter, offSemFilter, offRegFilter, offSessFilter, offUnassignedOnly]);

  const filteredSubjects = useMemo(() => {
    const list = data?.subjects || [];
    const q = catSearch.trim().toLowerCase();
    return list.filter((s) => {
      if (catDeptFilter && String(s.department_id) !== catDeptFilter) return false;
      if (catSemFilter && String(s.semester_id) !== catSemFilter) return false;
      if (catUnassignedOnly && (s.assigned_faculty?.length ?? 0) > 0) return false;
      if (q && !s.code.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.subjects, catDeptFilter, catSemFilter, catUnassignedOnly, catSearch]);

  const filteredTopics = useMemo(() => {
    const list = data?.topics || [];
    const deptCode = catDeptFilter ? data?.departments.find((d) => String(d.id) === catDeptFilter)?.code : '';
    const semNum = catSemFilter ? data?.semesters.find((s) => String(s.id) === catSemFilter)?.number : undefined;
    const q = catSearch.trim().toLowerCase();
    return list.filter((t) => {
      if (deptCode && t.department_code !== deptCode) return false;
      if (semNum !== undefined && t.semester_number !== semNum) return false;
      if (q && !t.subject_code.toLowerCase().includes(q) && !t.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.topics, data?.departments, data?.semesters, catDeptFilter, catSemFilter, catSearch]);

  const filteredCOs = useMemo(() => {
    const list = data?.courseOutcomes || [];
    const deptCode = catDeptFilter ? data?.departments.find((d) => String(d.id) === catDeptFilter)?.code : '';
    const semNum = catSemFilter ? data?.semesters.find((s) => String(s.id) === catSemFilter)?.number : undefined;
    const q = catSearch.trim().toLowerCase();
    return list.filter((c) => {
      if (deptCode && c.department_code !== deptCode) return false;
      if (semNum !== undefined && c.semester_number !== semNum) return false;
      if (q && !c.subject_code.toLowerCase().includes(q) && !c.description.toLowerCase().includes(q) && !c.code.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.courseOutcomes, data?.departments, data?.semesters, catDeptFilter, catSemFilter, catSearch]);

  const filteredCohortStudents = useMemo(() => {
    return cohortStudents.filter((s) => {
      if (progDeptFilter && String(s.department_id) !== progDeptFilter) return false;
      if (progSemFilter && String(s.semester_id) !== progSemFilter) return false;
      if (progSessFilter && (s.academic_session || '2026-27') !== progSessFilter) return false;
      return true;
    });
  }, [cohortStudents, progDeptFilter, progSemFilter, progSessFilter]);

  const openReassignModal = (sub: AcademicsPayload['subjects'][number]) => {
    setReassignTarget(sub);
    const map: Record<number, { selected: boolean; section: string; topic_ids: number[] }> = {};
    for (const f of facultyList) {
      const existing = (sub.assigned_faculty || []).find((af) => af.id === f.id);
      let parsedTopics: number[] = [];
      if (existing?.topic_ids_json) {
        try {
          const arr = JSON.parse(existing.topic_ids_json);
          if (Array.isArray(arr)) parsedTopics = arr.map(Number);
        } catch {
          parsedTopics = [];
        }
      }
      map[f.id] = {
        selected: Boolean(existing),
        section: existing?.section || 'ALL',
        topic_ids: parsedTopics,
      };
    }
    setFacultyAssignments(map);
  };

  const handlePromoteSelected = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStudentIds.length === 0) {
      showToast('Select at least one student to promote.', 'error');
      return;
    }
    setPromoting(true);
    try {
      const backlogByStudent: Record<string, number[]> = {};
      if (progBacklogSubjectIds.length > 0) {
        for (const sid of selectedStudentIds) {
          backlogByStudent[String(sid)] = progBacklogSubjectIds;
        }
      }
      const res = await api.post<{ message: string; promotedCount: number }>('/admin/students/promote', {
        studentIds: selectedStudentIds,
        targetSemesterId: progTargetSemId ? Number(progTargetSemId) : null,
        targetSession: progTargetSession || undefined,
        targetRegulation: progTargetReg || undefined,
        graduateIfSem8: progGraduateSem8,
        backlogByStudent,
      });
      showToast(res.data.message, 'success');
      setSelectedStudentIds([]);
      setProgBacklogSubjectIds([]);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setPromoting(false);
    }
  };

  if (loading) return <LoadingState message="Loading academic catalog..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load academics.'} onRetry={() => void load()} />;

  const unresolvedFlags = (data.migrationFlags?.flags || []).filter((f) => !f.resolved);

  const tabs: Array<{ id: TabKey; label: string; count: number }> = [
    { id: 'offerings', label: 'Curriculum Offerings', count: data.curriculumOfferings?.length ?? data.subjects.length },
    { id: 'masters', label: 'Subject Masters', count: data.subjectMasters?.length ?? 0 },
    { id: 'progression', label: 'Semester Progression', count: cohortStudents.length },
    { id: 'regulations', label: 'Regulations & Sessions', count: (data.regulations?.length ?? 0) + (data.sessions?.length ?? 0) },
    { id: 'departments', label: 'Departments', count: data.departments.length },
    { id: 'subjects', label: 'Subjects', count: data.subjects.length },
    { id: 'semesters', label: 'Semesters', count: data.semesters.length },
    { id: 'topics', label: 'Topics', count: data.topics.length },
    { id: 'cos', label: 'Course Outcomes', count: data.courseOutcomes.length },
    { id: 'years', label: 'Academic Years', count: data.academicYears.length },
  ];

  const subjectTopicsForReassign = reassignTarget
    ? data.topics.filter((t) => t.subject_id === reassignTarget.id)
    : [];

  return (
    <div className="space-y-6">
      {/* Migration Review Flags Banner */}
      {unresolvedFlags.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {unresolvedFlags.length} Legacy Migration Review Flag{unresolvedFlags.length === 1 ? '' : 's'} Found
              </span>
            </div>
          </div>
          <div className="space-y-1.5 max-h-32 overflow-y-auto">
            {unresolvedFlags.map((flag) => (
              <div
                key={flag.id}
                className="flex items-center justify-between gap-3 bg-white border border-amber-200 rounded-lg px-3 py-2 text-xs"
              >
                <div className="text-slate-700">
                  <span className="font-mono font-semibold text-amber-800">{flag.table_name}#{flag.record_id}</span>{' '}
                  · <span className="font-semibold">{flag.issue_type}</span>: {flag.details}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void handleAction(
                      () => api.post(`/admin/migration-flags/${flag.id}/resolve`),
                      'Migration review flag marked resolved.'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 shrink-0"
                >
                  <CheckCircle2 className="w-3 h-3" />
                  Resolve
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Segmented Tab Strip */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 bg-slate-200/70 rounded-xl w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
              tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {/* Curriculum Offerings */}
      {tab === 'offerings' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () =>
                  api.post('/admin/curriculum-offerings', {
                    ...(offMode === 'master'
                      ? { subject_master_id: Number(offForm.subject_master_id) }
                      : { code: offForm.code, name: offForm.name }),
                    department_id: Number(offForm.department_id),
                    semester_id: Number(offForm.semester_id),
                    regulation: offForm.regulation,
                    academic_session: offForm.academic_session,
                    subject_category: offForm.subject_category,
                    subject_type: offForm.subject_type,
                    credits: Number(offForm.credits || 4),
                    effective_batch: offForm.effective_batch,
                    status: offForm.status,
                    faculty_id: offForm.faculty_id ? Number(offForm.faculty_id) : undefined,
                    section: offForm.section,
                    create_starter_structure: offForm.create_starter_structure,
                  }).then(() => setOffForm((p) => ({ ...p, code: '', name: '' }))),
                'Curriculum offering created and student enrollments synced.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">Create Curriculum Offering</h3>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setOffMode('master')}
                  className={`px-2 py-1 rounded ${offMode === 'master' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                >
                  From Catalog
                </button>
                <button
                  type="button"
                  onClick={() => setOffMode('new')}
                  className={`px-2 py-1 rounded ${offMode === 'new' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                >
                  New Code
                </button>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Shared subject codes (e.g., CS401) can be offered independently across different departments, regulations, and semesters.
            </p>

            {offMode === 'master' ? (
              <select
                required
                value={offForm.subject_master_id}
                onChange={(e) => setOffForm({ ...offForm, subject_master_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {(data.subjectMasters || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.code} · {m.name} ({m.credits} cr)
                  </option>
                ))}
              </select>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  placeholder="Code (CS701)"
                  value={offForm.code}
                  onChange={(e) => setOffForm({ ...offForm, code: e.target.value })}
                  className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  placeholder="Subject Name"
                  value={offForm.name}
                  onChange={(e) => setOffForm({ ...offForm, name: e.target.value })}
                  className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <select
                required
                value={offForm.department_id}
                onChange={(e) => setOffForm({ ...offForm, department_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                ))}
              </select>
              <select
                required
                value={offForm.semester_id}
                onChange={(e) => setOffForm({ ...offForm, semester_id: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={offForm.regulation}
                onChange={(e) => setOffForm({ ...offForm, regulation: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {(data.regulations || []).map((r) => (
                  <option key={r.id} value={r.code}>{r.code}</option>
                ))}
              </select>
              <select
                value={offForm.academic_session}
                onChange={(e) => setOffForm({ ...offForm, academic_session: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {(data.sessions || []).map((s) => (
                  <option key={s.id} value={s.code}>{s.code}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <select
                value={offForm.subject_category}
                onChange={(e) => setOffForm({ ...offForm, subject_category: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Core">Core</option>
                <option value="Professional Elective">Prof Elective</option>
                <option value="Open Elective">Open Elective</option>
                <option value="Lab">Lab</option>
                <option value="Project">Project</option>
              </select>
              <select
                value={offForm.subject_type}
                onChange={(e) => setOffForm({ ...offForm, subject_type: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Theory">Theory</option>
                <option value="Lab">Lab</option>
                <option value="Practical">Practical</option>
                <option value="Project">Project</option>
                <option value="Elective">Elective</option>
              </select>
              <input
                type="number"
                min={1}
                max={10}
                value={offForm.credits}
                onChange={(e) => setOffForm({ ...offForm, credits: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                placeholder="Credits"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                value={offForm.faculty_id}
                onChange={(e) => setOffForm({ ...offForm, faculty_id: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Assign Faculty (Optional)</option>
                {facultyList.map((f) => {
                  const count = f.assigned_count ?? 0;
                  const maxLim = f.max_limit ?? 10;
                  const isDisabled = f.account_status === 'SUSPENDED' || count >= maxLim;
                  return (
                    <option key={f.id} value={f.id} disabled={isDisabled}>
                      {f.name} ({f.department_code}{f.specialization ? ` · ${f.specialization}` : ''} · {count}/{maxLim}{f.account_status === 'SUSPENDED' ? ' Suspended' : ''})
                    </option>
                  );
                })}
              </select>
              <select
                value={offForm.section}
                onChange={(e) => setOffForm({ ...offForm, section: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="ALL">All Sections</option>
                <option value="A">Section A</option>
                <option value="B">Section B</option>
                <option value="C">Section C</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={offForm.create_starter_structure}
                onChange={(e) => setOffForm({ ...offForm, create_starter_structure: e.target.checked })}
                className="rounded border-slate-300"
              />
              Create starter Unit 1 Topic, CO1 &amp; CO mapping
            </label>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              <Plus className="w-4 h-4" />
              Create Offering
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
              <select
                value={offDeptFilter}
                onChange={(e) => setOffDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Departments</option>
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code}</option>
                ))}
              </select>
              <select
                value={offSemFilter}
                onChange={(e) => setOffSemFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All 8 Semesters</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={offRegFilter}
                onChange={(e) => setOffRegFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Regulations</option>
                {(data.regulations || []).map((r) => (
                  <option key={r.id} value={r.code}>{r.code}</option>
                ))}
              </select>
              <select
                value={offSessFilter}
                onChange={(e) => setOffSessFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Sessions</option>
                {(data.sessions || []).map((s) => (
                  <option key={s.id} value={s.code}>{s.code}</option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer px-1">
                <input
                  type="checkbox"
                  checked={offUnassignedOnly}
                  onChange={(e) => setOffUnassignedOnly(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Unassigned only</span>
              </label>
              <span className="ml-auto text-xs text-slate-500">
                Showing {filteredOfferings.length} offerings
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <tr>
                      <th className="py-3 px-4">Subject</th>
                      <th className="py-3 px-4">Dept · Sem</th>
                      <th className="py-3 px-4">Reg · Session</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4 text-right">Enrolled</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredOfferings.map((off) => (
                      <tr key={off.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <div className="font-mono font-semibold text-blue-700">{off.subject_code}</div>
                          <div className="font-medium text-slate-900">{off.subject_name}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                          {off.department_code} · Sem {off.semester_number}
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 whitespace-nowrap">
                          {off.regulation} · {off.academic_session}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {off.subject_category} ({off.credits} cr)
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {off.enrolled_count}
                        </td>
                        <td className="py-3 px-4">
                          <select
                            value={off.status}
                            onChange={(e) =>
                              void handleAction(
                                () => api.put(`/admin/curriculum-offerings/${off.id}`, { status: e.target.value }),
                                'Offering status updated.'
                              )
                            }
                            className="px-2 py-1 text-[11px] font-semibold border border-slate-300 rounded bg-white"
                          >
                            <option value="Active">Active</option>
                            <option value="Draft">Draft</option>
                            <option value="Archived">Archived</option>
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              void handleAction(
                                () => api.delete(`/admin/curriculum-offerings/${off.id}`),
                                'Curriculum offering updated.'
                              )
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                            title="Delete or Archive Offering"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Subject Masters */}
      {tab === 'masters' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (editMasterTarget) {
                void handleAction(
                  () =>
                    api
                      .put(`/admin/subject-masters/${editMasterTarget.id}`, {
                        ...masterForm,
                        credits: Number(masterForm.credits || 4),
                      })
                      .then(() => {
                        setEditMasterTarget(null);
                        setMasterForm({ code: '', name: '', credits: '4', subject_type: 'Theory', description: '' });
                      }),
                  'Subject master updated.'
                );
              } else {
                void handleAction(
                  () =>
                    api
                      .post('/admin/subject-masters', {
                        ...masterForm,
                        credits: Number(masterForm.credits || 4),
                      })
                      .then(() => setMasterForm({ code: '', name: '', credits: '4', subject_type: 'Theory', description: '' })),
                  'Subject master added.'
                );
              }
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">
              {editMasterTarget ? `Edit Master · ${editMasterTarget.code}` : 'Add Subject Master'}
            </h3>
            <input
              type="text"
              required
              placeholder="Master Code (e.g. CS401)"
              value={masterForm.code}
              onChange={(e) => setMasterForm({ ...masterForm, code: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Master Title"
              value={masterForm.name}
              onChange={(e) => setMasterForm({ ...masterForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={1}
                max={10}
                value={masterForm.credits}
                onChange={(e) => setMasterForm({ ...masterForm, credits: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="Credits"
              />
              <select
                value={masterForm.subject_type}
                onChange={(e) => setMasterForm({ ...masterForm, subject_type: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Theory">Theory</option>
                <option value="Lab">Lab</option>
                <option value="Practical">Practical</option>
                <option value="Project">Project</option>
                <option value="Elective">Elective</option>
              </select>
            </div>
            <textarea
              rows={2}
              placeholder="Catalog description"
              value={masterForm.description}
              onChange={(e) => setMasterForm({ ...masterForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="flex gap-2">
              {editMasterTarget && (
                <button
                  type="button"
                  onClick={() => {
                    setEditMasterTarget(null);
                    setMasterForm({ code: '', name: '', credits: '4', subject_type: 'Theory', description: '' });
                  }}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                className="flex-1 inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                <Plus className="w-4 h-4" />
                {editMasterTarget ? 'Update Master' : 'Create Subject Master'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Title</th>
                  <th className="py-3 px-4">Type · Credits</th>
                  <th className="py-3 px-4">Offered Departments</th>
                  <th className="py-3 px-4 text-right">Offerings</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data.subjectMasters || []).map((m) => (
                  <tr key={m.id}>
                    <td className="py-3 px-4 font-mono font-semibold text-blue-700">{m.code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{m.name}</td>
                    <td className="py-3 px-4 text-slate-600">{m.subject_type} · {m.credits} cr</td>
                    <td className="py-3 px-4 text-slate-600">{m.offered_departments || 'None yet'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{m.offerings_count}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditMasterTarget(m);
                          setMasterForm({
                            code: m.code,
                            name: m.name,
                            credits: String(m.credits),
                            subject_type: m.subject_type,
                            description: m.description || '',
                          });
                        }}
                        className="p-1.5 text-slate-500 hover:text-slate-900 rounded mr-1"
                        title="Edit Subject Master"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleAction(
                            () => api.delete(`/admin/subject-masters/${m.id}`),
                            'Subject master deleted.'
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        title="Delete Subject Master"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Semester Progression */}
      {tab === 'progression' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handlePromoteSelected}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div className="flex items-center gap-2">
              <ArrowUpRight className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-semibold text-slate-900">Promote Cohort ({selectedStudentIds.length} selected)</h3>
            </div>
            <p className="text-xs text-slate-500">
              Snapshots the current semester as <span className="font-semibold text-emerald-700">Completed</span> in semester history, preserves historical marks, and enrolls students in the next semester.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Semester</label>
              <select
                value={progTargetSemId}
                onChange={(e) => setProgTargetSemId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Auto-Advance (+1 Semester / Graduate Sem 8)</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.academic_year_label || ''})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Target Session</label>
                <select
                  value={progTargetSession}
                  onChange={(e) => setProgTargetSession(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {(data.sessions || []).map((s) => (
                    <option key={s.id} value={s.code}>{s.code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Regulation (Keep if blank)</label>
                <select
                  value={progTargetReg}
                  onChange={(e) => setProgTargetReg(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Keep Current</option>
                  {(data.regulations || []).map((r) => (
                    <option key={r.id} value={r.code}>{r.code}</option>
                  ))}
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={progGraduateSem8}
                onChange={(e) => setProgGraduateSem8(e.target.checked)}
                className="rounded border-slate-300"
              />
              Mark Semester 8 students as Graduated on promotion
            </label>
            {progSemFilter && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Optional Backlog Carry-Over Subjects
                </label>
                <div className="max-h-28 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1">
                  {data.subjects
                    .filter((sub) => String(sub.semester_id) === progSemFilter && (!progDeptFilter || String(sub.department_id) === progDeptFilter))
                    .map((sub) => (
                      <label key={sub.id} className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={progBacklogSubjectIds.includes(sub.id)}
                          onChange={() =>
                            setProgBacklogSubjectIds((prev) =>
                              prev.includes(sub.id) ? prev.filter((id) => id !== sub.id) : [...prev, sub.id]
                            )
                          }
                          className="rounded border-slate-300"
                        />
                        <span className="font-mono font-semibold">{sub.code}</span> · {sub.name}
                      </label>
                    ))}
                </div>
              </div>
            )}
            <button
              type="submit"
              disabled={promoting || selectedStudentIds.length === 0}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            >
              {promoting ? 'Promoting Cohort...' : `Promote ${selectedStudentIds.length} Student(s)`}
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
              <select
                value={progDeptFilter}
                onChange={(e) => {
                  setProgDeptFilter(e.target.value);
                  setSelectedStudentIds([]);
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Departments</option>
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code}</option>
                ))}
              </select>
              <select
                value={progSemFilter}
                onChange={(e) => {
                  setProgSemFilter(e.target.value);
                  setSelectedStudentIds([]);
                  setProgBacklogSubjectIds([]);
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Semesters</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <select
                value={progSessFilter}
                onChange={(e) => {
                  setProgSessFilter(e.target.value);
                  setSelectedStudentIds([]);
                }}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Sessions</option>
                {(data.sessions || []).map((s) => (
                  <option key={s.id} value={s.code}>{s.code}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  setSelectedStudentIds(
                    selectedStudentIds.length === filteredCohortStudents.length
                      ? []
                      : filteredCohortStudents.map((s) => s.id)
                  )
                }
                className="ml-auto px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100"
              >
                {selectedStudentIds.length === filteredCohortStudents.length && filteredCohortStudents.length > 0
                  ? 'Deselect All'
                  : `Select All (${filteredCohortStudents.length})`}
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[460px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3 w-8">Pick</th>
                    <th className="py-2.5 px-3">USN</th>
                    <th className="py-2.5 px-3">Student</th>
                    <th className="py-2.5 px-3">Dept · Sem</th>
                    <th className="py-2.5 px-3">Session · Reg</th>
                    <th className="py-2.5 px-3 text-right">Avg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCohortStudents.map((stu) => {
                    const checked = selectedStudentIds.includes(stu.id);
                    return (
                      <tr key={stu.id} className={checked ? 'bg-blue-50/50' : 'hover:bg-slate-50/70'}>
                        <td className="py-2.5 px-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedStudentIds((prev) =>
                                prev.includes(stu.id) ? prev.filter((id) => id !== stu.id) : [...prev, stu.id]
                              )
                            }
                            className="rounded border-slate-300 text-blue-600"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono font-medium">{stu.usn}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{stu.name}</td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {stu.department_code} · {stu.semester_name} · Sec {stu.section}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">
                          {stu.academic_session || '2026-27'} · {stu.regulation || 'R2022'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">{stu.average_marks}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Regulations & Sessions */}
      {tab === 'regulations' && (
        <div className="grid lg:grid-cols-2 gap-6 items-start">
          {/* Regulations */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Academic Regulations / Schemes</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAction(
                  () =>
                    api
                      .post('/admin/academic-regulations', {
                        ...regForm,
                        total_semesters: Number(regForm.total_semesters || 8),
                      })
                      .then(() =>
                        setRegForm({ code: '', name: '', effective_from_batch: '2025-2029', total_semesters: '8', is_default: false })
                      ),
                  'Academic regulation added.'
                );
              }}
              className="grid grid-cols-2 gap-2.5"
            >
              <input
                type="text"
                required
                placeholder="Code (e.g. R2025)"
                value={regForm.code}
                onChange={(e) => setRegForm({ ...regForm, code: e.target.value })}
                className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                placeholder="Name (Outcome-Based 2025)"
                value={regForm.name}
                onChange={(e) => setRegForm({ ...regForm, name: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                placeholder="Effective Batch (2025-2029)"
                value={regForm.effective_from_batch}
                onChange={(e) => setRegForm({ ...regForm, effective_from_batch: e.target.value })}
                className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700 px-2">
                <input
                  type="checkbox"
                  checked={regForm.is_default}
                  onChange={(e) => setRegForm({ ...regForm, is_default: e.target.checked })}
                />
                Default Regulation
              </label>
              <button
                type="submit"
                className="col-span-2 py-2 px-3 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                Add Regulation
              </button>
            </form>
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <tr>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3">Batch</th>
                    <th className="py-2 px-3 text-right">Default</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.regulations || []).map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 px-3 font-mono font-semibold text-blue-700">{r.code}</td>
                      <td className="py-2 px-3 text-slate-900">{r.name}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{r.effective_from_batch}</td>
                      <td className="py-2 px-3 text-right">
                        {r.is_default ? (
                          <span className="font-semibold text-emerald-700">Default</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void handleAction(
                                () => api.put(`/admin/academic-regulations/${r.id}`, { is_default: true }),
                                `Set ${r.code} as default regulation.`
                              )
                            }
                            className="text-blue-600 hover:underline font-medium"
                          >
                            Set Default
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Academic Sessions */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">Academic Calendar Sessions</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAction(
                  () =>
                    api
                      .post('/admin/academic-sessions', sessForm)
                      .then(() => setSessForm({ code: '', name: '', start_date: '', end_date: '', status: 'Upcoming', is_current: false })),
                  'Academic session added.'
                );
              }}
              className="grid grid-cols-2 gap-2.5"
            >
              <input
                type="text"
                required
                placeholder="Session Code (e.g. 2027-28)"
                value={sessForm.code}
                onChange={(e) => setSessForm({ ...sessForm, code: e.target.value })}
                className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                required
                placeholder="Session Title"
                value={sessForm.name}
                onChange={(e) => setSessForm({ ...sessForm, name: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="date"
                value={sessForm.start_date}
                onChange={(e) => setSessForm({ ...sessForm, start_date: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <input
                type="date"
                value={sessForm.end_date}
                onChange={(e) => setSessForm({ ...sessForm, end_date: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <select
                value={sessForm.status}
                onChange={(e) => setSessForm({ ...sessForm, status: e.target.value })}
                className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Active">Active</option>
                <option value="Upcoming">Upcoming</option>
                <option value="Completed">Completed</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-700 px-2">
                <input
                  type="checkbox"
                  checked={sessForm.is_current}
                  onChange={(e) => setSessForm({ ...sessForm, is_current: e.target.checked })}
                />
                Current Session
              </label>
              <button
                type="submit"
                className="col-span-2 py-2 px-3 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                Add Academic Session
              </button>
            </form>
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <tr>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Name</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Current</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data.sessions || []).map((s) => (
                    <tr key={s.id}>
                      <td className="py-2 px-3 font-mono font-semibold text-blue-700">{s.code}</td>
                      <td className="py-2 px-3 text-slate-900">{s.name}</td>
                      <td className="py-2 px-3 text-slate-600">{s.status}</td>
                      <td className="py-2 px-3 text-right">
                        {s.is_current ? (
                          <span className="font-semibold text-emerald-700">Current</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              void handleAction(
                                () => api.put(`/admin/academic-sessions/${s.id}`, { is_current: true, status: 'Active' }),
                                `Set ${s.code} as current session.`
                              )
                            }
                            className="text-blue-600 hover:underline font-medium"
                          >
                            Set Current
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Departments */}
      {tab === 'departments' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/departments', deptForm).then(() => setDeptForm({ code: '', name: '', head_name: '' })),
                'Department added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Department</h3>
            <input
              type="text"
              required
              placeholder="Code (e.g. MECH)"
              value={deptForm.code}
              onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              required
              placeholder="Department Name"
              value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Head of Department"
              value={deptForm.head_name}
              onChange={(e) => setDeptForm({ ...deptForm, head_name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Create Department
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Department Name</th>
                  <th className="py-3 px-4">HOD</th>
                  <th className="py-3 px-4 text-right">Students</th>
                  <th className="py-3 px-4 text-right">Subjects</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.departments.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{d.code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{d.name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{d.head_name || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{d.student_count}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{d.subject_count}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleAction(() => api.delete(`/admin/departments/${d.id}`), 'Department removed.')}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Delete ${d.code}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subjects */}
      {tab === 'subjects' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/subjects', subjForm).then(() => setSubjForm((p) => ({ ...p, code: '', name: '' }))),
                'Subject added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Subject</h3>
            <input
              type="text"
              required
              placeholder="Subject Code (e.g. CS601)"
              value={subjForm.code}
              onChange={(e) => setSubjForm({ ...subjForm, code: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <input
              type="text"
              required
              placeholder="Subject Title"
              value={subjForm.name}
              onChange={(e) => setSubjForm({ ...subjForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={subjForm.department_id}
              onChange={(e) => setSubjForm({ ...subjForm, department_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={subjForm.semester_id}
                onChange={(e) => setSubjForm({ ...subjForm, semester_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={6}
                value={subjForm.credits}
                onChange={(e) => setSubjForm({ ...subjForm, credits: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                placeholder="Credits"
              />
            </div>
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Create Subject
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search code or subject..."
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg min-w-[180px]"
              />
              <select
                value={catDeptFilter}
                onChange={(e) => setCatDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Departments</option>
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code}</option>
                ))}
              </select>
              <select
                value={catSemFilter}
                onChange={(e) => setCatSemFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All 8 Semesters</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer px-1">
                <input
                  type="checkbox"
                  checked={catUnassignedOnly}
                  onChange={(e) => setCatUnassignedOnly(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Unassigned only</span>
              </label>
              <span className="ml-auto text-xs text-slate-500">
                Showing {filteredSubjects.length} subjects
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Subject Name</th>
                  <th className="py-3 px-4">Dept · Sem · Session</th>
                  <th className="py-3 px-4">Assigned Faculty</th>
                  <th className="py-3 px-4 text-right">Credits</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSubjects.map((sub) => (
                  <tr key={sub.id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{sub.code}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{sub.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {sub.subject_category || 'Core'} · {sub.regulation || 'R2022'}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{sub.department_code} · {sub.semester_name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{sub.academic_session || '2026-27'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {sub.assigned_faculty && sub.assigned_faculty.length > 0
                        ? sub.assigned_faculty.map((f) => `${f.name} (${f.employee_id}${f.section && f.section !== 'ALL' ? ` · Sec ${f.section}` : ''})`).join(', ')
                        : <span className="text-slate-400">Unassigned</span>}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{sub.credits}</td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditSubjTarget(sub);
                          setEditSubjForm({
                            code: sub.code,
                            name: sub.name,
                            department_id: String(sub.department_id),
                            semester_id: String(sub.semester_id),
                            credits: String(sub.credits),
                            regulation: sub.regulation || 'R2022',
                            academic_session: sub.academic_session || '2026-27',
                            subject_category: sub.subject_category || 'Core',
                            subject_type: sub.subject_type || 'Theory',
                            status: sub.status || 'Active',
                          });
                        }}
                        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded mr-1"
                        title="Edit Subject"
                        aria-label={`Edit ${sub.code}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openReassignModal(sub)}
                        className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded mr-1"
                        title="Assign / Reassign Faculty (Section & Topics)"
                        aria-label={`Assign faculty for ${sub.code}`}
                      >
                        <UserCheck className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAction(() => api.delete(`/admin/subjects/${sub.id}`), 'Subject removed.')}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Delete ${sub.code}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* Semesters */}
      {tab === 'semesters' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/semesters', semForm).then(() => setSemForm((p) => ({ ...p, number: '', name: '' }))),
                'Semester added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Add Engineering Semester (1–8)</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Standard 4-year engineering structure: Sem 1–2 (First Year), Sem 3–4 (Second Year), Sem 5–6 (Third Year), Sem 7–8 (Fourth Year).
              </p>
            </div>
            <input
              type="number"
              required
              min={1}
              max={8}
              placeholder="Semester Number (1–8)"
              value={semForm.number}
              onChange={(e) => {
                const raw = e.target.value;
                const num = Number(raw);
                const mappedYear = num >= 1 && num <= 8
                  ? data.academicYears.find((y) => (y.year_number ?? Math.ceil(num / 2)) === Math.ceil(num / 2))
                  : undefined;
                setSemForm((prev) => ({
                  ...prev,
                  number: raw,
                  name: !prev.name || /^Semester \d+$/.test(prev.name) ? (num >= 1 && num <= 8 ? `Semester ${num}` : prev.name) : prev.name,
                  academic_year_id: mappedYear ? String(mappedYear.id) : prev.academic_year_id,
                }));
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              required
              placeholder="Label (e.g. Semester 7)"
              value={semForm.name}
              onChange={(e) => setSemForm({ ...semForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <select
              value={semForm.academic_year_id}
              onChange={(e) => setSemForm({ ...semForm, academic_year_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {data.academicYears.map((y) => (
                <option key={y.id} value={y.id}>{y.label}</option>
              ))}
            </select>
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Create Semester
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Sem #</th>
                  <th className="py-3 px-4">Semester Name</th>
                  <th className="py-3 px-4">Engineering Year · Session</th>
                  <th className="py-3 px-4">Term Dates &amp; Status</th>
                  <th className="py-3 px-4 text-right">Subjects / Students</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.semesters.map((s) => (
                  <tr key={s.id}>
                    <td className="py-3 px-4 font-mono tabular-nums font-semibold">{s.number}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{s.name}</td>
                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium text-blue-700">{s.academic_year_label || '—'}</div>
                      <div className="font-mono text-slate-400">{s.academic_session || '2026-27'}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      <div>{s.status || 'Active'}</div>
                      {(s.start_date || s.end_date) && (
                        <div className="font-mono text-[11px] text-slate-400">
                          {s.start_date || '—'} to {s.end_date || '—'}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-700">
                      {s.subject_count ?? 0} / {s.student_count ?? 0}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditSemTarget(s);
                          setEditSemForm({
                            number: String(s.number),
                            name: s.name,
                            academic_year_id: s.academic_year_id ? String(s.academic_year_id) : '',
                            start_date: s.start_date || '',
                            end_date: s.end_date || '',
                            status: s.status || 'Active',
                            academic_session: s.academic_session || '2026-27',
                          });
                        }}
                        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded mr-1"
                        title="Edit Semester"
                        aria-label={`Edit ${s.name}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAction(() => api.delete(`/admin/semesters/${s.id}`), 'Semester removed.')}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Delete ${s.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Topics */}
      {tab === 'topics' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/topics', topicForm).then(() => setTopicForm((p) => ({ ...p, name: '', description: '' }))),
                'Topic added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">Add Curriculum Topic</h3>
            <select
              value={topicForm.subject_id}
              onChange={(e) => setTopicForm({ ...topicForm, subject_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {data.subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.code} · {sub.name} ({sub.department_code} · Sem {sub.semester_number ?? '?'})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="Topic Name"
              value={topicForm.name}
              onChange={(e) => setTopicForm({ ...topicForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="number"
              min={1}
              max={10}
              placeholder="Unit #"
              value={topicForm.unit_number}
              onChange={(e) => setTopicForm({ ...topicForm, unit_number: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <textarea
              rows={2}
              placeholder="Topic summary"
              value={topicForm.description}
              onChange={(e) => setTopicForm({ ...topicForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Create Topic
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search subject or topic..."
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg min-w-[180px]"
              />
              <select
                value={catDeptFilter}
                onChange={(e) => setCatDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Departments</option>
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code}</option>
                ))}
              </select>
              <select
                value={catSemFilter}
                onChange={(e) => setCatSemFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All 8 Semesters</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <span className="ml-auto text-xs text-slate-500">
                Showing {filteredTopics.length} topics
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4">Topic</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTopics.map((t) => (
                  <tr key={t.id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      {t.subject_code}
                      {t.department_code && (
                        <span className="ml-1 text-[11px] font-sans font-normal text-slate-500">
                          ({t.department_code} · Sem {t.semester_number ?? '?'})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums">Unit {t.unit_number}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{t.name}</div>
                      {t.description && <div className="text-xs text-slate-500">{t.description}</div>}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleAction(() => api.delete(`/admin/topics/${t.id}`), 'Topic deleted.')}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Delete ${t.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* Course Outcomes */}
      {tab === 'cos' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/course-outcomes', coForm).then(() => setCoForm((p) => ({ ...p, code: '', description: '' }))),
                'Course Outcome added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900">Define Course Outcome</h3>
            <select
              value={coForm.subject_id}
              onChange={(e) => setCoForm({ ...coForm, subject_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {data.subjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.code} · {sub.name} ({sub.department_code} · Sem {sub.semester_number ?? '?'})
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              placeholder="CO Code (e.g. CO4)"
              value={coForm.code}
              onChange={(e) => setCoForm({ ...coForm, code: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
            <textarea
              required
              rows={2}
              placeholder="Outcome statement"
              value={coForm.description}
              onChange={(e) => setCoForm({ ...coForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] text-slate-500">Marks Threshold (%)</label>
                <input
                  type="number"
                  value={coForm.target_threshold}
                  onChange={(e) => setCoForm({ ...coForm, target_threshold: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-500">Target Cohort (%)</label>
                <input
                  type="number"
                  value={coForm.target_students_pct}
                  onChange={(e) => setCoForm({ ...coForm, target_students_pct: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Add Course Outcome
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="Search subject or CO..."
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg min-w-[180px]"
              />
              <select
                value={catDeptFilter}
                onChange={(e) => setCatDeptFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All Departments</option>
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code}</option>
                ))}
              </select>
              <select
                value={catSemFilter}
                onChange={(e) => setCatSemFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">All 8 Semesters</option>
                {data.semesters.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <span className="ml-auto text-xs text-slate-500">
                Showing {filteredCOs.length} outcomes
              </span>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">CO</th>
                  <th className="py-3 px-4">Outcome Description</th>
                  <th className="py-3 px-4 text-right">Rule</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCOs.map((co) => (
                  <tr key={co.id}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold whitespace-nowrap">
                      {co.subject_code}
                      {co.department_code && (
                        <span className="ml-1 text-[11px] font-sans font-normal text-slate-500">
                          ({co.department_code} · Sem {co.semester_number ?? '?'})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-blue-700">{co.code}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">{co.description}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-600 whitespace-nowrap">
                      ≥{co.target_threshold}% / {co.target_students_pct}%
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleAction(() => api.delete(`/admin/course-outcomes/${co.id}`), 'Course outcome deleted.')}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        aria-label={`Delete ${co.code}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* Academic Years */}
      {tab === 'years' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAction(
                () => api.post('/admin/academic-years', yearForm).then(() => setYearForm({ label: '', is_current: false })),
                'Academic year added.'
              );
            }}
            className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Engineering Academic Years</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Each engineering academic year maps directly to two consecutive semesters across the 4-year B.E./B.Tech curriculum.
              </p>
            </div>
            <input
              type="text"
              required
              placeholder="Label (e.g. Fourth Year)"
              value={yearForm.label}
              onChange={(e) => setYearForm({ ...yearForm, label: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={yearForm.is_current}
                onChange={(e) => setYearForm({ ...yearForm, is_current: e.target.checked })}
                className="rounded border-slate-300"
              />
              Set as current academic year
            </label>
            <button type="submit" className="w-full inline-flex items-center justify-center gap-2 py-2 px-4 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg">
              <Plus className="w-4 h-4" />
              Add Academic Year
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Academic Year</th>
                  <th className="py-3 px-4">Mapped Semesters</th>
                  <th className="py-3 px-4 text-right">Students</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.academicYears.map((y) => {
                  const linkedSems = data.semesters.filter((s) => s.academic_year_id === y.id);
                  return (
                    <tr key={y.id}>
                      <td className="py-3 px-4 font-semibold text-slate-900">{y.label}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {linkedSems.length > 0
                          ? linkedSems.map((s) => s.name).join(' · ')
                          : `${y.semester_count ?? 0} semester(s)`}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {y.student_count ?? 0}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {y.is_current ? (
                          <span className="font-semibold text-emerald-700">Active Year</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleAction(() => api.put(`/admin/academic-years/${y.id}`, { is_current: true }), `Set ${y.label} as active.`)}
                            className="text-blue-600 hover:underline font-medium"
                          >
                            Set Active
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleAction(() => api.delete(`/admin/academic-years/${y.id}`), 'Academic year deleted.')}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                          aria-label={`Delete ${y.label}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Subject Faculty Reassignment Modal (Section + Topic Scoped) */}
      <Modal
        open={Boolean(reassignTarget)}
        title={reassignTarget ? `Assign / Reassign Faculty · ${reassignTarget.code} (${reassignTarget.department_code})` : 'Assign Faculty'}
        onClose={() => setReassignTarget(null)}
        maxWidth="max-w-2xl"
      >
        {reassignTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingReassign(true);
              try {
                const assignments = Object.entries(facultyAssignments)
                  .filter(([, cfg]) => cfg.selected)
                  .map(([fid, cfg]) => ({
                    faculty_id: Number(fid),
                    section: cfg.section || 'ALL',
                    topic_ids: cfg.topic_ids || [],
                  }));
                const res = await api.post<{ message: string }>(`/admin/subjects/${reassignTarget.id}/reassign`, {
                  assignments,
                });
                showToast(res.data.message, 'success');
                setReassignTarget(null);
                await load();
              } catch (err) {
                showToast(getErrorMessage(err), 'error');
              } finally {
                setSavingReassign(false);
              }
            }}
            className="space-y-4"
          >
            <p className="text-xs text-slate-600">
              Assign faculty for <span className="font-semibold text-slate-900">{reassignTarget.code} · {reassignTarget.name}</span> ({reassignTarget.department_code} · {reassignTarget.semester_name}). Optionally scope by section or specific units/topics.
            </p>
            <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {[...facultyList]
                .sort((a, b) => {
                  const aMatch = a.department_code === reassignTarget.department_code ? 0 : 1;
                  const bMatch = b.department_code === reassignTarget.department_code ? 0 : 1;
                  if (aMatch !== bMatch) return aMatch - bMatch;
                  return a.name.localeCompare(b.name);
                })
                .map((f) => {
                const cfg = facultyAssignments[f.id] || { selected: false, section: 'ALL', topic_ids: [] };
                const count = f.assigned_count ?? 0;
                const maxLim = f.max_limit ?? 10;
                const isSuspended = f.account_status === 'SUSPENDED';
                const atHardLimit = !cfg.selected && (isSuspended || count >= maxLim);
                return (
                  <div key={f.id} className="p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className={`flex items-center gap-2.5 text-sm ${atHardLimit ? 'text-slate-400 cursor-not-allowed' : 'text-slate-700 cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          checked={cfg.selected}
                          disabled={atHardLimit}
                          onChange={() =>
                            setFacultyAssignments((prev) => ({
                              ...prev,
                              [f.id]: { ...cfg, selected: !cfg.selected },
                            }))
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span className="font-mono text-xs font-semibold text-slate-600">{f.employee_id}</span>
                        <span className="font-medium text-slate-900">{f.name}</span>
                        <span className="text-xs text-slate-500">
                          ({f.department_code}{f.specialization ? ` · ${f.specialization}` : ''} · {count}/{maxLim}{isSuspended ? ' · Suspended' : ''})
                        </span>
                      </label>
                      {cfg.selected && (
                        <select
                          value={cfg.section}
                          onChange={(e) =>
                            setFacultyAssignments((prev) => ({
                              ...prev,
                              [f.id]: { ...cfg, section: e.target.value },
                            }))
                          }
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                          aria-label={`Section for ${f.name}`}
                        >
                          <option value="ALL">All Sections</option>
                          <option value="A">Section A</option>
                          <option value="B">Section B</option>
                          <option value="C">Section C</option>
                        </select>
                      )}
                    </div>
                    {cfg.selected && subjectTopicsForReassign.length > 0 && (
                      <div className="pl-6 flex flex-wrap gap-2 text-[11px]">
                        <span className="text-slate-500">Topics (leave unchecked for all):</span>
                        {subjectTopicsForReassign.map((t) => {
                          const tChecked = cfg.topic_ids.includes(t.id);
                          return (
                            <label key={t.id} className="inline-flex items-center gap-1 text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={tChecked}
                                onChange={() =>
                                  setFacultyAssignments((prev) => ({
                                    ...prev,
                                    [f.id]: {
                                      ...cfg,
                                      topic_ids: tChecked
                                        ? cfg.topic_ids.filter((id) => id !== t.id)
                                        : [...cfg.topic_ids, t.id],
                                    },
                                  }))
                                }
                                className="rounded border-slate-300"
                              />
                              <span>U{t.unit_number}: {t.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReassignTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingReassign}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                {savingReassign ? 'Saving...' : 'Save Assignments'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Subject Modal */}
      <Modal
        open={Boolean(editSubjTarget)}
        title={editSubjTarget ? `Edit Subject · ${editSubjTarget.code}` : 'Edit Subject'}
        onClose={() => setEditSubjTarget(null)}
      >
        {editSubjTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingSubj(true);
              try {
                await api.put(`/admin/subjects/${editSubjTarget.id}`, {
                  code: editSubjForm.code,
                  name: editSubjForm.name,
                  department_id: Number(editSubjForm.department_id),
                  semester_id: Number(editSubjForm.semester_id),
                  credits: Number(editSubjForm.credits || 4),
                  regulation: editSubjForm.regulation,
                  academic_session: editSubjForm.academic_session,
                  subject_category: editSubjForm.subject_category,
                  subject_type: editSubjForm.subject_type,
                  status: editSubjForm.status,
                });
                showToast('Subject updated.', 'success');
                setEditSubjTarget(null);
                await load();
              } catch (err) {
                showToast(getErrorMessage(err), 'error');
              } finally {
                setSavingSubj(false);
              }
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject Code</label>
                <input
                  type="text"
                  required
                  value={editSubjForm.code}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, code: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Credits</label>
                <input
                  type="number"
                  min={1}
                  max={6}
                  required
                  value={editSubjForm.credits}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, credits: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject Name</label>
              <input
                type="text"
                required
                value={editSubjForm.name}
                onChange={(e) => setEditSubjForm({ ...editSubjForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                <select
                  value={editSubjForm.department_id}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, department_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {data.departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Semester (1–8)</label>
                <select
                  value={editSubjForm.semester_id}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, semester_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {data.semesters.map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.academic_year_label || ''})</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Regulation</label>
                <select
                  value={editSubjForm.regulation}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, regulation: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {(data.regulations || []).map((r) => (
                    <option key={r.id} value={r.code}>{r.code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Session</label>
                <select
                  value={editSubjForm.academic_session}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, academic_session: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {(data.sessions || []).map((s) => (
                    <option key={s.id} value={s.code}>{s.code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                <select
                  value={editSubjForm.subject_category}
                  onChange={(e) => setEditSubjForm({ ...editSubjForm, subject_category: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Core">Core</option>
                  <option value="Professional Elective">Prof Elective</option>
                  <option value="Open Elective">Open Elective</option>
                  <option value="Lab">Lab</option>
                  <option value="Project">Project</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditSubjTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSubj}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                {savingSubj ? 'Saving...' : 'Save Subject'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Semester Modal */}
      <Modal
        open={Boolean(editSemTarget)}
        title={editSemTarget ? `Edit Semester · ${editSemTarget.name}` : 'Edit Semester'}
        onClose={() => setEditSemTarget(null)}
      >
        {editSemTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingSem(true);
              try {
                await api.put(`/admin/semesters/${editSemTarget.id}`, {
                  number: Number(editSemForm.number),
                  name: editSemForm.name,
                  academic_year_id: editSemForm.academic_year_id ? Number(editSemForm.academic_year_id) : null,
                  start_date: editSemForm.start_date,
                  end_date: editSemForm.end_date,
                  status: editSemForm.status,
                  academic_session: editSemForm.academic_session,
                });
                showToast('Semester updated and linked students synchronized.', 'success');
                setEditSemTarget(null);
                await load();
              } catch (err) {
                showToast(getErrorMessage(err), 'error');
              } finally {
                setSavingSem(false);
              }
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Semester Number (1–8)</label>
                <input
                  type="number"
                  min={1}
                  max={8}
                  required
                  value={editSemForm.number}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = Number(raw);
                    const mappedYear = num >= 1 && num <= 8
                      ? data.academicYears.find((y) => (y.year_number ?? Math.ceil(num / 2)) === Math.ceil(num / 2))
                      : undefined;
                    setEditSemForm((prev) => ({
                      ...prev,
                      number: raw,
                      academic_year_id: mappedYear ? String(mappedYear.id) : prev.academic_year_id,
                    }));
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Semester Name</label>
                <input
                  type="text"
                  required
                  value={editSemForm.name}
                  onChange={(e) => setEditSemForm({ ...editSemForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Engineering Academic Year</label>
                <select
                  value={editSemForm.academic_year_id}
                  onChange={(e) => setEditSemForm({ ...editSemForm, academic_year_id: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {data.academicYears.map((y) => (
                    <option key={y.id} value={y.id}>{y.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Academic Session</label>
                <select
                  value={editSemForm.academic_session}
                  onChange={(e) => setEditSemForm({ ...editSemForm, academic_session: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {(data.sessions || []).map((s) => (
                    <option key={s.id} value={s.code}>{s.code}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Start Date</label>
                <input
                  type="date"
                  value={editSemForm.start_date}
                  onChange={(e) => setEditSemForm({ ...editSemForm, start_date: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">End Date</label>
                <input
                  type="date"
                  value={editSemForm.end_date}
                  onChange={(e) => setEditSemForm({ ...editSemForm, end_date: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Status</label>
                <select
                  value={editSemForm.status}
                  onChange={(e) => setEditSemForm({ ...editSemForm, status: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Active">Active</option>
                  <option value="Upcoming">Upcoming</option>
                  <option value="Completed">Completed</option>
                  <option value="Archived">Archived</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditSemTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingSem}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
              >
                {savingSem ? 'Saving...' : 'Save Semester'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
