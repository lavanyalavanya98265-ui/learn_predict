import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Download, FileText, MessageSquareWarning, RefreshCw } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LoadingState,
  ErrorBanner,
  PerformanceIndicator,
  exportToCSV,
  exportToPDF,
} from '../../components/UI';
import {
  RevaluationApplicationModal,
  type RevaluationMetaPayload,
} from '../../components/RevaluationApplicationModal';

interface PerformanceData {
  availableSemesters?: Array<{ id: number; number: number; name: string; is_current: number }>;
  selectedSemesterId?: number | null;
  subjectSummaries: Array<{
    id: number;
    subject_id?: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    enrollment_type?: string;
    ia1_avg: number;
    ia2_avg: number;
    quiz_avg: number;
    assignment_avg: number;
    topic_test_avg: number;
    overall_average: number;
    performance_category: string;
  }>;
  assessmentRecords: Array<{
    id: number;
    subject_id?: number;
    semester_id?: number;
    semester_name?: string;
    topic_id?: number;
    subject_code: string;
    subject_name: string;
    topic_name: string;
    unit_number: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
  }>;
  historicalComparison: Array<{
    subject_code: string;
    subject_name: string;
    semester_name?: string;
    previous_avg: number | null;
    current_avg: number | null;
  }>;
}

interface CorrectionMetaPayload {
  requests: Array<{
    id: number;
    subject_id: number;
    subject_code: string;
    subject_name: string;
    semester_name: string;
    topic_name: string | null;
    assessment_type: string;
    displayed_marks: number;
    requested_marks: number | null;
    requested_details: string;
    explanation: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED';
    admin_comment: string;
    reviewer_name: string | null;
    created_at: string;
    reviewed_at: string | null;
  }>;
  subjects: Array<{
    id: number;
    code: string;
    name: string;
    semester_id: number;
    semester_name: string;
    semester_number: number;
  }>;
  assessmentRecords: Array<{
    id: number;
    subject_id: number;
    semester_id: number;
    topic_id: number;
    ia1: number;
    ia2: number;
    quiz: number;
    assignment: number;
    topic_test: number;
    average_score: number;
    subject_code: string;
    subject_name: string;
    topic_name: string;
    semester_name: string;
  }>;
  maxMarks: {
    ia1_max: number;
    ia2_max: number;
    quiz_max: number;
    assignment_max: number;
    topic_test_max: number;
  };
}

type AssessmentTypeOption = 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';

