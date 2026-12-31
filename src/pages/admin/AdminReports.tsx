import React, { useEffect, useState, useCallback } from 'react';
import { Download, FileText } from 'lucide-react';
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
import { LoadingState, ErrorBanner, PerformanceIndicator, exportToCSV, exportToPDF } from '../../components/UI';

interface AdminReportsData {
  departmentPerformance: Array<{ department_code: string; department_name: string; total_students: number; average_marks: number }>;
  classificationDistribution: Array<{ name: string; count: number }>;
  riskDistribution: Array<{ name: string; count: number }>;
  weakSubjects: Array<{ code: string; name: string; department_code: string; average_marks: number; struggling_students: number; total_enrolled: number }>;
  weakTopics: Array<{ subject_code: string; subject_name: string; topic_name: string; topic_average: number; weak_student_count: number; total_assessed: number }>;
  coAttainment: Array<{ subject_code: string; co_code: string; description: string; attainment_pct: number; marks_obtained_sum: number; max_marks_sum: number; attainment_level: number; status: string }>;
  interventionStudents: Array<{ id: number; name: string; usn: string; email: string; department_code: string; semester_name: string; average_marks: number; weak_subjects: string; category: string; riskLevel: string }>;
  classificationReports: Array<{ id: number; name: string; usn: string; department_code: string; semester_name: string; ia1: number; ia2: number; quiz: number; assignment: number; topic_test: number; avg_score: number; predicted_category: string; confidence_pct: number }>;
  riskReports: Array<{ student_id: number; student_name: string; usn: string; department_code: string; semester_name: string; overall_average: number; consistency_std: number; historical_delta: number; risk_category: string; suggested_intervention: string }>;
  resourceUsage: Array<{ resource_type: string; resource_count: number; completions: number }>;
  improvementTrends: Array<{ subject_code: string; subject_name: string; previous_avg: number; current_avg: number }>;
}

interface AcademicMeta {
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{ id: number; name: string; number?: number }>;
  subjects: Array<{ id: number; code: string; name: string; department_code?: string; semester_name?: string; semester_number?: number }>;
  academicYears: Array<{ id: number; label: string }>;
  curriculumOfferings?: Array<{
    id: number;
    subject_code: string;
    subject_name: string;
    department_code: string;
    semester_number: number;
    academic_session: string;
    regulation: string;
  }>;
  sessions?: Array<{ id: number; code: string; name: string; is_current: number }>;
}

