import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, Send } from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useToast } from '../context/ToastContext';
import { Modal } from './UI';

export type RevaluationAssessmentType = 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test' | 'Overall';

export interface RevaluationStudentProfile {
  id: number;
  usn: string;
  name: string;
  email: string;
  section: string;
  department_id: number;
  department_code: string;
  department_name: string;
  semester_id: number;
  semester_number: number;
  semester_name: string;
}

export interface RevaluationSubjectOption {
  id: number;
  code: string;
  name: string;
  semester_id: number;
  semester_name: string;
  semester_number: number;
  assigned_faculty_id: number | null;
  assigned_faculty_name: string | null;
  assigned_faculty_employee_id: string | null;
  has_assigned_faculty: boolean;
}

export interface RevaluationAssessmentRecord {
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
  unit_number?: number;
  semester_name: string;
}

export interface RevaluationSummaryRecord {
  subject_id: number;
  semester_id: number;
  ia1_avg: number;
  ia2_avg: number;
  quiz_avg: number;
  assignment_avg: number;
  topic_test_avg: number;
  overall_average: number;
}

export interface RevaluationApplicationItem {
  id: number;
  subject_id: number;
  topic_id: number | null;
  assessment_record_id: number | null;
  subject_code: string;
  subject_name: string;
  semester_name: string;
  topic_name: string | null;
  assessment_type: RevaluationAssessmentType | string;
  displayed_marks: number;
  max_marks?: number;
  revised_marks?: number | null;
  explanation: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  faculty_response?: string;
  admin_comment?: string;
  assigned_faculty_id?: number | null;
  assigned_faculty_name?: string | null;
  assigned_faculty_employee_id?: string | null;
  reviewer_name?: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface RevaluationMetaPayload {
  studentProfile?: RevaluationStudentProfile;
  requests: RevaluationApplicationItem[];
  subjects: RevaluationSubjectOption[];
  assessmentRecords: RevaluationAssessmentRecord[];
  subjectSummaries?: RevaluationSummaryRecord[];
  maxMarks: {
    ia1_max: number;
    ia2_max: number;
    quiz_max: number;
    assignment_max: number;
    topic_test_max: number;
  };
}

interface Props {
  open: boolean;
  onClose: () => void;
  meta: RevaluationMetaPayload | null;
  presetRecordId?: number;
  presetSubjectId?: number;
  onSubmitted: () => Promise<void> | void;
}

export function RevaluationApplicationModal({
  open,
  onClose,
  meta,
  presetRecordId,
  presetSubjectId,
  onSubmitted,
}: Props) {
  const { showToast } = useToast();
  const [subjectId, setSubjectId] = useState('');
  const [recordId, setRecordId] = useState('');
  const [assessmentType, setAssessmentType] = useState<RevaluationAssessmentType>('IA1');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open || !meta) return;
    setFormError('');
    setReason('');
    setAssessmentType('IA1');