export function StudentPerformance() {
  const { syncVersion, modeVersion } = useAuth();
  const { showToast } = useToast();
  const [data, setData] = useState<PerformanceData | null>(null);
  const [correctionData, setCorrectionData] = useState<RevaluationMetaPayload | null>(null);
  const [semesterFilter, setSemesterFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [presetRecordId, setPresetRecordId] = useState<number | undefined>(undefined);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError('');
    }
    try {
      const [perfRes, corrRes] = await Promise.all([
        api.get<PerformanceData>('/student/performance', {
          params: { semesterId: semesterFilter },
        }),
        api.get<RevaluationMetaPayload>('/student/revaluation-applications'),
      ]);
      setData(perfRes.data);
      setCorrectionData(corrRes.data);
      hasLoadedRef.current = true;
      setError('');
    } catch (err) {
      if (!silent) setError(getErrorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [semesterFilter]);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!hasLoadedRef.current || (syncVersion === 0 && modeVersion === 0)) return;
    void load(true);
  }, [syncVersion, modeVersion, load]);

  const openCorrectionModal = (nextPresetRecordId?: number) => {
    if (!correctionData || correctionData.subjects.length === 0) {
      showToast('No subjects with awarded marks are available for revaluation.', 'info');
      return;
    }
    setPresetRecordId(nextPresetRecordId);
    setModalOpen(true);
  };

  if (loading) return <LoadingState message="Loading your assessment records..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load performance.'} onRetry={() => void load()} />;

  const handleExportCSV = () => {
    exportToCSV('my_academic_performance.csv', data.subjectSummaries);
  };

  const handleExportPDF = () => {
    exportToPDF(
      'My Academic Performance Report',
      'my_academic_performance.pdf',
      ['Code', 'Subject', 'IA1', 'IA2', 'Quiz', 'Assignment', 'Topic Test', 'Overall %', 'Category'],
      data.subjectSummaries.map((s) => [
        s.subject_code, s.subject_name, s.ia1_avg, s.ia2_avg, s.quiz_avg, s.assignment_avg, s.topic_test_avg, `${s.overall_average}%`, s.performance_category,
      ])
    );
  };

  const correctionRequests = correctionData?.requests ?? [];

  return (
    <div className="space-y-6">
      {/* Subject-wise Summary Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Subject-Wise Assessment Averages</h2>
            <p className="text-xs text-slate-500 mt-0.5">Component breakdown across IA1, IA2, Quiz, Assignment, and Topic Tests</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(data.availableSemesters?.length ?? 0) > 0 && (
              <select
                value={semesterFilter}
                onChange={(e) => setSemesterFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
                aria-label="Filter performance by semester"
              >
                <option value="current">Current Semester</option>
                <option value="all">All Semesters</option>
                {(data.availableSemesters || []).map((sem) => (
                  <option key={sem.id} value={String(sem.id)}>
                    {sem.name}{sem.is_current ? ' (Current)' : ' (History)'}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => openCorrectionModal()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
            >
              <MessageSquareWarning className="w-3.5 h-3.5" /> Apply for Revaluation
            </button>
            <button
              type="button"
              onClick={handleExportCSV}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              <FileText className="w-3.5 h-3.5" /> PDF Report
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
              <tr>
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4 text-right">IA1</th>
                <th className="py-3 px-4 text-right">IA2</th>
                <th className="py-3 px-4 text-right">Quiz</th>
                <th className="py-3 px-4 text-right">Assignment</th>
                <th className="py-3 px-4 text-right">Topic Test</th>
                <th className="py-3 px-4 text-right">Subject Avg</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.subjectSummaries.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <div className="font-mono text-xs font-semibold text-blue-700">
                      {s.subject_code} · {s.semester_name}
                      {s.enrollment_type && s.enrollment_type !== 'Regular' ? ` (${s.enrollment_type})` : ''}
                    </div>
                    <div className="font-medium text-slate-900">{s.subject_name}</div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.ia1_avg}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.ia2_avg}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.quiz_avg}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.assignment_avg}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.topic_test_avg}</td>
                  <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-slate-900">{s.overall_average}%</td>
                  <td className="py-3 px-4"><PerformanceIndicator label={s.performance_category} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Historical Comparison Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <h3 className="text-base font-semibold text-slate-900">Historical Performance Comparison</h3>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">Previous baseline evaluation vs current term assessment scores</p>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.historicalComparison}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="subject_code" tick={{ fontSize: 12 }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="previous_avg" name="Previous (%)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
              <Bar dataKey="current_avg" name="Current (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Detailed Topic Assessments */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Topic-Wise Assessment Marks</h3>
            <p className="text-xs text-slate-500 mt-0.5">Official verified assessment marks. Need a review? Apply for revaluation directly to the assigned subject faculty.</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-3 px-4">Subject</th>
                <th className="py-3 px-4">Topic</th>
                <th className="py-3 px-4 text-right">IA1</th>
                <th className="py-3 px-4 text-right">IA2</th>
                <th className="py-3 px-4 text-right">Quiz</th>
                <th className="py-3 px-4 text-right">Assign</th>
                <th className="py-3 px-4 text-right">Test</th>
                <th className="py-3 px-4 text-right">Topic Avg</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.assessmentRecords.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono font-semibold">{a.subject_code}</td>
                  <td className="py-2.5 px-4 text-slate-900 font-medium">Unit {a.unit_number} · {a.topic_name}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{a.ia1}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{a.ia2}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{a.quiz}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{a.assignment}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{a.topic_test}</td>
                  <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">{a.average_score}%</td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openCorrectionModal(a.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md"
                    >
                      <MessageSquareWarning className="w-3 h-3" />
                      Apply Revaluation
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* My Revaluation Applications */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">My Revaluation Applications</h3>
            <p className="text-xs text-slate-500 mt-0.5">Track status, revised marks, and faculty responses for your submitted revaluation applications.</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="p-2 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg"
            title="Refresh revaluation status"
            aria-label="Refresh revaluation applications"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {correctionRequests.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            You have not submitted any revaluation applications yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">App ID</th>
                  <th className="py-3 px-4">Subject · Topic</th>
                  <th className="py-3 px-3">Assessment</th>
                  <th className="py-3 px-3 text-right">Current</th>
                  <th className="py-3 px-3 text-right">Revised</th>
                  <th className="py-3 px-3">Faculty</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4">Faculty Response</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {correctionRequests.map((cr) => {
                  const responseText = cr.faculty_response || cr.admin_comment || '';
                  return (
                    <tr key={cr.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        REV-{String(cr.id).padStart(4, '0')}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-blue-700">{cr.subject_code} · {cr.semester_name}</div>
                        <div className="text-slate-700">{cr.topic_name || 'Subject Record'}</div>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        {String(cr.assessment_type).replace('_', ' ')}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {cr.displayed_marks}
                        {cr.max_marks ? <span className="text-slate-400">/{cr.max_marks}</span> : ''}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {cr.status === 'APPROVED' && cr.revised_marks !== null && cr.revised_marks !== undefined ? (
                          <span className="text-emerald-700">{cr.revised_marks}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                        {cr.assigned_faculty_name || '—'}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            cr.status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : cr.status === 'REJECTED'
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          {cr.status === 'PENDING' ? 'Pending' : cr.status === 'APPROVED' ? 'Approved' : 'Rejected'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs">
                        {cr.status === 'REJECTED' ? (
                          <span className="text-red-700">{responseText || 'Rejected'}</span>
                        ) : (
                          responseText || (cr.status === 'PENDING' ? 'Waiting for faculty review' : '—')
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <RevaluationApplicationModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        meta={correctionData}
        presetRecordId={presetRecordId}
        onSubmitted={() => load(true)}
      />
    </div>
  );
}