export function AdminReports() {
  const [data, setData] = useState<AdminReportsData | null>(null);
  const [meta, setMeta] = useState<AcademicMeta>({
    departments: [],
    semesters: [],
    subjects: [],
    academicYears: [],
    curriculumOfferings: [],
    sessions: [],
  });
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');
  const [offeringFilter, setOfferingFilter] = useState('');
  const [sessionFilter, setSessionFilter] = useState('');
  const [tab, setTab] = useState<'classification' | 'risk' | 'weak_topics' | 'co' | 'interventions'>('classification');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [repRes, acadRes] = await Promise.all([
        api.get<AdminReportsData>('/admin/reports', {
          params: {
            departmentId: deptFilter || undefined,
            semesterId: semFilter || undefined,
            subjectId: subjectFilter || undefined,
            academicYearId: yearFilter || undefined,
            offeringId: offeringFilter || undefined,
            academicSession: sessionFilter || undefined,
          },
        }),
        api.get<AcademicMeta>('/admin/academics'),
      ]);
      setData(repRes.data);
      setMeta({
        departments: acadRes.data.departments,
        semesters: acadRes.data.semesters,
        subjects: acadRes.data.subjects,
        academicYears: acadRes.data.academicYears,
        curriculumOfferings: acadRes.data.curriculumOfferings || [],
        sessions: acadRes.data.sessions || [],
      });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [deptFilter, semFilter, subjectFilter, yearFilter, offeringFilter, sessionFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <LoadingState message="Generating institutional analytics reports..." />;
  if (error || !data) return <ErrorBanner message={error || 'Failed to load reports.'} onRetry={() => void load()} />;

  const handleExportCSV = () => {
    if (tab === 'classification') {
      exportToCSV('admin_ml_classification_report.csv', data.classificationReports);
    } else if (tab === 'risk') {
      exportToCSV('admin_risk_analysis_report.csv', data.riskReports.map((r) => ({
        USN: r.usn,
        Name: r.student_name,
        Department: r.department_code,
        Semester: r.semester_name,
        Overall_Avg: r.overall_average,
        Consistency_Std: r.consistency_std,
        Historical_Delta: r.historical_delta,
        Risk_Category: r.risk_category,
        Suggested_Intervention: r.suggested_intervention,
      })));
    } else if (tab === 'weak_topics') {
      exportToCSV('admin_weak_topics_report.csv', data.weakTopics);
    } else if (tab === 'co') {
      exportToCSV('admin_co_attainment_report.csv', data.coAttainment);
    } else {
      exportToCSV('admin_intervention_students_report.csv', data.interventionStudents);
    }
  };

  const handleExportPDF = () => {
    if (tab === 'classification') {
      exportToPDF(
        'ML Student Classification Report',
        'admin_ml_classification_report.pdf',
        ['USN', 'Name', 'Dept', 'IA1', 'IA2', 'Quiz', 'Assign', 'Test', 'Avg %', 'ML Category', 'Conf %'],
        data.classificationReports.map((r) => [
          r.usn, r.name, r.department_code, r.ia1, r.ia2, r.quiz, r.assignment, r.topic_test, r.avg_score, r.predicted_category, `${r.confidence_pct}%`,
        ])
      );
    } else if (tab === 'risk') {
      exportToPDF(
        'Academic Risk Support Report',
        'admin_risk_analysis_report.pdf',
        ['USN', 'Name', 'Dept', 'Avg %', 'Std Dev', 'Trend', 'Risk Level'],
        data.riskReports.map((r) => [
          r.usn, r.student_name, r.department_code, `${r.overall_average}%`, r.consistency_std, `${r.historical_delta > 0 ? '+' : ''}${r.historical_delta}%`, r.risk_category,
        ]),
        'Academic support indicators (not clinical assessments)'
      );
    } else if (tab === 'weak_topics') {
      exportToPDF(
        'Weak Topic Analysis Report',
        'admin_weak_topics_report.pdf',
        ['Subject Code', 'Subject', 'Topic', 'Topic Avg %', 'Weak Students', 'Assessed'],
        data.weakTopics.map((t) => [t.subject_code, t.subject_name, t.topic_name, `${t.topic_average}%`, t.weak_student_count, t.total_assessed])
      );
    } else if (tab === 'co') {
      exportToPDF(
        'Direct CO Attainment Report',
        'admin_co_attainment_report.pdf',
        ['Subject', 'CO Code', 'Marks Obtained', 'Max Marks', 'Attainment %', 'Level', 'Status'],
        data.coAttainment.map((c) => [c.subject_code, c.co_code, c.marks_obtained_sum, c.max_marks_sum, `${c.attainment_pct}%`, `L${c.attainment_level}`, c.status]),
        'Direct Assessment Methodology'
      );
    } else {
      exportToPDF(
        'Students Requiring Support',
        'admin_intervention_report.pdf',
        ['USN', 'Student', 'Dept', 'Sem', 'Avg Marks', 'Weak Subjects', 'Risk Level'],
        data.interventionStudents.map((s) => [s.usn, s.name, s.department_code, s.semester_name, `${s.average_marks}%`, s.weak_subjects || '—', s.riskLevel])
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Multi-Filter + Export Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by department"
          >
            <option value="">All Departments</option>
            {meta.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
            ))}
          </select>
          <select
            value={semFilter}
            onChange={(e) => setSemFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by semester"
          >
            <option value="">All Semesters</option>
            {meta.semesters.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by subject"
          >
            <option value="">All Subjects</option>
            {meta.subjects.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.code} · {sub.name}{sub.department_code ? ` (${sub.department_code} · ${sub.semester_name || ''})` : ''}
              </option>
            ))}
          </select>
          <select
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by academic year"
          >
            <option value="">All Academic Years</option>
            {meta.academicYears.map((ay) => (
              <option key={ay.id} value={ay.id}>{ay.label}</option>
            ))}
          </select>
          <select
            value={offeringFilter}
            onChange={(e) => setOfferingFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by curriculum offering"
          >
            <option value="">All Offerings</option>
            {(meta.curriculumOfferings || []).map((off) => (
              <option key={off.id} value={off.id}>
                {off.department_code} · Sem {off.semester_number} · {off.subject_code} ({off.academic_session})
              </option>
            ))}
          </select>
          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            aria-label="Filter report by academic session"
          >
            <option value="">All Sessions</option>
            {(meta.sessions || []).map((s) => (
              <option key={s.id} value={s.code}>
                {s.code}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-4">ML Classification Distribution</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.classificationDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="count" name="Students" fill="#7C3AED" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-base font-semibold text-slate-900 mb-4">Subject Improvement Trends (Previous vs Current)</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.improvementTrends}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="subject_code" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="previous_avg" name="Previous (%)" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="current_avg" name="Current (%)" fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'classification', label: `ML Classification (${data.classificationReports.length})` },
          { id: 'risk', label: `Risk Analysis (${data.riskReports.length})` },
          { id: 'weak_topics', label: `Weak Topics (${data.weakTopics.length})` },
          { id: 'co', label: `Direct CO Attainment (${data.coAttainment.length})` },
          { id: 'interventions', label: `Priority Support (${data.interventionStudents.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
              tab === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab Content Tables */}
      {tab === 'classification' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Dept · Sem</th>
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
                {data.classificationReports.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4 font-mono text-xs">{r.usn}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{r.name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{r.department_code} · {r.semester_name}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.ia1}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.ia2}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.quiz}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.assignment}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.topic_test}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">{r.confidence_pct}%</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={r.predicted_category} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'risk' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            Academic support indicators based on configured thresholds, assessment consistency (std dev), and term trend — not medical or psychological diagnoses.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Dept · Sem</th>
                  <th className="py-3 px-4 text-right">Overall Avg</th>
                  <th className="py-3 px-4 text-right">Consistency Std</th>
                  <th className="py-3 px-4 text-right">Trend Delta</th>
                  <th className="py-3 px-4">Risk Category</th>
                  <th className="py-3 px-4">Suggested Support</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.riskReports.map((r) => (
                  <tr key={r.student_id}>
                    <td className="py-3 px-4 font-mono text-xs">{r.usn}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{r.student_name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{r.department_code} · {r.semester_name}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">{r.overall_average}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{r.consistency_std}</td>
                    <td className={`py-3 px-4 text-right font-mono tabular-nums ${r.historical_delta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {r.historical_delta >= 0 ? `+${r.historical_delta}%` : `${r.historical_delta}%`}
                    </td>
                    <td className="py-3 px-4"><PerformanceIndicator label={r.risk_category} /></td>
                    <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">{r.suggested_intervention}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'weak_topics' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject Code</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Topic</th>
                  <th className="py-3 px-4 text-right">Topic Average</th>
                  <th className="py-3 px-4 text-right">Below Threshold</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.weakTopics.map((t, idx) => (
                  <tr key={`${t.subject_code}-${t.topic_name}-${idx}`}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{t.subject_code}</td>
                    <td className="py-3 px-4 text-slate-700">{t.subject_name}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{t.topic_name}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">{t.topic_average}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700 font-semibold">
                      {t.weak_student_count} / {t.total_assessed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'co' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            Computed via Direct Assessment only: (Aggregated marks obtained / Aggregated max marks) × 100.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">CO Code</th>
                  <th className="py-3 px-4 text-right">Obtained / Max</th>
                  <th className="py-3 px-4 text-right">Attainment %</th>
                  <th className="py-3 px-4 text-right">Level</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.coAttainment.map((c) => (
                  <tr key={`${c.subject_code}-${c.co_code}`}>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{c.subject_code}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{c.co_code}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                      {c.marks_obtained_sum} / {c.max_marks_sum}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">{c.attainment_pct}%</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">Level {c.attainment_level}</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'interventions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="py-3 px-4">USN</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Dept · Sem</th>
                  <th className="py-3 px-4">Weak Subjects</th>
                  <th className="py-3 px-4 text-right">Avg Marks</th>
                  <th className="py-3 px-4">Risk Level</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.interventionStudents.map((st) => (
                  <tr key={st.id}>
                    <td className="py-3 px-4 font-mono text-xs font-medium">{st.usn}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{st.name}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{st.department_code} · {st.semester_name}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">{st.weak_subjects || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">{st.average_marks}%</td>
                    <td className="py-3 px-4"><PerformanceIndicator label={st.riskLevel} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
