import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export type UserRole = 'admin' | 'faculty' | 'student';

export interface AuthUser {
  id: number;
  email: string;
  role: UserRole;
  name: string;
  tv?: number;
  is_activated?: boolean;
  must_change_password?: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

const FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || FALLBACK_SECRET;
}

export function signToken(user: AuthUser): string {
  const payload = {
    id: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
    tv: Number(user.tv ?? 1),
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthUser & { exp: number };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return {
      id: parsed.id,
      email: parsed.email,
      role: parsed.role,
      name: parsed.name,
      tv: Number(parsed.tv ?? 1),
    };
  } catch {
    return null;
  }
}

const TEMP_PASSWORD_ALLOWED_PATHS = new Set([
  '/api/auth/change-password',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/system/mode',
]);

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice(7).trim();
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const dbUser = db
    .prepare(
      'SELECT id, email, role, name, account_status, rejection_reason, is_activated, must_change_password, token_version FROM users WHERE id = ?'
    )
    .get(user.id) as
    | {
        id: number;
        email: string;
        role: UserRole;
        name: string;
        account_status?: string;
        rejection_reason?: string;
        is_activated?: number;
        must_change_password?: number;
        token_version?: number;
      }
    | undefined;

  if (!dbUser) {
    res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
    return;
  }

  if (Number(dbUser.token_version ?? 1) !== Number(user.tv ?? 1)) {
    res.status(401).json({ error: 'Your session is no longer valid. Please sign in again.' });
    return;
  }

  const status = dbUser.account_status || 'APPROVED';
  if (status === 'PENDING') {
    res.status(403).json({ error: 'Your account is pending admin approval.' });
    return;
  }
  if (status === 'REJECTED') {
    res.status(403).json({ error: 'Your account registration was rejected.' });
    return;
  }
  if (status === 'SUSPENDED') {
    res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
    return;
  }

  const isActivated = Boolean(dbUser.is_activated ?? 1);
  const mustChangePassword = Boolean(dbUser.must_change_password ?? 0);

  if (!isActivated && !mustChangePassword) {
    res.status(403).json({
      error: 'Account activation is required before accessing LearnPredict.',
      code: 'ACCOUNT_NOT_ACTIVATED',
    });
    return;
  }

  const cleanPath = (req.originalUrl || '').split('?')[0];
  if (mustChangePassword && !TEMP_PASSWORD_ALLOWED_PATHS.has(cleanPath)) {
    res.status(403).json({
      error: 'You must set a new permanent password before accessing your dashboard.',
      code: 'PASSWORD_CHANGE_REQUIRED',
    });
    return;
  }

  req.user = {
    id: dbUser.id,
    email: dbUser.email,
    role: dbUser.role,
    name: dbUser.name,
    tv: Number(dbUser.token_version ?? 1),
    is_activated: isActivated,
    must_change_password: mustChangePassword,
  };
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }
    next();
  };
}

export function getFacultyByUserId(userId: number) {
  return db.prepare(`
    SELECT f.*, d.code as department_code, d.name as department_name
    FROM faculty f
    JOIN departments d ON d.id = f.department_id
    WHERE f.user_id = ?
  `).get(userId) as {
    id: number;
    user_id: number;
    name: string;
    employee_id: string;
    email: string;
    department_id: number;
    department_code: string;
    department_name: string;
    designation: string;
  } | undefined;
}

export function getStudentByUserId(userId: number) {
  return db.prepare(`
    SELECT s.*, d.code as department_code, d.name as department_name,
           sem.number as semester_number, sem.name as semester_name,
           ay.label as academic_year_label
    FROM students s
    JOIN departments d ON d.id = s.department_id
    JOIN semesters sem ON sem.id = s.semester_id
    JOIN academic_years ay ON ay.id = s.academic_year_id
    WHERE s.user_id = ?
  `).get(userId) as {
    id: number;
    user_id: number;
    name: string;
    usn: string;
    email: string;
    department_id: number;
    department_code: string;
    department_name: string;
    semester_id: number;
    semester_number: number;
    semester_name: string;
    section: string;
    academic_year_id: number;
    academic_year_label: string;
  } | undefined;
}
