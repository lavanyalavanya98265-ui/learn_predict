import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { predictLocalML } from './ml/classifier.ts';
import { ensureVTU2022CurriculumAndDemoData } from './vtu2022Curriculum.ts';

export type DataMode = 'demo' | 'college';

const DEMO_DB_PATH = path.resolve(process.cwd(), 'learnpredict.db');
const COLLEGE_DB_PATH = path.resolve(process.cwd(), 'learnpredict_college.db');
const MODE_FILE_PATH = path.resolve(process.cwd(), 'learnpredict_mode.json');
export const BACKUP_DIR = path.resolve(process.cwd(), 'backups');

interface ModeState {
  mode: DataMode;
  updated_at: string;
  updated_by: string;
}

function readPersistedMode(): ModeState {
  try {
    if (fs.existsSync(MODE_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MODE_FILE_PATH, 'utf8')) as Partial<ModeState>;
      if (parsed.mode === 'demo' || parsed.mode === 'college') {
        return {
          mode: parsed.mode,
          updated_at: parsed.updated_at || new Date().toISOString(),
          updated_by: parsed.updated_by || 'System',
        };
      }
    }
  } catch {
    // Fall back safely to demo mode
  }
  return { mode: 'demo', updated_at: new Date().toISOString(), updated_by: 'System' };
}

function writePersistedMode(state: ModeState): void {
  fs.writeFileSync(MODE_FILE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function openSqlite(filePath: string): Database.Database {
  const conn = new Database(filePath);
  conn.pragma('journal_mode = TRUNCATE');
  conn.pragma('busy_timeout = 5000');
  conn.pragma('foreign_keys = ON');
  return conn;
}

let modeState: ModeState = readPersistedMode();
let demoDb: Database.Database = openSqlite(DEMO_DB_PATH);
let collegeDb: Database.Database | null = modeState.mode === 'college' ? openSqlite(COLLEGE_DB_PATH) : null;
let activeDb: Database.Database = modeState.mode === 'college' && collegeDb ? collegeDb : demoDb;

export const db: Database.Database = new Proxy({} as Database.Database, {
  get(_target, prop) {
    const value = Reflect.get(activeDb, prop);
    return typeof value === 'function' ? value.bind(activeDb) : value;
  },
});

export function getDataMode(): ModeState {
  return { ...modeState };
}

export function getActiveDbFilePath(): string {
  return modeState.mode === 'college' ? COLLEGE_DB_PATH : DEMO_DB_PATH;
}

export function getDbForMode(mode: DataMode): Database.Database {
  if (mode === 'demo') return demoDb;
  if (!collegeDb) {
    collegeDb = openSqlite(COLLEGE_DB_PATH);
  }
  return collegeDb;
}

export function getCentralDb(): Database.Database {
  return demoDb;
}

export function initCollegeDatabase(): void {
  const target = getDbForMode('college');
  initSchemaOn(target, 'college');
  target.prepare(`
    INSERT OR IGNORE INTO analytics_config (
      id, ia1_weight, ia2_weight, quiz_weight, assignment_weight, topic_test_weight,
      strong_threshold, moderate_threshold, high_risk_avg, medium_risk_avg, high_variance_std, default_co_threshold,
      ia1_max, ia2_max, quiz_max, assignment_max, topic_test_max, missing_value_strategy, assessment_schema_mode
    ) VALUES (1, 0.25, 0.25, 0.15, 0.15, 0.20, 75, 60, 50, 65, 16, 60, 100, 100, 100, 100, 100, 'reject', 'standard')
  `).run();

  // Mirror admin users from demoDb so admin sessions remain valid and admin can sign in on College Mode
  const demoAdmins = demoDb
    .prepare("SELECT id, email, password_hash, role, name, account_status FROM users WHERE role = 'admin'")
    .all() as Array<{ id: number; email: string; password_hash: string; role: string; name: string; account_status?: string }>;
  const upsertAdmin = target.prepare(`
    INSERT OR IGNORE INTO users (id, email, password_hash, role, name, account_status, is_activated, activated_at, approved_at)
    VALUES (?, ?, ?, 'admin', ?, 'APPROVED', 1, datetime('now'), datetime('now'))
  `);
  for (const adm of demoAdmins) {
    upsertAdmin.run(adm.id, adm.email, adm.password_hash, adm.name);
  }
  ensureEngineeringAcademicStructure(target);
  ensurePhase6Structure(target);
}

export function switchDataMode(nextMode: DataMode, actorName: string): ModeState {
  if (nextMode === 'college') {
    initCollegeDatabase();
    activeDb = getDbForMode('college');
  } else {
    initSchemaOn(demoDb, 'demo');
    ensureEngineeringAcademicStructure(demoDb);
    ensurePhase6Structure(demoDb);
    activeDb = demoDb;
  }
  modeState = {
    mode: nextMode,
    updated_at: new Date().toISOString(),
    updated_by: actorName,
  };
  writePersistedMode(modeState);
  return getDataMode();
}

export function getDatabaseSummaryCounts(target: Database.Database = activeDb) {
  const count = (table: string) =>
    (target.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number }).c;
  return {
    departments: count('departments'),
    semesters: count('semesters'),
    academic_years: count('academic_years'),
    faculty: count('faculty'),
    students: count('students'),
    subjects: count('subjects'),
    topics: count('topics'),
    course_outcomes: count('course_outcomes'),
    co_mappings: count('co_mappings'),
    assessment_records: count('assessment_records'),
    academic_records: count('academic_records'),
  };
}

export const PREFERRED_FACULTY_SUBJECT_LIMIT = 8;
export const MAX_FACULTY_SUBJECT_LIMIT = 10;

export function getFacultyAssignedSubjectCount(
  facultyId: number,
  excludeSubjectId?: number,
  targetDb: Database.Database = activeDb
): number {
  const row = excludeSubjectId
    ? (targetDb
        .prepare(
          `SELECT COUNT(DISTINCT subject_id) as cnt
           FROM faculty_subjects
           WHERE faculty_id = ? AND COALESCE(status, 'Active') = 'Active' AND subject_id != ?`
        )
        .get(facultyId, excludeSubjectId) as { cnt: number })
    : (targetDb
        .prepare(
          `SELECT COUNT(DISTINCT subject_id) as cnt
           FROM faculty_subjects
           WHERE faculty_id = ? AND COALESCE(status, 'Active') = 'Active'`
        )
        .get(facultyId) as { cnt: number });
  return Number(row?.cnt || 0);
}

export function validateFacultySubjectAssignment(
  facultyId: number,
  incomingSubjectIds: number[],
  options: { replaceAll?: boolean; excludeSubjectId?: number; targetDb?: Database.Database } = {}
): { ok: boolean; error?: string; resultingCount: number; facultyName?: string } {
  const targetDb = options.targetDb || activeDb;
  const fac = targetDb
    .prepare(
      `SELECT f.id, f.name, f.employee_id, COALESCE(u.account_status, f.account_status, 'APPROVED') as account_status
       FROM faculty f
       LEFT JOIN users u ON u.id = f.user_id
       WHERE f.id = ?`
    )
    .get(facultyId) as { id: number; name: string; employee_id: string; account_status: string } | undefined;

  if (!fac) {
    return { ok: false, error: `Faculty #${facultyId} not found.`, resultingCount: 0 };
  }
  if (fac.account_status === 'SUSPENDED' || fac.account_status === 'REJECTED') {
    return {
      ok: false,
      error: `${fac.name} (${fac.employee_id}) is currently deactivated/suspended and cannot be assigned subjects.`,
      resultingCount: 0,
      facultyName: fac.name,
    };
  }

  const uniqueIncoming = Array.from(new Set(incomingSubjectIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)));

  let resultingCount = 0;
  if (options.replaceAll) {
    resultingCount = uniqueIncoming.length;
  } else {
    const existingRows = targetDb
      .prepare(
        `SELECT DISTINCT subject_id
         FROM faculty_subjects
         WHERE faculty_id = ? AND COALESCE(status, 'Active') = 'Active'`
      )
      .all(facultyId) as Array<{ subject_id: number }>;
    const existingSet = new Set(existingRows.map((r) => r.subject_id));
    if (options.excludeSubjectId) {
      existingSet.delete(options.excludeSubjectId);
    }
    for (const sid of uniqueIncoming) {
      existingSet.add(sid);
    }
    resultingCount = existingSet.size;
  }

  if (resultingCount > MAX_FACULTY_SUBJECT_LIMIT) {
    return {
      ok: false,
      error: `Workload limit exceeded for ${fac.name} (${fac.employee_id}): assigning ${resultingCount} subjects exceeds the maximum allowed limit of ${MAX_FACULTY_SUBJECT_LIMIT} subjects (recommended <= ${PREFERRED_FACULTY_SUBJECT_LIMIT}).`,
      resultingCount,
      facultyName: fac.name,
    };
  }

  return { ok: true, resultingCount, facultyName: fac.name };
}

export function getSafeBackupFilePath(fileName: string): string {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const baseName = path.basename(fileName);
  const resolved = path.resolve(BACKUP_DIR, baseName);
  if (!resolved.startsWith(BACKUP_DIR + path.sep)) {
    throw new Error('Invalid backup file path.');
  }
  return resolved;
}

