import { Router, type Response } from 'express';
import { db } from './db.ts';
import { requireAuth, type AuthenticatedRequest, type UserRole } from './auth.ts';

interface SSEClient {
  id: number;
  userId: number;
  role: UserRole;
  res: Response;
}

let nextClientId = 1;
const clients = new Map<number, SSEClient>();

function writeSSE(client: SSEClient, eventName: string, payload: Record<string, unknown>): void {
  try {
    client.res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  } catch {
    clients.delete(client.id);
  }
}

export function emitNotificationEvent(
  recipientUserId: number,
  payload?: { id?: number; category?: string }
): void {
  const data = {
    type: 'notification_created',
    notificationId: payload?.id ?? null,
    category: payload?.category || 'general',
    timestamp: Date.now(),
  };
  for (const client of clients.values()) {
    if (client.userId === recipientUserId) {
      writeSSE(client, 'notification_created', data);
    }
  }
}

export function emitAcademicSyncEvent(params: {
  studentId?: number;
  studentIds?: number[];
  studentUserId?: number | null;
  subjectId?: number;
  semesterId?: number;
  action: string;
  message?: string;
  notifyAdmins?: boolean;
}): void {
  const targetStudentUserIds = new Set<number>();
  if (params.studentUserId) {
    targetStudentUserIds.add(params.studentUserId);
  }
  const studentIdList: number[] = [];
  if (params.studentId) studentIdList.push(params.studentId);
  if (Array.isArray(params.studentIds)) {
    for (const sid of params.studentIds) {
      if (sid && !studentIdList.includes(sid)) studentIdList.push(sid);
    }
  }
  if (studentIdList.length > 0) {
    const placeholders = studentIdList.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT user_id FROM students WHERE id IN (${placeholders}) AND user_id IS NOT NULL`)
      .all(...studentIdList) as Array<{ user_id: number }>;
    for (const r of rows) {
      targetStudentUserIds.add(r.user_id);
    }
  }

  const facultyUserIds = new Set<number>();
  if (params.subjectId) {
    const rows = db
      .prepare(`
        SELECT DISTINCT f.user_id
        FROM faculty_subjects fs
        JOIN faculty f ON f.id = fs.faculty_id
        WHERE fs.subject_id = ?
          AND COALESCE(fs.status, 'Active') = 'Active'
          AND f.user_id IS NOT NULL
      `)
      .all(params.subjectId) as Array<{ user_id: number }>;
    for (const r of rows) {
      facultyUserIds.add(r.user_id);
    }
  }

  const payload = {
    type: 'academic_updated',
    action: params.action,
    studentId: params.studentId ?? null,
    subjectId: params.subjectId ?? null,
    semesterId: params.semesterId ?? null,
    message: params.message || '',
    timestamp: Date.now(),
  };

  for (const client of clients.values()) {
    if (client.role === 'admin' && params.notifyAdmins !== false) {
      writeSSE(client, 'academic_updated', payload);
    } else if (client.role === 'student' && targetStudentUserIds.has(client.userId)) {
      writeSSE(client, 'academic_updated', payload);
    } else if (
      client.role === 'faculty' &&
      (params.subjectId ? facultyUserIds.has(client.userId) : true)
    ) {
      writeSSE(client, 'academic_updated', payload);
    }
  }
}

export function emitGlobalAcademicRefresh(action: string): void {
  const payload = {
    type: 'academic_updated',
    action,
    timestamp: Date.now(),
  };
  for (const client of clients.values()) {
    writeSSE(client, 'academic_updated', payload);
  }
}

const router = Router();

router.get('/stream', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const clientId = nextClientId++;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const client: SSEClient = {
    id: clientId,
    userId: user.id,
    role: user.role,
    res,
  };
  clients.set(clientId, client);

  writeSSE(client, 'connected', { ok: true, userId: user.id, role: user.role, timestamp: Date.now() });

  const heartbeat = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(heartbeat);
      clients.delete(clientId);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(clientId);
  });
});

export default router;
