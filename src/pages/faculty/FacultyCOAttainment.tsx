import React, { useEffect, useState, useCallback, useRef } from 'react';
import { Plus, Trash2, SlidersHorizontal, ClipboardEdit } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, Modal, PerformanceIndicator } from '../../components/UI';

interface COQuestionSummary {
  id: number;
  question_label: string;
  assessment_component: string;
  max_marks: number;
  avg_obtained: number;
  students_recorded: number;
}

interface COAttainmentItem {
  co_id: number;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  department_code?: string;
  semester_number?: number;
  co_code: string;
  description: string;
  target_threshold: number;
  target_students_pct: number;
  total_students: number;
  attained_students: number;
  marks_obtained_sum: number;
  max_marks_sum: number;
  attainment_pct: number;
  average_score: number;
  attainment_level: number;
  status: string;
  assessment_type: string;
  questions: COQuestionSummary[];
  mappings: Array<{
    id: number;
    topic_id: number | null;
    topic_name: string | null;
    assessment_component: string;
    weightage: number;
  }>;
}

interface StudentCORow {
  student_id: number;
  student_name: string;
  usn: string;
  subject_id?: number;
  subject_code: string;
  co_code: string;
  marks_obtained: number;
  max_marks: number;
  attainment_pct: number;
  target_threshold: number;
  status: string;
}

interface SubjectMetaOption {
  id: number;
  code: string;
  name: string;
  department_code?: string;
  semester_id?: number;
  semester_number?: number;
  semester_name?: string;
  assigned_section?: string;
}

interface CODataResponse {
  attainment: COAttainmentItem[];
  studentAttainment: StudentCORow[];
  subjectSummary: Array<{
    subject_id?: number;
    subject_code: string;
    subject_name: string;
    department_code?: string;
    semester_number?: number;
    cos: number;
    avg_attainment: number;
  }>;
  subjects: SubjectMetaOption[];
  topics: Array<{ id: number; subject_id: number; name: string; unit_number: number }>;
}