export async function createDatabaseBackup(
  category: string,
  label: string,
  createdBy: string
): Promise<{ id: number; file_name: string; created_at: string; summary: Record<string, number> }> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeCat = category.replace(/[^a-zA-Z0-9_-]/g, '_');
  const fileName = `learnpredict_${modeState.mode}_${safeCat}_${stamp}.db`;
  const destPath = getSafeBackupFilePath(fileName);

  await activeDb.backup(destPath);
  const summary = getDatabaseSummaryCounts(activeDb);

  const info = activeDb.prepare(`
    INSERT INTO dataset_backups (mode, category, label, file_name, file_path, record_summary_json, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(modeState.mode, category, label, fileName, fileName, JSON.stringify(summary), createdBy);

  const row = activeDb.prepare('SELECT id, file_name, created_at FROM dataset_backups WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as { id: number; file_name: string; created_at: string };

  return {
    id: row.id,
    file_name: row.file_name,
    created_at: row.created_at,
    summary,
  };
}

export function restoreDatabaseBackup(backupId: number, actorName: string): { restoredLabel: string; summary: Record<string, number> } {
  const row = activeDb.prepare('SELECT * FROM dataset_backups WHERE id = ?').get(backupId) as {
    id: number;
    mode: DataMode;
    label: string;
    file_name: string;
    file_path: string;
  } | undefined;

  if (!row) {
    throw new Error('Backup snapshot not found in active mode.');
  }

  const backupFilePath = getSafeBackupFilePath(row.file_path);
  if (!fs.existsSync(backupFilePath)) {
    throw new Error('Backup file is missing from storage.');
  }

  const targetMode = modeState.mode;
  const targetDbPath = targetMode === 'college' ? COLLEGE_DB_PATH : DEMO_DB_PATH;

  // Close current active connection before overwriting SQLite file
  activeDb.close();
  if (targetMode === 'college') collegeDb = null;

  for (const suffix of ['', '-wal', '-shm']) {
    const sidecar = targetDbPath + suffix;
    if (suffix && fs.existsSync(sidecar)) {
      fs.unlinkSync(sidecar);
    }
  }
  fs.copyFileSync(backupFilePath, targetDbPath);

  const reopened = openSqlite(targetDbPath);
  initSchemaOn(reopened, targetMode);
  ensureEngineeringAcademicStructure(reopened);
  ensurePhase6Structure(reopened);
  if (targetMode === 'college') {
    collegeDb = reopened;
  } else {
    demoDb = reopened;
  }
  activeDb = reopened;

  logActivity(null, actorName, 'admin', 'Restored Dataset Backup', `Restored ${targetMode.toUpperCase()} snapshot "${row.label}" (${row.file_name}).`);
  return {
    restoredLabel: row.label,
    summary: getDatabaseSummaryCounts(activeDb),
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one special character (e.g. !@#$%^&*).';
  }
  return null;
}

export function generateStrongTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*';
  const all = upper + lower + digits + symbols;

  const chars: string[] = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < 12) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashAccountToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export interface AnalyticsConfig {
  id: number;
  ia1_weight: number;
  ia2_weight: number;
  quiz_weight: number;
  assignment_weight: number;
  topic_test_weight: number;
  strong_threshold: number;
  moderate_threshold: number;
  high_risk_avg: number;
  medium_risk_avg: number;
  high_variance_std: number;
  default_co_threshold: number;
  ia1_max: number;
  ia2_max: number;
  quiz_max: number;
  assignment_max: number;
  topic_test_max: number;
  missing_value_strategy: 'reject' | 'mean_impute' | 'zero';
  assessment_schema_mode: 'standard' | 'custom';
}

export function getAnalyticsConfig(): AnalyticsConfig {
  const row = db.prepare('SELECT * FROM analytics_config WHERE id = 1').get() as Partial<AnalyticsConfig> | undefined;
  return {
    id: 1,
    ia1_weight: Number(row?.ia1_weight ?? 0.25),
    ia2_weight: Number(row?.ia2_weight ?? 0.25),
    quiz_weight: Number(row?.quiz_weight ?? 0.15),
    assignment_weight: Number(row?.assignment_weight ?? 0.15),
    topic_test_weight: Number(row?.topic_test_weight ?? 0.20),
    strong_threshold: Number(row?.strong_threshold ?? 75),
    moderate_threshold: Number(row?.moderate_threshold ?? 60),
    high_risk_avg: Number(row?.high_risk_avg ?? 50),
    medium_risk_avg: Number(row?.medium_risk_avg ?? 65),
    high_variance_std: Number(row?.high_variance_std ?? 16),
    default_co_threshold: Number(row?.default_co_threshold ?? 60),
    ia1_max: Number(row?.ia1_max ?? 100),
    ia2_max: Number(row?.ia2_max ?? 100),
    quiz_max: Number(row?.quiz_max ?? 100),
    assignment_max: Number(row?.assignment_max ?? 100),
    topic_test_max: Number(row?.topic_test_max ?? 100),
    missing_value_strategy: (row?.missing_value_strategy as AnalyticsConfig['missing_value_strategy']) || 'reject',
    assessment_schema_mode: (row?.assessment_schema_mode as AnalyticsConfig['assessment_schema_mode']) || 'standard',
  };
}

export function classifyPerformance(average: number): {
  category: 'Excellent' | 'Good' | 'Average' | 'Needs Improvement';
  riskLevel: 'Low Risk' | 'Medium Risk' | 'High Risk';
} {
  if (average >= 80) return { category: 'Excellent', riskLevel: 'Low Risk' };
  if (average >= 68) return { category: 'Good', riskLevel: 'Low Risk' };
  if (average >= 54) return { category: 'Average', riskLevel: 'Medium Risk' };
  return { category: 'Needs Improvement', riskLevel: 'High Risk' };
}

function ensureColumn(targetDb: Database.Database, table: string, column: string, definition: string): void {
  const cols = targetDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    targetDb.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function ensurePrePhase6Backup(targetDb: Database.Database, mode: DataMode): void {
  const subjectsTable = targetDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'subjects'")
    .get() as { name?: string } | undefined;
  const backupsTable = targetDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'dataset_backups'")
    .get() as { name?: string } | undefined;

  if (!subjectsTable || !backupsTable) return;

  const subCount = (targetDb.prepare('SELECT COUNT(*) as c FROM subjects').get() as { c: number }).c;
  if (subCount === 0) return;

  const alreadyBackedUp = targetDb
    .prepare("SELECT id FROM dataset_backups WHERE category = 'phase6_pre_migration' LIMIT 1")
    .get() as { id: number } | undefined;
  if (alreadyBackedUp) return;

  const sourcePath = mode === 'college' ? COLLEGE_DB_PATH : DEMO_DB_PATH;
  if (!fs.existsSync(sourcePath)) return;

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `pre_phase6_${mode}_${stamp}.db`;
  const destPath = getSafeBackupFilePath(fileName);

  try {
    targetDb.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // ignore checkpoint errors if read-only or fresh
  }
  fs.copyFileSync(sourcePath, destPath);
  const summary = getDatabaseSummaryCounts(targetDb);
  targetDb.prepare(`
    INSERT INTO dataset_backups (mode, category, label, file_name, file_path, record_summary_json, created_by)
    VALUES (?, 'phase6_pre_migration', 'Automatic Pre-Phase 6 Schema Migration Backup', ?, ?, ?, 'System')
  `).run(mode, fileName, fileName, JSON.stringify(summary));
}

export function initSchema(): void {
  initSchemaOn(demoDb, 'demo');
  const existingYearsCount = (demoDb.prepare('SELECT COUNT(*) as c FROM academic_years').get() as { c: number }).c;
  if (existingYearsCount > 0) {
    ensureEngineeringAcademicStructure(demoDb);
    ensurePhase6Structure(demoDb);
  }
  backfillEnrollmentsIfEmpty(demoDb);
  if (modeState.mode === 'college') {
    initCollegeDatabase();
    backfillEnrollmentsIfEmpty(getDbForMode('college'));
    activeDb = getDbForMode('college');
  }
}

export function initSchemaOn(targetDb: Database.Database, mode: DataMode = 'demo'): void {
  ensurePrePhase6Backup(targetDb, mode);
  targetDb.exec(`
    CREATE TABLE IF NOT EXISTS academic_regulations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      effective_from_batch TEXT NOT NULL DEFAULT '2022-2026',
      total_semesters INTEGER NOT NULL DEFAULT 8,
      is_default INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Archived')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      is_current INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Upcoming', 'Active', 'Completed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subject_masters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      credits INTEGER NOT NULL DEFAULT 4,
      subject_type TEXT NOT NULL DEFAULT 'Theory' CHECK(subject_type IN ('Theory', 'Practical', 'Lab', 'Project', 'Elective')),
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS migration_review_flags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_name TEXT NOT NULL,
      record_id INTEGER,
      issue_type TEXT NOT NULL,
      details TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      resolved_by TEXT NOT NULL DEFAULT '',
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'faculty', 'student')),
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      head_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL UNIQUE,
      is_current INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS semesters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      number INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      usn TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE RESTRICT,
      section TEXT NOT NULL DEFAULT 'A',
      academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS faculty (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      employee_id TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      designation TEXT NOT NULL DEFAULT 'Assistant Professor',
      specialization TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      credits INTEGER NOT NULL DEFAULT 4,
      subject_master_id INTEGER REFERENCES subject_masters(id) ON DELETE SET NULL,
      regulation TEXT NOT NULL DEFAULT 'R2022',
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      subject_category TEXT NOT NULL DEFAULT 'Core',
      subject_type TEXT NOT NULL DEFAULT 'Theory',
      effective_batch TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(code, department_id, semester_id, regulation, academic_session)
    );

    CREATE TABLE IF NOT EXISTS curriculum_offerings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_master_id INTEGER NOT NULL REFERENCES subject_masters(id) ON DELETE CASCADE,
      subject_id INTEGER UNIQUE REFERENCES subjects(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      regulation TEXT NOT NULL DEFAULT 'R2022',
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      subject_category TEXT NOT NULL DEFAULT 'Core' CHECK(subject_category IN ('Core', 'Professional Elective', 'Open Elective', 'Lab', 'Project')),
      credits INTEGER NOT NULL DEFAULT 4,
      effective_batch TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Draft', 'Archived')),
      is_elective INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(subject_master_id, department_id, semester_id, regulation, academic_session)
    );

    CREATE TABLE IF NOT EXISTS faculty_subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      semester_id INTEGER REFERENCES semesters(id) ON DELETE CASCADE,
      offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
      section TEXT NOT NULL DEFAULT 'ALL',
      topic_ids_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive', 'Archived')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(faculty_id, subject_id, semester_id, section)
    );

    CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      unit_number INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '',
      UNIQUE(subject_id, name)
    );

    CREATE TABLE IF NOT EXISTS course_outcomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      target_threshold REAL NOT NULL DEFAULT 60,
      target_students_pct REAL NOT NULL DEFAULT 65,
      UNIQUE(subject_id, code)
    );

    CREATE TABLE IF NOT EXISTS co_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      co_id INTEGER NOT NULL REFERENCES course_outcomes(id) ON DELETE CASCADE,
      topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE,
      assessment_component TEXT NOT NULL DEFAULT 'ALL',
      weightage REAL NOT NULL DEFAULT 1.0
    );

    CREATE TABLE IF NOT EXISTS assessment_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      ia1 REAL NOT NULL DEFAULT 0,
      ia2 REAL NOT NULL DEFAULT 0,
      quiz REAL NOT NULL DEFAULT 0,
      assignment REAL NOT NULL DEFAULT 0,
      topic_test REAL NOT NULL DEFAULT 0,
      average_score REAL NOT NULL DEFAULT 0,
      term_phase TEXT NOT NULL DEFAULT 'Current' CHECK(term_phase IN ('Previous', 'Current')),
      source TEXT NOT NULL DEFAULT 'manual',
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS academic_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
      offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      attempt_number INTEGER NOT NULL DEFAULT 1,
      record_status TEXT NOT NULL DEFAULT 'Active' CHECK(record_status IN ('Active', 'Completed', 'Backlog', 'Archived')),
      ia1_avg REAL NOT NULL DEFAULT 0,
      ia2_avg REAL NOT NULL DEFAULT 0,
      quiz_avg REAL NOT NULL DEFAULT 0,
      assignment_avg REAL NOT NULL DEFAULT 0,
      topic_test_avg REAL NOT NULL DEFAULT 0,
      overall_average REAL NOT NULL DEFAULT 0,
      performance_category TEXT NOT NULL DEFAULT 'Good',
      risk_level TEXT NOT NULL DEFAULT 'Low',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id, semester_id, attempt_number)
    );

    CREATE TABLE IF NOT EXISTS learning_resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      resource_type TEXT NOT NULL CHECK(resource_type IN ('Video', 'PDF', 'Notes', 'Course', 'Exercise')),
      description TEXT NOT NULL DEFAULT '',
      external_url TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      resource_id INTEGER REFERENCES learning_resources(id) ON DELETE SET NULL,
      reason TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High', 'Medium', 'Low')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, topic_id)
    );

    CREATE TABLE IF NOT EXISTS learning_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      resource_id INTEGER NOT NULL REFERENCES learning_resources(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('pending', 'completed')),
      completed_at TEXT NOT NULL DEFAULT (datetime('now')),
      notes TEXT NOT NULL DEFAULT '',
      UNIQUE(student_id, resource_id)
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS analytics_config (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      ia1_weight REAL NOT NULL DEFAULT 0.25,
      ia2_weight REAL NOT NULL DEFAULT 0.25,
      quiz_weight REAL NOT NULL DEFAULT 0.15,
      assignment_weight REAL NOT NULL DEFAULT 0.15,
      topic_test_weight REAL NOT NULL DEFAULT 0.20,
      strong_threshold REAL NOT NULL DEFAULT 75,
      moderate_threshold REAL NOT NULL DEFAULT 60,
      high_risk_avg REAL NOT NULL DEFAULT 50,
      medium_risk_avg REAL NOT NULL DEFAULT 65,
      high_variance_std REAL NOT NULL DEFAULT 16,
      default_co_threshold REAL NOT NULL DEFAULT 60
    );

    CREATE TABLE IF NOT EXISTS co_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      co_id INTEGER NOT NULL REFERENCES course_outcomes(id) ON DELETE CASCADE,
      question_label TEXT NOT NULL,
      assessment_component TEXT NOT NULL DEFAULT 'IA1',
      max_marks REAL NOT NULL DEFAULT 20,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(subject_id, co_id, question_label)
    );

    CREATE TABLE IF NOT EXISTS co_question_marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id INTEGER NOT NULL REFERENCES co_questions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      marks_obtained REAL NOT NULL DEFAULT 0,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(question_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS faculty_interventions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      risk_level TEXT NOT NULL DEFAULT 'Medium Risk',
      recommended_action TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'In Progress', 'Completed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id)
    );

    CREATE TABLE IF NOT EXISTS ml_predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
      semester_id INTEGER REFERENCES semesters(id) ON DELETE CASCADE,
      department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
      offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
      attempt_number INTEGER NOT NULL DEFAULT 1,
      ia1 REAL NOT NULL DEFAULT 0,
      ia2 REAL NOT NULL DEFAULT 0,
      quiz REAL NOT NULL DEFAULT 0,
      assignment REAL NOT NULL DEFAULT 0,
      topic_test REAL NOT NULL DEFAULT 0,
      predicted_category TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0,
      probabilities_json TEXT NOT NULL DEFAULT '{}',
      feature_contributions_json TEXT NOT NULL DEFAULT '[]',
      model_source TEXT NOT NULL DEFAULT '',
      predicted_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id, semester_id, attempt_number)
    );

    CREATE TABLE IF NOT EXISTS dataset_backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mode TEXT NOT NULL DEFAULT 'demo',
      category TEXT NOT NULL,
      label TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      record_summary_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT 'Admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS import_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      category TEXT NOT NULL,
      import_mode TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      inserted_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Completed',
      backup_id INTEGER REFERENCES dataset_backups(id) ON DELETE SET NULL,
      rejected_rows_json TEXT NOT NULL DEFAULT '[]',
      imported_by TEXT NOT NULL DEFAULT 'Admin',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS account_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      request_role TEXT NOT NULL CHECK(request_role IN ('student', 'faculty')),
      full_name TEXT NOT NULL,
      identifier TEXT NOT NULL,
      email TEXT NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
      semester_id INTEGER REFERENCES semesters(id) ON DELETE SET NULL,
      section TEXT NOT NULL DEFAULT 'A',
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
      designation TEXT NOT NULL DEFAULT '',
      linked_student_id INTEGER REFERENCES students(id) ON DELETE SET NULL,
      linked_faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      approved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS student_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
      department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
      offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE SET NULL,
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      enrollment_type TEXT NOT NULL DEFAULT 'Regular' CHECK(enrollment_type IN ('Regular', 'Elective', 'Backlog', 'Repeat')),
      attempt_number INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'dropped', 'backlog')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, subject_id, semester_id, attempt_number)
    );

    CREATE TABLE IF NOT EXISTS student_semester_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
      academic_session TEXT NOT NULL DEFAULT '2026-27',
      regulation TEXT NOT NULL DEFAULT 'R2022',
      section TEXT NOT NULL DEFAULT 'A',
      status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Completed', 'Detained', 'Promoted')),
      sgpa REAL,
      overall_average REAL,
      promoted_by TEXT NOT NULL DEFAULT '',
      promoted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(student_id, semester_id, academic_session)
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      target_mode TEXT NOT NULL DEFAULT 'all' CHECK(target_mode IN ('all', 'section', 'selected')),
      target_section TEXT NOT NULL DEFAULT '',
      target_student_ids_json TEXT NOT NULL DEFAULT '[]',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_role TEXT NOT NULL CHECK(recipient_role IN ('admin', 'faculty', 'student')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      related_subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
      related_resource_id INTEGER REFERENCES learning_resources(id) ON DELETE SET NULL,
      related_announcement_id INTEGER REFERENCES announcements(id) ON DELETE SET NULL,
      target_section TEXT NOT NULL DEFAULT '',
      action_url TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS marks_submission_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id INTEGER REFERENCES faculty(id) ON DELETE SET NULL,
      submitted_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
      target_assessment_id INTEGER REFERENCES assessment_records(id) ON DELETE SET NULL,
      submission_type TEXT NOT NULL DEFAULT 'upload' CHECK(submission_type IN ('upload', 'update', 'manual')),
      term_phase TEXT NOT NULL DEFAULT 'Current' CHECK(term_phase IN ('Previous', 'Current')),
      prev_ia1 REAL,
      prev_ia2 REAL,
      prev_quiz REAL,
      prev_assignment REAL,
      prev_topic_test REAL,
      proposed_ia1 REAL NOT NULL,
      proposed_ia2 REAL NOT NULL,
      proposed_quiz REAL NOT NULL,
      proposed_assignment REAL NOT NULL,
      proposed_topic_test REAL NOT NULL,
      proposed_average REAL NOT NULL DEFAULT 0,
      faculty_reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')),
      admin_comment TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS marks_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assessment_record_id INTEGER,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      previous_marks_json TEXT NOT NULL DEFAULT '{}',
      new_marks_json TEXT NOT NULL DEFAULT '{}',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS marks_correction_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      requested_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
      topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
      assessment_record_id INTEGER REFERENCES assessment_records(id) ON DELETE SET NULL,
      assessment_type TEXT NOT NULL CHECK(assessment_type IN ('IA1', 'IA2', 'Quiz', 'Assignment', 'Topic_Test', 'Overall')),
      displayed_marks REAL NOT NULL DEFAULT 0,
      requested_marks REAL,
      requested_details TEXT NOT NULL DEFAULT '',
      explanation TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'REJECTED')),
      admin_comment TEXT NOT NULL DEFAULT '',
      reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS account_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      token_type TEXT NOT NULL CHECK(token_type IN ('activation', 'password_reset')),
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_account_tokens_user_type ON account_tokens(user_id, token_type);

    CREATE TABLE IF NOT EXISTS email_delivery_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      recipient_email TEXT NOT NULL,
      email_type TEXT NOT NULL CHECK(email_type IN ('account_activation', 'temporary_password', 'password_reset', 'test_email')),
      subject TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('SENT', 'FAILED', 'NOT_CONFIGURED')),
      error_message TEXT NOT NULL DEFAULT '',
      provider_message_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS email_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      enabled INTEGER NOT NULL DEFAULT 1,
      provider_preset TEXT NOT NULL DEFAULT 'custom',
      smtp_host TEXT NOT NULL DEFAULT '',
      smtp_port INTEGER NOT NULL DEFAULT 587,
      smtp_secure INTEGER NOT NULL DEFAULT 0,
      smtp_user TEXT NOT NULL DEFAULT '',
      smtp_pass_enc TEXT NOT NULL DEFAULT '',
      smtp_from TEXT NOT NULL DEFAULT '',
      app_base_url TEXT NOT NULL DEFAULT '',
      temp_password_expiry_hours INTEGER NOT NULL DEFAULT 24,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_students_dept_sem ON students(department_id, semester_id);
    CREATE INDEX IF NOT EXISTS idx_faculty_dept ON faculty(department_id);
    CREATE INDEX IF NOT EXISTS idx_faculty_subjects_fac_status ON faculty_subjects(faculty_id, status);
    CREATE INDEX IF NOT EXISTS idx_faculty_subjects_sub_status ON faculty_subjects(subject_id, status);
    CREATE INDEX IF NOT EXISTS idx_student_enrollments_stu_sem ON student_enrollments(student_id, semester_id, status);
    CREATE INDEX IF NOT EXISTS idx_academic_records_stu_sub_sem ON academic_records(student_id, subject_id, semester_id);
    CREATE INDEX IF NOT EXISTS idx_assessment_records_stu_sub_topic ON assessment_records(student_id, subject_id, topic_id, semester_id);
  `);

  const logsTableMeta = targetDb
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'email_delivery_logs'")
    .get() as { sql?: string } | undefined;
  if (logsTableMeta?.sql && !logsTableMeta.sql.includes("'test_email'")) {
    const fkLogsBefore = (targetDb.pragma('foreign_keys', { simple: true }) as number) || 0;
    targetDb.pragma('foreign_keys = OFF');
    targetDb.pragma('legacy_alter_table = ON');
    try {
      targetDb.exec(`
        ALTER TABLE email_delivery_logs RENAME TO email_delivery_logs_old;
        CREATE TABLE email_delivery_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          recipient_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          recipient_email TEXT NOT NULL,
          email_type TEXT NOT NULL CHECK(email_type IN ('account_activation', 'temporary_password', 'password_reset', 'test_email')),
          subject TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('SENT', 'FAILED', 'NOT_CONFIGURED')),
          error_message TEXT NOT NULL DEFAULT '',
          provider_message_id TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO email_delivery_logs (id, recipient_user_id, recipient_email, email_type, subject, status, error_message, provider_message_id, created_at)
        SELECT id, recipient_user_id, recipient_email, email_type, subject, status, error_message, provider_message_id, created_at FROM email_delivery_logs_old;
        DROP TABLE email_delivery_logs_old;
      `);
    } finally {
      targetDb.pragma('legacy_alter_table = OFF');
      if (fkLogsBefore) targetDb.pragma('foreign_keys = ON');
    }
  }

  // Safe column migrations for existing databases
  ensureColumn(targetDb, 'academic_years', 'year_number', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(targetDb, 'semesters', 'start_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'semesters', 'end_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'semesters', 'status', "TEXT NOT NULL DEFAULT 'Active'");
  ensureColumn(targetDb, 'semesters', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");

  ensureColumn(targetDb, 'users', 'account_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn(targetDb, 'users', 'updated_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'users', 'approved_at', 'TEXT');
  ensureColumn(targetDb, 'users', 'rejection_reason', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'users', 'is_activated', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(targetDb, 'users', 'activated_at', 'TEXT');
  ensureColumn(targetDb, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(targetDb, 'users', 'temp_password_expires_at', 'TEXT');
  ensureColumn(targetDb, 'users', 'token_version', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn(targetDb, 'students', 'account_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn(targetDb, 'students', 'updated_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'students', 'admission_batch', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'students', 'regulation', "TEXT NOT NULL DEFAULT 'R2022'");
  ensureColumn(targetDb, 'students', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");
  ensureColumn(targetDb, 'students', 'enrollment_status', "TEXT NOT NULL DEFAULT 'Active'");

  ensureColumn(targetDb, 'faculty', 'account_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn(targetDb, 'faculty', 'specialization', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'faculty', 'updated_at', "TEXT NOT NULL DEFAULT ''");

  ensureColumn(targetDb, 'account_requests', 'admission_batch', "TEXT NOT NULL DEFAULT '2024-2028'");
  ensureColumn(targetDb, 'account_requests', 'regulation', "TEXT NOT NULL DEFAULT 'R2022'");
  ensureColumn(targetDb, 'account_requests', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");

  ensureColumn(targetDb, 'subjects', 'subject_master_id', 'INTEGER');
  ensureColumn(targetDb, 'subjects', 'regulation', "TEXT NOT NULL DEFAULT 'R2022'");
  ensureColumn(targetDb, 'subjects', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");
  ensureColumn(targetDb, 'subjects', 'subject_category', "TEXT NOT NULL DEFAULT 'Core'");
  ensureColumn(targetDb, 'subjects', 'subject_type', "TEXT NOT NULL DEFAULT 'Theory'");
  ensureColumn(targetDb, 'subjects', 'effective_batch', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'subjects', 'status', "TEXT NOT NULL DEFAULT 'Active'");

  ensureColumn(targetDb, 'topics', 'topic_code', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'topics', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'topics', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'topics', 'semester_id', 'INTEGER');

  ensureColumn(targetDb, 'course_outcomes', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'course_outcomes', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'course_outcomes', 'semester_id', 'INTEGER');

  ensureColumn(targetDb, 'co_mappings', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'co_mappings', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'co_mappings', 'semester_id', 'INTEGER');

  ensureColumn(targetDb, 'co_questions', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'co_questions', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'co_questions', 'semester_id', 'INTEGER');

  ensureColumn(targetDb, 'learning_resources', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'learning_resources', 'semester_id', 'INTEGER');

  ensureColumn(targetDb, 'assessment_records', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'assessment_records', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'assessment_records', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");
  ensureColumn(targetDb, 'assessment_records', 'attempt_number', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(targetDb, 'assessment_records', 'record_status', "TEXT NOT NULL DEFAULT 'Active'");
  ensureColumn(targetDb, 'assessment_records', 'marks_obtained', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(targetDb, 'assessment_records', 'max_marks', 'REAL NOT NULL DEFAULT 500');

  ensureColumn(targetDb, 'marks_submission_requests', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_submission_requests', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_submission_requests', 'academic_session', "TEXT NOT NULL DEFAULT '2026-27'");
  ensureColumn(targetDb, 'marks_submission_requests', 'attempt_number', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn(targetDb, 'marks_correction_requests', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_correction_requests', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_correction_requests', 'attempt_number', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(targetDb, 'marks_correction_requests', 'assigned_faculty_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_correction_requests', 'assigned_faculty_user_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_correction_requests', 'max_marks', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'marks_correction_requests', 'revised_marks', 'REAL');
  ensureColumn(targetDb, 'marks_correction_requests', 'faculty_response', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(targetDb, 'marks_correction_requests', 'request_kind', "TEXT NOT NULL DEFAULT 'revaluation'");
  targetDb.exec('CREATE INDEX IF NOT EXISTS idx_mcr_assigned_faculty ON marks_correction_requests(assigned_faculty_id, status)');

  ensureColumn(targetDb, 'marks_audit_logs', 'department_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_audit_logs', 'offering_id', 'INTEGER');
  ensureColumn(targetDb, 'marks_audit_logs', 'attempt_number', 'INTEGER NOT NULL DEFAULT 1');

  ensureColumn(targetDb, 'analytics_config', 'ia1_max', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'analytics_config', 'ia2_max', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'analytics_config', 'quiz_max', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'analytics_config', 'assignment_max', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'analytics_config', 'topic_test_max', 'REAL NOT NULL DEFAULT 100');
  ensureColumn(targetDb, 'analytics_config', 'missing_value_strategy', "TEXT NOT NULL DEFAULT 'reject'");
  ensureColumn(targetDb, 'analytics_config', 'assessment_schema_mode', "TEXT NOT NULL DEFAULT 'standard'");

  rebuildPhase6TablesIfNeeded(targetDb);
}

function rebuildPhase6TablesIfNeeded(targetDb: Database.Database): void {
  const getTableSql = (name: string): string => {
    const row = targetDb
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(name) as { sql?: string } | undefined;
    return row?.sql || '';
  };

  const subjSql = getTableSql('subjects');
  const needsSubjectsRebuild =
    Boolean(subjSql) && !subjSql.includes('UNIQUE(code, department_id, semester_id');

  const enrollSql = getTableSql('student_enrollments');
  const needsEnrollRebuild =
    Boolean(enrollSql) && (!enrollSql.includes('attempt_number') || !enrollSql.includes("'backlog'"));

  const facSubjSql = getTableSql('faculty_subjects');
  const needsFacSubjRebuild =
    Boolean(facSubjSql) && !facSubjSql.includes('UNIQUE(faculty_id, subject_id, semester_id, section)');

  const acadRecSql = getTableSql('academic_records');
  const needsAcadRecRebuild =
    Boolean(acadRecSql) && !acadRecSql.includes('UNIQUE(student_id, subject_id, semester_id, attempt_number)');

  const mlPredSql = getTableSql('ml_predictions');
  const needsMlPredRebuild =
    Boolean(mlPredSql) && !mlPredSql.includes('UNIQUE(student_id, subject_id, semester_id, attempt_number)');

  if (
    needsSubjectsRebuild ||
    needsEnrollRebuild ||
    needsFacSubjRebuild ||
    needsAcadRecRebuild ||
    needsMlPredRebuild
  ) {
    const fkBefore = (targetDb.pragma('foreign_keys', { simple: true }) as number) || 0;
    targetDb.pragma('foreign_keys = OFF');
    targetDb.pragma('legacy_alter_table = ON');
    try {
      const tx = targetDb.transaction(() => {
        if (needsSubjectsRebuild) {
          targetDb.exec(`
            ALTER TABLE subjects RENAME TO subjects_old;
          CREATE TABLE subjects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL,
            name TEXT NOT NULL,
            department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
            semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
            credits INTEGER NOT NULL DEFAULT 4,
            subject_master_id INTEGER REFERENCES subject_masters(id) ON DELETE SET NULL,
            regulation TEXT NOT NULL DEFAULT 'R2022',
            academic_session TEXT NOT NULL DEFAULT '2026-27',
            subject_category TEXT NOT NULL DEFAULT 'Core',
            subject_type TEXT NOT NULL DEFAULT 'Theory',
            effective_batch TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Active',
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(code, department_id, semester_id, regulation, academic_session)
          );
          INSERT INTO subjects (
            id, code, name, department_id, semester_id, credits, subject_master_id,
            regulation, academic_session, subject_category, subject_type, effective_batch, status, created_at
          )
          SELECT
            id, code, name, department_id, semester_id, credits, subject_master_id,
            COALESCE(NULLIF(regulation, ''), 'R2022'),
            COALESCE(NULLIF(academic_session, ''), '2026-27'),
            COALESCE(NULLIF(subject_category, ''), 'Core'),
            COALESCE(NULLIF(subject_type, ''), 'Theory'),
            COALESCE(effective_batch, ''),
            COALESCE(NULLIF(status, ''), 'Active'),
            created_at
          FROM subjects_old;
          DROP TABLE subjects_old;
        `);
      }

      if (needsEnrollRebuild) {
        targetDb.exec(`
          ALTER TABLE student_enrollments RENAME TO student_enrollments_old;
          CREATE TABLE student_enrollments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
            semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
            academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
            department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
            offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE SET NULL,
            academic_session TEXT NOT NULL DEFAULT '2026-27',
            enrollment_type TEXT NOT NULL DEFAULT 'Regular' CHECK(enrollment_type IN ('Regular', 'Elective', 'Backlog', 'Repeat')),
            attempt_number INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'completed', 'dropped', 'backlog')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(student_id, subject_id, semester_id, attempt_number)
          );
          INSERT INTO student_enrollments (
            id, student_id, subject_id, semester_id, academic_year_id, status, created_at, updated_at
          )
          SELECT id, student_id, subject_id, semester_id, academic_year_id, status, created_at, updated_at
          FROM student_enrollments_old;
          DROP TABLE student_enrollments_old;
        `);
      }

      if (needsFacSubjRebuild) {
        targetDb.exec(`
          ALTER TABLE faculty_subjects RENAME TO faculty_subjects_old;
          CREATE TABLE faculty_subjects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            faculty_id INTEGER NOT NULL REFERENCES faculty(id) ON DELETE CASCADE,
            subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            academic_year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
            academic_session TEXT NOT NULL DEFAULT '2026-27',
            semester_id INTEGER REFERENCES semesters(id) ON DELETE CASCADE,
            offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
            section TEXT NOT NULL DEFAULT 'ALL',
            topic_ids_json TEXT NOT NULL DEFAULT '[]',
            status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive', 'Archived')),
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(faculty_id, subject_id, semester_id, section)
          );
          INSERT INTO faculty_subjects (
            id, faculty_id, subject_id, department_id, semester_id, academic_year_id, academic_session, section, status
          )
          SELECT
            fs.id,
            fs.faculty_id,
            fs.subject_id,
            sub.department_id,
            sub.semester_id,
            sem.academic_year_id,
            COALESCE(NULLIF(sub.academic_session, ''), '2026-27'),
            'ALL',
            'Active'
          FROM faculty_subjects_old fs
          LEFT JOIN subjects sub ON sub.id = fs.subject_id
          LEFT JOIN semesters sem ON sem.id = sub.semester_id;
          DROP TABLE faculty_subjects_old;
        `);
      }

      if (needsAcadRecRebuild) {
        targetDb.exec(`
          ALTER TABLE academic_records RENAME TO academic_records_old;
          CREATE TABLE academic_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
            semester_id INTEGER NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
            academic_year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
            academic_session TEXT NOT NULL DEFAULT '2026-27',
            attempt_number INTEGER NOT NULL DEFAULT 1,
            record_status TEXT NOT NULL DEFAULT 'Active' CHECK(record_status IN ('Active', 'Completed', 'Backlog', 'Archived')),
            ia1_avg REAL NOT NULL DEFAULT 0,
            ia2_avg REAL NOT NULL DEFAULT 0,
            quiz_avg REAL NOT NULL DEFAULT 0,
            assignment_avg REAL NOT NULL DEFAULT 0,
            topic_test_avg REAL NOT NULL DEFAULT 0,
            overall_average REAL NOT NULL DEFAULT 0,
            performance_category TEXT NOT NULL DEFAULT 'Good',
            risk_level TEXT NOT NULL DEFAULT 'Low',
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(student_id, subject_id, semester_id, attempt_number)
          );
          INSERT INTO academic_records (
            id, student_id, subject_id, semester_id, academic_year_id,
            ia1_avg, ia2_avg, quiz_avg, assignment_avg, topic_test_avg,
            overall_average, performance_category, risk_level, updated_at
          )
          SELECT
            id, student_id, subject_id, semester_id, academic_year_id,
            ia1_avg, ia2_avg, quiz_avg, assignment_avg, topic_test_avg,
            overall_average, performance_category, risk_level, updated_at
          FROM academic_records_old;
          DROP TABLE academic_records_old;
        `);
      }

      if (needsMlPredRebuild) {
        targetDb.exec(`
          ALTER TABLE ml_predictions RENAME TO ml_predictions_old;
          CREATE TABLE ml_predictions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
            semester_id INTEGER REFERENCES semesters(id) ON DELETE CASCADE,
            department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
            offering_id INTEGER REFERENCES curriculum_offerings(id) ON DELETE CASCADE,
            attempt_number INTEGER NOT NULL DEFAULT 1,
            ia1 REAL NOT NULL DEFAULT 0,
            ia2 REAL NOT NULL DEFAULT 0,
            quiz REAL NOT NULL DEFAULT 0,
            assignment REAL NOT NULL DEFAULT 0,
            topic_test REAL NOT NULL DEFAULT 0,
            predicted_category TEXT NOT NULL,
            confidence REAL NOT NULL DEFAULT 0,
            probabilities_json TEXT NOT NULL DEFAULT '{}',
            feature_contributions_json TEXT NOT NULL DEFAULT '[]',
            model_source TEXT NOT NULL DEFAULT '',
            predicted_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(student_id, subject_id, semester_id, attempt_number)
          );
          INSERT INTO ml_predictions (
            id, student_id, subject_id, semester_id, department_id, attempt_number,
            ia1, ia2, quiz, assignment, topic_test,
            predicted_category, confidence, probabilities_json, feature_contributions_json, model_source, predicted_at
          )
          SELECT
            mp.id,
            mp.student_id,
            mp.subject_id,
            COALESCE(
              (SELECT ar.semester_id FROM academic_records ar WHERE ar.student_id = mp.student_id AND ar.subject_id = mp.subject_id LIMIT 1),
              (SELECT sub.semester_id FROM subjects sub WHERE sub.id = mp.subject_id),
              (SELECT st.semester_id FROM students st WHERE st.id = mp.student_id)
            ),
            COALESCE(
              (SELECT sub.department_id FROM subjects sub WHERE sub.id = mp.subject_id),
              (SELECT st.department_id FROM students st WHERE st.id = mp.student_id)
            ),
            1,
            mp.ia1, mp.ia2, mp.quiz, mp.assignment, mp.topic_test,
            mp.predicted_category, mp.confidence, mp.probabilities_json, mp.feature_contributions_json, mp.model_source, mp.predicted_at
          FROM ml_predictions_old mp;
          DROP TABLE ml_predictions_old;
        `);
      }
      });
      tx();
    } finally {
      targetDb.pragma('legacy_alter_table = OFF');
      if (fkBefore) targetDb.pragma('foreign_keys = ON');
    }
  }

  repairBrokenOldTableReferences(targetDb);
}

function repairBrokenOldTableReferences(targetDb: Database.Database): void {
  const brokenTables = targetDb
    .prepare(
      `SELECT name, sql FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND (
           sql LIKE '%subjects_old%' OR
           sql LIKE '%student_enrollments_old%' OR
           sql LIKE '%faculty_subjects_old%' OR
           sql LIKE '%academic_records_old%' OR
           sql LIKE '%ml_predictions_old%' OR
           sql LIKE '%email_delivery_logs_old%'
         )`
    )
    .all() as Array<{ name: string; sql: string }>;

  if (brokenTables.length === 0) return;

  const fkBefore = (targetDb.pragma('foreign_keys', { simple: true }) as number) || 0;
  targetDb.pragma('foreign_keys = OFF');
  targetDb.pragma('legacy_alter_table = ON');
  try {
    const tx = targetDb.transaction(() => {
      for (const tbl of brokenTables) {
        const fixedSql = tbl.sql
          .replace(/"subjects_old"|\bsubjects_old\b/g, 'subjects')
          .replace(/"student_enrollments_old"|\bstudent_enrollments_old\b/g, 'student_enrollments')
          .replace(/"faculty_subjects_old"|\bfaculty_subjects_old\b/g, 'faculty_subjects')
          .replace(/"academic_records_old"|\bacademic_records_old\b/g, 'academic_records')
          .replace(/"ml_predictions_old"|\bml_predictions_old\b/g, 'ml_predictions')
          .replace(/"email_delivery_logs_old"|\bemail_delivery_logs_old\b/g, 'email_delivery_logs');

        if (fixedSql === tbl.sql) continue;

        const cols = (targetDb.prepare(`PRAGMA table_info("${tbl.name}")`).all() as Array<{ name: string }>)
          .map((c) => `"${c.name}"`)
          .join(', ');
        const indexes = targetDb
          .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL")
          .all(tbl.name) as Array<{ sql: string }>;

        const tempName = `${tbl.name}__repair_tmp`;
        const createTempSql = fixedSql.replace(
          new RegExp(`^CREATE\\s+TABLE\\s+(?:"${tbl.name}"|\\b${tbl.name}\\b)`, 'i'),
          `CREATE TABLE "${tempName}"`
        );

        targetDb.exec(`
          DROP TABLE IF EXISTS "${tempName}";
          ${createTempSql};
          INSERT INTO "${tempName}" (${cols}) SELECT ${cols} FROM "${tbl.name}";
          DROP TABLE "${tbl.name}";
          ALTER TABLE "${tempName}" RENAME TO "${tbl.name}";
        `);

        for (const idx of indexes) {
          targetDb.exec(idx.sql);
        }
      }
    });
    tx();
  } finally {
    targetDb.pragma('legacy_alter_table = OFF');
    if (fkBefore) targetDb.pragma('foreign_keys = ON');
  }
}

const ENGINEERING_YEARS = [
  { yearNumber: 1, label: 'First Year' },
  { yearNumber: 2, label: 'Second Year' },
  { yearNumber: 3, label: 'Third Year' },
  { yearNumber: 4, label: 'Fourth Year' },
] as const;

export function ensureEngineeringAcademicStructure(targetDb: Database.Database = activeDb): void {
  const existingYears = targetDb
    .prepare('SELECT id, label, year_number, is_current FROM academic_years')
    .all() as Array<{ id: number; label: string; year_number: number; is_current: number }>;
  const existingSems = targetDb
    .prepare('SELECT id, number, academic_year_id FROM semesters')
    .all() as Array<{ id: number; number: number; academic_year_id: number | null }>;

  const hasAllFourYears =
    existingYears.length === 4 &&
    ENGINEERING_YEARS.every((ey) =>
      existingYears.some((y) => y.label === ey.label && Number(y.year_number) === ey.yearNumber)
    );
  const yearIdCheck = new Map(existingYears.map((y) => [Number(y.year_number), y.id]));
  const hasAllEightSems =
    existingSems.length === 8 &&
    [1, 2, 3, 4, 5, 6, 7, 8].every((n) => {
      const s = existingSems.find((row) => row.number === n);
      return Boolean(s && s.academic_year_id === yearIdCheck.get(Math.ceil(n / 2)));
    });

  if (hasAllFourYears && hasAllEightSems) return;

  const tx = targetDb.transaction(() => {
    const hasCurrentCanonical = existingYears.some(
      (y) => y.is_current === 1 && ENGINEERING_YEARS.some((ey) => ey.label === y.label)
    );

    const yearIdByNumber = new Map<number, number>();
    for (const ey of ENGINEERING_YEARS) {
      const existing = targetDb
        .prepare('SELECT id FROM academic_years WHERE label = ?')
        .get(ey.label) as { id: number } | undefined;
      if (existing) {
        targetDb.prepare('UPDATE academic_years SET year_number = ? WHERE id = ?').run(ey.yearNumber, existing.id);
        yearIdByNumber.set(ey.yearNumber, existing.id);
      } else {
        const isCurr = !hasCurrentCanonical && ey.yearNumber === 3 ? 1 : 0;
        const inserted = targetDb
          .prepare('INSERT INTO academic_years (label, year_number, is_current) VALUES (?, ?, ?)')
          .run(ey.label, ey.yearNumber, isCurr);
        yearIdByNumber.set(ey.yearNumber, Number(inserted.lastInsertRowid));
      }
    }

    // Ensure exactly 8 semesters mapped to Years 1..4 (Sem 1-2 -> Y1, 3-4 -> Y2, 5-6 -> Y3, 7-8 -> Y4)
    for (let s = 1; s <= 8; s++) {
      const yearId = yearIdByNumber.get(Math.ceil(s / 2))!;
      const existingSem = targetDb.prepare('SELECT id FROM semesters WHERE number = ?').get(s) as { id: number } | undefined;
      if (existingSem) {
        targetDb
          .prepare('UPDATE semesters SET name = ?, academic_year_id = ? WHERE id = ?')
          .run(`Semester ${s}`, yearId, existingSem.id);
      } else {
        targetDb
          .prepare('INSERT INTO semesters (number, name, academic_year_id) VALUES (?, ?, ?)')
          .run(s, `Semester ${s}`, yearId);
      }
    }

    const fallbackYearId = yearIdByNumber.get(3)!;

    // Re-point existing rows from legacy session years ('2024-25', '2025-26', '2026-27') to semester-derived canonical year
    targetDb.prepare(`
      UPDATE students
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = students.semester_id),
        ?
      )
    `).run(fallbackYearId);

    targetDb.prepare(`
      UPDATE student_enrollments
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = student_enrollments.semester_id),
        ?
      )
    `).run(fallbackYearId);

    targetDb.prepare(`
      UPDATE assessment_records
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = assessment_records.semester_id),
        ?
      )
    `).run(fallbackYearId);

    targetDb.prepare(`
      UPDATE academic_records
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = academic_records.semester_id),
        ?
      )
    `).run(fallbackYearId);

    targetDb.prepare(`
      UPDATE account_requests
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = account_requests.semester_id),
        ?
      )
      WHERE semester_id IS NOT NULL
    `).run(fallbackYearId);

    targetDb.prepare(`
      UPDATE marks_submission_requests
      SET academic_year_id = COALESCE(
        (SELECT sem.academic_year_id FROM semesters sem WHERE sem.id = marks_submission_requests.semester_id),
        ?
      )
    `).run(fallbackYearId);

    // Cleanly remove any non-canonical legacy academic years (so exactly 4 Engineering Academic Years remain)
    targetDb.prepare(
      "DELETE FROM academic_years WHERE label NOT IN ('First Year', 'Second Year', 'Third Year', 'Fourth Year')"
    ).run();
  });

  tx();
}

export function deriveBatchFromSemesterNumber(semNumber: number): string {
  const yearOffset = Math.max(0, Math.ceil(semNumber / 2) - 1);
  const startYear = 2026 - yearOffset;
  return `${startYear}-${startYear + 4}`;
}

export function ensurePhase6Structure(targetDb: Database.Database = activeDb): void {
  const tx = targetDb.transaction(() => {
    // 1. Default Regulations & Academic Sessions
    targetDb.prepare(`
      INSERT OR IGNORE INTO academic_regulations (code, name, effective_from_batch, total_semesters, is_default, status)
      VALUES
        ('R2022', '2022 Outcome-Based Engineering Regulation', '2022-2026', 8, 1, 'Active'),
        ('R2024', '2024 NEP Autonomous Engineering Regulation', '2024-2028', 8, 0, 'Active')
    `).run();

    targetDb.prepare(`
      INSERT OR IGNORE INTO academic_sessions (code, name, start_date, end_date, is_current, status)
      VALUES
        ('2025-26', 'Academic Session 2025–2026', '2025-08-01', '2026-05-31', 0, 'Completed'),
        ('2026-27', 'Academic Session 2026–2027', '2026-08-01', '2027-05-31', 1, 'Active')
    `).run();

    // 2. Ensure all 8 semesters carry active status, academic_session, and realistic dates if empty
    const sems = targetDb.prepare('SELECT id, number, start_date, end_date, status, academic_session FROM semesters').all() as Array<{
      id: number; number: number; start_date: string; end_date: string; status: string; academic_session: string;
    }>;
    const updSem = targetDb.prepare(`
      UPDATE semesters
      SET start_date = ?, end_date = ?, status = ?, academic_session = ?
      WHERE id = ?
    `);
    for (const sem of sems) {
      const isOdd = sem.number % 2 === 1;
      const defaultStart = isOdd ? '2026-08-01' : '2027-01-10';
      const defaultEnd = isOdd ? '2026-12-20' : '2027-05-25';
      updSem.run(
        sem.start_date || defaultStart,
        sem.end_date || defaultEnd,
        sem.status || 'Active',
        sem.academic_session || '2026-27',
        sem.id
      );
    }

    // 3. Backfill students admission_batch / regulation / academic_session / enrollment_status
    const studentsToPatch = targetDb.prepare(`
      SELECT st.id, st.admission_batch, st.regulation, st.academic_session, st.enrollment_status, sem.number as sem_num
      FROM students st
      LEFT JOIN semesters sem ON sem.id = st.semester_id
    `).all() as Array<{
      id: number; admission_batch: string; regulation: string; academic_session: string; enrollment_status: string; sem_num: number | null;
    }>;
    const updStu = targetDb.prepare(`
      UPDATE students
      SET admission_batch = ?, regulation = ?, academic_session = ?, enrollment_status = ?
      WHERE id = ?
    `);
    for (const st of studentsToPatch) {
      const batch = st.admission_batch || deriveBatchFromSemesterNumber(st.sem_num || 5);
      const reg = st.regulation || (Number(batch.slice(0, 4)) >= 2024 ? 'R2024' : 'R2022');
      updStu.run(batch, reg, st.academic_session || '2026-27', st.enrollment_status || 'Active', st.id);
    }

    // 4. Populate subject_masters and curriculum_offerings from every subjects row
    const allSubjects = targetDb.prepare(`
      SELECT s.*, sem.academic_year_id as sem_year_id, sem.number as sem_num
      FROM subjects s
      LEFT JOIN semesters sem ON sem.id = s.semester_id
      ORDER BY s.id ASC
    `).all() as Array<{
      id: number;
      code: string;
      name: string;
      department_id: number;
      semester_id: number;
      credits: number;
      subject_master_id: number | null;
      regulation: string;
      academic_session: string;
      subject_category: string;
      subject_type: string;
      effective_batch: string;
      status: string;
      sem_year_id: number | null;
      sem_num: number | null;
    }>;

    const insertMaster = targetDb.prepare(`
      INSERT OR IGNORE INTO subject_masters (code, name, credits, subject_type, description)
      VALUES (?, ?, ?, ?, ?)
    `);
    const getMasterByCode = targetDb.prepare('SELECT id FROM subject_masters WHERE code = ?');
    const updSubMaster = targetDb.prepare(`
      UPDATE subjects
      SET subject_master_id = ?, regulation = ?, academic_session = ?, subject_category = ?, subject_type = ?, effective_batch = ?, status = ?
      WHERE id = ?
    `);
    const insertOffering = targetDb.prepare(`
      INSERT OR IGNORE INTO curriculum_offerings (
        subject_master_id, subject_id, department_id, regulation, academic_year_id, academic_session,
        semester_id, subject_category, credits, effective_batch, status, is_elective
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const sub of allSubjects) {
      const sType = ['Theory', 'Practical', 'Lab', 'Project', 'Elective'].includes(sub.subject_type)
        ? sub.subject_type
        : 'Theory';
      insertMaster.run(sub.code, sub.name, sub.credits || 4, sType, `${sub.name} curriculum catalog entry`);
      const master = getMasterByCode.get(sub.code) as { id: number } | undefined;
      if (!master) continue;

      const reg = sub.regulation || 'R2022';
      const sess = sub.academic_session || '2026-27';
      const cat = ['Core', 'Professional Elective', 'Open Elective', 'Lab', 'Project'].includes(sub.subject_category)
        ? sub.subject_category
        : 'Core';
      const effBatch = sub.effective_batch || deriveBatchFromSemesterNumber(sub.sem_num || 5);
      const status = ['Active', 'Draft', 'Archived'].includes(sub.status) ? sub.status : 'Active';

      updSubMaster.run(master.id, reg, sess, cat, sType, effBatch, status, sub.id);

      const existingOff = targetDb
        .prepare('SELECT id FROM curriculum_offerings WHERE subject_id = ?')
        .get(sub.id) as { id: number } | undefined;

      if (!existingOff) {
        insertOffering.run(
          master.id,
          sub.id,
          sub.department_id,
          reg,
          sub.sem_year_id,
          sess,
          sub.semester_id,
          cat,
          sub.credits || 4,
          effBatch,
          status,
          cat.includes('Elective') ? 1 : 0
        );
      }
    }

    // 5. Propagate offering_id, department_id, semester_id, academic_session across normalized tables
    targetDb.exec(`
      UPDATE topics
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = topics.subject_id)),
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = topics.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = topics.subject_id))
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE course_outcomes
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = course_outcomes.subject_id)),
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = course_outcomes.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = course_outcomes.subject_id))
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE co_mappings
      SET
        department_id = COALESCE(department_id, (SELECT co.department_id FROM course_outcomes co WHERE co.id = co_mappings.co_id)),
        semester_id = COALESCE(semester_id, (SELECT co.semester_id FROM course_outcomes co WHERE co.id = co_mappings.co_id)),
        offering_id = COALESCE(offering_id, (SELECT co.offering_id FROM course_outcomes co WHERE co.id = co_mappings.co_id))
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE co_questions
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = co_questions.subject_id)),
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = co_questions.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = co_questions.subject_id))
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE learning_resources
      SET
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = learning_resources.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = learning_resources.subject_id))
      WHERE semester_id IS NULL OR offering_id IS NULL;

      UPDATE faculty_subjects
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = faculty_subjects.subject_id)),
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = faculty_subjects.subject_id)),
        academic_year_id = COALESCE(academic_year_id, (SELECT sem.academic_year_id FROM subjects s JOIN semesters sem ON sem.id = s.semester_id WHERE s.id = faculty_subjects.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = faculty_subjects.subject_id)),
        academic_session = COALESCE(NULLIF(academic_session, ''), (SELECT s.academic_session FROM subjects s WHERE s.id = faculty_subjects.subject_id), '2026-27')
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE student_enrollments
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = student_enrollments.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = student_enrollments.subject_id)),
        academic_session = COALESCE(NULLIF(academic_session, ''), (SELECT s.academic_session FROM subjects s WHERE s.id = student_enrollments.subject_id), '2026-27')
      WHERE department_id IS NULL OR offering_id IS NULL;

      UPDATE assessment_records
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = assessment_records.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = assessment_records.subject_id)),
        academic_session = COALESCE(NULLIF(academic_session, ''), (SELECT s.academic_session FROM subjects s WHERE s.id = assessment_records.subject_id), '2026-27'),
        marks_obtained = CASE
          WHEN marks_obtained = 0 AND (ia1 + ia2 + quiz + assignment + topic_test) > 0
            THEN ROUND(ia1 + ia2 + quiz + assignment + topic_test, 1)
          ELSE marks_obtained
        END
      WHERE department_id IS NULL OR offering_id IS NULL OR marks_obtained = 0;

      UPDATE academic_records
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = academic_records.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = academic_records.subject_id)),
        academic_session = COALESCE(NULLIF(academic_session, ''), (SELECT s.academic_session FROM subjects s WHERE s.id = academic_records.subject_id), '2026-27')
      WHERE department_id IS NULL OR offering_id IS NULL;

      UPDATE ml_predictions
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = ml_predictions.subject_id)),
        semester_id = COALESCE(semester_id, (SELECT s.semester_id FROM subjects s WHERE s.id = ml_predictions.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = ml_predictions.subject_id))
      WHERE department_id IS NULL OR semester_id IS NULL OR offering_id IS NULL;

      UPDATE marks_submission_requests
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = marks_submission_requests.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = marks_submission_requests.subject_id))
      WHERE department_id IS NULL OR offering_id IS NULL;

      UPDATE marks_correction_requests
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = marks_correction_requests.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = marks_correction_requests.subject_id))
      WHERE department_id IS NULL OR offering_id IS NULL;

      UPDATE marks_audit_logs
      SET
        department_id = COALESCE(department_id, (SELECT s.department_id FROM subjects s WHERE s.id = marks_audit_logs.subject_id)),
        offering_id = COALESCE(offering_id, (SELECT co.id FROM curriculum_offerings co WHERE co.subject_id = marks_audit_logs.subject_id))
      WHERE department_id IS NULL OR offering_id IS NULL;
    `);

    // 6. Mark prior-semester active enrollments & academic_records as Completed where student has advanced to a higher semester
    targetDb.exec(`
      UPDATE student_enrollments
      SET status = 'completed', updated_at = datetime('now')
      WHERE status = 'active'
        AND enrollment_type != 'Backlog'
        AND EXISTS (
          SELECT 1
          FROM students st
          JOIN semesters curr_sem ON curr_sem.id = st.semester_id
          JOIN semesters enr_sem ON enr_sem.id = student_enrollments.semester_id
          WHERE st.id = student_enrollments.student_id
            AND enr_sem.number < curr_sem.number
        );

      UPDATE academic_records
      SET record_status = 'Completed'
      WHERE record_status = 'Active'
        AND EXISTS (
          SELECT 1
          FROM students st
          JOIN semesters curr_sem ON curr_sem.id = st.semester_id
          JOIN semesters ar_sem ON ar_sem.id = academic_records.semester_id
          WHERE st.id = academic_records.student_id
            AND ar_sem.number < curr_sem.number
        );
    `);

    // 7. Backfill student_semester_history for current & prior completed semesters
    const stuRows = targetDb.prepare(`
      SELECT id, department_id, semester_id, academic_year_id, academic_session, regulation, section
      FROM students
    `).all() as Array<{
      id: number; department_id: number; semester_id: number; academic_year_id: number;
      academic_session: string; regulation: string; section: string;
    }>;

    const upsertHist = targetDb.prepare(`
      INSERT OR IGNORE INTO student_semester_history (
        student_id, department_id, semester_id, academic_year_id, academic_session,
        regulation, section, status, overall_average
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const st of stuRows) {
      const currAvgRow = targetDb.prepare(`
        SELECT ROUND(AVG(overall_average), 1) as avg_val
        FROM academic_records
        WHERE student_id = ? AND semester_id = ?
      `).get(st.id, st.semester_id) as { avg_val: number | null } | undefined;

      upsertHist.run(
        st.id,
        st.department_id,
        st.semester_id,
        st.academic_year_id,
        st.academic_session || '2026-27',
        st.regulation || 'R2022',
        st.section || 'A',
        'Active',
        currAvgRow?.avg_val ?? null
      );

      const pastSems = targetDb.prepare(`
        SELECT ar.semester_id, sem.academic_year_id, COALESCE(NULLIF(ar.academic_session, ''), '2025-26') as sess,
               ROUND(AVG(ar.overall_average), 1) as avg_val
        FROM academic_records ar
        JOIN semesters sem ON sem.id = ar.semester_id
        WHERE ar.student_id = ? AND ar.semester_id != ?
        GROUP BY ar.semester_id
      `).all(st.id, st.semester_id) as Array<{
        semester_id: number; academic_year_id: number | null; sess: string; avg_val: number | null;
      }>;

      for (const ps of pastSems) {
        upsertHist.run(
          st.id,
          st.department_id,
          ps.semester_id,
          ps.academic_year_id,
          ps.sess,
          st.regulation || 'R2022',
          st.section || 'A',
          'Completed',
          ps.avg_val ?? null
        );
      }
    }

    // 8. Non-destructive integrity verification -> log anomalies to migration_review_flags
    const logFlag = (tableName: string, recordId: number | null, issueType: string, details: string) => {
      const exists = targetDb.prepare(`
        SELECT id FROM migration_review_flags
        WHERE table_name = ? AND COALESCE(record_id, -1) = COALESCE(?, -1) AND issue_type = ? AND resolved = 0
        LIMIT 1
      `).get(tableName, recordId, issueType) as { id: number } | undefined;
      if (!exists) {
        targetDb.prepare(`
          INSERT INTO migration_review_flags (table_name, record_id, issue_type, details)
          VALUES (?, ?, ?, ?)
        `).run(tableName, recordId, issueType, details);
      }
    };

    const fkIssues = targetDb.pragma('foreign_key_check') as Array<{
      table: string; rowid: number; parent: string; fkid: number;
    }>;
    for (const fk of fkIssues) {
      logFlag(fk.table, fk.rowid, 'foreign_key_mismatch', `Foreign key reference to ${fk.parent} (fkid ${fk.fkid}) requires manual review.`);
    }

    const unmappedSubjects = targetDb.prepare(`
      SELECT id, code, name FROM subjects WHERE subject_master_id IS NULL
    `).all() as Array<{ id: number; code: string; name: string }>;
    for (const us of unmappedSubjects) {
      logFlag('subjects', us.id, 'unmapped_subject_master', `Subject ${us.code} (${us.name}) is missing a subject_master_id link.`);
    }
  });

  tx();
}

export function syncStudentEnrollments(studentId: number, targetDb: Database.Database = activeDb): void {
  const student = targetDb
    .prepare('SELECT id, department_id, semester_id, academic_year_id, academic_session, regulation, section FROM students WHERE id = ?')
    .get(studentId) as {
      id: number; department_id: number; semester_id: number; academic_year_id: number;
      academic_session?: string; regulation?: string; section?: string;
    } | undefined;
  if (!student) return;

  // Mark prior active regular enrollments for other department/semester combinations as dropped while preserving historical/completed/backlog records
  targetDb.prepare(`
    UPDATE student_enrollments
    SET status = 'dropped', updated_at = datetime('now')
    WHERE student_id = ?
      AND status = 'active'
      AND enrollment_type != 'Backlog'
      AND subject_id NOT IN (
        SELECT id FROM subjects WHERE department_id = ? AND semester_id = ?
      )
  `).run(student.id, student.department_id, student.semester_id);

  // Enroll student into active subjects for their current department & semester
  const matchingSubjects = targetDb.prepare(`
    SELECT s.id, co.id as offering_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           CASE WHEN COALESCE(co.is_elective, 0) = 1 THEN 'Elective' ELSE 'Regular' END as enrollment_type
    FROM subjects s
    LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
    WHERE s.department_id = ? AND s.semester_id = ? AND COALESCE(s.status, 'Active') != 'Archived'
  `).all(student.department_id, student.semester_id) as Array<{
    id: number; offering_id: number | null; academic_session: string; enrollment_type: string;
  }>;

  const upsert = targetDb.prepare(`
    INSERT INTO student_enrollments (
      student_id, subject_id, semester_id, academic_year_id, department_id, offering_id,
      academic_session, enrollment_type, attempt_number, status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'active')
    ON CONFLICT(student_id, subject_id, semester_id, attempt_number) DO UPDATE SET
      academic_year_id = excluded.academic_year_id,
      department_id = excluded.department_id,
      offering_id = COALESCE(excluded.offering_id, student_enrollments.offering_id),
      academic_session = excluded.academic_session,
      status = CASE WHEN student_enrollments.status = 'backlog' THEN 'backlog' ELSE 'active' END,
      updated_at = datetime('now')
  `);

  for (const sub of matchingSubjects) {
    upsert.run(
      student.id,
      sub.id,
      student.semester_id,
      student.academic_year_id,
      student.department_id,
      sub.offering_id,
      sub.academic_session,
      sub.enrollment_type
    );
  }

  targetDb.prepare(`
    INSERT OR IGNORE INTO student_semester_history (
      student_id, department_id, semester_id, academic_year_id, academic_session, regulation, section, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active')
  `).run(
    student.id,
    student.department_id,
    student.semester_id,
    student.academic_year_id,
    student.academic_session || '2026-27',
    student.regulation || 'R2022',
    student.section || 'A'
  );
}

export function backfillEnrollmentsIfEmpty(targetDb: Database.Database = activeDb): void {
  const count = (targetDb.prepare('SELECT COUNT(*) as c FROM student_enrollments').get() as { c: number }).c;
  if (count > 0) return;

  const students = targetDb.prepare('SELECT id FROM students').all() as Array<{ id: number }>;
  for (const s of students) {
    syncStudentEnrollments(s.id, targetDb);
  }

  // Also preserve enrollments for historical academic records (e.g., demo student multi-semester courses)
  const historical = targetDb.prepare(`
    SELECT DISTINCT ar.student_id, ar.subject_id, ar.semester_id, ar.academic_year_id,
           s.department_id, co.id as offering_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session
    FROM academic_records ar
    JOIN subjects s ON s.id = ar.subject_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
  `).all() as Array<{
    student_id: number; subject_id: number; semester_id: number; academic_year_id: number;
    department_id: number; offering_id: number | null; academic_session: string;
  }>;

  const upsert = targetDb.prepare(`
    INSERT OR IGNORE INTO student_enrollments (
      student_id, subject_id, semester_id, academic_year_id, department_id, offering_id,
      academic_session, enrollment_type, attempt_number, status
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, 'Regular', 1, 'completed')
  `);
  for (const h of historical) {
    upsert.run(h.student_id, h.subject_id, h.semester_id, h.academic_year_id, h.department_id, h.offering_id, h.academic_session);
  }
}

export interface RecalculationResult {
  ok: boolean;
  deleted?: boolean;
  mlUpdated: boolean;
  mlWarning?: string;
  overallAverage: number;
  performanceCategory: string;
  riskLevel: 'Low Risk' | 'Medium Risk' | 'High Risk';
}

function syncSemesterHistoryAverage(studentId: number, semesterId: number): void {
  const avgRow = db
    .prepare(`
      SELECT ROUND(AVG(overall_average), 1) as avg_val, COUNT(*) as cnt
      FROM academic_records
      WHERE student_id = ? AND semester_id = ?
    `)
    .get(studentId, semesterId) as { avg_val: number | null; cnt: number } | undefined;

  const overallAverage = avgRow && avgRow.cnt > 0 && avgRow.avg_val !== null ? Number(avgRow.avg_val) : null;
  const sgpa = overallAverage !== null ? Number(((overallAverage / 100) * 10).toFixed(2)) : null;

  db.prepare(`
    UPDATE student_semester_history
    SET overall_average = ?,
        sgpa = ?,
        updated_at = datetime('now')
    WHERE student_id = ? AND semester_id = ?
  `).run(overallAverage, sgpa, studentId, semesterId);
}

export function recalculateAcademicRecord(
  studentId: number,
  subjectId: number,
  semesterId: number,
  academicYearId: number,
  attemptNumber = 1
): RecalculationResult {
  const rows = db.prepare(`
    SELECT ia1, ia2, quiz, assignment, topic_test, average_score, topic_id
    FROM assessment_records
    WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ? AND term_phase = 'Current'
  `).all(studentId, subjectId, semesterId, attemptNumber) as Array<{
    ia1: number; ia2: number; quiz: number; assignment: number; topic_test: number; average_score: number; topic_id: number;
  }>;

  if (rows.length === 0) {
    db.prepare(`
      DELETE FROM academic_records
      WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?
    `).run(studentId, subjectId, semesterId, attemptNumber);

    db.prepare(`
      DELETE FROM ml_predictions
      WHERE student_id = ? AND subject_id = ? AND COALESCE(semester_id, ?) = ? AND COALESCE(attempt_number, 1) = ?
    `).run(studentId, subjectId, semesterId, semesterId, attemptNumber);

    const remainingSubjectAssessments = (
      db
        .prepare("SELECT COUNT(*) as c FROM assessment_records WHERE student_id = ? AND subject_id = ? AND term_phase = 'Current'")
        .get(studentId, subjectId) as { c: number }
    ).c;

    if (remainingSubjectAssessments === 0) {
      db.prepare('DELETE FROM recommendations WHERE student_id = ? AND subject_id = ?').run(studentId, subjectId);
      db.prepare('DELETE FROM faculty_interventions WHERE student_id = ? AND subject_id = ?').run(studentId, subjectId);
    }

    syncSemesterHistoryAverage(studentId, semesterId);

    return {
      ok: true,
      deleted: true,
      mlUpdated: true,
      overallAverage: 0,
      performanceCategory: 'No Records',
      riskLevel: 'Low Risk',
    };
  }

  const cfg = getAnalyticsConfig();
  const weightSum = cfg.ia1_weight + cfg.ia2_weight + cfg.quiz_weight + cfg.assignment_weight + cfg.topic_test_weight || 1;
  const count = rows.length;
  const rawIa1 = Number((rows.reduce((s, r) => s + r.ia1, 0) / count).toFixed(1));
  const rawIa2 = Number((rows.reduce((s, r) => s + r.ia2, 0) / count).toFixed(1));
  const rawQuiz = Number((rows.reduce((s, r) => s + r.quiz, 0) / count).toFixed(1));
  const rawAssignment = Number((rows.reduce((s, r) => s + r.assignment, 0) / count).toFixed(1));
  const rawTopicTest = Number((rows.reduce((s, r) => s + r.topic_test, 0) / count).toFixed(1));

  // Normalize marks to 0-100 using configured institution scales
  const norm = (val: number, max: number) => (max > 0 ? Number(((val / max) * 100).toFixed(1)) : val);
  const ia1Avg = norm(rawIa1, cfg.ia1_max);
  const ia2Avg = norm(rawIa2, cfg.ia2_max);
  const quizAvg = norm(rawQuiz, cfg.quiz_max);
  const assignmentAvg = norm(rawAssignment, cfg.assignment_max);
  const topicTestAvg = norm(rawTopicTest, cfg.topic_test_max);

  const weightedAvg = Number(
    (
      (ia1Avg * cfg.ia1_weight +
        ia2Avg * cfg.ia2_weight +
        quizAvg * cfg.quiz_weight +
        assignmentAvg * cfg.assignment_weight +
        topicTestAvg * cfg.topic_test_weight) /
      weightSum
    ).toFixed(1)
  );

  // Use trained ML model for classification if schema is compatible; surface warning if unavailable
  let mlRes: ReturnType<typeof predictLocalML> | null = null;
  let mlWarning: string | undefined;
  if (cfg.assessment_schema_mode !== 'custom') {
    try {
      mlRes = predictLocalML(
        {
          IA1: rawIa1,
          IA2: rawIa2,
          Quiz: rawQuiz,
          Assignment: rawAssignment,
          Topic_Test: rawTopicTest,
        },
        cfg
      );
    } catch (err) {
      mlRes = null;
      mlWarning = err instanceof Error ? err.message : 'ML classification unavailable; threshold tier applied.';
    }
  } else {
    mlWarning = 'Custom assessment schema active — retrain ML model to refresh model-driven predictions.';
  }

  const fallbackPerf = classifyPerformance(weightedAvg);
  const perfCategory = mlRes ? mlRes.predicted_category : fallbackPerf.category;

  // Compute academic risk using configurable threshold, component variance & historical delta
  const prevRow = db.prepare(`
    SELECT AVG(average_score) as prev_avg
    FROM assessment_records
    WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND term_phase = 'Previous'
  `).get(studentId, subjectId, semesterId) as { prev_avg: number | null } | undefined;

  const compVec = [ia1Avg, ia2Avg, quizAvg, assignmentAvg, topicTestAvg];
  const compMean = compVec.reduce((s, v) => s + v, 0) / 5;
  const compStd = Math.sqrt(compVec.reduce((s, v) => s + (v - compMean) ** 2, 0) / 5);
  const delta = prevRow?.prev_avg != null ? weightedAvg - prevRow.prev_avg : 0;

  let riskLevel: 'Low Risk' | 'Medium Risk' | 'High Risk' = 'Low Risk';
  if (weightedAvg < cfg.high_risk_avg || (weightedAvg < cfg.medium_risk_avg && delta < -5)) {
    riskLevel = 'High Risk';
  } else if (weightedAvg < cfg.medium_risk_avg || compStd > cfg.high_variance_std || delta < -6) {
    riskLevel = 'Medium Risk';
  }

  const subMeta = db.prepare(`
    SELECT s.department_id, COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           co.id as offering_id, sem.number as sub_sem_num
    FROM subjects s
    LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
    LEFT JOIN semesters sem ON sem.id = ?
    WHERE s.id = ?
  `).get(semesterId, subjectId) as {
    department_id: number; academic_session: string; offering_id: number | null; sub_sem_num: number | null;
  } | undefined;

  const stuSemMeta = db.prepare(`
    SELECT sem.number as stu_sem_num
    FROM students st
    JOIN semesters sem ON sem.id = st.semester_id
    WHERE st.id = ?
  `).get(studentId) as { stu_sem_num: number } | undefined;

  const enrollMeta = db.prepare(`
    SELECT status, enrollment_type
    FROM student_enrollments
    WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ?
  `).get(studentId, subjectId, semesterId, attemptNumber) as { status: string; enrollment_type: string } | undefined;

  let recordStatus: 'Active' | 'Completed' | 'Backlog' | 'Archived' = 'Active';
  if (enrollMeta?.status === 'backlog' || enrollMeta?.enrollment_type === 'Backlog') {
    recordStatus = 'Backlog';
  } else if (enrollMeta?.status === 'completed' || (subMeta?.sub_sem_num && stuSemMeta?.stu_sem_num && subMeta.sub_sem_num < stuSemMeta.stu_sem_num)) {
    recordStatus = 'Completed';
  }

  db.prepare(`
    INSERT INTO academic_records (
      student_id, subject_id, semester_id, academic_year_id,
      department_id, offering_id, academic_session, attempt_number, record_status,
      ia1_avg, ia2_avg, quiz_avg, assignment_avg, topic_test_avg,
      overall_average, performance_category, risk_level, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(student_id, subject_id, semester_id, attempt_number) DO UPDATE SET
      academic_year_id = excluded.academic_year_id,
      department_id = COALESCE(excluded.department_id, academic_records.department_id),
      offering_id = COALESCE(excluded.offering_id, academic_records.offering_id),
      academic_session = excluded.academic_session,
      record_status = excluded.record_status,
      ia1_avg = excluded.ia1_avg,
      ia2_avg = excluded.ia2_avg,
      quiz_avg = excluded.quiz_avg,
      assignment_avg = excluded.assignment_avg,
      topic_test_avg = excluded.topic_test_avg,
      overall_average = excluded.overall_average,
      performance_category = excluded.performance_category,
      risk_level = excluded.risk_level,
      updated_at = datetime('now')
  `).run(
    studentId, subjectId, semesterId, academicYearId,
    subMeta?.department_id ?? null, subMeta?.offering_id ?? null, subMeta?.academic_session ?? '2026-27',
    attemptNumber, recordStatus,
    ia1Avg, ia2Avg, quizAvg, assignmentAvg, topicTestAvg,
    weightedAvg, perfCategory, riskLevel
  );

  if (mlRes) {
    db.prepare(`
      INSERT INTO ml_predictions (
        student_id, subject_id, semester_id, department_id, offering_id, attempt_number,
        ia1, ia2, quiz, assignment, topic_test,
        predicted_category, confidence, probabilities_json, feature_contributions_json, model_source, predicted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(student_id, subject_id, semester_id, attempt_number) DO UPDATE SET
        department_id = COALESCE(excluded.department_id, ml_predictions.department_id),
        offering_id = COALESCE(excluded.offering_id, ml_predictions.offering_id),
        ia1 = excluded.ia1,
        ia2 = excluded.ia2,
        quiz = excluded.quiz,
        assignment = excluded.assignment,
        topic_test = excluded.topic_test,
        predicted_category = excluded.predicted_category,
        confidence = excluded.confidence,
        probabilities_json = excluded.probabilities_json,
        feature_contributions_json = excluded.feature_contributions_json,
        model_source = excluded.model_source,
        predicted_at = datetime('now')
    `).run(
      studentId, subjectId, semesterId, subMeta?.department_id ?? null, subMeta?.offering_id ?? null, attemptNumber,
      ia1Avg, ia2Avg, quizAvg, assignmentAvg, topicTestAvg,
      mlRes.predicted_category, mlRes.confidence, JSON.stringify(mlRes.probabilities),
      JSON.stringify(mlRes.feature_contributions), mlRes.model_source
    );
  } else {
    db.prepare(`
      DELETE FROM ml_predictions
      WHERE student_id = ? AND subject_id = ? AND COALESCE(semester_id, ?) = ? AND COALESCE(attempt_number, 1) = ?
    `).run(studentId, subjectId, semesterId, semesterId, attemptNumber);
  }

  // Sync faculty intervention record: reopen/update for Medium/High Risk, resolve as Completed when Low Risk
  if (riskLevel === 'High Risk' || riskLevel === 'Medium Risk') {
    const action = riskLevel === 'High Risk'
      ? 'Schedule 1-on-1 mentoring session, assign remedial modules, and arrange a follow-up assessment.'
      : 'Assign additional practice exercises and conduct a topic revision check-in.';
    db.prepare(`
      INSERT INTO faculty_interventions (student_id, subject_id, risk_level, recommended_action, status)
      VALUES (?, ?, ?, ?, 'Pending')
      ON CONFLICT(student_id, subject_id) DO UPDATE SET
        risk_level = excluded.risk_level,
        recommended_action = excluded.recommended_action,
        status = CASE WHEN faculty_interventions.status = 'Completed' THEN 'Pending' ELSE faculty_interventions.status END,
        updated_at = datetime('now')
    `).run(studentId, subjectId, riskLevel, action);
  } else {
    db.prepare(`
      UPDATE faculty_interventions
      SET risk_level = 'Low Risk',
          status = 'Completed',
          updated_at = datetime('now')
      WHERE student_id = ? AND subject_id = ?
    `).run(studentId, subjectId);
  }

  // Sync recommendations for weak topics (< moderate_threshold) and clean up resolved/removed topics
  const topicAverages = db.prepare(`
    SELECT topic_id, AVG(average_score) as avg_score
    FROM assessment_records
    WHERE student_id = ? AND subject_id = ? AND semester_id = ? AND COALESCE(attempt_number, 1) = ? AND term_phase = 'Current'
    GROUP BY topic_id
  `).all(studentId, subjectId, semesterId, attemptNumber) as Array<{ topic_id: number; avg_score: number }>;

  const activeWeakTopicIds: number[] = [];
  for (const t of topicAverages) {
    if (t.avg_score < cfg.moderate_threshold) {
      activeWeakTopicIds.push(t.topic_id);
      const resource = db.prepare(`SELECT id FROM learning_resources WHERE topic_id = ? LIMIT 1`).get(t.topic_id) as { id: number } | undefined;
      const priority = t.avg_score < cfg.high_risk_avg ? 'High' : 'Medium';
      const reason = `Topic average is ${t.avg_score.toFixed(1)}%, below the ${cfg.moderate_threshold}% proficiency threshold.`;
      db.prepare(`
        INSERT INTO recommendations (student_id, subject_id, topic_id, resource_id, reason, priority)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(student_id, topic_id) DO UPDATE SET
          resource_id = COALESCE(excluded.resource_id, recommendations.resource_id),
          reason = excluded.reason,
          priority = excluded.priority
      `).run(studentId, subjectId, t.topic_id, resource?.id ?? null, reason, priority);
    } else {
      db.prepare(`DELETE FROM recommendations WHERE student_id = ? AND topic_id = ?`).run(studentId, t.topic_id);
    }
  }

  // Clean up any stale recommendations for topics in this subject that no longer exist in assessment_records
  if (activeWeakTopicIds.length > 0) {
    const placeholders = activeWeakTopicIds.map(() => '?').join(',');
    db.prepare(`
      DELETE FROM recommendations
      WHERE student_id = ? AND subject_id = ? AND topic_id NOT IN (${placeholders})
    `).run(studentId, subjectId, ...activeWeakTopicIds);
  } else {
    db.prepare(`DELETE FROM recommendations WHERE student_id = ? AND subject_id = ?`).run(studentId, subjectId);
  }

  syncSemesterHistoryAverage(studentId, semesterId);

  return {
    ok: true,
    mlUpdated: Boolean(mlRes),
    ...(mlWarning ? { mlWarning } : {}),
    overallAverage: weightedAvg,
    performanceCategory: perfCategory,
    riskLevel,
  };
}

export function logActivity(userId: number | null, actorName: string, actorRole: string, action: string, details: string): void {
  let validUserId: number | null = userId;
  if (validUserId !== null) {
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(validUserId) as { id: number } | undefined;
    if (!exists) validUserId = null;
  }
  db.prepare(`
    INSERT INTO activity_logs (user_id, actor_name, actor_role, action, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(validUserId, actorName, actorRole, action, details);
}

// Deterministic pseudo-random helper so seeded numbers are rich and reproducible
function seededFloat(seed: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

export function seedDatabaseIfEmpty(): void {
  const userCount = (demoDb.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
  if (userCount > 0) return;

  const prevDb = activeDb;
  activeDb = demoDb;
  try {
  const tx = demoDb.transaction(() => {
    // 1. 4-Year Engineering Academic Years
    const insertYear = db.prepare('INSERT INTO academic_years (label, year_number, is_current) VALUES (?, ?, ?)');
    const yearIds: Record<number, number> = {
      1: Number(insertYear.run('First Year', 1, 0).lastInsertRowid),
      2: Number(insertYear.run('Second Year', 2, 0).lastInsertRowid),
      3: Number(insertYear.run('Third Year', 3, 1).lastInsertRowid),
      4: Number(insertYear.run('Fourth Year', 4, 0).lastInsertRowid),
    };

    // 2. 8 Engineering Semesters (2 per year)
    const insertSem = db.prepare('INSERT INTO semesters (number, name, academic_year_id) VALUES (?, ?, ?)');
    const semIds: Record<number, number> = {};
    const semYearIds: Record<number, number> = {};
    for (let s = 1; s <= 8; s++) {
      const yId = yearIds[Math.ceil(s / 2)];
      semIds[s] = Number(insertSem.run(s, `Semester ${s}`, yId).lastInsertRowid);
      semYearIds[s] = yId;
    }

    // 3. Departments
    const insertDept = db.prepare('INSERT INTO departments (code, name, head_name) VALUES (?, ?, ?)');
    const deptCSE = Number(insertDept.run('CSE', 'Computer Science & Engineering', 'Dr. Ananya Sharma').lastInsertRowid);
    const deptAIDS = Number(insertDept.run('AIDS', 'Artificial Intelligence & Data Science', 'Dr. Meera Nair').lastInsertRowid);
    const deptECE = Number(insertDept.run('ECE', 'Electronics & Communication Engineering', 'Prof. Vikram Rao').lastInsertRowid);
    const deptISE = Number(insertDept.run('ISE', 'Information Science & Engineering', 'Dr. Priya Menon').lastInsertRowid);

    // 4. Admin User
    const insertUser = db.prepare('INSERT INTO users (email, password_hash, role, name) VALUES (?, ?, ?, ?)');
    const adminId = Number(insertUser.run('admin@learnpredict.com', hashPassword('Admin@123'), 'admin', 'Dr. Arvind Deshmukh').lastInsertRowid);

    // 5. Faculty (6 members; #1 uses demo credentials)
    const facultySeed = [
      { email: 'faculty@learnpredict.com', pass: 'Faculty@123', name: 'Dr. Ananya Sharma', empId: 'FAC001', deptId: deptCSE, desig: 'Associate Professor' },
      { email: 'rajesh.kumar@learnpredict.com', pass: 'Faculty@123', name: 'Prof. Rajesh Kumar', empId: 'FAC002', deptId: deptCSE, desig: 'Assistant Professor' },
      { email: 'meera.nair@learnpredict.com', pass: 'Faculty@123', name: 'Dr. Meera Nair', empId: 'FAC003', deptId: deptAIDS, desig: 'Professor' },
      { email: 'vikram.rao@learnpredict.com', pass: 'Faculty@123', name: 'Prof. Vikram Rao', empId: 'FAC004', deptId: deptECE, desig: 'Associate Professor' },
      { email: 'priya.menon@learnpredict.com', pass: 'Faculty@123', name: 'Dr. Priya Menon', empId: 'FAC005', deptId: deptISE, desig: 'Associate Professor' },
      { email: 'karthik.iyer@learnpredict.com', pass: 'Faculty@123', name: 'Prof. Karthik Iyer', empId: 'FAC006', deptId: deptAIDS, desig: 'Assistant Professor' },
    ];

    const insertFaculty = db.prepare('INSERT INTO faculty (user_id, name, employee_id, email, department_id, designation) VALUES (?, ?, ?, ?, ?, ?)');
    const facultyIds: Record<string, number> = {};
    const facultyPasswordHash = hashPassword('Faculty@123');
    for (const f of facultySeed) {
      const uid = Number(insertUser.run(f.email, facultyPasswordHash, 'faculty', f.name).lastInsertRowid);
      facultyIds[f.empId] = Number(insertFaculty.run(uid, f.name, f.empId, f.email, f.deptId, f.desig).lastInsertRowid);
    }

    // 6. Subjects (9 subjects across 4 departments & semesters)
    const subjectsSeed = [
      { code: 'CS301', name: 'Data Structures & Algorithms', deptId: deptCSE, sem: 3, credits: 4, faculty: 'FAC001' },
      { code: 'CS401', name: 'Database Management Systems', deptId: deptCSE, sem: 4, credits: 4, faculty: 'FAC001' },
      { code: 'CS501', name: 'Machine Learning Foundations', deptId: deptCSE, sem: 5, credits: 4, faculty: 'FAC001' },
      { code: 'CS502', name: 'Operating Systems', deptId: deptCSE, sem: 5, credits: 4, faculty: 'FAC002' },
      { code: 'AD401', name: 'Statistical Learning & Probability', deptId: deptAIDS, sem: 4, credits: 4, faculty: 'FAC003' },
      { code: 'AD501', name: 'Deep Neural Networks', deptId: deptAIDS, sem: 5, credits: 4, faculty: 'FAC003' },
      { code: 'AD601', name: 'Data Mining & Warehousing', deptId: deptAIDS, sem: 6, credits: 3, faculty: 'FAC006' },
      { code: 'EC401', name: 'Digital Signal Processing', deptId: deptECE, sem: 4, credits: 4, faculty: 'FAC004' },
      { code: 'IS401', name: 'Software Engineering & Testing', deptId: deptISE, sem: 4, credits: 4, faculty: 'FAC005' },
    ];

    const insertSubject = db.prepare('INSERT INTO subjects (code, name, department_id, semester_id, credits) VALUES (?, ?, ?, ?, ?)');
    const insertFacSubj = db.prepare('INSERT INTO faculty_subjects (faculty_id, subject_id) VALUES (?, ?)');
    const subjectIds: Record<string, number> = {};
    for (const s of subjectsSeed) {
      const sid = Number(insertSubject.run(s.code, s.name, s.deptId, semIds[s.sem], s.credits).lastInsertRowid);
      subjectIds[s.code] = sid;
      insertFacSubj.run(facultyIds[s.faculty], sid);
    }
    // Give FAC001 secondary visibility into CS502 or keep clean assignment; FAC001 teaches CS301, CS401, CS501.

    // 7. Topics (3 topics per subject = 27 topics)
    const topicsBySubject: Record<string, Array<{ name: string; unit: number; desc: string }>> = {
      CS301: [
        { name: 'Trees & Balanced BST', unit: 1, desc: 'AVL trees, Red-Black rotations, and traversal complexity' },
        { name: 'Graph Traversals & Shortest Paths', unit: 2, desc: 'BFS, DFS, Dijkstra, and Bellman-Ford algorithms' },
        { name: 'Dynamic Programming', unit: 3, desc: 'Memoization, optimal substructure, and tabulation' },
      ],
      CS401: [
        { name: 'Relational Algebra & SQL Joins', unit: 1, desc: 'Complex multi-table joins, subqueries, and views' },
        { name: 'Normalization & Functional Dependencies', unit: 2, desc: '1NF through BCNF decomposition and lossless joins' },
        { name: 'Concurrency Control & Indexing', unit: 3, desc: 'B+ Trees, two-phase locking, and ACID recovery' },
      ],
      CS501: [
        { name: 'Linear Regression & Regularization', unit: 1, desc: 'OLS, Ridge, Lasso, and bias-variance tradeoff' },
        { name: 'Gradient Descent & Optimization', unit: 2, desc: 'Convex loss landscapes, learning rates, and SGD momentum' },
        { name: 'SVM & Kernel Methods', unit: 3, desc: 'Max-margin hyperplanes, dual formulation, and RBF kernels' },
      ],
      CS502: [
        { name: 'CPU Scheduling & Threads', unit: 1, desc: 'Preemptive scheduling, mutexes, and deadlock avoidance' },
        { name: 'Virtual Memory & Paging', unit: 2, desc: 'Page tables, TLB hits, and page replacement algorithms' },
        { name: 'File Systems & I/O Management', unit: 3, desc: 'Inodes, disk scheduling, and journaling mechanisms' },
      ],
      AD401: [
        { name: 'Bayesian Inference & Priors', unit: 1, desc: 'Posterior estimation, MAP vs MLE, and conjugate priors' },
        { name: 'Hypothesis Testing & ANOVA', unit: 2, desc: 'p-values, confidence intervals, and F-statistics' },
        { name: 'Markov Chains & Monte Carlo', unit: 3, desc: 'Stationary distributions and Gibbs sampling' },
      ],
      AD501: [
        { name: 'Backpropagation & Vanishing Gradients', unit: 1, desc: 'Chain rule through layers, ReLU, and residual skips' },
        { name: 'Convolutional Architectures', unit: 2, desc: 'Spatial kernels, pooling, and receptive field design' },
        { name: 'Attention & Transformers', unit: 3, desc: 'Scaled dot-product attention and positional encoding' },
      ],
      AD601: [
        { name: 'Association Rule Mining', unit: 1, desc: 'Apriori, FP-Growth, support, and confidence lift' },
        { name: 'Clustering & Density Methods', unit: 2, desc: 'K-Means++, DBSCAN, and silhouette validation' },
        { name: 'Dimensionality Reduction', unit: 3, desc: 'PCA eigenvalues, SVD, and t-SNE embeddings' },
      ],
      EC401: [
        { name: 'Discrete Fourier Transform & FFT', unit: 1, desc: 'Radix-2 Cooley-Tukey butterfly structures' },
        { name: 'IIR & FIR Filter Design', unit: 2, desc: 'Butterworth poles, windowing, and bilinear transforms' },
        { name: 'Z-Transform & Stability', unit: 3, desc: 'Region of convergence and pole-zero placement' },
      ],
      IS401: [
        { name: 'Requirements & Domain Modeling', unit: 1, desc: 'Use cases, UML class diagrams, and traceability' },
        { name: 'Agile Architecture & Design Patterns', unit: 2, desc: 'SOLID principles, factory, and observer patterns' },
        { name: 'Automated Testing & CI Quality', unit: 3, desc: 'Boundary value testing, mutation coverage, and TDD' },
      ],
    };

    const insertTopic = db.prepare('INSERT INTO topics (subject_id, name, unit_number, description) VALUES (?, ?, ?, ?)');
    const topicIdsBySubject: Record<string, number[]> = {};
    for (const [subCode, list] of Object.entries(topicsBySubject)) {
      const sid = subjectIds[subCode];
      topicIdsBySubject[subCode] = list.map((t) =>
        Number(insertTopic.run(sid, t.name, t.unit, t.desc).lastInsertRowid)
      );
    }

    // 8. Course Outcomes (3 per subject) and CO Mappings
    const insertCO = db.prepare('INSERT INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct) VALUES (?, ?, ?, ?, ?)');
    const insertMapping = db.prepare('INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage) VALUES (?, ?, ?, ?)');

    const coDescriptions = [
      'Analyze foundational theoretical concepts and mathematical models for the domain.',
      'Design and implement algorithmic or engineering workflows to solve structured problems.',
      'Evaluate solution performance, trade-offs, and optimization strategies on real datasets.',
    ];
    const components = ['IA1', 'IA2', 'Topic_Test'];

    for (const [subCode, sid] of Object.entries(subjectIds)) {
      const tIds = topicIdsBySubject[subCode];
      for (let i = 0; i < 3; i++) {
        const coCode = `CO${i + 1}`;
        const coId = Number(insertCO.run(sid, coCode, `${subCode}: ${coDescriptions[i]}`, 60, 65).lastInsertRowid);
        insertMapping.run(coId, tIds[i], components[i], 1.0);
        // Also map cross-cutting quiz/assignment to CO2/CO3
        if (i === 1) insertMapping.run(coId, tIds[i], 'Quiz', 0.5);
        if (i === 2) insertMapping.run(coId, tIds[i], 'Assignment', 0.5);
      }
    }

    // 9. Learning Resources (27 resources — 1 dedicated high-quality resource per topic + extras for weak ML topics)
    const insertResource = db.prepare(`
      INSERT INTO learning_resources (title, department_id, subject_id, topic_id, resource_type, description, external_url, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const resourceTypes: Array<'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise'> = ['Video', 'PDF', 'Notes', 'Course', 'Exercise'];
    const resourceTemplates: Record<string, { type: 'Video' | 'PDF' | 'Notes' | 'Course' | 'Exercise'; url: string; titlePrefix: string }> = {
      'Gradient Descent & Optimization': { type: 'Video', url: 'https://cs229.stanford.edu/lectures-spring2022/main_notes.pdf', titlePrefix: 'Visualizing Gradient Descent & Step Size Convergence' },
      'SVM & Kernel Methods': { type: 'PDF', url: 'https://scikit-learn.org/stable/modules/svm.html', titlePrefix: 'Support Vector Machines & RBF Kernel Workbook' },
      'Dynamic Programming': { type: 'Exercise', url: 'https://ocw.mit.edu/courses/6-006-introduction-to-algorithms-spring-2020/', titlePrefix: 'Dynamic Programming State Transition Drills' },
      'Concurrency Control & Indexing': { type: 'Notes', url: 'https://db-book.com/', titlePrefix: 'B+ Tree Splits & Two-Phase Locking Study Guide' },
    };

    const resourceIdByTopic: Record<number, number> = {};
    let resIdx = 0;
    for (const s of subjectsSeed) {
      const sid = subjectIds[s.code];
      const tIds = topicIdsBySubject[s.code];
      const topicMeta = topicsBySubject[s.code];
      tIds.forEach((tid, idx) => {
        const meta = topicMeta[idx];
        const custom = resourceTemplates[meta.name];
        const rType = custom ? custom.type : resourceTypes[resIdx % resourceTypes.length];
        const rTitle = custom ? custom.titlePrefix : `${meta.name} – Guided ${rType} Module`;
        const rUrl = custom ? custom.url : `https://ocw.mit.edu/search/?q=${encodeURIComponent(meta.name)}`;
        const rid = Number(
          insertResource.run(
            rTitle,
            s.deptId,
            sid,
            tid,
            rType,
            `Focused remediation and mastery module covering ${meta.desc.toLowerCase()}.`,
            rUrl,
            adminId
          ).lastInsertRowid
        );
        resourceIdByTopic[tid] = rid;
        resIdx++;
      });
    }

    // Add extra Video + Exercise resources for ML Optimization & SVM so student has rich variety
    insertResource.run(
      'Interactive Gradient Descent Lab Exercises',
      deptCSE,
      subjectIds['CS501'],
      topicIdsBySubject['CS501'][1],
      'Exercise',
      'Hands-on numerical problems for learning rate tuning, momentum, and convex minima.',
      'https://developers.google.com/machine-learning/crash-course/reducing-loss/gradient-descent',
      adminId
    );
    insertResource.run(
      'Kernel Trick & Margin Geometry Lecture Notes',
      deptCSE,
      subjectIds['CS501'],
      topicIdsBySubject['CS501'][2],
      'Notes',
      'Concise lecture notes explaining dual lagrangians and non-linear feature spaces.',
      'https://cs229.stanford.edu/notes2022fall/cs229-notes3.pdf',
      adminId
    );

    // 10. Students (54 realistic students; #1 is demo Student)
    const firstNames = [
      'Aarav', 'Diya', 'Rohan', 'Sneha', 'Kabir', 'Ananya', 'Vivaan', 'Ishita', 'Aditya', 'Meera',
      'Siddharth', 'Kavya', 'Arjun', 'Nisha', 'Pranav', 'Riya', 'Karan', 'Pooja', 'Dev', 'Tanvi',
      'Nikhil', 'Shreya', 'Varun', 'Aditi', 'Rahul', 'Neha', 'Harsh', 'Sanya', 'Manav', 'Kritika',
      'Yash', 'Swati', 'Om', 'Bhavna', 'Rishabh', 'Pallavi', 'Tushar', 'Divya', 'Gaurav', 'Simran',
      'Akash', 'Mansi', 'Kunal', 'Aishwarya', 'Sahil', 'Preeti', 'Ankit', 'Jyoti', 'Deepak', 'Rashmi',
      'Tarun', 'Vandana', 'Suresh', 'Lakshmi',
    ];
    const lastNames = [
      'Patel', 'Verma', 'Nair', 'Reddy', 'Kulkarni', 'Joshi', 'Mehta', 'Iyer', 'Desai', 'Menon',
      'Bhat', 'Rao', 'Gupta', 'Singh', 'Sharma', 'Pillai', 'Choudhary', 'Hegde', 'Shetty', 'Agarwal',
      'Mishra', 'Kapoor', 'Malhotra', 'Chopra', 'Banerjee', 'Mukherjee', 'Sen',
    ];

    const studentPasswordHash = hashPassword('Student@123');
    const insertStudent = db.prepare(`
      INSERT INTO students (user_id, name, usn, email, department_id, semester_id, section, academic_year_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    interface CohortStudent {
      id: number;
      deptCode: string;
      semNum: number;
      baselineTier: number; // ~38..90
      isDemo?: boolean;
    }

    const cohorts: Array<{ deptCode: string; deptId: number; semNum: number; count: number; subjectCodes: string[] }> = [
      { deptCode: 'CSE', deptId: deptCSE, semNum: 5, count: 14, subjectCodes: ['CS501', 'CS502'] },
      { deptCode: 'CSE', deptId: deptCSE, semNum: 4, count: 8, subjectCodes: ['CS401'] },
      { deptCode: 'CSE', deptId: deptCSE, semNum: 3, count: 6, subjectCodes: ['CS301'] },
      { deptCode: 'AIDS', deptId: deptAIDS, semNum: 5, count: 8, subjectCodes: ['AD501'] },
      { deptCode: 'AIDS', deptId: deptAIDS, semNum: 4, count: 6, subjectCodes: ['AD401'] },
      { deptCode: 'AIDS', deptId: deptAIDS, semNum: 6, count: 4, subjectCodes: ['AD601'] },
      { deptCode: 'ECE', deptId: deptECE, semNum: 4, count: 4, subjectCodes: ['EC401'] },
      { deptCode: 'ISE', deptId: deptISE, semNum: 4, count: 4, subjectCodes: ['IS401'] },
    ];

    const insertAssessment = db.prepare(`
      INSERT INTO assessment_records (
        student_id, subject_id, topic_id, semester_id, academic_year_id,
        ia1, ia2, quiz, assignment, topic_test, average_score, term_phase, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed')
    `);

    let studentIdx = 0;
    const createdStudents: Array<CohortStudent & { subjectCodes: string[] }> = [];

    for (const cohort of cohorts) {
      for (let i = 0; i < cohort.count; i++) {
        const isDemo = studentIdx === 0;
        const fName = isDemo ? 'Aarav' : firstNames[studentIdx % firstNames.length];
        const lName = isDemo ? 'Patel' : lastNames[(studentIdx * 3 + 2) % lastNames.length];
        const fullName = `${fName} ${lName}`;
        const usnNum = String(studentIdx + 1).padStart(3, '0');
        const usn = `1LP24${cohort.deptCode.slice(0, 2)}${usnNum}`;
        const email = isDemo
          ? 'student@learnpredict.com'
          : `${fName.toLowerCase()}.${lName.toLowerCase()}.${usnNum}@learnpredict.com`;
        const section = i % 2 === 0 ? 'A' : 'B';

        const uid = Number(insertUser.run(email, studentPasswordHash, 'student', fullName).lastInsertRowid);
        const sid = Number(
          insertStudent.run(uid, fullName, usn, email, cohort.deptId, semIds[cohort.semNum], section, semYearIds[cohort.semNum]).lastInsertRowid
        );

        // Spread student ability levels realistically: ~25% Excellent, ~35% Good, ~25% Needs Improvement, ~15% At Risk
        const tierMod = studentIdx % 10;
        let baselineTier = 72;
        if (tierMod === 0 || tierMod === 4) baselineTier = 86;
        else if (tierMod === 1 || tierMod === 5 || tierMod === 8) baselineTier = 73;
        else if (tierMod === 2 || tierMod === 6 || tierMod === 9) baselineTier = 58;
        else baselineTier = 43;

        if (isDemo) baselineTier = 74;

        createdStudents.push({
          id: sid,
          deptCode: cohort.deptCode,
          semNum: cohort.semNum,
          baselineTier,
          isDemo,
          subjectCodes: cohort.subjectCodes,
        });
        studentIdx++;
      }
    }

    // 11. Assessment Records & Academic Summaries
    const clampMark = (val: number) => Math.max(18, Math.min(99, Math.round(val)));

    for (const st of createdStudents) {
      // Demo student also gets prior-semester records (CS301, CS401) for multi-subject historical depth
      const subjectsForStudent = st.isDemo ? ['CS501', 'CS502', 'CS401', 'CS301'] : st.subjectCodes;

      subjectsForStudent.forEach((subCode, sIdx) => {
        const subId = subjectIds[subCode];
        const topicIds = topicIdsBySubject[subCode];
        const subSem = subjectsSeed.find((x) => x.code === subCode)!.sem;
        const semId = semIds[subSem];
        const targetYearId = semYearIds[subSem];

        topicIds.forEach((tid, tIdx) => {
          // Tailor demo student's marks specifically so he has strong & weak subjects/topics
          let base = st.baselineTier;
          if (st.isDemo) {
            if (subCode === 'CS501') {
              // Weak in topics 2 & 3 of Machine Learning
              base = tIdx === 0 ? 74 : tIdx === 1 ? 48 : 51;
            } else if (subCode === 'CS502') {
              base = 85;
            } else if (subCode === 'CS401') {
              base = 79;
            } else if (subCode === 'CS301') {
              base = tIdx === 2 ? 56 : 78;
            }
          } else {
            const jitter = (seededFloat(st.id * 31 + sIdx * 17 + tIdx * 7) - 0.5) * 18;
            base = st.baselineTier + jitter;
          }

          // Previous phase (earlier in term, slightly lower so improvement is visible)
          const prevOffset = -5 - seededFloat(st.id + tid) * 6;
          const pIa1 = clampMark(base + prevOffset - 2);
          const pIa2 = clampMark(base + prevOffset + 1);
          const pQuiz = clampMark(base + prevOffset);
          const pAssign = clampMark(base + prevOffset + 3);
          const pTest = clampMark(base + prevOffset - 1);
          const pAvg = Number(((pIa1 + pIa2 + pQuiz + pAssign + pTest) / 5).toFixed(1));

          insertAssessment.run(st.id, subId, tid, semId, targetYearId, pIa1, pIa2, pQuiz, pAssign, pTest, pAvg, 'Previous');

          // Current phase
          const cIa1 = clampMark(base + (seededFloat(st.id * 3 + tid) - 0.5) * 6);
          const cIa2 = clampMark(base + (seededFloat(st.id * 5 + tid) - 0.5) * 6);
          const cQuiz = clampMark(base + (seededFloat(st.id * 7 + tid) - 0.5) * 8);
          const cAssign = clampMark(base + 3 + (seededFloat(st.id * 11 + tid) - 0.5) * 5);
          const cTest = clampMark(base - 2 + (seededFloat(st.id * 13 + tid) - 0.5) * 6);
          const cAvg = Number(((cIa1 + cIa2 + cQuiz + cAssign + cTest) / 5).toFixed(1));

          insertAssessment.run(st.id, subId, tid, semId, targetYearId, cIa1, cIa2, cQuiz, cAssign, cTest, cAvg, 'Current');
        });

        recalculateAcademicRecord(st.id, subId, semId, targetYearId);
      });
    }

    // 12. Mark 1 completed learning progress item for demo student so Progress page has initial real activity
    const demoStudent = createdStudents[0];
    const cs301Topic3 = topicIdsBySubject['CS301'][2];
    const resForDemo = resourceIdByTopic[cs301Topic3];
    if (resForDemo) {
      db.prepare(`
        INSERT OR IGNORE INTO learning_progress (student_id, resource_id, status, notes)
        VALUES (?, ?, 'completed', 'Completed dynamic programming state transition exercises.')
      `).run(demoStudent.id, resForDemo);
    }

    // 13. Initial Activity Logs
    logActivity(adminId, 'Dr. Arvind Deshmukh', 'admin', 'Academic Term Initialized', 'Configured 4 departments, 9 subjects, and 54 student cohorts for 2026-27.');
    logActivity(null, 'Dr. Ananya Sharma', 'faculty', 'Uploaded IA2 & Topic Test Marks', 'Imported Machine Learning Foundations (CS501) assessment scores for Semester 5.');
    logActivity(null, 'Dr. Meera Nair', 'faculty', 'Updated CO Attainment Targets', 'Set CO1–CO3 attainment threshold to 60% for Statistical Learning & Probability.');
    logActivity(null, 'Aarav Patel', 'student', 'Completed Learning Resource', 'Finished Dynamic Programming State Transition Drills (CS301).');
  });

  tx();
  backfillEnrollmentsIfEmpty(demoDb);
  ensurePhase6Structure(demoDb);
  } finally {
    activeDb = prevDb;
  }
}

function seedPhase6DemoOfferingsIfNeeded(): void {
  // Idempotently populate Sem 1, 2, 7, 8 offerings and an isolated shared Subject Master demo offering (CS401 in ISE Sem 4)
  // without modifying existing faculty@learnpredict.com or student@learnpredict.com baseline averages.
  const semCounts = demoDb.prepare(`
    SELECT sem.number as sem_num, COUNT(s.id) as cnt
    FROM semesters sem
    LEFT JOIN subjects s ON s.semester_id = sem.id
    GROUP BY sem.id
  `).all() as Array<{ sem_num: number; cnt: number }>;

  const hasSem1 = (semCounts.find((r) => r.sem_num === 1)?.cnt ?? 0) > 0;
  const hasSem2 = (semCounts.find((r) => r.sem_num === 2)?.cnt ?? 0) > 0;
  const hasSem7 = (semCounts.find((r) => r.sem_num === 7)?.cnt ?? 0) > 0;
  const hasSem8 = (semCounts.find((r) => r.sem_num === 8)?.cnt ?? 0) > 0;

  if (hasSem1 && hasSem2 && hasSem7 && hasSem8) return;

  const deptCSE = demoDb.prepare("SELECT id FROM departments WHERE code = 'CSE'").get() as { id: number } | undefined;
  const deptISE = demoDb.prepare("SELECT id FROM departments WHERE code = 'ISE'").get() as { id: number } | undefined;
  if (!deptCSE) return;

  const semIdByNum = new Map<number, number>();
  for (const r of demoDb.prepare('SELECT id, number FROM semesters').all() as Array<{ id: number; number: number }>) {
    semIdByNum.set(r.number, r.id);
  }

  const fac2 = demoDb.prepare("SELECT id FROM faculty WHERE employee_id = 'FAC002'").get() as { id: number } | undefined;
  const fac5 = demoDb.prepare("SELECT id FROM faculty WHERE employee_id = 'FAC005'").get() as { id: number } | undefined;

  const newOfferings: Array<{
    code: string;
    name: string;
    deptId: number;
    semNum: number;
    credits: number;
    category: string;
    type: string;
    facultyId?: number;
    topics: Array<{ name: string; unit: number; desc: string }>;
  }> = [
    {
      code: 'CS101',
      name: 'Programming & Problem Solving in C',
      deptId: deptCSE.id,
      semNum: 1,
      credits: 4,
      category: 'Core',
      type: 'Theory',
      facultyId: fac2?.id,
      topics: [
        { name: 'Control Flow & Functions', unit: 1, desc: 'Modular C programming, recursion, and stack frames' },
        { name: 'Pointers & Memory Allocation', unit: 2, desc: 'Pointer arithmetic, arrays, and dynamic heap allocation' },
        { name: 'Structures & File Handling', unit: 3, desc: 'User-defined structs, binary streams, and file I/O' },
      ],
    },
    {
      code: 'CS201',
      name: 'Digital Logic & Object-Oriented Design',
      deptId: deptCSE.id,
      semNum: 2,
      credits: 4,
      category: 'Core',
      type: 'Theory',
      facultyId: fac2?.id,
      topics: [
        { name: 'Boolean Algebra & Combinational Circuits', unit: 1, desc: 'K-maps, multiplexers, and arithmetic logic units' },
        { name: 'OOP Principles & Inheritance', unit: 2, desc: 'Encapsulation, polymorphism, and abstract interfaces' },
        { name: 'Generic Programming & Exceptions', unit: 3, desc: 'Templates, collections, and defensive error handling' },
      ],
    },
    {
      code: 'CS701',
      name: 'Distributed Systems & Cloud Computing',
      deptId: deptCSE.id,
      semNum: 7,
      credits: 4,
      category: 'Professional Elective',
      type: 'Elective',
      facultyId: fac2?.id,
      topics: [
        { name: 'Consensus & Distributed Clocks', unit: 1, desc: 'Lamport timestamps, Raft consensus, and vector clocks' },
        { name: 'Cloud Virtualization & Containers', unit: 2, desc: 'Kubernetes orchestration, microservices, and load balancing' },
        { name: 'Distributed Storage & Fault Tolerance', unit: 3, desc: 'Replication, CAP theorem, and eventual consistency' },
      ],
    },
    {
      code: 'CS801',
      name: 'Major Engineering Capstone Project',
      deptId: deptCSE.id,
      semNum: 8,
      credits: 6,
      category: 'Project',
      type: 'Project',
      facultyId: fac2?.id,
      topics: [
        { name: 'System Architecture & Design Review', unit: 1, desc: 'Problem formulation, SRS, and architectural blueprints' },
        { name: 'Implementation & Integration Testing', unit: 2, desc: 'Production engineering, CI/CD, and benchmark validation' },
        { name: 'Technical Dissertation & Defense', unit: 3, desc: 'Performance evaluation, ethics, and viva voce defense' },
      ],
    },
  ];

  // Also add an isolated shared Subject Master offering: CS401 in ISE Semester 4
  if (deptISE) {
    newOfferings.push({
      code: 'CS401',
      name: 'Database Management Systems',
      deptId: deptISE.id,
      semNum: 4,
      credits: 4,
      category: 'Core',
      type: 'Theory',
      facultyId: fac5?.id,
      topics: [
        { name: 'ER Modeling & SQL Query Design', unit: 1, desc: 'Schema design, constraints, and analytical SQL queries' },
        { name: 'Schema Normalization (1NF–BCNF)', unit: 2, desc: 'Functional dependencies and decomposition proofs' },
        { name: 'Transaction Processing & NoSQL', unit: 3, desc: 'ACID isolation levels, indexing, and document stores' },
      ],
    });
  }

  const insertSub = demoDb.prepare(`
    INSERT OR IGNORE INTO subjects (
      code, name, department_id, semester_id, credits, regulation, academic_session,
      subject_category, subject_type, status
    ) VALUES (?, ?, ?, ?, ?, 'R2022', '2026-27', ?, ?, 'Active')
  `);
  const insertFacSub = demoDb.prepare(`
    INSERT OR IGNORE INTO faculty_subjects (faculty_id, subject_id, department_id, semester_id, section, status)
    VALUES (?, ?, ?, ?, 'ALL', 'Active')
  `);
  const insertTopic = demoDb.prepare('INSERT OR IGNORE INTO topics (subject_id, name, unit_number, description) VALUES (?, ?, ?, ?)');
  const insertCO = demoDb.prepare('INSERT OR IGNORE INTO course_outcomes (subject_id, code, description, target_threshold, target_students_pct) VALUES (?, ?, ?, 60, 65)');
  const insertMap = demoDb.prepare('INSERT INTO co_mappings (co_id, topic_id, assessment_component, weightage) VALUES (?, ?, ?, 1.0)');

  for (const item of newOfferings) {
    const semId = semIdByNum.get(item.semNum);
    if (!semId) continue;
    const exists = demoDb.prepare(`
      SELECT id FROM subjects WHERE code = ? AND department_id = ? AND semester_id = ?
    `).get(item.code, item.deptId, semId) as { id: number } | undefined;
    if (exists) continue;

    const res = insertSub.run(item.code, item.name, item.deptId, semId, item.credits, item.category, item.type);
    const subId = Number(res.lastInsertRowid);
    if (!subId) continue;

    if (item.facultyId) {
      insertFacSub.run(item.facultyId, subId, item.deptId, semId);
    }

    const comps = ['IA1', 'IA2', 'Topic_Test'];
    item.topics.forEach((tp, idx) => {
      const tid = Number(insertTopic.run(subId, tp.name, tp.unit, tp.desc).lastInsertRowid);
      const coId = Number(insertCO.run(subId, `CO${idx + 1}`, `${item.code}: Demonstrate proficiency in ${tp.name.toLowerCase()}.`).lastInsertRowid);
      if (tid && coId) {
        insertMap.run(coId, tid, comps[idx] || 'ALL');
      }
    });
  }
}

export function seedPhase2DataIfNeeded(): void {
  const prevDb = activeDb;
  activeDb = demoDb;
  try {
  const tx = demoDb.transaction(() => {
    // 1. Ensure default analytics_config row exists
    db.prepare(`
      INSERT OR IGNORE INTO analytics_config (
        id, ia1_weight, ia2_weight, quiz_weight, assignment_weight, topic_test_weight,
        strong_threshold, moderate_threshold, high_risk_avg, medium_risk_avg, high_variance_std, default_co_threshold
      ) VALUES (1, 0.25, 0.25, 0.15, 0.15, 0.20, 75, 60, 50, 65, 16, 60)
    `).run();

    // 2. Seed co_questions & co_question_marks if empty
    const qCount = (db.prepare('SELECT COUNT(*) as c FROM co_questions').get() as { c: number }).c;
    if (qCount === 0) {
      const cos = db.prepare(`
        SELECT co.id as co_id, co.subject_id, co.code as co_code
        FROM course_outcomes co
        ORDER BY co.subject_id ASC, co.code ASC
      `).all() as Array<{ co_id: number; subject_id: number; co_code: string }>;

      const insertQ = db.prepare(`
        INSERT OR IGNORE INTO co_questions (subject_id, co_id, question_label, assessment_component, max_marks)
        VALUES (?, ?, ?, ?, ?)
      `);
      const insertMark = db.prepare(`
        INSERT OR IGNORE INTO co_question_marks (question_id, student_id, marks_obtained)
        VALUES (?, ?, ?)
      `);

      const recordsBySubject = db.prepare(`
        SELECT student_id, ia1_avg, ia2_avg, quiz_avg, assignment_avg, topic_test_avg
        FROM academic_records
        WHERE subject_id = ?
      `);

      for (const co of cos) {
        const comp = co.co_code === 'CO1' ? 'IA1' : co.co_code === 'CO2' ? 'IA2' : 'Topic_Test';
        const q1Id = Number(insertQ.run(co.subject_id, co.co_id, `${co.co_code}-Q1`, comp, 20).lastInsertRowid);
        const q2Id = Number(insertQ.run(co.subject_id, co.co_id, `${co.co_code}-Q2`, comp === 'IA1' ? 'Quiz' : comp === 'IA2' ? 'Assignment' : 'Quiz', 10).lastInsertRowid);

        const enrolled = recordsBySubject.all(co.subject_id) as Array<{
          student_id: number; ia1_avg: number; ia2_avg: number; quiz_avg: number; assignment_avg: number; topic_test_avg: number;
        }>;

        for (const st of enrolled) {
          const basePct1 = comp === 'IA1' ? st.ia1_avg : comp === 'IA2' ? st.ia2_avg : st.topic_test_avg;
          const basePct2 = comp === 'IA1' ? st.quiz_avg : comp === 'IA2' ? st.assignment_avg : st.quiz_avg;
          insertMark.run(q1Id, st.student_id, Number(((basePct1 / 100) * 20).toFixed(1)));
          insertMark.run(q2Id, st.student_id, Number(((basePct2 / 100) * 10).toFixed(1)));
        }
      }
    }

    // 3. Backfill ML predictions and updated risk/category on all academic_records if ml_predictions is empty
    const mlCount = (db.prepare('SELECT COUNT(*) as c FROM ml_predictions').get() as { c: number }).c;
    if (mlCount === 0) {
      const combos = db.prepare(`
        SELECT DISTINCT student_id, subject_id, semester_id, academic_year_id
        FROM academic_records
      `).all() as Array<{ student_id: number; subject_id: number; semester_id: number; academic_year_id: number }>;

      for (const c of combos) {
        recalculateAcademicRecord(c.student_id, c.subject_id, c.semester_id, c.academic_year_id);
      }
    }
  });

  tx();
  seedPhase6DemoOfferingsIfNeeded();
  ensurePhase6Structure(demoDb);
  ensureVTU2022CurriculumAndDemoData(demoDb, {
    recalculateRecord: recalculateAcademicRecord,
    hashPassword,
    logActivity,
    syncStudentEnrollments,
    ensurePhase6Structure,
  });
  ensurePhase6Structure(demoDb);
  } finally {
    activeDb = prevDb;
  }
}

