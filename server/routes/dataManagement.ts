import fs from 'node:fs';
import { Router } from 'express';
import {
  db,
  getDataMode,
  switchDataMode,
  getDatabaseSummaryCounts,
  getDbForMode,
  initCollegeDatabase,
  createDatabaseBackup,
  restoreDatabaseBackup,
  getSafeBackupFilePath,
  logActivity,
  type DataMode,
} from '../db.ts';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../auth.ts';
import {
  IMPORT_TEMPLATES,
  validateImportRows,
  commitImportRows,
  type ImportCategory,
  type ImportMode,
} from '../importEngine.ts';
import { createNotification } from '../notifications.ts';
import { emitGlobalAcademicRefresh } from '../realtime.ts';

const router = Router();
router.use(requireAuth, requireRole('admin'));

const VALID_CATEGORIES = new Set<ImportCategory>([
  'departments',
  'semesters',
  'faculty',
  'students',
  'subjects',
  'academic_records',
  'course_outcomes',
  'topic_mapping',
]);

const VALID_MODES = new Set<ImportMode>([
  'add_new',
  'update_existing',
  'upsert',
  'replace_category',
]);

// 1. Data Mode Status & Switching
router.get('/mode', (_req, res) => {
  initCollegeDatabase();
  const modeState = getDataMode();
  const demoCounts = getDatabaseSummaryCounts(getDbForMode('demo'));
  const collegeCounts = getDatabaseSummaryCounts(getDbForMode('college'));
  res.json({
    ...modeState,
    activeCounts: modeState.mode === 'college' ? collegeCounts : demoCounts,
    demoCounts,
    collegeCounts,
  });
});

router.post('/mode', (req: AuthenticatedRequest, res) => {
  const { mode, confirm } = req.body as { mode?: string; confirm?: boolean };
  if (mode !== 'demo' && mode !== 'college') {
    res.status(400).json({ error: 'Mode must be "demo" or "college".' });
    return;
  }
  if (!confirm) {
    res.status(400).json({ error: 'Explicit confirmation is required before switching database modes.' });
    return;
  }

  const nextMode: DataMode = mode;
  const state = switchDataMode(nextMode, req.user!.name);
  logActivity(
    req.user!.id,
    req.user!.name,
    'admin',
    `Switched to ${nextMode.toUpperCase()} Mode`,
    `Active dataset isolated to ${nextMode === 'college' ? 'College Database' : 'Demo Database'}.`
  );

  emitGlobalAcademicRefresh('data_mode_switched');
  res.json({
    ...state,
    activeCounts: getDatabaseSummaryCounts(),
  });
});

// 2. Downloadable Import Templates Metadata
router.get('/templates', (_req, res) => {
  res.json({ templates: IMPORT_TEMPLATES });
});

