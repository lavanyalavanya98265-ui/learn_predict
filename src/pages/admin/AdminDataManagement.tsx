import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  Database,
  ArrowLeftRight,
  Search,
  Building2,
  Calendar,
  UserCheck,
  Users,
  BookOpen,
  ClipboardList,
  GitBranch,
  Link2,
} from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth, type DataMode } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, Modal, EmptyState } from '../../components/UI';
import { DynamicImporter, type TemplateDef } from '../../components/DynamicImporter';

type ModuleTab =
  | 'departments'
  | 'semesters'
  | 'faculty'
  | 'students'
  | 'subjects'
  | 'academic_records'
  | 'topics_cos';

interface DatasetCounts {
  departments: number;
  semesters: number;
  academic_years: number;
  faculty: number;
  students: number;
  subjects: number;
  topics: number;
  course_outcomes: number;
  co_mappings: number;
  assessment_records: number;
  academic_records: number;
}

interface ModeStatusPayload {
  mode: DataMode;
  updated_at: string;
  updated_by: string;
  activeCounts: DatasetCounts;
  demoCounts: DatasetCounts;
  collegeCounts: DatasetCounts;
}

const MODULE_TABS: Array<{ id: ModuleTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'departments', label: '1. Departments', icon: Building2 },
  { id: 'semesters', label: '2. Semesters', icon: Calendar },
  { id: 'faculty', label: '3. Faculty', icon: UserCheck },
  { id: 'students', label: '4. Students', icon: Users },
  { id: 'subjects', label: '5. Subjects', icon: BookOpen },
  { id: 'academic_records', label: '6. Academic Records', icon: ClipboardList },
  { id: 'topics_cos', label: '7. Topics & COs', icon: GitBranch },
];

