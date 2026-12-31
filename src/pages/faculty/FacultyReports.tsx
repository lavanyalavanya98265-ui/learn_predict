import React, { useEffect, useState, useCallback } from 'react';
import { Download, FileText } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { LoadingState, ErrorBanner, PerformanceIndicator, exportToCSV, exportToPDF } from '../../components/UI';

type ReportTab = 'students' | 'classification' | 'subjects' | 'weakTopics' | 'risk' | 'co' | 'interventions';

interface FacultyReportsData {
  studentReports: Array<Record<string, unknown>>;
  subjectReports: Array<Record<string, unknown>>;
  weakTopicReports: Array<Record<string, unknown>>;
  riskReports: Array<Record<string, unknown>>;
  coReports: Array<Record<string, unknown>>;
  classificationReports: Array<Record<string, unknown>>;
  interventionReports: Array<Record<string, unknown>>;
}

interface SubjectOption {
  id: number;
  code: string;
  name: string;
  department_code?: string;
  semester_number?: number;
  semester_name?: string;
  assigned_section?: string;
}

export function FacultyReports() {
  const [tab, setTab] = useState<ReportTab>('students');
  const [data, setData] = useState<FacultyReportsData | null>(null);
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [semesters, setSemesters] = useState<Array<{ id: number; name: string }>>([]);
  const [subjectFilter, setSubjectFilter] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [repRes, subRes] = await Promise.all([
        api.get<FacultyReportsData>('/faculty/reports', {
          params: {
            subjectId: subjectFilter || undefined,
            semesterId: semesterFilter || undefined,
          },
        }),
        api.get<{ subjects: SubjectOption[]; semesters: Array<{ id: number; name: string }> }>('/faculty/students'),
      ]);
      setData(repRes.data);
      setSubjects(subRes.data.subjects);
      setSemesters(subRes.data.semesters || []);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [subjectFilter, semesterFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState message="Compiling faculty reports..." />;
  if (error || !data) return <ErrorBanner message={error || 'Unable to load reports.'} onRetry={() => void load()} />;

  const tabMeta: Record<ReportTab, { label: string; rows: Array<Record<string, unknown>>; filename: string }> = {
    students: { label: 'Performance', rows: data.studentReports, filename: 'faculty_student_performance.csv' },
    classification: { label: 'ML Classification', rows: data.classificationReports, filename: 'faculty_ml_classification.csv' },
    subjects: { label: 'Subject Summary', rows: data.subjectReports, filename: 'faculty_subject_summary.csv' },
    weakTopics: { label: 'Weak Topics', rows: data.weakTopicReports, filename: 'faculty_weak_topics.csv' },
    risk: { label: 'Risk Analysis', rows: data.riskReports, filename: 'faculty_student_risk.csv' },
    co: { label: 'CO Attainment', rows: data.coReports, filename: 'faculty_co_attainment.csv' },
    interventions: { label: 'Interventions', rows: data.interventionReports, filename: 'faculty_interventions.csv' },
  };

  const active = tabMeta[tab];

  const handleExportPDF = () => {
    if (tab === 'students') {
      exportToPDF(
        'Faculty Student Performance Report',
        'faculty_student_performance.pdf',
        ['USN', 'Student', 'Subject', 'IA1', 'IA2', 'Quiz', 'Assign', 'Test', 'Overall %', 'Category'],
        data.studentReports.map((r) => [
          String(r.usn), String(r.student_name), String(r.subject_code), Number(r.ia1_avg), Number(r.ia2_avg), Number(r.quiz_avg), Number(r.assignment_avg), Number(r.topic_test_avg), `${r.overall_average}%`, String(r.performance_category),
        ])
      );
    } else if (tab === 'classification') {
      exportToPDF(
        'ML Classification Report',
        'faculty_ml_classification.pdf',
        ['USN', 'Student', 'Subject', 'IA1', 'IA2', 'Quiz', 'Assign', 'Test', 'ML Category', 'Conf %'],
        data.classificationReports.map((r) => [
          String(r.usn), String(r.student_name), String(r.subject_code), Number(r.ia1_avg), Number(r.ia2_avg), Number(r.quiz_avg), Number(r.assignment_avg), Number(r.topic_test_avg), String(r.performance_category), `${r.confidence_pct}%`,
        ])
      );
    } else if (tab === 'subjects') {
      exportToPDF(
        'Subject Summary Report',
        'faculty_subject_summary.pdf',
        ['Code', 'Subject', 'Students', 'Avg %', 'Highest %', 'Lowest %', 'Above Benchmark'],
        data.subjectReports.map((r) => [
          String(r.subject_code), String(r.subject_name), Number(r.total_students), `${r.avg_marks}%`, `${r.highest_marks}%`, `${r.lowest_marks}%`, `${r.passed_benchmark}/${r.total_students}`,
        ])
      );
    } else if (tab === 'weakTopics') {
      exportToPDF(
        'Weak Topic Analysis Report',
        'faculty_weak_topics.pdf',
        ['Subject', 'Topic', 'Topic Avg %', 'Weak Students'],
        data.weakTopicReports.map((r) => [
          String(r.subject_code), String(r.topic_name), `${r.topic_average}%`, `${r.weak_student_count}/${r.total_assessed}`,
        ])
      );
    } else if (tab === 'risk') {
      exportToPDF(
        'Academic Risk Support Report',
        'faculty_student_risk.pdf',
        ['USN', 'Student', 'Subject', 'Average %', 'Risk Level'],
        data.riskReports.map((r) => [
          String(r.usn), String(r.student_name), String(r.subject_code), `${r.overall_average}%`, String(r.risk_level),
        ])
      );
    } else if (tab === 'co') {
      exportToPDF(
        'Direct CO Attainment Report',
        'faculty_co_attainment.pdf',
        ['Subject', 'CO Code', 'Obtained', 'Max Marks', 'Attainment %', 'Level', 'Status'],
        data.coReports.map((r) => [
          String(r.subject_code), String(r.co_code), Number(r.marks_obtained_sum), Number(r.max_marks_sum), `${r.attainment_pct}%`, `L${r.attainment_level}`, String(r.status),
        ]),
        'Direct Assessment Methodology'
      );
    } else {
      exportToPDF(
        'Faculty Intervention Report',
        'faculty_interventions.pdf',
        ['USN', 'Student', 'Subject', 'Avg %', 'Risk', 'Status', 'Action'],
        data.interventionReports.map((r) => [
          String(r.usn), String(r.student_name), String(r.subject_code), `${r.overall_average ?? 0}%`, String(r.risk_level), String(r.status), String(r.recommended_action),
        ])
      );
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
          {(Object.keys(tabMeta) as ReportTab[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                tab === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tabMeta[key].label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {semesters.length > 0 && (
            <select
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter reports by semester"
            >
              <option value="">All Semesters</option>
              {semesters.map((sem) => (
                <option key={sem.id} value={sem.id}>{sem.name}</option>
              ))}
            </select>
          )}

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter reports by subject"
          >
            <option value="">All Assigned Subjects</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
                {s.department_code ? ` (${s.department_code} · Sem ${s.semester_number ?? '?'} · Sec ${s.assigned_section || 'ALL'})` : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => exportToCSV(active.filename, active.rows)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          {tab === 'students' && (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">IA1</th>
                  <th className="py-3 px-4 text-right">IA2</th>
                  <th className="py-3 px-4 text-right">Quiz</th>
                  <th className="py-3 px-4 text-right">Assign</th>
                  <th className="py-3 px-4 text-right">Test</th>
                  <th className="py-3 px-4 text-right">Overall</th>
                  <th className="py-3 px-4">Category</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.studentReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2.5 px-4 font-mono">{String(r.usn)}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{String(r.student_name)}</td>
                    <td className="py-2.5 px-4">
                      <div>{String(r.subject_code)} · {String(r.subject_name)}</div>
                      {r.department_code ? (
                        <div className="text-[11px] text-slate-500">
                          {String(r.department_code)} · {String(r.semester_name || '')}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.ia1_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.ia2_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.quiz_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.assignment_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.topic_test_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">{String(r.overall_average)}%</td>
                    <td className="py-2.5 px-4"><PerformanceIndicator label={String(r.performance_category)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'classification' && (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">IA1</th>
                  <th className="py-3 px-4 text-right">IA2</th>
                  <th className="py-3 px-4 text-right">Quiz</th>
                  <th className="py-3 px-4 text-right">Assign</th>
                  <th className="py-3 px-4 text-right">Test</th>
                  <th className="py-3 px-4 text-right">Confidence</th>
                  <th className="py-3 px-4">ML Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.classificationReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2.5 px-4 font-mono">{String(r.usn)}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{String(r.student_name)}</td>
                    <td className="py-2.5 px-4">{String(r.subject_code)} · {String(r.subject_name)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.ia1_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.ia2_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.quiz_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.assignment_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.topic_test_avg)}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{String(r.confidence_pct)}%</td>
                    <td className="py-2.5 px-4"><PerformanceIndicator label={String(r.performance_category)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'subjects' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">Students</th>
                  <th className="py-3 px-4 text-right">Average</th>
                  <th className="py-3 px-4 text-right">Highest</th>
                  <th className="py-3 px-4 text-right">Lowest</th>
                  <th className="py-3 px-4 text-right">Above Benchmark</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.subjectReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-3 px-4 font-medium">{String(r.subject_code)} · {String(r.subject_name)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{String(r.total_students)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{String(r.avg_marks)}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700">{String(r.highest_marks)}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">{String(r.lowest_marks)}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{String(r.passed_benchmark)} / {String(r.total_students)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'weakTopics' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Topic</th>
                  <th className="py-3 px-4 text-right">Topic Average</th>
                  <th className="py-3 px-4 text-right">Students Below Threshold</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.weakTopicReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{String(r.subject_code)}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{String(r.topic_name)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{String(r.topic_average)}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-semibold">
                      {String(r.weak_student_count)} / {String(r.total_assessed)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'risk' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">Average</th>
                  <th className="py-3 px-4">Risk Level</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.riskReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-3 px-4 font-mono text-xs">{String(r.usn)}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{String(r.student_name)}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">{String(r.subject_code)} · {String(r.subject_name)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{String(r.overall_average)}%</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={String(r.risk_level)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'co' && (
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject · CO</th>
                  <th className="py-3 px-4 text-right">Obtained / Max</th>
                  <th className="py-3 px-4 text-right">Attainment %</th>
                  <th className="py-3 px-4 text-right">Level</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.coReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-3 px-4 font-medium">{String(r.subject_code)} · {String(r.co_code)}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">{String(r.marks_obtained_sum)} / {String(r.max_marks_sum)}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">{String(r.attainment_pct)}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">Level {String(r.attainment_level)}</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={String(r.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'interventions' && (
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4 text-right">Avg %</th>
                  <th className="py-3 px-4">Risk</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Recommended Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.interventionReports.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2.5 px-4 font-mono">{String(r.usn)}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{String(r.student_name)}</td>
                    <td className="py-2.5 px-4">{String(r.subject_code)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums">{String(r.overall_average ?? 0)}%</td>
                    <td className="py-2.5 px-4"><PerformanceIndicator label={String(r.risk_level)} /></td>
                    <td className="py-2.5 px-4"><PerformanceIndicator label={String(r.status)} /></td>
                    <td className="py-2.5 px-4 text-slate-600 max-w-xs">{String(r.recommended_action)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