// 3. Live Records Browser for Data Management Center
router.get('/records/:category', (req, res) => {
  const cat = req.params.category;

  if (cat === 'departments') {
    const rows = db.prepare(`
      SELECT d.*,
             COUNT(DISTINCT s.id) as student_count,
             COUNT(DISTINCT f.id) as faculty_count,
             COUNT(DISTINCT sub.id) as subject_count
      FROM departments d
      LEFT JOIN students s ON s.department_id = d.id
      LEFT JOIN faculty f ON f.department_id = d.id
      LEFT JOIN subjects sub ON sub.department_id = d.id
      GROUP BY d.id
      ORDER BY d.code ASC
    `).all();
    res.json({ rows });
    return;
  }

  if (cat === 'semesters') {
    const semesters = db.prepare(`
      SELECT sem.*, ay.label as academic_year, ay.year_number,
             COUNT(DISTINCT s.id) as student_count,
             COUNT(DISTINCT sub.id) as subject_count
      FROM semesters sem
      LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
      LEFT JOIN students s ON s.semester_id = sem.id
      LEFT JOIN subjects sub ON sub.semester_id = sem.id
      GROUP BY sem.id
      ORDER BY sem.number ASC
    `).all();
    const academicYears = db.prepare('SELECT * FROM academic_years ORDER BY year_number ASC, id ASC').all();
    res.json({ rows: semesters, academicYears });
    return;
  }

  if (cat === 'faculty') {
    const rows = db.prepare(`
      SELECT f.id, f.employee_id as faculty_id, f.name as faculty_name, f.email, f.designation,
             d.code as department_code, d.name as department_name,
             GROUP_CONCAT(DISTINCT sub.code) as subject_codes
      FROM faculty f
      JOIN departments d ON d.id = f.department_id
      LEFT JOIN faculty_subjects fs ON fs.faculty_id = f.id AND COALESCE(fs.status, 'Active') = 'Active'
      LEFT JOIN subjects sub ON sub.id = fs.subject_id
      GROUP BY f.id
      ORDER BY f.employee_id ASC
    `).all();
    res.json({ rows });
    return;
  }

  if (cat === 'students') {
    const rows = db.prepare(`
      SELECT s.id, s.usn as student_id, s.name as student_name, s.email, s.section,
             s.admission_batch, s.regulation, s.academic_session, s.enrollment_status,
             d.code as department_code, sem.number as semester, sem.name as semester_name,
             ay.label as academic_year
      FROM students s
      JOIN departments d ON d.id = s.department_id
      JOIN semesters sem ON sem.id = s.semester_id
      JOIN academic_years ay ON ay.id = s.academic_year_id
      ORDER BY s.usn ASC
    `).all();
    res.json({ rows });
    return;
  }

  if (cat === 'subjects') {
    const rows = db.prepare(`
      SELECT sub.id, sub.code as subject_code, sub.name as subject_name, sub.credits,
             sub.regulation, sub.academic_session, sub.subject_category, sub.subject_type, sub.status,
             co.id as offering_id,
             d.code as department_code, sem.number as semester, sem.name as semester_name,
             GROUP_CONCAT(DISTINCT f.employee_id) as faculty_ids,
             GROUP_CONCAT(DISTINCT f.name) as faculty_names
      FROM subjects sub
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN curriculum_offerings co ON co.subject_id = sub.id
      LEFT JOIN faculty_subjects fs ON fs.subject_id = sub.id AND COALESCE(fs.status, 'Active') = 'Active'
      LEFT JOIN faculty f ON f.id = fs.faculty_id
      GROUP BY sub.id
      ORDER BY d.code ASC, sem.number ASC, sub.code ASC
    `).all();
    res.json({ rows });
    return;
  }

  if (cat === 'academic_records') {
    const rows = db.prepare(`
      SELECT a.id, s.usn as student_id, s.name as student_name, sub.code as subject_code,
             d.code as department_code, sem.number as semester,
             a.academic_session, a.attempt_number, a.record_status,
             t.name as topic, a.ia1 as IA1, a.ia2 as IA2, a.quiz as Quiz,
             a.assignment as Assignment, a.topic_test as Topic_Test,
             a.average_score, a.term_phase, a.source, a.recorded_at
      FROM assessment_records a
      JOIN students s ON s.id = a.student_id
      JOIN subjects sub ON sub.id = a.subject_id
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = a.semester_id
      JOIN topics t ON t.id = a.topic_id
      ORDER BY a.id DESC
      LIMIT 250
    `).all();
    res.json({ rows });
    return;
  }

  if (cat === 'topics_cos') {
    const courseOutcomes = db.prepare(`
      SELECT co.id, co.code as co_id, sub.code as subject_code, sub.name as subject_name,
             d.code as department_code, sem.number as semester,
             co.description as co_description, co.target_threshold as threshold, co.target_students_pct
      FROM course_outcomes co
      JOIN subjects sub ON sub.id = co.subject_id
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      ORDER BY d.code ASC, sem.number ASC, sub.code ASC, co.code ASC
    `).all();

    const topicMappings = db.prepare(`
      SELECT t.id, t.topic_code as topic_id, sub.code as subject_code,
             d.code as department_code, sem.number as semester,
             t.name as topic_name, t.unit_number, COALESCE(co.code, 'Unmapped') as co_id,
             COALESCE(cm.assessment_component, 'ALL') as assessment_component,
             COALESCE(cm.weightage, 1.0) as weightage
      FROM topics t
      JOIN subjects sub ON sub.id = t.subject_id
      JOIN departments d ON d.id = sub.department_id
      JOIN semesters sem ON sem.id = sub.semester_id
      LEFT JOIN co_mappings cm ON cm.topic_id = t.id
      LEFT JOIN course_outcomes co ON co.id = cm.co_id
      ORDER BY d.code ASC, sem.number ASC, sub.code ASC, t.unit_number ASC
    `).all();

    res.json({ courseOutcomes, topicMappings });
    return;
  }

  res.status(400).json({ error: 'Unknown data category.' });
});

