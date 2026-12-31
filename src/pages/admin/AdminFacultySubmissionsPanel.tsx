import React, { useCallback, useEffect, useState } from 'react';
import { Download, Search, RefreshCw, Users, CheckCircle2, Clock, FileCheck2 } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { LoadingState, ErrorBanner, EmptyState, exportToCSV } from '../../components/UI';

interface FacultySubmissionRow {
  assignment_id: number;
  faculty_id: number;
  employee_id: string;
  faculty_name: string;
  faculty_email: string;
  designation: string;
  specialization: string;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
  academic_year_label: string;
  section_label: string;
  academic_session: string;
  enrolled_count: number;
  graded_students_count: number;
  records_count: number;
  completion_pct: number;
  subject_average: number;
  faculty_audit_count: number;
  last_faculty_submission_at: string | null;
  last_updated_at: string | null;
  last_updated_by: string | null;
  last_updated_role: string | null;
  last_action_type: string | null;
  pending_requests_count: number;
  approved_requests_count: number;
  rejected_requests_count: number;
  submission_status: 'Submitted' | 'Partial' | 'Pending';
}

interface SubmissionSummary {
  totalAssignments: number;
  subjectsWithMarks: number;
  subjectsPendingEntry: number;
  totalFacultyAuditUpdates: number;
  totalPendingRequests: number;
  activeFacultyCount: number;
  facultyWhoSubmittedCount: number;
}

interface Props {
  departments: Array<{ id: number; code: string; name: string }>;
  semesters: Array<{ id: number; number: number; name: string }>;
  refreshKey?: number;
  onInspectSubjectMarks?: (subjectId: number) => void;
}

export function AdminFacultySubmissionsPanel({
  departments,
  semesters,
  refreshKey = 0,
  onInspectSubjectMarks,
}: Props) {
  const [rows, setRows] = useState<FacultySubmissionRow[]>([]);
  const [summary, setSummary] = useState<SubmissionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [semFilter, setSemFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadSubmissions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get<{ submissions: FacultySubmissionRow[]; summary: SubmissionSummary }>(
        '/admin/marks/faculty-submissions',
        {
          params: {
            departmentId: deptFilter || undefined,
            semesterId: semFilter || undefined,
            status: statusFilter,
            search: search || undefined,
          },
        }
      );
      setRows(res.data.submissions);
      setSummary(res.data.summary);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [deptFilter, semFilter, statusFilter, search]);

  useEffect(() => {
    void loadSubmissions();
  }, [loadSubmissions, refreshKey]);

  const handleExport = () => {
    exportToCSV(
      'faculty_marks_submissions.csv',
      rows.map((r) => ({
        Employee_ID: r.employee_id,
        Faculty_Name: r.faculty_name,
        Department: r.department_code,
        Semester: r.semester_name,
        Subject_Code: r.subject_code,
        Subject_Name: r.subject_name,
        Section: r.section_label,
        Enrolled_Students: r.enrolled_count,
        Graded_Students: r.graded_students_count,
        Completion_Pct: `${r.completion_pct}%`,
        Subject_Average: r.subject_average,
        Faculty_Direct_Updates: r.faculty_audit_count,
        Pending_Requests: r.pending_requests_count,
        Status: r.submission_status,
        Last_Updated_By: r.last_updated_by || '',
        Last_Updated_At: r.last_updated_at || '',
      }))
    );
  };

  return (
    <div className="space-y-4">
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
              <span>Assigned Subjects</span>
              <Users className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{summary.totalAssignments}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{summary.activeFacultyCount} active faculty members</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
              <span>Subjects With Marks</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{summary.subjectsWithMarks}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{summary.subjectsPendingEntry} pending initial entry</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
              <span>Faculty Mark Updates</span>
              <FileCheck2 className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{summary.totalFacultyAuditUpdates}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {summary.facultyWhoSubmittedCount} faculty have submitted updates
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between text-slate-500 text-xs mb-1">
              <span>Pending Review Requests</span>
              <Clock className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-2xl font-bold text-slate-900 tabular-nums">{summary.totalPendingRequests}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Awaiting Admin approval queue</div>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search faculty, ID, or subject..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter by department"
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {d.name}
              </option>
            ))}
          </select>
          <select
            value={semFilter}
            onChange={(e) => setSemFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter by semester"
          >
            <option value="">All Semesters</option>
            {semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter by submission status"
          >
            <option value="all">All Statuses</option>
            <option value="faculty_updated">Updated by Faculty</option>
            <option value="submitted">Has Marks Entered</option>
            <option value="pending_entry">No Marks Yet</option>
            <option value="has_requests">Has Pending Requests</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSubmissions()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadSubmissions()} />}

      {loading ? (
        <LoadingState message="Loading faculty submission activity..." />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No matching faculty assignments"
          description="Try clearing the department, semester, or status filters to view faculty-wise mark submission activity."
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="py-3 px-4">Faculty</th>
                  <th className="py-3 px-4">Assigned Subject</th>
                  <th className="py-3 px-3">Dept / Sem</th>
                  <th className="py-3 px-3 text-right">Graded</th>
                  <th className="py-3 px-3 text-right">Avg</th>
                  <th className="py-3 px-3 text-right">Faculty Edits</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4">Last Update</th>
                  {onInspectSubjectMarks && <th className="py-3 px-3 text-right">View</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => {
                  const statusTone =
                    r.submission_status === 'Submitted'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : r.submission_status === 'Partial'
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200';
                  return (
                    <tr key={r.assignment_id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{r.faculty_name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {r.employee_id}
                          {r.designation ? ` · ${r.designation}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-semibold text-blue-700">{r.subject_code}</div>
                        <div className="text-[11px] text-slate-600">{r.subject_name}</div>
                        <div className="text-[10px] text-slate-400">Section: {r.section_label}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{r.department_code}</div>
                        <div className="text-[11px] text-slate-500">{r.semester_name}</div>
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {r.graded_students_count}/{r.enrolled_count}
                        </div>
                        <div className="text-[10px] text-slate-500">{r.completion_pct}%</div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                        {r.records_count > 0 ? `${r.subject_average}%` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums">
                        <div className="font-semibold text-indigo-700">{r.faculty_audit_count}</div>
                        {r.pending_requests_count > 0 && (
                          <div className="text-[10px] text-amber-700 font-medium">
                            {r.pending_requests_count} pending
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${statusTone}`}>
                          {r.submission_status}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {r.last_updated_at ? (
                          <>
                            <div className="text-[11px] text-slate-800 font-medium">
                              {r.last_updated_by || 'System'}
                              {r.last_updated_role && (
                                <span className="ml-1 text-[10px] text-slate-500 uppercase">({r.last_updated_role})</span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-slate-500">{r.last_updated_at}</div>
                          </>
                        ) : (
                          <span className="text-[11px] text-slate-400">No entries yet</span>
                        )}
                      </td>
                      {onInspectSubjectMarks && (
                        <td className="py-3 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onInspectSubjectMarks(r.subject_id)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                          >
                            View Marks
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
