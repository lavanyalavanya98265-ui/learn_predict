import {
  db,
  getAnalyticsConfig,
  hashPassword,
  recalculateAcademicRecord,
  createDatabaseBackup,
  logActivity,
  syncStudentEnrollments,
  ensureEngineeringAcademicStructure,
  ensurePhase6Structure,
  deriveBatchFromSemesterNumber,
} from './db.ts';
import { applyOfficialMarksUpdate } from './marksService.ts';
import { validateAndPreprocessMLFeatures } from './ml/classifier.ts';

export type ImportCategory =
  | 'departments'
  | 'semesters'
  | 'faculty'
  | 'students'
  | 'subjects'
  | 'academic_records'
  | 'course_outcomes'
  | 'topic_mapping';

export type ImportMode = 'add_new' | 'update_existing' | 'upsert' | 'replace_category';

export interface ImportTemplateDefinition {
  category: ImportCategory;
  label: string;
  description: string;
  stableIdentifier: string;
  requiredFields: string[];
  optionalFields: string[];
  sampleHeaders: string[];
  sampleRows: Array<Record<string, string | number>>;
}

export const IMPORT_TEMPLATES: Record<ImportCategory, ImportTemplateDefinition> = {
  departments: {
    category: 'departments',
    label: 'Departments',
    description: 'Academic departments used across faculty, students, and curriculum offerings.',
    stableIdentifier: 'department_code',
    requiredFields: ['department_code', 'department_name'],
    optionalFields: ['head_name'],
    sampleHeaders: ['department_code', 'department_name', 'head_name'],
    sampleRows: [
      { department_code: 'CSE', department_name: 'Computer Science & Engineering', head_name: 'Dr. Ramesh Kulkarni' },
      { department_code: 'AIML', department_name: 'Artificial Intelligence & Machine Learning', head_name: 'Dr. Kavitha Rao' },
    ],
  },
  semesters: {
    category: 'semesters',
    label: 'Semesters & Academic Years',
    description: '8 Engineering semesters linked across the 4-year academic structure (First–Fourth Year).',
    stableIdentifier: 'semester_number',
    requiredFields: ['semester_number', 'semester_name', 'academic_year'],
    optionalFields: ['is_current', 'start_date', 'end_date', 'status', 'academic_session'],
    sampleHeaders: ['semester_number', 'semester_name', 'academic_year', 'is_current', 'academic_session', 'status'],
    sampleRows: [
      { semester_number: 3, semester_name: 'Semester 3', academic_year: 'Second Year', is_current: 0, academic_session: '2026-27', status: 'Active' },
      { semester_number: 5, semester_name: 'Semester 5', academic_year: 'Third Year', is_current: 1, academic_session: '2026-27', status: 'Active' },
    ],
  },
  faculty: {
    category: 'faculty',
    label: 'Faculty',
    description: 'Faculty directory linked to departments and optional offering assignments.',
    stableIdentifier: 'faculty_id',
    requiredFields: ['faculty_id', 'faculty_name', 'email', 'department_code'],
    optionalFields: ['designation', 'subject_codes', 'semester', 'section', 'password'],
    sampleHeaders: ['faculty_id', 'faculty_name', 'email', 'department_code', 'designation', 'subject_codes', 'section'],
    sampleRows: [
      {
        faculty_id: 'FAC101',
        faculty_name: 'Dr. Sneha Deshpande',
        email: 'sneha.deshpande@college.edu',
        department_code: 'CSE',
        designation: 'Associate Professor',
        subject_codes: 'CS501;CS301',
        section: 'ALL',
      },
      {
        faculty_id: 'FAC102',
        faculty_name: 'Prof. Arjun Menon',
        email: 'arjun.menon@college.edu',
        department_code: 'AIML',
        designation: 'Assistant Professor',
        subject_codes: 'AI401',
        section: 'A',
      },
    ],
  },
  students: {
    category: 'students',
    label: 'Students',
    description: 'Student roster linked to department, semester (1-8), batch, regulation, and academic session.',
    stableIdentifier: 'student_id',
    requiredFields: ['student_id', 'student_name', 'email', 'department_code', 'semester', 'section', 'academic_year'],
    optionalFields: ['admission_batch', 'regulation', 'academic_session', 'password'],
    sampleHeaders: ['student_id', 'student_name', 'email', 'department_code', 'semester', 'section', 'academic_year', 'admission_batch', 'regulation', 'academic_session'],
    sampleRows: [
      {
        student_id: '1CR24CS001',
        student_name: 'Neha Verma',
        email: 'neha.verma@college.edu',
        department_code: 'CSE',
        semester: 5,
        section: 'A',
        academic_year: 'Third Year',
        admission_batch: '2024-2028',
        regulation: 'R2022',
        academic_session: '2026-27',
      },
      {
        student_id: '1CR24CS002',
        student_name: 'Rohit Nair',
        email: 'rohit.nair@college.edu',
        department_code: 'CSE',
        semester: 5,
        section: 'A',
        academic_year: 'Third Year',
        admission_batch: '2024-2028',
        regulation: 'R2022',
        academic_session: '2026-27',
      },
    ],
  },
  subjects: {
    category: 'subjects',
    label: 'Subjects & Offerings',
    description: 'Subject Master + department-semester curriculum offerings (supports shared codes across departments).',
    stableIdentifier: 'subject_code + department_code + semester',
    requiredFields: ['subject_code', 'subject_name', 'department_code', 'semester'],
    optionalFields: ['credits', 'faculty_id', 'regulation', 'academic_session', 'subject_category', 'subject_type', 'effective_batch', 'section'],
    sampleHeaders: ['subject_code', 'subject_name', 'department_code', 'semester', 'credits', 'faculty_id', 'regulation', 'academic_session', 'subject_category', 'subject_type'],
    sampleRows: [
      { subject_code: 'CS501', subject_name: 'Machine Learning', department_code: 'CSE', semester: 5, credits: 4, faculty_id: 'FAC101', regulation: 'R2022', academic_session: '2026-27', subject_category: 'Core', subject_type: 'Theory' },
      { subject_code: 'CS301', subject_name: 'Data Structures', department_code: 'CSE', semester: 3, credits: 4, faculty_id: 'FAC101', regulation: 'R2022', academic_session: '2026-27', subject_category: 'Core', subject_type: 'Theory' },
    ],
  },
  academic_records: {
    category: 'academic_records',
    label: 'Academic Records',
    description: 'Topic-wise assessment scores scoped by student enrollment, offering, and attempt.',
    stableIdentifier: 'student_id + subject_code + topic + term_phase + attempt_number',
    requiredFields: ['student_id', 'subject_code', 'topic', 'IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test'],
    optionalFields: ['department_code', 'semester', 'term_phase', 'enrollment_type', 'attempt_number', 'academic_session'],
    sampleHeaders: ['student_id', 'subject_code', 'department_code', 'semester', 'topic', 'IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test', 'term_phase'],
    sampleRows: [
      { student_id: '1CR24CS001', subject_code: 'CS501', department_code: 'CSE', semester: 5, topic: 'Supervised Learning', IA1: 84, IA2: 88, Quiz: 82, Assignment: 90, Topic_Test: 85, term_phase: 'Current' },
      { student_id: '1CR24CS002', subject_code: 'CS501', department_code: 'CSE', semester: 5, topic: 'Supervised Learning', IA1: 48, IA2: 44, Quiz: 50, Assignment: 55, Topic_Test: 42, term_phase: 'Current' },
    ],
  },
  course_outcomes: {
    category: 'course_outcomes',
    label: 'Course Outcomes',
    description: 'Course Outcome definitions isolated per department-semester offering.',
    stableIdentifier: 'subject_code (+ department_code + semester) + co_id',
    requiredFields: ['co_id', 'subject_code', 'co_description', 'threshold'],
    optionalFields: ['department_code', 'semester', 'target_students_pct'],
    sampleHeaders: ['co_id', 'subject_code', 'department_code', 'semester', 'co_description', 'threshold', 'target_students_pct'],
    sampleRows: [
      { co_id: 'CO1', subject_code: 'CS501', department_code: 'CSE', semester: 5, co_description: 'Formulate supervised classification and regression models.', threshold: 60, target_students_pct: 65 },
      { co_id: 'CO2', subject_code: 'CS501', department_code: 'CSE', semester: 5, co_description: 'Evaluate optimization convergence and generalization error.', threshold: 60, target_students_pct: 65 },
    ],
  },
  topic_mapping: {
    category: 'topic_mapping',
    label: 'Topic Mapping',
    description: 'Topics mapped to offerings and Course Outcomes (COs).',
    stableIdentifier: 'subject_code (+ department_code + semester) + topic_name + co_id',
    requiredFields: ['topic_id', 'subject_code', 'topic_name', 'co_id'],
    optionalFields: ['department_code', 'semester', 'unit_number', 'assessment_component', 'weightage'],
    sampleHeaders: ['topic_id', 'subject_code', 'department_code', 'semester', 'topic_name', 'co_id', 'unit_number', 'assessment_component', 'weightage'],
    sampleRows: [
      { topic_id: 'T1', subject_code: 'CS501', department_code: 'CSE', semester: 5, topic_name: 'Supervised Learning', co_id: 'CO1', unit_number: 1, assessment_component: 'IA1', weightage: 1.0 },
      { topic_id: 'T2', subject_code: 'CS501', department_code: 'CSE', semester: 5, topic_name: 'Gradient Descent', co_id: 'CO2', unit_number: 2, assessment_component: 'IA2', weightage: 1.0 },
    ],
  },
};