// Quick Faculty <-> Subject Assignment inside Data Management Center
router.post('/assign-faculty-subject', (req: AuthenticatedRequest, res) => {
  const { faculty_id, subject_id, assign, section } = req.body as {
    faculty_id?: number; subject_id?: number; assign?: boolean; section?: string;
  };
  if (!faculty_id || !subject_id) {
    res.status(400).json({ error: 'faculty_id and subject_id are required.' });
    return;
  }
  const fac = db.prepare('SELECT id, user_id, name FROM faculty WHERE id = ?').get(Number(faculty_id)) as
    | { id: number; user_id: number | null; name: string }
    | undefined;
  const subj = db.prepare(`
    SELECT s.id, s.code, s.name, s.department_id, s.semester_id,
           COALESCE(NULLIF(s.academic_session, ''), '2026-27') as academic_session,
           sem.academic_year_id, co.id as offering_id
    FROM subjects s
    LEFT JOIN semesters sem ON sem.id = s.semester_id
    LEFT JOIN curriculum_offerings co ON co.subject_id = s.id
    WHERE s.id = ?
  `).get(Number(subject_id)) as
    | {
        id: number; code: string; name: string; department_id: number; semester_id: number;
        academic_session: string; academic_year_id: number | null; offering_id: number | null;
      }
    | undefined;

  if (!fac || !subj) {
    res.status(404).json({ error: 'Faculty or subject not found.' });
    return;
  }

  const targetSection = String(section || 'ALL').trim().toUpperCase() || 'ALL';

  if (assign === false) {
    db.prepare('DELETE FROM faculty_subjects WHERE faculty_id = ? AND subject_id = ?').run(fac.id, subj.id);
    if (fac.user_id) {
      createNotification({
        recipientUserId: fac.user_id,
        recipientRole: 'faculty',
        title: 'Subject Assignment Removed',
        message: `You have been unassigned from ${subj.code} · ${subj.name}. Historical records remain preserved.`,
        category: 'subject_assignment',
        relatedSubjectId: subj.id,
        actionUrl: 'overview',
      });
    }
  } else {
    db.prepare(`
      INSERT INTO faculty_subjects (
        faculty_id, subject_id, department_id, semester_id, academic_year_id, offering_id, academic_session, section, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')
      ON CONFLICT(faculty_id, subject_id, semester_id, section) DO UPDATE SET
        status = 'Active',
        department_id = excluded.department_id,
        academic_year_id = excluded.academic_year_id,
        offering_id = COALESCE(excluded.offering_id, faculty_subjects.offering_id),
        academic_session = excluded.academic_session,
        updated_at = datetime('now')
    `).run(
      fac.id,
      subj.id,
      subj.department_id,
      subj.semester_id,
      subj.academic_year_id,
      subj.offering_id,
      subj.academic_session,
      targetSection
    );
    if (fac.user_id) {
      createNotification({
        recipientUserId: fac.user_id,
        recipientRole: 'faculty',
        title: 'New Subject Assigned',
        message: `You have been assigned to teach ${subj.code} · ${subj.name} (Section ${targetSection}).`,
        category: 'subject_assignment',
        relatedSubjectId: subj.id,
        actionUrl: 'students',
      });
    }
  }
  logActivity(req.user!.id, req.user!.name, 'admin', 'Updated Subject Assignment', `${assign === false ? 'Unassigned' : 'Assigned'} ${fac.name} (${subj.code}).`);
  res.json({ ok: true });
});

