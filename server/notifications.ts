import { Router } from 'express';
import { db } from './db.ts';
import { requireAuth, type AuthenticatedRequest, type UserRole } from './auth.ts';
import { emitNotificationEvent } from './realtime.ts';

export interface NotificationInput {
  recipientUserId: number;
  recipientRole: UserRole;
  title: string;
  message: string;
  category?: string;
  relatedSubjectId?: number | null;
  relatedResourceId?: number | null;
  relatedAnnouncementId?: number | null;
  targetSection?: string;
  actionUrl?: string;
}

export function createNotification(input: NotificationInput): number {
  const info = db.prepare(`
    INSERT INTO notifications (
      recipient_user_id, recipient_role, title, message, category,
      related_subject_id, related_resource_id, related_announcement_id,
      target_section, action_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.recipientUserId,
    input.recipientRole,
    input.title,
    input.message,
    input.category || 'general',
    input.relatedSubjectId ?? null,
    input.relatedResourceId ?? null,
    input.relatedAnnouncementId ?? null,
    input.targetSection || '',
    input.actionUrl || ''
  );
  const notificationId = Number(info.lastInsertRowid);
  emitNotificationEvent(input.recipientUserId, {
    id: notificationId,
    category: input.category || 'general',
  });
  return notificationId;
}

export function notifyAllAdmins(params: {
  title: string;
  message: string;
  category?: string;
  actionUrl?: string;
}): void {
  const admins = db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND COALESCE(account_status, 'APPROVED') = 'APPROVED'")
    .all() as Array<{ id: number }>;

  for (const adm of admins) {
    createNotification({
      recipientUserId: adm.id,
      recipientRole: 'admin',
      title: params.title,
      message: params.message,
      category: params.category || 'account_request',
      actionUrl: params.actionUrl || 'account-requests',
    });
  }
}

export function getEnrolledStudentsForSubject(
  subjectId: number,
  options?: { section?: string; studentIds?: number[] }
): Array<{ student_id: number; user_id: number; name: string; usn: string; section: string }> {
  const subject = db
    .prepare('SELECT id, department_id, semester_id FROM subjects WHERE id = ?')
    .get(subjectId) as { id: number; department_id: number; semester_id: number } | undefined;
  if (!subject) return [];

  let sql = `
    SELECT DISTINCT s.id as student_id, u.id as user_id, s.name, s.usn, s.section
    FROM students s
    JOIN users u ON u.id = s.user_id
    WHERE COALESCE(u.account_status, 'APPROVED') = 'APPROVED'
      AND (
        EXISTS (
          SELECT 1 FROM student_enrollments se
          WHERE se.student_id = s.id AND se.subject_id = ? AND se.status IN ('active', 'backlog')
        )
        OR EXISTS (
          SELECT 1 FROM academic_records ar
          WHERE ar.student_id = s.id AND ar.subject_id = ? AND COALESCE(ar.record_status, 'Active') IN ('Active', 'Backlog')
        )
        OR (
          s.department_id = ? AND s.semester_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM student_enrollments se2
            WHERE se2.student_id = s.id AND se2.subject_id = ? AND se2.status IN ('dropped', 'completed')
          )
        )
      )
  `;
  const params: Array<number | string> = [subjectId, subjectId, subject.department_id, subject.semester_id, subjectId];

  if (options?.section && options.section.trim().toUpperCase() !== 'ALL') {
    sql += ' AND upper(s.section) = ?';
    params.push(options.section.trim().toUpperCase());
  }

  const rows = db.prepare(sql).all(...params) as Array<{
    student_id: number;
    user_id: number;
    name: string;
    usn: string;
    section: string;
  }>;

  if (options?.studentIds && options.studentIds.length > 0) {
    const idSet = new Set(options.studentIds.map(Number));
    return rows.filter((r) => idSet.has(r.student_id));
  }
  return rows;
}

export function notifyEnrolledStudentsForSubject(
  subjectId: number,
  params: {
    title: string;
    message: string;
    category: string;
    relatedResourceId?: number | null;
    relatedAnnouncementId?: number | null;
    section?: string;
    studentIds?: number[];
    actionUrl?: string;
  }
): number {
  const recipients = getEnrolledStudentsForSubject(subjectId, {
    section: params.section,
    studentIds: params.studentIds,
  });

  const seenUsers = new Set<number>();
  let count = 0;
  for (const r of recipients) {
    if (seenUsers.has(r.user_id)) continue;
    seenUsers.add(r.user_id);
    createNotification({
      recipientUserId: r.user_id,
      recipientRole: 'student',
      title: params.title,
      message: params.message,
      category: params.category,
      relatedSubjectId: subjectId,
      relatedResourceId: params.relatedResourceId ?? null,
      relatedAnnouncementId: params.relatedAnnouncementId ?? null,
      targetSection: params.section || '',
      actionUrl: params.actionUrl || '',
    });
    count++;
  }
  return count;
}

export function notifySubjectAssignedFaculty(
  subjectId: number,
  params: { title: string; message: string; category?: string; actionUrl?: string }
): void {
  const facultyUsers = db.prepare(`
    SELECT DISTINCT u.id as user_id
    FROM faculty_subjects fs
    JOIN faculty f ON f.id = fs.faculty_id
    JOIN users u ON u.id = f.user_id
    WHERE fs.subject_id = ?
      AND COALESCE(fs.status, 'Active') = 'Active'
      AND COALESCE(u.account_status, 'APPROVED') = 'APPROVED'
  `).all(subjectId) as Array<{ user_id: number }>;

  for (const fu of facultyUsers) {
    createNotification({
      recipientUserId: fu.user_id,
      recipientRole: 'faculty',
      title: params.title,
      message: params.message,
      category: params.category || 'academic_update',
      relatedSubjectId: subjectId,
      actionUrl: params.actionUrl || 'students',
    });
  }
}

const router = Router();
router.use(requireAuth);

router.get('/', (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const rows = db.prepare(`
    SELECT n.*,
           sub.code as subject_code, sub.name as subject_name,
           lr.title as resource_title, lr.resource_type, lr.external_url as resource_url
    FROM notifications n
    LEFT JOIN subjects sub ON sub.id = n.related_subject_id
    LEFT JOIN learning_resources lr ON lr.id = n.related_resource_id
    WHERE n.recipient_user_id = ?
    ORDER BY n.is_read ASC, n.id DESC
    LIMIT 60
  `).all(userId);

  const unreadCount = (
    db.prepare('SELECT COUNT(*) as c FROM notifications WHERE recipient_user_id = ? AND is_read = 0').get(userId) as { c: number }
  ).c;

  res.json({ notifications: rows, unreadCount });
});

router.post('/:id/read', (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, recipient_user_id FROM notifications WHERE id = ?').get(id) as
    | { id: number; recipient_user_id: number }
    | undefined;

  if (!existing || existing.recipient_user_id !== req.user!.id) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }

  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = COALESCE(read_at, datetime('now'))
    WHERE id = ?
  `).run(id);

  res.json({ ok: true });
});

router.post('/read-all', (req: AuthenticatedRequest, res) => {
  db.prepare(`
    UPDATE notifications
    SET is_read = 1, read_at = COALESCE(read_at, datetime('now'))
    WHERE recipient_user_id = ? AND is_read = 0
  `).run(req.user!.id);

  res.json({ ok: true });
});

export default router;