export function AdminDataManagement() {
  const { showToast } = useToast();
  const { setDataModeLocal } = useAuth();

  const [modeInfo, setModeInfo] = useState<ModeStatusPayload | null>(null);
  const [templates, setTemplates] = useState<Record<string, TemplateDef> | null>(null);
  const [activeTab, setActiveTab] = useState<ModuleTab>('departments');
  const [topicSubMode, setTopicSubMode] = useState<'course_outcomes' | 'topic_mapping'>('course_outcomes');

  const [records, setRecords] = useState<Array<Record<string, unknown>>>([]);
  const [coRows, setCoRows] = useState<Array<Record<string, unknown>>>([]);
  const [topicMapRows, setTopicMapRows] = useState<Array<Record<string, unknown>>>([]);
  const [allSubjects, setAllSubjects] = useState<
    Array<{
      id: number;
      subject_code: string;
      subject_name: string;
      department_code?: string;
      semester?: number;
      semester_name?: string;
      academic_session?: string;
    }>
  >([]);

  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [error, setError] = useState('');

  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [targetMode, setTargetMode] = useState<DataMode>('college');
  const [switching, setSwitching] = useState(false);

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [selectedFaculty, setSelectedFaculty] = useState<{
    id: number;
    faculty_name: string;
    subject_codes: string;
    subject_ids: number[];
  } | null>(null);
  const [facultySubjectMap, setFacultySubjectMap] = useState<Record<number, number[]>>({});

  const loadMeta = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [modeRes, tplRes] = await Promise.all([
        api.get<ModeStatusPayload>('/admin/data/mode'),
        api.get<{ templates: Record<string, TemplateDef> }>('/admin/data/templates'),
      ]);
      setModeInfo(modeRes.data);
      setTemplates(tplRes.data.templates);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecords = useCallback(async (tab: ModuleTab) => {
    setRecordsLoading(true);
    try {
      if (tab === 'topics_cos') {
        const res = await api.get<{
          courseOutcomes: Array<Record<string, unknown>>;
          topicMappings: Array<Record<string, unknown>>;
        }>('/admin/data/records/topics_cos');
        setCoRows(res.data.courseOutcomes || []);
        setTopicMapRows(res.data.topicMappings || []);
      } else {
        const res = await api.get<{ rows: Array<Record<string, unknown>> }>(`/admin/data/records/${tab}`);
        setRecords(res.data.rows || []);
        if (tab === 'faculty') {
          const [subRes, facRes] = await Promise.all([
            api.get<{
              rows: Array<{
                id: number;
                subject_code: string;
                subject_name: string;
                department_code?: string;
                semester?: number;
                semester_name?: string;
                academic_session?: string;
              }>;
            }>('/admin/data/records/subjects'),
            api.get<{ faculty: Array<{ id: number; subjects: Array<{ id: number }> }> }>('/admin/faculty'),
          ]);
          setAllSubjects(subRes.data.rows || []);
          const nextMap: Record<number, number[]> = {};
          for (const f of facRes.data.faculty || []) {
            nextMap[f.id] = (f.subjects || []).map((s) => s.id);
          }
          setFacultySubjectMap(nextMap);
        }
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setRecordsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    void loadRecords(activeTab);
    setSearch('');
  }, [activeTab, loadRecords]);

  const handleConfirmSwitch = async () => {
    setSwitching(true);
    try {
      const res = await api.post<ModeStatusPayload>('/admin/data/mode', {
        mode: targetMode,
        confirm: true,
      });
      setDataModeLocal(res.data.mode);
      setSwitchModalOpen(false);
      showToast(
        `Switched to ${res.data.mode === 'college' ? 'College Mode' : 'Demo Mode'}. Dashboards now use the isolated ${res.data.mode} database.`,
        'success'
      );
      await loadMeta();
      await loadRecords(activeTab);
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setSwitching(false);
    }
  };

  const handleToggleFacultySubject = async (facultyId: number, subjectId: number, currentlyAssigned: boolean) => {
    try {
      await api.post('/admin/data/assign-faculty-subject', {
        faculty_id: facultyId,
        subject_id: subjectId,
        assign: !currentlyAssigned,
      });
      showToast('Updated faculty subject assignment.', 'success');
      await loadRecords('faculty');
      const [updatedRes, facRes] = await Promise.all([
        api.get<{ rows: Array<Record<string, unknown>> }>('/admin/data/records/faculty'),
        api.get<{ faculty: Array<{ id: number; subjects: Array<{ id: number }> }> }>('/admin/faculty'),
      ]);
      const updated = updatedRes.data.rows.find((r) => Number(r.id) === facultyId);
      const facObj = facRes.data.faculty.find((f) => f.id === facultyId);
      const subjectIds = facObj ? facObj.subjects.map((s) => s.id) : [];
      if (updated) {
        setSelectedFaculty({
          id: Number(updated.id),
          faculty_name: String(updated.faculty_name),
          subject_codes: String(updated.subject_codes || ''),
          subject_ids: subjectIds,
        });
      }
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const activeTemplateKey = activeTab === 'topics_cos' ? topicSubMode : activeTab;
  const activeTemplate = templates?.[activeTemplateKey] || null;

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list =
      activeTab === 'topics_cos'
        ? topicSubMode === 'course_outcomes'
          ? coRows
          : topicMapRows
        : records;
    if (!q) return list;
    return list.filter((row) =>
      Object.values(row).some((v) => String(v ?? '').toLowerCase().includes(q))
    );
  }, [activeTab, topicSubMode, records, coRows, topicMapRows, search]);

  if (loading) return <LoadingState message="Loading Data Management Center..." />;
  if (error || !modeInfo || !templates) {
    return <ErrorBanner message={error || 'Unable to load Data Management Center.'} onRetry={() => void loadMeta()} />;
  }

  const nextSwitchMode: DataMode = modeInfo.mode === 'demo' ? 'college' : 'demo';

  return (
    <div className="space-y-6">
      {/* Data Mode Switcher & Isolation Overview */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`p-2.5 rounded-lg border ${
                modeInfo.mode === 'college'
                  ? 'bg-purple-50 text-purple-700 border-purple-200'
                  : 'bg-sky-50 text-sky-700 border-sky-200'
              }`}
            >
              <Database className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-bold text-slate-900">
                  {modeInfo.mode === 'college' ? 'College Mode Active' : 'Demo Mode Active'}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-xs font-semibold border ${
                    modeInfo.mode === 'college'
                      ? 'bg-purple-50 text-purple-700 border-purple-200'
                      : 'bg-sky-50 text-sky-700 border-sky-200'
                  }`}
                >
                  {modeInfo.mode.toUpperCase()} DATABASE
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Demo and College datasets are stored in completely isolated databases. Switching modes updates all Admin, Faculty, Student, and ML analytics views without altering source code.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setTargetMode(nextSwitchMode);
              setSwitchModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 rounded-lg transition-colors"
          >
            <ArrowLeftRight className="w-4 h-4" />
            Switch to {nextSwitchMode === 'college' ? 'College Mode' : 'Demo Mode'}
          </button>
        </div>

        {/* Side-by-side Demo vs College Counts */}
        <div className="grid md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <div
            className={`p-3.5 rounded-lg border ${
              modeInfo.mode === 'demo' ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-800">Demo Dataset (Sample Showcase)</span>
              {modeInfo.mode === 'demo' && (
                <span className="text-[11px] font-semibold text-sky-700">Active</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div><span className="text-slate-500">Depts:</span> <strong>{modeInfo.demoCounts.departments}</strong></div>
              <div><span className="text-slate-500">Faculty:</span> <strong>{modeInfo.demoCounts.faculty}</strong></div>
              <div><span className="text-slate-500">Students:</span> <strong>{modeInfo.demoCounts.students}</strong></div>
              <div><span className="text-slate-500">Subjects:</span> <strong>{modeInfo.demoCounts.subjects}</strong></div>
            </div>
          </div>

          <div
            className={`p-3.5 rounded-lg border ${
              modeInfo.mode === 'college' ? 'border-purple-300 bg-purple-50/40' : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-800">College Dataset (Institutional Imports)</span>
              {modeInfo.mode === 'college' && (
                <span className="text-[11px] font-semibold text-purple-700">Active</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <div><span className="text-slate-500">Depts:</span> <strong>{modeInfo.collegeCounts.departments}</strong></div>
              <div><span className="text-slate-500">Faculty:</span> <strong>{modeInfo.collegeCounts.faculty}</strong></div>
              <div><span className="text-slate-500">Students:</span> <strong>{modeInfo.collegeCounts.students}</strong></div>
              <div><span className="text-slate-500">Subjects:</span> <strong>{modeInfo.collegeCounts.subjects}</strong></div>
            </div>
          </div>
        </div>
      </div>

      {/* 7 Module Tabs */}
      <div className="flex flex-wrap gap-2">
        {MODULE_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                isActive
                  ? 'bg-[#0B1426] text-white border-[#0B1426]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Topics & COs sub-toggle */}
      {activeTab === 'topics_cos' && (
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl p-3">
          <span className="text-xs font-semibold text-slate-600 px-2">Import Type:</span>
          <button
            type="button"
            onClick={() => setTopicSubMode('course_outcomes')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              topicSubMode === 'course_outcomes'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Course Outcomes (co_id, subject_code, co_description, threshold)
          </button>
          <button
            type="button"
            onClick={() => setTopicSubMode('topic_mapping')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
              topicSubMode === 'topic_mapping'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Topic Mapping (topic_id, subject_code, topic_name, co_id)
          </button>
        </div>
      )}

      {/* Dynamic Importer for Selected Category */}
      {activeTemplate && (
        <DynamicImporter
          key={activeTemplate.category}
          template={activeTemplate}
          onImported={() => {
            void loadMeta();
            void loadRecords(activeTab);
          }}
        />
      )}

      {/* Active Database Live Explorer */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Active {modeInfo.mode === 'college' ? 'College' : 'Demo'} Database Records ({filteredRecords.length})
            </h3>
            <p className="text-xs text-slate-500">
              Live relational data persisted in the currently active database.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter records..."
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {recordsLoading ? (
          <LoadingState message="Refreshing active database records..." />
        ) : filteredRecords.length === 0 ? (
          <EmptyState
            title="No records in this category yet"
            description={
              modeInfo.mode === 'college'
                ? 'College Mode starts empty. Download a template above and upload your institutional Excel or CSV file.'
                : 'No records match your search filter.'
            }
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[420px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px] sticky top-0">
                <tr>
                  {Object.keys(filteredRecords[0])
                    .filter((k) => k !== 'id' && k !== 'academic_year_id' && k !== 'created_at' && k !== 'recorded_at')
                    .map((col) => (
                      <th key={col} className="px-3 py-2.5 font-semibold whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  {activeTab === 'faculty' && <th className="px-3 py-2.5 font-semibold">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {Object.entries(row)
                      .filter(([k]) => k !== 'id' && k !== 'academic_year_id' && k !== 'created_at' && k !== 'recorded_at')
                      .map(([col, val]) => (
                        <td key={col} className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[260px] truncate">
                          {val === null || val === undefined || val === '' ? '—' : String(val)}
                        </td>
                      ))}
                    {activeTab === 'faculty' && (
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFaculty({
                              id: Number(row.id),
                              faculty_name: String(row.faculty_name),
                              subject_codes: String(row.subject_codes || ''),
                              subject_ids: facultySubjectMap[Number(row.id)] || [],
                            });
                            setAssignModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100"
                        >
                          <Link2 className="w-3 h-3" />
                          Assign Subjects
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Mode Switch Confirmation Modal */}
      <Modal
        open={switchModalOpen}
        onClose={() => setSwitchModalOpen(false)}
        title={`Confirm Switch to ${targetMode === 'college' ? 'College Mode' : 'Demo Mode'}`}
        maxWidth="max-w-lg"
      >
        <div className="space-y-4 text-xs text-slate-700">
          <p className="leading-relaxed">
            You are about to switch LearnPredict from{' '}
            <strong className="uppercase">{modeInfo.mode} Mode</strong> to{' '}
            <strong className="uppercase">{targetMode} Mode</strong>.
          </p>
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
            <p className="font-semibold text-slate-900">What happens when you switch:</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-600">
              <li>Demo and College databases remain completely isolated and preserved.</li>
              <li>All Admin, Faculty, Student, CO Attainment, and ML dashboards immediately load from the selected database.</li>
              <li>The trained LearnPredict ML model pipeline remains intact without retraining.</li>
            </ul>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setSwitchModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmSwitch()}
              disabled={switching}
              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 rounded-lg"
            >
              {switching ? 'Switching...' : `Confirm Switch to ${targetMode === 'college' ? 'College' : 'Demo'} Mode`}
            </button>
          </div>
        </div>
      </Modal>

      {/* Faculty Subject Assignment Modal */}
      <Modal
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title={`Assign Subjects — ${selectedFaculty?.faculty_name || ''}`}
        maxWidth="max-w-lg"
      >
        {selectedFaculty && (
          <div className="space-y-3 text-xs">
            <p className="text-slate-600">
              Select the specific department &amp; semester offerings taught by this faculty member. Shared subject codes across departments are isolated by offering ID.
            </p>
            {allSubjects.length === 0 ? (
              <p className="text-slate-500 py-4">No subjects exist yet. Import or create subjects first.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {allSubjects.map((sub) => {
                  const isAssigned = selectedFaculty.subject_ids.includes(sub.id);
                  return (
                    <label
                      key={sub.id}
                      className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                    >
                      <div>
                        <span className="font-semibold text-blue-700 font-mono">{sub.subject_code}</span>{' '}
                        <span className="text-slate-800 font-medium">— {sub.subject_name}</span>
                        <div className="text-[11px] text-slate-500">
                          {sub.department_code || 'DEPT'} · Sem {sub.semester ?? '?'} {sub.academic_session ? `· ${sub.academic_session}` : ''}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={isAssigned}
                        onChange={() => void handleToggleFacultySubject(selectedFaculty.id, sub.id, isAssigned)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