export interface RejectedRow {
  rowNumber: number;
  rawData: Record<string, unknown>;
  reason: string;
}

export interface ValidatedRowPreview {
  rowNumber: number;
  action: 'Insert' | 'Update';
  identifier: string;
  normalized: Record<string, unknown>;
}

export interface ValidationReport {
  category: ImportCategory;
  importMode: ImportMode;
  totalRows: number;
  validCount: number;
  invalidCount: number;
  insertCount: number;
  updateCount: number;
  validRows: ValidatedRowPreview[];
  rejectedRows: RejectedRow[];
  warnings: string[];
}

function strVal(row: Record<string, unknown>, key: string): string {
  const v = row[key];
  return v === undefined || v === null ? '' : String(v).trim();
}

function parseSemesterNumber(raw: string): number {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const match = trimmed.match(/(\d+)/);
  return match ? Number(match[1]) : NaN;
}

function splitList(raw: string): string[] {
  return raw
    .split(/[;,]/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

function getOrCreateAcademicYear(label: string, makeCurrent = false, semNumHint?: number): number {
  ensureEngineeringAcademicStructure();
  const clean = label.trim().toLowerCase();
  let targetYearNum = 0;
  if (clean.includes('first') || clean === 'year 1' || clean === '1') targetYearNum = 1;
  else if (clean.includes('second') || clean === 'year 2' || clean === '2') targetYearNum = 2;
  else if (clean.includes('third') || clean === 'year 3' || clean === '3') targetYearNum = 3;
  else if (clean.includes('fourth') || clean === 'year 4' || clean === '4') targetYearNum = 4;
  else if (semNumHint && Number.isFinite(semNumHint)) {
    targetYearNum = Math.min(4, Math.max(1, Math.ceil(semNumHint / 2)));
  }

  const row = (targetYearNum > 0
    ? db.prepare('SELECT id FROM academic_years WHERE year_number = ?').get(targetYearNum)
    : db.prepare('SELECT id FROM academic_years WHERE lower(label) = ?').get(clean)) as { id: number } | undefined;

  const resolved = row || (db.prepare('SELECT id FROM academic_years ORDER BY year_number ASC LIMIT 1').get() as { id: number });
  if (makeCurrent && resolved) {
    db.prepare('UPDATE academic_years SET is_current = 0').run();
    db.prepare('UPDATE academic_years SET is_current = 1 WHERE id = ?').run(resolved.id);
  }
  return resolved.id;
}

function getOrCreateSemester(semNum: number, academicYearId?: number | null): number {
  ensureEngineeringAcademicStructure();
  const clamped = Math.min(8, Math.max(1, Math.round(semNum)));
  const existing = db.prepare('SELECT id, academic_year_id FROM semesters WHERE number = ?').get(clamped) as
    | { id: number; academic_year_id: number | null }
    | undefined;
  if (existing) return existing.id;
  const fallbackYear = getOrCreateAcademicYear('', false, clamped);
  const info = db.prepare('INSERT INTO semesters (number, name, academic_year_id) VALUES (?, ?, ?)')
    .run(clamped, `Semester ${clamped}`, academicYearId ?? fallbackYear);
  return Number(info.lastInsertRowid);
}

export function validateImportRows(
  category: ImportCategory,
  importMode: ImportMode,
  rows: Array<Record<string, unknown>>
): ValidationReport {
  const cfg = getAnalyticsConfig();
  const validRows: ValidatedRowPreview[] = [];
  const rejectedRows: RejectedRow[] = [];
  const warnings: string[] = [];
  const seenKeys = new Set<string>();
  const seenEmails = new Set<string>();

  const replaceMode = importMode === 'replace_category';
  if (category === 'academic_records' && cfg.assessment_schema_mode === 'custom') {
    warnings.push('Institution ML schema is set to Custom. Imported marks will be stored, but ML classification requires model retraining.');
  }

  // Preload lookups from currently active DB
  const deptMap = new Map<string, number>();
  for (const d of db.prepare('SELECT id, upper(code) as code FROM departments').all() as Array<{ id: number; code: string }>) {
    deptMap.set(d.code, d.id);
  }

  const semMap = new Map<number, number>();
  for (const s of db.prepare('SELECT id, number FROM semesters').all() as Array<{ id: number; number: number }>) {
    semMap.set(s.number, s.id);
  }

  const facMap = new Map<string, { id: number; email: string; department_id: number }>();
  for (const f of db.prepare('SELECT id, upper(employee_id) as emp_id, lower(email) as email, department_id FROM faculty').all() as Array<{
    id: number; emp_id: string; email: string; department_id: number;
  }>) {
    facMap.set(f.emp_id, { id: f.id, email: f.email, department_id: f.department_id });
  }

  const stuMap = new Map<string, { id: number; email: string; department_id: number; semester_id: number; dept_code: string; sem_num: number }>();
  for (const st of db.prepare(`
    SELECT st.id, upper(st.usn) as usn, lower(st.email) as email, st.department_id, st.semester_id,
           upper(d.code) as dept_code, sem.number as sem_num
    FROM students st
    JOIN departments d ON d.id = st.department_id
    JOIN semesters sem ON sem.id = st.semester_id
  `).all() as Array<{
    id: number; usn: string; email: string; department_id: number; semester_id: number; dept_code: string; sem_num: number;
  }>) {
    stuMap.set(st.usn, {
      id: st.id,
      email: st.email,
      department_id: st.department_id,
      semester_id: st.semester_id,
      dept_code: st.dept_code,
      sem_num: st.sem_num,
    });
  }

  interface SubLookupItem {
    id: number;
    code: string;
    department_id: number;
    dept_code: string;
    semester_id: number;
    sem_num: number;
    regulation: string;
    academic_session: string;
  }
  const subList = db.prepare(`
    SELECT s.id, upper(s.code) as code, s.department_id, upper(d.code) as dept_code,
           s.semester_id, sem.number as sem_num,
           COALESCE(NULLIF(s.regulation, ''), 'R2022') as regulation,
           COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session
    FROM subjects s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
  `).all() as SubLookupItem[];

  const resolveSubject = (
    code: string,
    deptCodeHint?: string,
    semNumHint?: number,
    stuDeptId?: number,
    stuSemId?: number
  ): { subject?: SubLookupItem; error?: string } => {
    const matches = subList.filter((s) => s.code === code);
    if (matches.length === 0) {
      return { error: `Missing subject reference: subject_code "${code}" not found.` };
    }
    if (deptCodeHint && semNumHint && Number.isInteger(semNumHint)) {
      const exact = matches.find((s) => s.dept_code === deptCodeHint && s.sem_num === semNumHint);
      return exact
        ? { subject: exact }
        : { error: `Subject "${code}" not found for department "${deptCodeHint}" in Semester ${semNumHint}.` };
    }
    if (deptCodeHint) {
      const deptMatches = matches.filter((s) => s.dept_code === deptCodeHint);
      if (deptMatches.length === 1) return { subject: deptMatches[0] };
      if (deptMatches.length > 1) {
        if (stuSemId) {
          const semPick = deptMatches.find((s) => s.semester_id === stuSemId);
          if (semPick) return { subject: semPick };
        }
        return { error: `Multiple offerings of "${code}" exist in ${deptCodeHint}; specify semester column.` };
      }
      return { error: `Subject "${code}" not found in department "${deptCodeHint}".` };
    }
    if (stuDeptId) {
      const stuExact = matches.find((s) => s.department_id === stuDeptId && s.semester_id === stuSemId);
      if (stuExact) return { subject: stuExact };
      const stuDeptMatches = matches.filter((s) => s.department_id === stuDeptId);
      if (stuDeptMatches.length === 1) return { subject: stuDeptMatches[0] };
    }
    if (matches.length === 1) return { subject: matches[0] };
    return {
      error: `Ambiguous subject_code "${code}" exists across multiple departments/semesters; specify department_code and semester columns.`,
    };
  };

  const coMap = new Map<string, number>(); // `${subject_id}:${CO_CODE}` -> co_id
  for (const co of db.prepare('SELECT id, subject_id, upper(code) as code FROM course_outcomes').all() as Array<{
    id: number; subject_id: number; code: string;
  }>) {
    coMap.set(`${co.subject_id}:${co.code}`, co.id);
  }

  const enrollmentSet = new Set<string>(); // `${student_id}:${subject_id}:${semester_id}`
  for (const en of db.prepare("SELECT student_id, subject_id, semester_id FROM student_enrollments WHERE status != 'dropped'").all() as Array<{
    student_id: number; subject_id: number; semester_id: number;
  }>) {
    enrollmentSet.add(`${en.student_id}:${en.subject_id}:${en.semester_id}`);
  }

  const userEmailRoleMap = new Map<string, string>();
  for (const u of db.prepare('SELECT lower(email) as email, role FROM users').all() as Array<{ email: string; role: string }>) {
    userEmailRoleMap.set(u.email, u.role);
  }

  const existingAssessmentKeys = new Set<string>();
  if (category === 'academic_records' && !replaceMode) {
    const existingAss = db.prepare(`
      SELECT upper(s.usn) as usn, a.subject_id, lower(t.name) as topic_name, a.term_phase, COALESCE(a.attempt_number, 1) as attempt_number
      FROM assessment_records a
      JOIN students s ON s.id = a.student_id
      JOIN topics t ON t.id = a.topic_id
    `).all() as Array<{ usn: string; subject_id: number; topic_name: string; term_phase: string; attempt_number: number }>;
    for (const e of existingAss) {
      existingAssessmentKeys.add(`${e.usn}|${e.subject_id}|${e.topic_name}|${e.term_phase}|${e.attempt_number}`);
    }
  }

  const existingTopicMappingKeys = new Set<string>();
  if (category === 'topic_mapping' && !replaceMode) {
    const existingMaps = db.prepare(`
      SELECT t.subject_id, lower(t.name) as topic_name, upper(co.code) as co_code
      FROM co_mappings cm
      JOIN course_outcomes co ON co.id = cm.co_id
      JOIN topics t ON t.id = cm.topic_id
    `).all() as Array<{ subject_id: number; topic_name: string; co_code: string }>;
    for (const m of existingMaps) {
      existingTopicMappingKeys.add(`${m.subject_id}|${m.topic_name}|${m.co_code}`);
    }
  }

  const reject = (rowNumber: number, rawData: Record<string, unknown>, reason: string) => {
    rejectedRows.push({ rowNumber, rawData, reason });
  };

  rows.forEach((raw, idx) => {
    const rowNum = idx + 1;

    if (category === 'departments') {
      const code = strVal(raw, 'department_code').toUpperCase();
      const name = strVal(raw, 'department_name');
      const headName = strVal(raw, 'head_name');

      if (!code || !name) {
        reject(rowNum, raw, 'Missing required fields: department_code and department_name are required.');
        return;
      }
      if (seenKeys.has(code)) {
        reject(rowNum, raw, `Duplicate department_code "${code}" inside uploaded file.`);
        return;
      }
      seenKeys.add(code);

      const exists = !replaceMode && deptMap.has(code);
      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Department "${code}" already exists (Add New mode rejects duplicates).`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Department "${code}" not found in database for Update Existing mode.`);
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: code,
        normalized: { department_code: code, department_name: name, head_name: headName },
      });
      return;
    }

    if (category === 'semesters') {
      const semNum = parseSemesterNumber(strVal(raw, 'semester_number'));
      const semName = strVal(raw, 'semester_name') || (Number.isFinite(semNum) ? `Semester ${semNum}` : '');
      const academicYear = strVal(raw, 'academic_year');
      const isCurrentRaw = strVal(raw, 'is_current').toLowerCase();
      const isCurrent = isCurrentRaw === '1' || isCurrentRaw === 'true' || isCurrentRaw === 'yes';
      const startDate = strVal(raw, 'start_date');
      const endDate = strVal(raw, 'end_date');
      const status = strVal(raw, 'status') || 'Active';
      const academicSession = strVal(raw, 'academic_session') || '2026-27';

      if (!Number.isInteger(semNum) || semNum < 1 || semNum > 8 || !academicYear) {
        reject(rowNum, raw, 'semester_number (1-8) and academic_year are required.');
        return;
      }
      const key = String(semNum);
      if (seenKeys.has(key)) {
        reject(rowNum, raw, `Duplicate semester_number "${semNum}" inside uploaded file.`);
        return;
      }
      seenKeys.add(key);

      const exists = !replaceMode && semMap.has(semNum);
      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Semester ${semNum} already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Semester ${semNum} not found in database for Update Existing mode.`);
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: `Sem ${semNum} (${academicYear})`,
        normalized: {
          semester_number: semNum,
          semester_name: semName,
          academic_year: academicYear,
          is_current: isCurrent,
          start_date: startDate,
          end_date: endDate,
          status: ['Upcoming', 'Active', 'Completed'].includes(status) ? status : 'Active',
          academic_session: academicSession,
        },
      });
      return;
    }

    if (category === 'faculty') {
      const facId = strVal(raw, 'faculty_id').toUpperCase();
      const facName = strVal(raw, 'faculty_name');
      const email = strVal(raw, 'email').toLowerCase();
      const deptCode = strVal(raw, 'department_code').toUpperCase();
      const designation = strVal(raw, 'designation') || 'Assistant Professor';
      const subjectCodes = splitList(strVal(raw, 'subject_codes'));
      const semHint = parseSemesterNumber(strVal(raw, 'semester'));
      const section = (strVal(raw, 'section') || 'ALL').toUpperCase();
      const password = strVal(raw, 'password');

      if (!facId || !facName || !email || !deptCode) {
        reject(rowNum, raw, 'Missing required fields: faculty_id, faculty_name, email, department_code.');
        return;
      }
      if (!email.includes('@')) {
        reject(rowNum, raw, `Invalid email address "${email}".`);
        return;
      }
      if (!deptMap.has(deptCode)) {
        reject(rowNum, raw, `Missing department reference: department_code "${deptCode}" does not exist.`);
        return;
      }

      const resolvedSubjectIds: number[] = [];
      for (const sc of subjectCodes) {
        const res = resolveSubject(sc, deptCode, Number.isInteger(semHint) ? semHint : undefined);
        if (!res.subject) {
          reject(rowNum, raw, res.error || `Missing subject reference in subject_codes: "${sc}".`);
          return;
        }
        resolvedSubjectIds.push(res.subject.id);
      }

      if (seenKeys.has(facId)) {
        reject(rowNum, raw, `Duplicate faculty_id "${facId}" inside uploaded file.`);
        return;
      }
      if (seenEmails.has(email)) {
        reject(rowNum, raw, `Duplicate email "${email}" inside uploaded file.`);
        return;
      }

      const existingFac = !replaceMode ? facMap.get(facId) : undefined;
      const exists = Boolean(existingFac);
      const roleInUsers = userEmailRoleMap.get(email);
      if (!replaceMode && roleInUsers && roleInUsers !== 'faculty') {
        reject(rowNum, raw, `Email "${email}" already belongs to a ${roleInUsers} account.`);
        return;
      }
      if (!replaceMode && roleInUsers === 'faculty' && existingFac?.email !== email) {
        reject(rowNum, raw, `Email "${email}" is already assigned to another faculty profile.`);
        return;
      }

      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Faculty "${facId}" already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Faculty "${facId}" not found for Update Existing mode.`);
        return;
      }

      seenKeys.add(facId);
      seenEmails.add(email);
      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: facId,
        normalized: {
          faculty_id: facId,
          faculty_name: facName,
          email,
          department_code: deptCode,
          designation,
          subject_codes: subjectCodes,
          resolved_subject_ids: resolvedSubjectIds,
          section,
          password,
        },
      });
      return;
    }

    if (category === 'students') {
      const usn = strVal(raw, 'student_id').toUpperCase();
      const name = strVal(raw, 'student_name');
      const email = strVal(raw, 'email').toLowerCase();
      const deptCode = strVal(raw, 'department_code').toUpperCase();
      const semNum = parseSemesterNumber(strVal(raw, 'semester'));
      const section = (strVal(raw, 'section') || 'A').toUpperCase();
      const academicYear = strVal(raw, 'academic_year');
      const admissionBatch = strVal(raw, 'admission_batch') || (Number.isInteger(semNum) ? deriveBatchFromSemesterNumber(semNum) : '2024-2028');
      const regulation = strVal(raw, 'regulation').toUpperCase() || 'R2022';
      const academicSession = strVal(raw, 'academic_session') || '2026-27';
      const password = strVal(raw, 'password');

      if (!usn || !name || !email || !deptCode || !Number.isInteger(semNum) || semNum < 1 || semNum > 8 || !academicYear) {
        reject(rowNum, raw, 'Missing or invalid required fields: student_id, student_name, email, department_code, semester (1-8), academic_year.');
        return;
      }
      if (!email.includes('@')) {
        reject(rowNum, raw, `Invalid email address "${email}".`);
        return;
      }
      if (!deptMap.has(deptCode)) {
        reject(rowNum, raw, `Missing department reference: department_code "${deptCode}" does not exist.`);
        return;
      }
      if (seenKeys.has(usn)) {
        reject(rowNum, raw, `Duplicate student_id "${usn}" inside uploaded file.`);
        return;
      }
      if (seenEmails.has(email)) {
        reject(rowNum, raw, `Duplicate email "${email}" inside uploaded file.`);
        return;
      }

      const existingStu = !replaceMode ? stuMap.get(usn) : undefined;
      const exists = Boolean(existingStu);
      const roleInUsers = userEmailRoleMap.get(email);
      if (!replaceMode && roleInUsers && roleInUsers !== 'student') {
        reject(rowNum, raw, `Email "${email}" already belongs to a ${roleInUsers} account.`);
        return;
      }
      if (!replaceMode && roleInUsers === 'student' && existingStu?.email !== email) {
        reject(rowNum, raw, `Email "${email}" is already assigned to another student.`);
        return;
      }

      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Student "${usn}" already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Student "${usn}" not found for Update Existing mode.`);
        return;
      }

      seenKeys.add(usn);
      seenEmails.add(email);
      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: usn,
        normalized: {
          student_id: usn,
          student_name: name,
          email,
          department_code: deptCode,
          semester: semNum,
          section,
          academic_year: academicYear,
          admission_batch: admissionBatch,
          regulation,
          academic_session: academicSession,
          password,
        },
      });
      return;
    }

    if (category === 'subjects') {
      const code = strVal(raw, 'subject_code').toUpperCase();
      const name = strVal(raw, 'subject_name');
      const deptCode = strVal(raw, 'department_code').toUpperCase();
      const semNum = parseSemesterNumber(strVal(raw, 'semester'));
      const credits = Number(strVal(raw, 'credits') || 4);
      const facultyIds = splitList(strVal(raw, 'faculty_id'));
      const regulation = strVal(raw, 'regulation').toUpperCase() || 'R2022';
      const academicSession = strVal(raw, 'academic_session') || '2026-27';
      const subjectCategory = strVal(raw, 'subject_category') || 'Core';
      const subjectType = strVal(raw, 'subject_type') || 'Theory';
      const effectiveBatch = strVal(raw, 'effective_batch') || (Number.isInteger(semNum) ? deriveBatchFromSemesterNumber(semNum) : '');
      const section = (strVal(raw, 'section') || 'ALL').toUpperCase();

      if (!code || !name || !deptCode || !Number.isInteger(semNum) || semNum < 1 || semNum > 8) {
        reject(rowNum, raw, 'Missing or invalid required fields: subject_code, subject_name, department_code, semester (1-8).');
        return;
      }
      if (!deptMap.has(deptCode)) {
        reject(rowNum, raw, `Missing department reference: department_code "${deptCode}" does not exist.`);
        return;
      }
      const missingFac = facultyIds.find((fid) => !facMap.has(fid));
      if (missingFac) {
        reject(rowNum, raw, `Missing faculty reference: faculty_id "${missingFac}" does not exist.`);
        return;
      }

      const fileKey = `${code}|${deptCode}|${semNum}|${regulation}|${academicSession}`;
      if (seenKeys.has(fileKey)) {
        reject(rowNum, raw, `Duplicate offering "${code}" (${deptCode} Sem ${semNum}, ${regulation}, ${academicSession}) inside uploaded file.`);
        return;
      }
      seenKeys.add(fileKey);

      const existingOffering = !replaceMode
        ? subList.find(
            (s) =>
              s.code === code &&
              s.dept_code === deptCode &&
              s.sem_num === semNum &&
              s.regulation === regulation &&
              s.academic_session === academicSession
          )
        : undefined;
      const exists = Boolean(existingOffering);

      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Curriculum offering "${code}" for ${deptCode} Semester ${semNum} (${regulation}) already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Curriculum offering "${code}" for ${deptCode} Semester ${semNum} not found for Update Existing mode.`);
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: `${code} · ${deptCode} Sem ${semNum}`,
        normalized: {
          subject_code: code,
          subject_name: name,
          department_code: deptCode,
          semester: semNum,
          credits: Number.isFinite(credits) && credits > 0 ? credits : 4,
          faculty_ids: facultyIds,
          regulation,
          academic_session: academicSession,
          subject_category: ['Core', 'Professional Elective', 'Open Elective', 'Lab', 'Project'].includes(subjectCategory)
            ? subjectCategory
            : 'Core',
          subject_type: ['Theory', 'Practical', 'Lab', 'Project', 'Elective'].includes(subjectType)
            ? subjectType
            : 'Theory',
          effective_batch: effectiveBatch,
          section,
        },
      });
      return;
    }

    if (category === 'academic_records') {
      const usn = strVal(raw, 'student_id').toUpperCase();
      const subCode = strVal(raw, 'subject_code').toUpperCase();
      const deptCodeHint = strVal(raw, 'department_code').toUpperCase();
      const semNumHint = parseSemesterNumber(strVal(raw, 'semester'));
      const topicName = strVal(raw, 'topic');
      const termPhaseRaw = strVal(raw, 'term_phase') || 'Current';
      const termPhase = termPhaseRaw.toLowerCase() === 'previous' ? 'Previous' : 'Current';
      const enrollmentTypeRaw = strVal(raw, 'enrollment_type') || 'Regular';
      const enrollmentType = ['Regular', 'Elective', 'Backlog', 'Repeat'].includes(enrollmentTypeRaw)
        ? (enrollmentTypeRaw as 'Regular' | 'Elective' | 'Backlog' | 'Repeat')
        : 'Regular';
      const attemptNumRaw = Number(strVal(raw, 'attempt_number') || 1);
      const attemptNumber = Number.isInteger(attemptNumRaw) && attemptNumRaw >= 1 ? attemptNumRaw : 1;
      const academicSession = strVal(raw, 'academic_session');

      if (!usn || !subCode || !topicName) {
        reject(rowNum, raw, 'Missing required fields: student_id, subject_code, topic.');
        return;
      }
      const stu = stuMap.get(usn);
      if (!stu) {
        reject(rowNum, raw, `Invalid student reference: student_id "${usn}" not found.`);
        return;
      }
      const subRes = resolveSubject(
        subCode,
        deptCodeHint || undefined,
        Number.isInteger(semNumHint) ? semNumHint : undefined,
        stu.department_id,
        stu.semester_id
      );
      if (!subRes.subject) {
        reject(rowNum, raw, subRes.error || `Missing subject reference: subject_code "${subCode}" not found.`);
        return;
      }
      const subject = subRes.subject;

      // Validate enrollment or same-department curriculum compatibility (unless Backlog/Repeat/Elective)
      const isEnrolled = enrollmentSet.has(`${stu.id}:${subject.id}:${subject.semester_id}`);
      if (!isEnrolled && enrollmentType === 'Regular' && stu.department_id !== subject.department_id) {
        reject(
          rowNum,
          raw,
          `Enrollment mismatch: student ${usn} (${stu.dept_code}) is not enrolled in ${subCode} (${subject.dept_code} Sem ${subject.sem_num}).`
        );
        return;
      }

      // Check marks compatibility against configured institution scale
      const mlCheck = validateAndPreprocessMLFeatures(
        {
          IA1: raw.IA1,
          IA2: raw.IA2,
          Quiz: raw.Quiz,
          Assignment: raw.Assignment,
          Topic_Test: raw.Topic_Test,
        },
        {
          ...cfg,
          assessment_schema_mode: 'standard',
        }
      );
      if (!mlCheck.valid || !mlCheck.normalizedInput) {
        reject(rowNum, raw, mlCheck.error || 'Invalid assessment mark values.');
        return;
      }

      const key = `${usn}|${subject.id}|${topicName.toLowerCase()}|${termPhase}|${attemptNumber}`;
      if (seenKeys.has(key)) {
        reject(rowNum, raw, `Duplicate academic record for ${usn} / ${subCode} (${subject.dept_code} Sem ${subject.sem_num}) / "${topicName}" (${termPhase}) inside file.`);
        return;
      }
      seenKeys.add(key);

      const exists = !replaceMode && existingAssessmentKeys.has(key);
      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Record for ${usn} / ${subCode} / "${topicName}" (${termPhase}) already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Record for ${usn} / ${subCode} / "${topicName}" (${termPhase}) not found for Update Existing.`);
        return;
      }

      const rawScore = (field: 'IA1' | 'IA2' | 'Quiz' | 'Assignment' | 'Topic_Test', maxVal: number) => {
        const s = strVal(raw, field);
        if (s !== '') return Number(s);
        return Number(((mlCheck.normalizedInput![field] / 100) * maxVal).toFixed(1));
      };

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: `${usn} · ${subCode} (${subject.dept_code} S${subject.sem_num}) · ${topicName}`,
        normalized: {
          student_id: usn,
          subject_id: subject.id,
          subject_code: subCode,
          topic: topicName,
          IA1: rawScore('IA1', cfg.ia1_max),
          IA2: rawScore('IA2', cfg.ia2_max),
          Quiz: rawScore('Quiz', cfg.quiz_max),
          Assignment: rawScore('Assignment', cfg.assignment_max),
          Topic_Test: rawScore('Topic_Test', cfg.topic_test_max),
          term_phase: termPhase,
          enrollment_type: enrollmentType,
          attempt_number: attemptNumber,
          academic_session: academicSession || subject.academic_session,
        },
      });
      return;
    }

    if (category === 'course_outcomes') {
      const coCode = strVal(raw, 'co_id').toUpperCase();
      const subCode = strVal(raw, 'subject_code').toUpperCase();
      const deptCodeHint = strVal(raw, 'department_code').toUpperCase();
      const semNumHint = parseSemesterNumber(strVal(raw, 'semester'));
      const desc = strVal(raw, 'co_description');
      const threshold = Number(strVal(raw, 'threshold') || cfg.default_co_threshold);
      const targetStudentsPct = Number(strVal(raw, 'target_students_pct') || 65);

      if (!coCode || !subCode || !desc) {
        reject(rowNum, raw, 'Missing required fields: co_id, subject_code, co_description.');
        return;
      }
      const subRes = resolveSubject(
        subCode,
        deptCodeHint || undefined,
        Number.isInteger(semNumHint) ? semNumHint : undefined
      );
      if (!subRes.subject) {
        reject(rowNum, raw, subRes.error || `Missing subject reference: subject_code "${subCode}" not found.`);
        return;
      }
      const subId = subRes.subject.id;
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
        reject(rowNum, raw, `Invalid CO threshold "${threshold}" (must be 0-100).`);
        return;
      }

      const key = `${subId}|${coCode}`;
      if (seenKeys.has(key)) {
        reject(rowNum, raw, `Duplicate CO "${coCode}" for subject "${subCode}" inside file.`);
        return;
      }
      seenKeys.add(key);

      const exists = !replaceMode && coMap.has(`${subId}:${coCode}`);
      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Course Outcome "${coCode}" for "${subCode}" already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Course Outcome "${coCode}" for "${subCode}" not found for Update Existing.`);
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: `${subCode} (${subRes.subject.dept_code} S${subRes.subject.sem_num}) · ${coCode}`,
        normalized: {
          co_id: coCode,
          subject_id: subId,
          subject_code: subCode,
          co_description: desc,
          threshold,
          target_students_pct: Number.isFinite(targetStudentsPct) ? targetStudentsPct : 65,
        },
      });
      return;
    }

    if (category === 'topic_mapping') {
      const topicCode = strVal(raw, 'topic_id');
      const subCode = strVal(raw, 'subject_code').toUpperCase();
      const deptCodeHint = strVal(raw, 'department_code').toUpperCase();
      const semNumHint = parseSemesterNumber(strVal(raw, 'semester'));
      const topicName = strVal(raw, 'topic_name');
      const coCode = strVal(raw, 'co_id').toUpperCase();
      const unitNumRaw = parseSemesterNumber(strVal(raw, 'unit_number') || topicCode || '1');
      const unitNumber = Number.isInteger(unitNumRaw) && unitNumRaw > 0 ? unitNumRaw : 1;
      const component = strVal(raw, 'assessment_component') || 'ALL';
      const weightage = Number(strVal(raw, 'weightage') || 1.0);

      if (!subCode || !topicName || !coCode) {
        reject(rowNum, raw, 'Missing required fields: subject_code, topic_name, co_id.');
        return;
      }
      const subRes = resolveSubject(
        subCode,
        deptCodeHint || undefined,
        Number.isInteger(semNumHint) ? semNumHint : undefined
      );
      if (!subRes.subject) {
        reject(rowNum, raw, subRes.error || `Missing subject reference: subject_code "${subCode}" not found.`);
        return;
      }
      const subId = subRes.subject.id;
      if (!coMap.has(`${subId}:${coCode}`)) {
        reject(rowNum, raw, `Missing Course Outcome reference: "${coCode}" not defined for subject "${subCode}". Import Course Outcomes first.`);
        return;
      }

      const key = `${subId}|${topicName.toLowerCase()}|${coCode}`;
      if (seenKeys.has(key)) {
        reject(rowNum, raw, `Duplicate topic mapping "${topicName}" -> "${coCode}" inside file.`);
        return;
      }
      seenKeys.add(key);

      const exists = !replaceMode && existingTopicMappingKeys.has(key);
      if (importMode === 'add_new' && exists) {
        reject(rowNum, raw, `Mapping "${topicName}" -> "${coCode}" already exists.`);
        return;
      }
      if (importMode === 'update_existing' && !exists) {
        reject(rowNum, raw, `Mapping "${topicName}" -> "${coCode}" not found for Update Existing.`);
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        action: exists ? 'Update' : 'Insert',
        identifier: `${subCode} (${subRes.subject.dept_code} S${subRes.subject.sem_num}) · ${topicName} → ${coCode}`,
        normalized: {
          topic_id: topicCode || `T${unitNumber}`,
          subject_id: subId,
          subject_code: subCode,
          topic_name: topicName,
          co_id: coCode,
          unit_number: unitNumber,
          assessment_component: component,
          weightage: Number.isFinite(weightage) && weightage > 0 ? weightage : 1.0,
        },
      });
    }
  });

  const insertCount = validRows.filter((r) => r.action === 'Insert').length;
  const updateCount = validRows.filter((r) => r.action === 'Update').length;

  return {
    category,
    importMode,
    totalRows: rows.length,
    validCount: validRows.length,
    invalidCount: rejectedRows.length,
    insertCount,
    updateCount,
    validRows,
    rejectedRows,
    warnings,
  };
}