export function FacultyCOAttainment() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<CODataResponse | null>(null);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [viewMode, setViewMode] = useState<'co' | 'student'>('co');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  // Define CO modal
  const [addOpen, setAddOpen] = useState(false);
  const [newCO, setNewCO] = useState({
    subject_id: '',
    code: '',
    description: '',
    target_threshold: '60',
    target_students_pct: '65',
  });

  // Edit threshold modal
  const [editTarget, setEditTarget] = useState<COAttainmentItem | null>(null);
  const [editThresholds, setEditThresholds] = useState({
    description: '',
    target_threshold: '60',
    target_students_pct: '65',
  });

  // Map topic/component modal
  const [mapTarget, setMapTarget] = useState<COAttainmentItem | null>(null);
  const [newMap, setNewMap] = useState({
    topic_id: '',
    assessment_component: 'IA1',
    weightage: '1.0',
  });

  // Add CO Question modal
  const [qTarget, setQTarget] = useState<COAttainmentItem | null>(null);
  const [newQuestion, setNewQuestion] = useState({
    question_label: '',
    assessment_component: 'IA1',
    max_marks: '10',
  });

  // Enter Question Marks modal
  const [marksModalQ, setMarksModalQ] = useState<{ id: number; question_label: string; max_marks: number } | null>(null);
  const [marksEntries, setMarksEntries] = useState<Array<{ student_id: number; student_name: string; usn: string; marks_obtained: string }>>([]);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const res = await api.get<CODataResponse>('/faculty/co-attainment', {
        params: {
          subjectId: subjectFilter || undefined,
          semesterId: semesterFilter || undefined,
        },
      });
      setData(res.data);
      setNewCO((p) => ({
        ...p,
        subject_id: p.subject_id || (res.data.subjects[0] ? String(res.data.subjects[0].id) : ''),
      }));
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [subjectFilter, semesterFilter]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const handleCreateCO = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/faculty/course-outcomes', {
        ...newCO,
        subject_id: Number(newCO.subject_id),
        target_threshold: Number(newCO.target_threshold),
        target_students_pct: Number(newCO.target_students_pct),
      });
      showToast('Course Outcome defined.', 'success');
      setAddOpen(false);
      setNewCO((p) => ({ ...p, code: '', description: '' }));
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleUpdateThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    try {
      await api.put(`/faculty/course-outcomes/${editTarget.co_id}`, {
        description: editThresholds.description,
        target_threshold: Number(editThresholds.target_threshold),
        target_students_pct: Number(editThresholds.target_students_pct),
      });
      showToast('CO attainment rule updated.', 'success');
      setEditTarget(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleAddMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mapTarget) return;
    try {
      await api.post('/faculty/co-mappings', {
        co_id: mapTarget.co_id,
        topic_id: newMap.topic_id ? Number(newMap.topic_id) : null,
        assessment_component: newMap.assessment_component,
        weightage: Number(newMap.weightage),
      });
      showToast('Assessment mapping saved.', 'success');
      setMapTarget(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDeleteMapping = async (mappingId: number) => {
    try {
      await api.delete(`/faculty/co-mappings/${mappingId}`);
      showToast('Mapping removed.', 'success');
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleAddQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qTarget) return;
    try {
      await api.post('/faculty/co-questions', {
        co_id: qTarget.co_id,
        question_label: newQuestion.question_label,
        assessment_component: newQuestion.assessment_component,
        max_marks: Number(newQuestion.max_marks),
      });
      showToast('Question mapped to CO.', 'success');
      setQTarget(null);
      setNewQuestion({ question_label: '', assessment_component: 'IA1', max_marks: '10' });
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleDeleteQuestion = async (qId: number) => {
    try {
      await api.delete(`/faculty/co-questions/${qId}`);
      showToast('CO question removed.', 'success');
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const openMarksModal = async (q: COQuestionSummary) => {
    try {
      const res = await api.get<{
        question: { id: number; question_label: string; max_marks: number };
        students: Array<{ student_id: number; student_name: string; usn: string; marks_obtained: number | null }>;
      }>(`/faculty/co-questions/${q.id}/marks`);
      setMarksModalQ(res.data.question);
      setMarksEntries(
        res.data.students.map((st) => ({
          student_id: st.student_id,
          student_name: st.student_name,
          usn: st.usn,
          marks_obtained: st.marks_obtained != null ? String(st.marks_obtained) : '',
        }))
      );
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleSaveQuestionMarks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!marksModalQ) return;
    const valid = marksEntries
      .filter((m) => m.marks_obtained.trim() !== '')
      .map((m) => ({ student_id: m.student_id, marks_obtained: Number(m.marks_obtained) }));
    try {
      await api.post('/faculty/co-question-marks', {
        question_id: marksModalQ.id,
        entries: valid,
      });
      showToast(`Saved marks for ${valid.length} students and recalculated CO attainment.`, 'success');
      setMarksModalQ(null);
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  if (loading) return <LoadingState message="Computing Direct CO Attainment..." />;
  if (error || !data) return <ErrorBanner message={error || 'Failed to load CO attainment.'} onRetry={() => void load()} />;

  const chartData = data.attainment.map((c) => ({
    label: `${c.subject_code} ${c.co_code}`,
    attainment: c.attainment_pct,
    target: c.target_threshold,
  }));

  const topicsForMapSubject = mapTarget
    ? data.topics.filter((t) => t.subject_id === mapTarget.subject_id)
    : [];

  const semesterOptions = Array.from(
    new Map(
      data.subjects
        .filter((s) => s.semester_id && s.semester_name)
        .map((s) => [s.semester_id!, { id: s.semester_id!, number: s.semester_number ?? 0, name: s.semester_name! }])
    ).values()
  ).sort((a, b) => a.number - b.number);

  return (
    <div className="space-y-6">
      {/* Direct Assessment Methodology Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-slate-900">Course Outcome (CO) Attainment · Direct Assessment</div>
          <div className="text-xs text-slate-500 mt-0.5">
            Direct Attainment Formula: (Aggregated marks obtained / Aggregated max marks) × 100 across mapped questions & assessments
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('co')}
              className={`px-3 py-1 text-xs font-semibold rounded-md ${viewMode === 'co' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              CO-Wise & Questions
            </button>
            <button
              type="button"
              onClick={() => setViewMode('student')}
              className={`px-3 py-1 text-xs font-semibold rounded-md ${viewMode === 'student' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              Student-Wise ({data.studentAttainment.length})
            </button>
          </div>

          {semesterOptions.length > 0 && (
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter COs by semester"
            >
              <option value="">All Semesters</option>
              {semesterOptions.map((sem) => (
                <option key={sem.id} value={sem.id}>{sem.name}</option>
              ))}
            </select>
          )}

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter COs by subject"
          >
            <option value="">All Assigned Subjects</option>
            {data.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
                {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number ?? '?'} · Sec ${s.assigned_section || 'ALL'})` : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Define CO
          </button>
        </div>
      </div>

      {/* Subject-Wise Rollup Cards */}
      {data.subjectSummary.length > 0 && (
        <div className="grid sm:grid-cols-3 gap-4">
          {data.subjectSummary.map((sub, idx) => (
            <div key={`${sub.subject_id || sub.subject_code}-${idx}`} className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="font-mono text-xs font-bold text-blue-700">
                  {sub.subject_code}
                  {sub.department_code ? ` · ${sub.department_code}` : ''}
                  {sub.semester_number ? ` · Sem ${sub.semester_number}` : ''}
                </div>
                <div className="text-sm font-semibold text-slate-900">{sub.subject_name}</div>
                <div className="text-xs text-slate-500">{sub.cos} Course Outcomes</div>
              </div>
              <div className="text-right">
                <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">{sub.avg_attainment}%</div>
                <div className="text-[11px] text-slate-500">Subject Avg CO</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Attainment Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h2 className="text-base font-semibold text-slate-900">CO Attainment Overview (Direct Assessment)</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Direct attainment percentage compared against target threshold
        </p>
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
              <Tooltip />
              <ReferenceLine y={60} stroke="#7C3AED" strokeDasharray="4 4" label={{ value: '60% Target', position: 'right', fontSize: 11, fill: '#7C3AED' }} />
              <Bar dataKey="attainment" name="Direct Attainment (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {viewMode === 'co' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Course · CO</th>
                  <th className="py-3 px-4">Mapped Questions (Direct)</th>
                  <th className="py-3 px-4">Topic / Component Mappings</th>
                  <th className="py-3 px-4 text-right">Obtained / Max</th>
                  <th className="py-3 px-4 text-right">Attainment %</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Rules</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.attainment.map((co) => (
                  <tr key={co.co_id} className="align-top hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 max-w-xs">
                      <div className="font-mono text-xs font-bold text-blue-700">
                        {co.subject_code} · {co.co_code}
                        {co.department_code ? ` (${co.department_code}${co.semester_number ? ` · Sem ${co.semester_number}` : ''})` : ''}
                      </div>
                      <div className="text-xs text-slate-600 mt-0.5">{co.description}</div>
                      <div className="text-[11px] text-slate-400 mt-1">Target &ge;{co.target_threshold}%</div>
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <div className="space-y-1.5">
                        {co.questions.map((q) => (
                          <div key={q.id} className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                            <div>
                              <span className="font-mono font-semibold text-slate-900">{q.question_label}</span>
                              <span className="text-slate-500 ml-1">({q.assessment_component} · {q.max_marks}m)</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => void openMarksModal(q)}
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                              >
                                <ClipboardEdit className="w-3 h-3" /> Marks
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteQuestion(q.id)}
                                className="text-slate-400 hover:text-red-600"
                                title="Delete question"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => setQTarget(co)}
                          className="text-blue-700 hover:underline font-semibold inline-block"
                        >
                          + Map Question
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs">
                      <div className="space-y-1">
                        {co.mappings.map((m) => (
                          <div key={m.id} className="flex items-center gap-1.5 text-slate-700">
                            <span className="font-mono font-semibold">{m.assessment_component}</span>
                            <span>· {m.topic_name || 'All'}</span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMapping(m.id)}
                              className="text-slate-400 hover:text-red-600"
                              title="Remove mapping"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setMapTarget(co);
                            const firstTopic = data.topics.find((t) => t.subject_id === co.subject_id);
                            setNewMap({
                              topic_id: firstTopic ? String(firstTopic.id) : '',
                              assessment_component: 'IA1',
                              weightage: '1.0',
                            });
                          }}
                          className="text-blue-700 hover:underline font-semibold inline-block"
                        >
                          + Add Mapping
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {co.marks_obtained_sum} / {co.max_marks_sum}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900">
                      {co.attainment_pct}%
                      <div className="text-[11px] font-normal text-slate-500">Level {co.attainment_level}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <PerformanceIndicator label={co.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditTarget(co);
                          setEditThresholds({
                            description: co.description,
                            target_threshold: String(co.target_threshold),
                            target_students_pct: String(co.target_students_pct),
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Rules
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject · CO</th>
                  <th className="py-3 px-4 text-right">Marks Obtained</th>
                  <th className="py-3 px-4 text-right">Max Marks</th>
                  <th className="py-3 px-4 text-right">Attainment %</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.studentAttainment.map((row, idx) => (
                  <tr key={`${row.student_id}-${row.subject_id || row.subject_code}-${row.co_code}-${idx}`}>
                    <td className="py-3 px-4 font-mono text-xs">{row.usn}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{row.student_name}</td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{row.subject_code} · {row.co_code}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.marks_obtained}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{row.max_marks}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{row.attainment_pct}%</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={row.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add CO Modal */}
      <Modal open={addOpen} title="Define Course Outcome" onClose={() => setAddOpen(false)}>
        <form onSubmit={handleCreateCO} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
            <select
              value={newCO.subject_id}
              onChange={(e) => setNewCO({ ...newCO, subject_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {data.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                  {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number ?? '?'} · Sec ${s.assigned_section || 'ALL'})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">CO Code</label>
            <input
              type="text"
              required
              placeholder="CO4"
              value={newCO.code}
              onChange={(e) => setNewCO({ ...newCO, code: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
            <textarea
              required
              rows={2}
              value={newCO.description}
              onChange={(e) => setNewCO({ ...newCO, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Target Attainment (%)</label>
              <input
                type="number"
                min={10}
                max={100}
                value={newCO.target_threshold}
                onChange={(e) => setNewCO({ ...newCO, target_threshold: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Cohort Target (%)</label>
              <input
                type="number"
                min={10}
                max={100}
                value={newCO.target_students_pct}
                onChange={(e) => setNewCO({ ...newCO, target_students_pct: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setAddOpen(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Save CO
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Threshold Modal */}
      <Modal
        open={Boolean(editTarget)}
        title={editTarget ? `Configure Attainment Rules · ${editTarget.subject_code} ${editTarget.co_code}` : ''}
        onClose={() => setEditTarget(null)}
      >
        <form onSubmit={handleUpdateThreshold} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">CO Description</label>
            <textarea
              rows={2}
              value={editThresholds.description}
              onChange={(e) => setEditThresholds({ ...editThresholds, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Attainment Threshold (%)</label>
              <input
                type="number"
                min={10}
                max={100}
                value={editThresholds.target_threshold}
                onChange={(e) => setEditThresholds({ ...editThresholds, target_threshold: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Level 3 Cohort Target (%)</label>
              <input
                type="number"
                min={10}
                max={100}
                value={editThresholds.target_students_pct}
                onChange={(e) => setEditThresholds({ ...editThresholds, target_students_pct: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Update Rules
            </button>
          </div>
        </form>
      </Modal>

      {/* Add Mapping Modal */}
      <Modal
        open={Boolean(mapTarget)}
        title={mapTarget ? `Map Assessment to ${mapTarget.subject_code} ${mapTarget.co_code}` : ''}
        onClose={() => setMapTarget(null)}
      >
        <form onSubmit={handleAddMapping} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Topic</label>
            <select
              value={newMap.topic_id}
              onChange={(e) => setNewMap({ ...newMap, topic_id: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="">All Topics in Subject</option>
              {topicsForMapSubject.map((t) => (
                <option key={t.id} value={t.id}>Unit {t.unit_number} · {t.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assessment Component</label>
              <select
                value={newMap.assessment_component}
                onChange={(e) => setNewMap({ ...newMap, assessment_component: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {['IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test', 'ALL'].map((comp) => (
                  <option key={comp} value={comp}>{comp}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Weightage</label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="5"
                value={newMap.weightage}
                onChange={(e) => setNewMap({ ...newMap, weightage: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setMapTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Add Mapping
            </button>
          </div>
        </form>
      </Modal>

      {/* Map Question to CO Modal */}
      <Modal
        open={Boolean(qTarget)}
        title={qTarget ? `Map Direct Assessment Question · ${qTarget.subject_code} ${qTarget.co_code}` : ''}
        onClose={() => setQTarget(null)}
      >
        <form onSubmit={handleAddQuestion} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Question Label</label>
            <input
              type="text"
              required
              placeholder="e.g., IA1 Q3(a)"
              value={newQuestion.question_label}
              onChange={(e) => setNewQuestion({ ...newQuestion, question_label: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assessment Component</label>
              <select
                value={newQuestion.assessment_component}
                onChange={(e) => setNewQuestion({ ...newQuestion, assessment_component: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {['IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Max Marks</label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={newQuestion.max_marks}
                onChange={(e) => setNewQuestion({ ...newQuestion, max_marks: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setQTarget(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
              Save Question
            </button>
          </div>
        </form>
      </Modal>

      {/* Enter Student Question Marks Modal */}
      <Modal
        open={Boolean(marksModalQ)}
        title={marksModalQ ? `Enter Question Marks · ${marksModalQ.question_label} (Max: ${marksModalQ.max_marks})` : ''}
        onClose={() => setMarksModalQ(null)}
        maxWidth="max-w-2xl"
      >
        {marksModalQ && (
          <form onSubmit={handleSaveQuestionMarks} className="space-y-4">
            <div className="max-h-80 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {marksEntries.map((st, idx) => (
                <div key={st.student_id} className="px-4 py-2.5 flex items-center justify-between gap-4 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">{st.student_name}</div>
                    <div className="text-xs font-mono text-slate-500">{st.usn}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max={marksModalQ.max_marks}
                      placeholder="0"
                      value={st.marks_obtained}
                      onChange={(e) => {
                        const copy = [...marksEntries];
                        copy[idx] = { ...copy[idx], marks_obtained: e.target.value };
                        setMarksEntries(copy);
                      }}
                      className="w-24 px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono text-right tabular-nums"
                    />
                    <span className="text-xs text-slate-500 font-mono">/ {marksModalQ.max_marks}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setMarksModalQ(null)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg">
                Save & Recalculate CO
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