// 4. Dry-Run Validation & Preview
router.post('/validate', (req, res) => {
  const { category, importMode, rows } = req.body as {
    category?: string;
    importMode?: string;
    rows?: Array<Record<string, unknown>>;
  };

  if (!category || !VALID_CATEGORIES.has(category as ImportCategory)) {
    res.status(400).json({ error: 'Invalid import category.' });
    return;
  }
  if (!importMode || !VALID_MODES.has(importMode as ImportMode)) {
    res.status(400).json({ error: 'Invalid import mode.' });
    return;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'Uploaded file contains no data rows.' });
    return;
  }

  const report = validateImportRows(category as ImportCategory, importMode as ImportMode, rows);
  res.json(report);
});

// 5. Commit Validated Import
router.post('/commit', async (req: AuthenticatedRequest, res) => {
  const { category, importMode, fileName, rows, confirmReplace } = req.body as {
    category?: string;
    importMode?: string;
    fileName?: string;
    rows?: Array<Record<string, unknown>>;
    confirmReplace?: boolean;
  };

  if (!category || !VALID_CATEGORIES.has(category as ImportCategory)) {
    res.status(400).json({ error: 'Invalid import category.' });
    return;
  }
  if (!importMode || !VALID_MODES.has(importMode as ImportMode)) {
    res.status(400).json({ error: 'Invalid import mode.' });
    return;
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({ error: 'No rows submitted for import.' });
    return;
  }
  if (importMode === 'replace_category' && !confirmReplace) {
    res.status(400).json({ error: 'Explicit confirmation is required for Replace Selected Dataset mode.' });
    return;
  }

  try {
    const result = await commitImportRows({
      category: category as ImportCategory,
      importMode: importMode as ImportMode,
      fileName: (fileName || `${category}_import.csv`).trim(),
      rows,
      actorUserId: req.user!.id,
      actorName: req.user!.name,
    });
    emitGlobalAcademicRefresh('dataset_imported');
    res.json({
      ...result,
      summaryCounts: getDatabaseSummaryCounts(),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to commit dataset import.' });
  }
});

// 6. Import History & Backups
router.get('/history', (_req, res) => {
  const history = db.prepare(`
    SELECT ih.*, b.file_name as backup_file_name, b.label as backup_label
    FROM import_history ih
    LEFT JOIN dataset_backups b ON b.id = ih.backup_id
    ORDER BY ih.id DESC
    LIMIT 100
  `).all() as Array<Record<string, unknown>>;

  res.json({
    history: history.map((h) => ({
      ...h,
      rejected_rows: (() => {
        try {
          return JSON.parse(String(h.rejected_rows_json || '[]'));
        } catch {
          return [];
        }
      })(),
    })),
  });
});

router.get('/backups', (_req, res) => {
  const rows = db.prepare('SELECT * FROM dataset_backups ORDER BY id DESC LIMIT 100').all() as Array<Record<string, unknown>>;
  res.json({
    backups: rows.map((b) => ({
      ...b,
      summary: (() => {
        try {
          return JSON.parse(String(b.record_summary_json || '{}'));
        } catch {
          return {};
        }
      })(),
    })),
  });
});

router.post('/backups', async (req: AuthenticatedRequest, res) => {
  const { label } = req.body as { label?: string };
  const cleanLabel = (label || `Manual ${getDataMode().mode.toUpperCase()} Snapshot`).trim();
  const backup = await createDatabaseBackup('manual', cleanLabel, req.user!.name);
  logActivity(req.user!.id, req.user!.name, 'admin', 'Created Dataset Backup', `${cleanLabel} (${backup.file_name})`);
  res.status(201).json({ backup });
});

router.get('/backups/:id/download', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM dataset_backups WHERE id = ?').get(id) as {
    id: number;
    file_name: string;
    file_path: string;
  } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Backup record not found.' });
    return;
  }

  try {
    const filePath = getSafeBackupFilePath(row.file_path);
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Backup file is missing on disk.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${row.file_name}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid backup path.' });
  }
});

router.post('/backups/:id/restore', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const { confirm } = req.body as { confirm?: boolean };
  if (!confirm) {
    res.status(400).json({ error: 'Explicit confirmation is required before restoring a backup.' });
    return;
  }
  try {
    const result = restoreDatabaseBackup(id, req.user!.name);
    emitGlobalAcademicRefresh('backup_restored');
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to restore backup.' });
  }
});

export default router;