export async function commitImportRows(params: {
  category: ImportCategory;
  importMode: ImportMode;
  fileName: string;
  rows: Array<Record<string, unknown>>;
  actorUserId: number | null;
  actorName: string;
}): Promise<{
  historyId: number;
  backupId: number | null;
  insertedCount: number;
  updatedCount: number;
  rejectedCount: number;
  status: string;
  rejectedRows: RejectedRow[];
  warnings: string[];
}> {
  const { category, importMode, fileName, rows, actorUserId, actorName } = params;

  // Step 1: Create backup automatically BEFORE Replace Selected Dataset
  let backupId: number | null = null;
  if (importMode === 'replace_category') {
    const backup = await createDatabaseBackup(
      category,
      `Auto-backup before replacing ${category} (${fileName})`,
      actorName
    );
    backupId = backup.id;
  }

  // Step 2: Validate strictly against active DB
  const report = validateImportRows(category, importMode, rows);

  let insertedCount = 0;
  let updatedCount = 0;
  const impactedAcademicCombos = new Set<string>();
  const cfg = getAnalyticsConfig();

  const tx = db.transaction(() => {
    if (importMode === 'replace_category') {
      if (category === 'academic_records') {
        db.prepare('DELETE FROM assessment_records').run();
        db.prepare('DELETE FROM academic_records').run();
        db.prepare('DELETE FROM ml_predictions').run();
        db.prepare('DELETE FROM recommendations').run();
        db.prepare('DELETE FROM faculty_interventions').run();
      } else if (category === 'course_outcomes') {
        db.prepare('DELETE FROM course_outcomes').run();
      } else if (category === 'topic_mapping') {
        db.prepare('DELETE FROM co_mappings').run();
      } else if (category === 'students') {
        db.prepare('DELETE FROM students').run();
        db.prepare("DELETE FROM users WHERE role = 'student'").run();
      } else if (category === 'faculty') {
        db.prepare('DELETE FROM faculty').run();
        db.prepare("DELETE FROM users WHERE role = 'faculty'").run();
      } else if (category === 'subjects') {
        db.prepare('DELETE FROM subjects').run();
      } else if (category === 'semesters') {
        const refStu = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
        const refSub = (db.prepare('SELECT COUNT(*) as c FROM subjects').get() as { c: number }).c;
        if (refStu > 0 || refSub > 0) {
          throw new Error('Cannot replace Semesters while students or subjects still reference existing semesters.');
        }
        db.prepare('DELETE FROM semesters').run();
      } else if (category === 'departments') {
        const refStu = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
        const refFac = (db.prepare('SELECT COUNT(*) as c FROM faculty').get() as { c: number }).c;
        if (refStu > 0 || refFac > 0) {
          throw new Error('Cannot replace Departments while students or faculty still reference existing departments.');
        }
        db.prepare('DELETE FROM departments').run();
      }
    }

    for (const item of report.validRows) {
      const n = item.normalized;

      if (category === 'departments') {
        const existing = db.prepare('SELECT id FROM departments WHERE upper(code) = ?')
          .get(String(n.department_code)) as { id: number } | undefined;
        if (existing) {
          db.prepare('UPDATE departments SET name = ?, head_name = COALESCE(NULLIF(?, \'\'), head_name) WHERE id = ?')
            .run(String(n.department_name), String(n.head_name || ''), existing.id);
          updatedCount++;
        } else {
          db.prepare('INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)')
            .run(String(n.department_code), String(n.department_name), String(n.head_name || ''));
          insertedCount++;
        }
      } else if (category === 'semesters') {
        const semNum = Number(n.semester_number);
        const yearId = getOrCreateAcademicYear(String(n.academic_year), Boolean(n.is_current), semNum);
        const existing = db.prepare('SELECT id FROM semesters WHERE number = ?')
          .get(semNum) as { id: number } | undefined;
        if (existing) {
          db.prepare(`
            UPDATE semesters
            SET name = ?, academic_year_id = ?,
                start_date = COALESCE(NULLIF(?, ''), start_date),
                end_date = COALESCE(NULLIF(?, ''), end_date),
                status = COALESCE(NULLIF(?, ''), status),
                academic_session = COALESCE(NULLIF(?, ''), academic_session)
            WHERE id = ?
          `).run(
            String(n.semester_name),
            yearId,
            String(n.start_date || ''),
            String(n.end_date || ''),
            String(n.status || 'Active'),
            String(n.academic_session || '2026-27'),
            existing.id
          );
          updatedCount++;
        } else {
          db.prepare(`
            INSERT INTO semesters (number, name, academic_year_id, start_date, end_date, status, academic_session)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            semNum,
            String(n.semester_name),
            yearId,
            String(n.start_date || ''),
            String(n.end_date || ''),
            String(n.status || 'Active'),
            String(n.academic_session || '2026-27')
          );
          insertedCount++;
        }
      } else if (category === 'faculty') {
        const dept = db.prepare('SELECT id FROM departments WHERE upper(code) = ?')
          .get(String(n.department_code)) as { id: number };
        const existing = db.prepare('SELECT id, user_id FROM faculty WHERE upper(employee_id) = ?')
          .get(String(n.faculty_id)) as { id: number; user_id: number | null } | undefined;

        let facultyRowId: number;
        if (existing) {
          if (existing.user_id) {
            db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?')
              .run(String(n.faculty_name), String(n.email), existing.user_id);
          }
          db.prepare('UPDATE faculty SET name = ?, email = ?, department_id = ?, designation = ? WHERE id = ?')
            .run(String(n.faculty_name), String(n.email), dept.id, String(n.designation), existing.id);
          facultyRowId = existing.id;
          updatedCount++;
        } else {
          const pwd = String(n.password || 'Faculty@123');
          let userId: number;
          const existingUser = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(String(n.email)) as { id: number } | undefined;
          if (existingUser) {
            userId = existingUser.id;
            db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(n.faculty_name), userId);
          } else {
            userId = Number(
              db.prepare("INSERT INTO users (email, password_hash, role, name) VALUES (?, ?, 'faculty', ?)")
                .run(String(n.email), hashPassword(pwd), String(n.faculty_name)).lastInsertRowid
            );
          }
          facultyRowId = Number(
            db.prepare('INSERT INTO faculty (user_id, name, employee_id, email, department_id, designation) VALUES (?, ?, ?, ?, ?, ?)')
              .run(userId, String(n.faculty_name), String(n.faculty_id), String(n.email), dept.id, String(n.designation))
              .lastInsertRowid
          );
          insertedCount++;
        }

        const resolvedSubIds = (n.resolved_subject_ids as number[]) || [];
        const section = String(n.section || 'ALL');
        if (resolvedSubIds.length > 0) {
          const bindStmt = db.prepare(`
            INSERT INTO faculty_subjects (faculty_id, subject_id, department_id, semester_id, academic_year_id, academic_session, offering_id, section, status)
            SELECT ?, s.id, s.department_id, s.semester_id, sem.academic_year_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27'), co.id, ?, 'Active'
            FROM subjects s
            LEFT JOIN semesters sem ON sem.id = s.semester_id
            LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
            WHERE s.id = ?
            ON CONFLICT(faculty_id, subject_id, semester_id, section) DO UPDATE SET
              status = 'Active',
              updated_at = datetime('now')
          `);
          for (const subId of resolvedSubIds) {
            bindStmt.run(facultyRowId, section, subId);
          }
        }
      } else if (category === 'students') {
        const dept = db.prepare('SELECT id FROM departments WHERE upper(code) = ?')
          .get(String(n.department_code)) as { id: number };
        const semId = getOrCreateSemester(Number(n.semester), null);
        const semRow = db.prepare('SELECT academic_year_id FROM semesters WHERE id = ?').get(semId) as
          | { academic_year_id: number | null }
          | undefined;
        const yearId = semRow?.academic_year_id || getOrCreateAcademicYear(String(n.academic_year), false, Number(n.semester));

        const existing = db.prepare('SELECT id, user_id FROM students WHERE upper(usn) = ?')
          .get(String(n.student_id)) as { id: number; user_id: number | null } | undefined;

        if (existing) {
          if (existing.user_id) {
            db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?')
              .run(String(n.student_name), String(n.email), existing.user_id);
          }
          db.prepare(`
            UPDATE students
            SET name = ?, email = ?, department_id = ?, semester_id = ?, section = ?, academic_year_id = ?,
                admission_batch = ?, regulation = ?, academic_session = ?, updated_at = datetime('now')
            WHERE id = ?
          `).run(
            String(n.student_name),
            String(n.email),
            dept.id,
            semId,
            String(n.section),
            yearId,
            String(n.admission_batch),
            String(n.regulation),
            String(n.academic_session),
            existing.id
          );
          syncStudentEnrollments(existing.id);
          updatedCount++;
        } else {
          const pwd = String(n.password || 'Student@123');
          let userId: number;
          const existingUser = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(String(n.email)) as { id: number } | undefined;
          if (existingUser) {
            userId = existingUser.id;
            db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(n.student_name), userId);
          } else {
            userId = Number(
              db.prepare("INSERT INTO users (email, password_hash, role, name, account_status, approved_at) VALUES (?, ?, 'student', ?, 'APPROVED', datetime('now'))")
                .run(String(n.email), hashPassword(pwd), String(n.student_name)).lastInsertRowid
            );
          }
          const newStuId = Number(
            db.prepare(`
              INSERT INTO students (
                user_id, name, usn, email, department_id, semester_id, section, academic_year_id,
                admission_batch, regulation, academic_session, enrollment_status, account_status
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', 'APPROVED')
            `).run(
              userId,
              String(n.student_name),
              String(n.student_id),
              String(n.email),
              dept.id,
              semId,
              String(n.section),
              yearId,
              String(n.admission_batch),
              String(n.regulation),
              String(n.academic_session)
            ).lastInsertRowid
          );
          syncStudentEnrollments(newStuId);
          insertedCount++;
        }
      } else if (category === 'subjects') {
        const dept = db.prepare('SELECT id FROM departments WHERE upper(code) = ?')
          .get(String(n.department_code)) as { id: number };
        const semId = getOrCreateSemester(Number(n.semester), null);
        const regulation = String(n.regulation || 'R2022');
        const academicSession = String(n.academic_session || '2026-27');
        const subjectCategory = String(n.subject_category || 'Core');
        const subjectType = String(n.subject_type || 'Theory');
        const effectiveBatch = String(n.effective_batch || '');

        // Ensure Subject Master exists
        db.prepare(`
          INSERT OR IGNORE INTO subject_masters (code, name, credits, subject_type, description)
          VALUES (?, ?, ?, ?, ?)
        `).run(String(n.subject_code), String(n.subject_name), Number(n.credits), subjectType, `${String(n.subject_name)} catalog entry`);
        const master = db.prepare('SELECT id FROM subject_masters WHERE upper(code) = ?')
          .get(String(n.subject_code)) as { id: number };

        const existing = db.prepare(`
          SELECT id FROM subjects
          WHERE upper(code) = ? AND department_id = ? AND semester_id = ?
            AND COALESCE(NULLIF(regulation, ''), 'R2022') = ?
            AND COALESCE(NULLIF(academic_session, ''), '2026-27') = ?
        `).get(String(n.subject_code), dept.id, semId, regulation, academicSession) as { id: number } | undefined;

        let subjectRowId: number;
        if (existing) {
          db.prepare(`
            UPDATE subjects
            SET name = ?, credits = ?, subject_master_id = ?, subject_category = ?, subject_type = ?, effective_batch = ?, status = 'Active'
            WHERE id = ?
          `).run(String(n.subject_name), Number(n.credits), master.id, subjectCategory, subjectType, effectiveBatch, existing.id);
          subjectRowId = existing.id;
          updatedCount++;
        } else {
          subjectRowId = Number(
            db.prepare(`
              INSERT INTO subjects (
                code, name, department_id, semester_id, credits, subject_master_id,
                regulation, academic_session, subject_category, subject_type, effective_batch, status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
            `).run(
              String(n.subject_code),
              String(n.subject_name),
              dept.id,
              semId,
              Number(n.credits),
              master.id,
              regulation,
              academicSession,
              subjectCategory,
              subjectType,
              effectiveBatch
            ).lastInsertRowid
          );
          insertedCount++;
        }

        const semYear = db.prepare('SELECT academic_year_id FROM semesters WHERE id = ?').get(semId) as { academic_year_id: number | null } | undefined;
        db.prepare(`
          INSERT INTO curriculum_offerings (
            subject_master_id, subject_id, department_id, regulation, academic_year_id, academic_session,
            semester_id, subject_category, credits, effective_batch, status, is_elective
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)
          ON CONFLICT(subject_id) DO UPDATE SET
            subject_master_id = excluded.subject_master_id,
            department_id = excluded.department_id,
            regulation = excluded.regulation,
            academic_year_id = excluded.academic_year_id,
            academic_session = excluded.academic_session,
            semester_id = excluded.semester_id,
            subject_category = excluded.subject_category,
            credits = excluded.credits,
            effective_batch = excluded.effective_batch,
            is_elective = excluded.is_elective,
            updated_at = datetime('now')
        `).run(
          master.id,
          subjectRowId,
          dept.id,
          regulation,
          semYear?.academic_year_id ?? null,
          academicSession,
          semId,
          subjectCategory,
          Number(n.credits),
          effectiveBatch,
          subjectCategory.includes('Elective') ? 1 : 0
        );

        const matchingStudents = db
          .prepare('SELECT id FROM students WHERE department_id = ? AND semester_id = ?')
          .all(dept.id, semId) as Array<{ id: number }>;
        for (const ms of matchingStudents) {
          syncStudentEnrollments(ms.id);
        }

        const facIds = (n.faculty_ids as string[]) || [];
        const section = String(n.section || 'ALL');
        if (facIds.length > 0) {
          const bindStmt = db.prepare(`
            INSERT INTO faculty_subjects (faculty_id, subject_id, department_id, semester_id, academic_year_id, academic_session, offering_id, section, status)
            SELECT ?, ?, ?, ?, ?, ?, co.id, ?, 'Active'
            FROM curriculum_offerings co WHERE co.subject_id = ?
            ON CONFLICT(faculty_id, subject_id, semester_id, section) DO UPDATE SET status = 'Active', updated_at = datetime('now')
          `);
          for (const fid of facIds) {
            const fac = db.prepare('SELECT id FROM faculty WHERE upper(employee_id) = ?').get(fid) as { id: number } | undefined;
            if (fac) bindStmt.run(fac.id, subjectRowId, dept.id, semId, semYear?.academic_year_id ?? null, academicSession, section, subjectRowId);
          }
        }
      } else if (category === 'academic_records') {
        const student = db.prepare('SELECT id, semester_id, academic_year_id FROM students WHERE upper(usn) = ?')
          .get(String(n.student_id)) as { id: number; semester_id: number; academic_year_id: number };
        const subject = db.prepare('SELECT id, department_id, semester_id, academic_session FROM subjects WHERE id = ?')
          .get(Number(n.subject_id)) as { id: number; department_id: number; semester_id: number; academic_session: string };
        const offeringRow = db.prepare('SELECT id FROM curriculum_offerings WHERE subject_id = ?').get(subject.id) as { id: number } | undefined;

        let topic = db.prepare('SELECT id FROM topics WHERE subject_id = ? AND lower(name) = ?')
          .get(subject.id, String(n.topic).toLowerCase()) as { id: number } | undefined;
        if (!topic) {
          const topicCount = (db.prepare('SELECT COUNT(*) as c FROM topics WHERE subject_id = ?').get(subject.id) as { c: number }).c;
          const tid = Number(
            db.prepare('INSERT INTO topics (subject_id, name, unit_number, topic_code, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
              .run(subject.id, String(n.topic), topicCount + 1, `T${topicCount + 1}`, offeringRow?.id ?? null, subject.department_id, subject.semester_id)
              .lastInsertRowid
          );
          topic = { id: tid };
        }

        const ia1 = Number(n.IA1);
        const ia2 = Number(n.IA2);
        const quiz = Number(n.Quiz);
        const assignment = Number(n.Assignment);
        const topicTest = Number(n.Topic_Test);
        const termPhase = String(n.term_phase || 'Current');
        const attemptNumber = Number(n.attempt_number || 1);
        const enrollmentType = (n.enrollment_type as 'Regular' | 'Elective' | 'Backlog' | 'Repeat') || 'Regular';
        const targetSemId = subject.semester_id || student.semester_id;

        const existingRec = db.prepare(`
          SELECT id FROM assessment_records
          WHERE student_id = ? AND subject_id = ? AND topic_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ? AND term_phase = ?
        `).get(student.id, subject.id, topic.id, targetSemId, attemptNumber, termPhase) as { id: number } | undefined;

        const targetYearRow = db.prepare('SELECT academic_year_id FROM semesters WHERE id = ?').get(targetSemId) as
          | { academic_year_id: number | null }
          | undefined;
        const targetYearId = targetYearRow?.academic_year_id || student.academic_year_id;

        applyOfficialMarksUpdate({
          assessmentRecordId: existingRec?.id,
          studentId: student.id,
          subjectId: subject.id,
          topicId: topic.id,
          semesterId: targetSemId,
          academicYearId: targetYearId,
          departmentId: subject.department_id,
          offeringId: offeringRow?.id,
          academicSession: String(n.academic_session || subject.academic_session || '2026-27'),
          attemptNumber,
          enrollmentType,
          termPhase: termPhase === 'Previous' ? 'Previous' : 'Current',
          marks: { ia1, ia2, quiz, assignment, topic_test: topicTest },
          source: 'import',
          actionType: 'import',
          actorUserId,
          actorName,
          actorRole: 'admin',
          reason: `Imported via ${fileName}`,
        });
        if (existingRec) updatedCount++;
        else insertedCount++;
      } else if (category === 'course_outcomes') {
        const subject = db.prepare('SELECT id, department_id, semester_id FROM subjects WHERE id = ?')
          .get(Number(n.subject_id)) as { id: number; department_id: number; semester_id: number };
        const offeringRow = db.prepare('SELECT id FROM curriculum_offerings WHERE subject_id = ?').get(subject.id) as { id: number } | undefined;
        const existing = db.prepare('SELECT id FROM course_outcomes WHERE subject_id = ? AND upper(code) = ?')
          .get(subject.id, String(n.co_id)) as { id: number } | undefined;

        if (existing) {
          db.prepare('UPDATE course_outcomes SET description = ?, target_threshold = ?, target_students_pct = ?, offering_id = ?, department_id = ?, semester_id = ? WHERE id = ?')
            .run(String(n.co_description), Number(n.threshold), Number(n.target_students_pct), offeringRow?.id ?? null, subject.department_id, subject.semester_id, existing.id);
          updatedCount++;
        } else {
          db.prepare('INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(subject.id, String(n.co_id), String(n.co_description), Number(n.threshold), Number(n.target_students_pct), offeringRow?.id ?? null, subject.department_id, subject.semester_id);
          insertedCount++;
        }
      } else if (category === 'topic_mapping') {
        const subject = db.prepare('SELECT id, department_id, semester_id FROM subjects WHERE id = ?')
          .get(Number(n.subject_id)) as { id: number; department_id: number; semester_id: number };
        const offeringRow = db.prepare('SELECT id FROM curriculum_offerings WHERE subject_id = ?').get(subject.id) as { id: number } | undefined;
        const co = db.prepare('SELECT id FROM course_outcomes WHERE subject_id = ? AND upper(code) = ?')
          .get(subject.id, String(n.co_id)) as { id: number };

        let topic = db.prepare('SELECT id FROM topics WHERE subject_id = ? AND lower(name) = ?')
          .get(subject.id, String(n.topic_name).toLowerCase()) as { id: number } | undefined;
        if (!topic) {
          const tid = Number(
            db.prepare('INSERT INTO topics (subject_id, name, unit_number, topic_code, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
              .run(subject.id, String(n.topic_name), Number(n.unit_number), String(n.topic_id), offeringRow?.id ?? null, subject.department_id, subject.semester_id).lastInsertRowid
          );
          topic = { id: tid };
        } else {
          db.prepare('UPDATE topics SET topic_code = ?, unit_number = ? WHERE id = ?')
            .run(String(n.topic_id), Number(n.unit_number), topic.id);
        }

        const existingMap = db.prepare('SELECT id FROM co_mappings WHERE co_id = ? AND topic_id = ?')
          .get(co.id, topic.id) as { id: number } | undefined;
        if (existingMap) {
          db.prepare('UPDATE co_mappings SET assessment_component = ?, weightage = ?, offering_id = ?, department_id = ?, semester_id = ? WHERE id = ?')
            .run(String(n.assessment_component), Number(n.weightage), offeringRow?.id ?? null, subject.department_id, subject.semester_id, existingMap.id);
          updatedCount++;
        } else {
          db.prepare('INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage, offering_id, department_id, semester_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(co.id, topic.id, String(n.assessment_component), Number(n.weightage), offeringRow?.id ?? null, subject.department_id, subject.semester_id);
          insertedCount++;
        }
      }
    }

    for (const combo of impactedAcademicCombos) {
      const [sid, subId, semId, ayId] = combo.split(':').map(Number);
      recalculateAcademicRecord(sid, subId, semId, ayId);
    }

    ensurePhase6Structure(db);

    const status =
      insertedCount + updatedCount === 0 && report.invalidCount > 0
        ? 'Failed'
        : report.invalidCount > 0
          ? 'Completed with Warnings'
          : 'Completed';

    const histInfo = db.prepare(`
      INSERT INTO import_history (
        file_name, category, import_mode, total_rows, inserted_count, updated_count, rejected_count,
        status, backup_id, rejected_rows_json, imported_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      fileName,
      category,
      importMode,
      report.totalRows,
      insertedCount,
      updatedCount,
      report.invalidCount,
      status,
      backupId,
      JSON.stringify(report.rejectedRows.slice(0, 200)),
      actorName
    );

    logActivity(
      actorUserId,
      actorName,
      'admin',
      `Imported ${IMPORT_TEMPLATES[category].label}`,
      `${fileName} (${importMode}): ${insertedCount} inserted, ${updatedCount} updated, ${report.invalidCount} rejected.`
    );

    // Return history ID via closure
    impactedAcademicCombos.add(`HIST:${Number(histInfo.lastInsertRowid)}`);
  });

  tx();

  const histEntry = Array.from(impactedAcademicCombos).find((x) => x.startsWith('HIST:'));
  const historyId = histEntry ? Number(histEntry.slice(5)) : 0;
  const status =
    insertedCount + updatedCount === 0 && report.invalidCount > 0
      ? 'Failed'
      : report.invalidCount > 0
        ? 'Completed with Warnings'
        : 'Completed';

  return {
    historyId,
    backupId,
    insertedCount,
    updatedCount,
    rejectedCount: report.invalidCount,
    status,
    rejectedRows: report.rejectedRows,
    warnings: report.warnings,
  };
}