    if (presetRecordId) {
      const rec = meta.assessmentRecords.find((r) => r.id === presetRecordId);
      if (rec) {
        setSubjectId(String(rec.subject_id));
        setRecordId(String(rec.id));
        return;
      }
    }
    if (presetSubjectId) {
      const sub = meta.subjects.find((s) => s.id === presetSubjectId);
      if (sub) {
        setSubjectId(String(sub.id));
        const firstRec = meta.assessmentRecords.find((r) => r.subject_id === sub.id);
        setRecordId(firstRec ? String(firstRec.id) : '');
        return;
      }
    }
    const firstSub = meta.subjects[0];
    if (firstSub) {
      setSubjectId(String(firstSub.id));
      const firstRec = meta.assessmentRecords.find((r) => r.subject_id === firstSub.id);
      setRecordId(firstRec ? String(firstRec.id) : '');
    } else {
      setSubjectId('');
      setRecordId('');
    }
  }, [open, meta, presetRecordId, presetSubjectId]);

  const selectedSubject = useMemo(
    () => meta?.subjects.find((s) => String(s.id) === subjectId) ?? null,
    [meta, subjectId]
  );

  const subjectRecords = useMemo(() => {
    if (!meta || !subjectId) return [];
    return meta.assessmentRecords.filter((r) => r.subject_id === Number(subjectId));
  }, [meta, subjectId]);

  const selectedRecord = useMemo(
    () => subjectRecords.find((r) => String(r.id) === recordId) ?? null,
    [subjectRecords, recordId]
  );

  const currentMarks = useMemo(() => {
    if (selectedRecord) {
      if (assessmentType === 'IA1') return selectedRecord.ia1;
      if (assessmentType === 'IA2') return selectedRecord.ia2;
      if (assessmentType === 'Quiz') return selectedRecord.quiz;
      if (assessmentType === 'Assignment') return selectedRecord.assignment;
      if (assessmentType === 'Topic_Test') return selectedRecord.topic_test;
      return selectedRecord.average_score;
    }
    const summary = meta?.subjectSummaries?.find((s) => s.subject_id === Number(subjectId));
    if (summary) {
      if (assessmentType === 'IA1') return summary.ia1_avg;
      if (assessmentType === 'IA2') return summary.ia2_avg;
      if (assessmentType === 'Quiz') return summary.quiz_avg;
      if (assessmentType === 'Assignment') return summary.assignment_avg;
      if (assessmentType === 'Topic_Test') return summary.topic_test_avg;
      return summary.overall_average;
    }
    return 0;
  }, [selectedRecord, meta, subjectId, assessmentType]);

  const maxMark = useMemo(() => {
    const mm = meta?.maxMarks;
    if (!mm) return 100;
    if (assessmentType === 'IA1') return mm.ia1_max;
    if (assessmentType === 'IA2') return mm.ia2_max;
    if (assessmentType === 'Quiz') return mm.quiz_max;
    if (assessmentType === 'Assignment') return mm.assignment_max;
    if (assessmentType === 'Topic_Test') return mm.topic_test_max;
    return 100;
  }, [meta, assessmentType]);

  const duplicatePending = useMemo(() => {
    if (!meta || !selectedSubject) return false;
    const targetTopicId = selectedRecord?.topic_id ?? null;
    return meta.requests.some(
      (req) =>
        req.status === 'PENDING' &&
        req.subject_id === selectedSubject.id &&
        req.assessment_type === assessmentType &&
        (req.topic_id ?? null) === targetTopicId
    );
  }, [meta, selectedSubject, selectedRecord, assessmentType]);

  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!selectedSubject) {
      setFormError('Please select a subject with existing awarded marks.');
      return;
    }
    if (!selectedSubject.has_assigned_faculty) {
      setFormError(
        `No faculty member is currently assigned to ${selectedSubject.code}. Please contact the department administrator.`
      );
      return;
    }
    if (duplicatePending) {
      setFormError(
        `You already have a pending revaluation application for ${selectedSubject.code} (${assessmentType.replace('_', ' ')}).`
      );
      return;
    }
    if (reason.trim().length < 5) {
      setFormError('Please enter a clear reason for requesting revaluation (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<{ message: string }>('/student/revaluation-applications', {
        subject_id: selectedSubject.id,
        assessment_record_id: selectedRecord?.id ?? null,
        topic_id: selectedRecord?.topic_id ?? null,
        assessment_type: assessmentType,
        reason: reason.trim(),
      });
      showToast(res.data.message || 'Revaluation application submitted.', 'success');
      onClose();
      await onSubmitted();
    } catch (err) {
      const msg = getErrorMessage(err);
      setFormError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const profile = meta?.studentProfile;
  const noMarkedSubjects = !meta || meta.subjects.length === 0;
  const submitDisabled =
    submitting ||
    noMarkedSubjects ||
    !selectedSubject ||
    !selectedSubject.has_assigned_faculty ||
    duplicatePending;

  return (
    <Modal open={open} title="Apply for Marks Revaluation" onClose={onClose} maxWidth="max-w-2xl">
      {noMarkedSubjects ? (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>No subjects with awarded marks available</span>
          </div>
          <p>
            You can only apply for revaluation in subjects where assessment marks have already been recorded.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-start gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              Your currently awarded marks are fetched automatically from official records. Your application is routed directly to the assigned faculty member for review.
            </span>
          </div>

          {formError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Auto-populated Student Identity */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50/70 border border-slate-200 rounded-lg p-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-0.5">
                Student ID (USN)
              </label>
              <div className="text-xs font-mono font-semibold text-slate-900">
                {profile?.usn || '—'}
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-0.5">
                Student Name
              </label>
              <div className="text-xs font-semibold text-slate-900 truncate">
                {profile?.name || '—'}
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-0.5">
                Department
              </label>
              <div className="text-xs font-medium text-slate-800 truncate">
                {profile ? `${profile.department_code} · ${profile.department_name}` : '—'}
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-0.5">
                Application Date
              </label>
              <div className="text-xs font-medium text-slate-800">{todayFormatted}</div>
            </div>
          </div>

          {/* Subject Selection & Read-Only Metadata */}
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Subject (With Existing Marks)
              </label>
              <select
                required
                value={subjectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSubjectId(nextId);
                  setFormError('');
                  const firstRec = meta.assessmentRecords.find((r) => r.subject_id === Number(nextId));
                  setRecordId(firstRec ? String(firstRec.id) : '');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {meta.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} ({s.semester_name})
                    {!s.has_assigned_faculty ? ' — No faculty assigned' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Subject Code</label>
              <input
                type="text"
                readOnly
                value={selectedSubject?.code || '—'}
                className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-100 text-slate-800 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Semester</label>
              <input
                type="text"
                readOnly
                value={selectedSubject?.semester_name || profile?.semester_name || '—'}
                className="w-full px-3 py-2 text-xs bg-slate-100 text-slate-800 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Assigned Faculty</label>
              <div
                className={`w-full px-3 py-2 text-xs rounded-lg border flex items-center gap-1.5 ${
                  selectedSubject?.has_assigned_faculty
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900 font-medium'
                    : 'bg-red-50 border-red-200 text-red-800 font-medium'
                }`}
              >
                {selectedSubject?.has_assigned_faculty ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      {selectedSubject.assigned_faculty_name} ({selectedSubject.assigned_faculty_employee_id})
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span>No faculty assigned to this subject</span>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Assessment Selection */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Topic / Assessment Record
              </label>
              <select
                value={recordId}
                onChange={(e) => {
                  setRecordId(e.target.value);
                  setFormError('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {subjectRecords.length === 0 ? (
                  <option value="">Subject Overall Record</option>
                ) : (
                  subjectRecords.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.unit_number ? `Unit ${r.unit_number}: ` : ''}
                      {r.topic_name} (Avg {r.average_score}%)
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Examination / Assessment Type
              </label>
              <select
                required
                value={assessmentType}
                onChange={(e) => {
                  setAssessmentType(e.target.value as RevaluationAssessmentType);
                  setFormError('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="IA1">IA1 (Internal Assessment 1)</option>
                <option value="IA2">IA2 (Internal Assessment 2)</option>
                <option value="Quiz">Quiz</option>
                <option value="Assignment">Assignment</option>
                <option value="Topic_Test">Topic Test</option>
                <option value="Overall">Overall Subject Average</option>
              </select>
            </div>
          </div>

          {/* Read-only Auto-Fetched Marks & Maximum Marks */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Currently Awarded Marks (Auto-fetched)
              </label>
              <input
                type="text"
                readOnly
                value={String(currentMarks)}
                className="w-full px-3 py-2 text-sm font-mono font-bold bg-slate-100 text-slate-900 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Maximum Marks</label>
              <input
                type="text"
                readOnly
                value={String(maxMark)}
                className="w-full px-3 py-2 text-sm font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          {duplicatePending && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <span>
                You already have a <strong>Pending</strong> revaluation application for{' '}
                <strong>{selectedSubject?.code}</strong> ({assessmentType.replace('_', ' ')}). Please wait for the faculty decision.
              </span>
            </div>
          )}

          {/* Reason */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Reason for Requesting Revaluation <span className="text-red-500">*</span>
            </label>
            <textarea
              required
              minLength={5}
              maxLength={800}
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (formError) setFormError('');
              }}
              placeholder="Describe clearly why you are requesting revaluation (e.g., unanswered question evaluated as zero, totaling discrepancy in Part B, etc.)"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <div className="text-[10px] text-slate-500 mt-1 text-right">
              {reason.trim().length} characters (minimum 5)
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitDisabled}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting...' : 'Submit Application'}</span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
