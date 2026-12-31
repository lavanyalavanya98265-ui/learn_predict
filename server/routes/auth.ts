import { Router, type Request } from 'express';
import {
  db,
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  generateRawToken,
  hashAccountToken,
  logActivity,
  getDataMode,
  deriveBatchFromSemesterNumber,
} from '../db.ts';
import {
  signToken,
  requireAuth,
  getFacultyByUserId,
  getStudentByUserId,
  type AuthenticatedRequest,
} from '../auth.ts';
import { notifyAllAdmins } from '../notifications.ts';
import {
  isEmailConfigured,
  resolveAppBaseUrl,
  resolveEffectiveEmailConfig,
  sendAccountCreatedActivationEmail,
  sendPasswordResetEmail,
} from '../email.ts';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const rateBuckets = new Map<string, number[]>();

function isRateLimited(key: string, maxRequests = 5, windowMs = 15 * 60_000): boolean {
  const now = Date.now();
  const timestamps = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (timestamps.length >= maxRequests) {
    rateBuckets.set(key, timestamps);
    return true;
  }
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return false;
}

export function issueSingleUseToken(
  userId: number,
  tokenType: 'activation' | 'password_reset',
  ttlMinutes: number
): string {
  const rawToken = generateRawToken();
  const tokenHash = hashAccountToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000).toISOString();

  db.prepare(
    "UPDATE account_tokens SET used_at = datetime('now') WHERE user_id = ? AND token_type = ? AND used_at IS NULL"
  ).run(userId, tokenType);

  db.prepare(`
    INSERT INTO account_tokens (user_id, token_hash, token_type, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(userId, tokenHash, tokenType, expiresAt);

  return rawToken;
}

function getDepartmentNameForUser(userId: number, role: string): string | undefined {
  if (role === 'student') {
    const row = db
      .prepare('SELECT d.name FROM students s JOIN departments d ON d.id = s.department_id WHERE s.user_id = ?')
      .get(userId) as { name: string } | undefined;
    return row?.name;
  }
  if (role === 'faculty') {
    const row = db
      .prepare('SELECT d.name FROM faculty f JOIN departments d ON d.id = f.department_id WHERE f.user_id = ?')
      .get(userId) as { name: string } | undefined;
    return row?.name;
  }
  return undefined;
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

router.get('/registration-options', (_req, res) => {
  const departments = db.prepare('SELECT id, code, name FROM departments ORDER BY code ASC').all();
  const semesters = db.prepare(`
    SELECT sem.id, sem.number, sem.name, sem.academic_year_id,
           COALESCE(NULLIF(sem.academic_session, ''), '2026-27') as academic_session,
           ay.label as academic_year_label, ay.year_number
    FROM semesters sem
    LEFT JOIN academic_years ay ON ay.id = sem.academic_year_id
    ORDER BY sem.number ASC
  `).all();
  const academicYears = db
    .prepare('SELECT id, label, year_number, is_current FROM academic_years ORDER BY year_number ASC, id ASC')
    .all();
  const regulations = db
    .prepare("SELECT id, code, name, effective_from_batch, is_default FROM academic_regulations WHERE status = 'Active' ORDER BY is_default DESC, code ASC")
    .all();
  const sessions = db
    .prepare('SELECT id, code, name, is_current, status FROM academic_sessions ORDER BY is_current DESC, code DESC')
    .all();
  const admissionBatches = ['2022-2026', '2023-2027', '2024-2028', '2025-2029', '2026-2030'];
  res.json({
    mode: getDataMode().mode,
    departments,
    semesters,
    academicYears,
    regulations,
    sessions,
    admissionBatches,
  });
});

router.post('/register/student', (req, res) => {
  const body = req.body as Record<string, unknown>;
  if (body.role && String(body.role).toLowerCase() === 'admin') {
    res.status(403).json({ error: 'Admin accounts cannot be created through public registration.' });
    return;
  }

  const fullName = String(body.fullName || body.name || '').trim();
  const usn = String(body.usn || body.studentId || '').trim().toUpperCase();
  const email = String(body.email || '').trim().toLowerCase();
  const departmentId = Number(body.departmentId || body.department_id);
  const semesterId = Number(body.semesterId || body.semester_id);
  const section = String(body.section || 'A').trim().toUpperCase();
  const academicYearId = Number(body.academicYearId || body.academic_year_id);
  const admissionBatchInput = String(body.admissionBatch || body.admission_batch || '').trim();
  const regulationInput = String(body.regulation || '').trim().toUpperCase();
  const academicSessionInput = String(body.academicSession || body.academic_session || '').trim();
  const password = String(body.password || '');
  const confirmPassword = String(body.confirmPassword || '');

  if (!fullName || !usn || !email || !departmentId || !semesterId || !section || !password) {
    res.status(400).json({ error: 'All student registration fields are required.' });
    return;
  }
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'Password and Confirm Password do not match.' });
    return;
  }

  const dept = db.prepare('SELECT id, code, name FROM departments WHERE id = ?').get(departmentId) as
    | { id: number; code: string; name: string }
    | undefined;
  const sem = db.prepare('SELECT id, number, name, academic_year_id, academic_session FROM semesters WHERE id = ?').get(semesterId) as
    | { id: number; number: number; name: string; academic_year_id: number | null; academic_session?: string }
    | undefined;

  // Automatically associate semester with its Engineering Academic Year when configured
  const resolvedYearId = sem?.academic_year_id || academicYearId;
  const ay = resolvedYearId
    ? (db.prepare('SELECT id, label FROM academic_years WHERE id = ?').get(resolvedYearId) as { id: number; label: string } | undefined)
    : undefined;

  if (!dept || !sem || !ay) {
    res.status(400).json({ error: 'Selected department, semester, or academic year was not found.' });
    return;
  }

  const resolvedBatch = admissionBatchInput || deriveBatchFromSemesterNumber(sem.number);
  const resolvedRegulation = regulationInput || 'R2022';
  const resolvedSession = academicSessionInput || sem.academic_session || '2026-27';

  try {
    const result = db.transaction(() => {
      const existingUser = db.prepare('SELECT id, account_status FROM users WHERE lower(email) = ?').get(email) as
        | { id: number; account_status?: string }
        | undefined;
      if (existingUser) {
        if (existingUser.account_status === 'PENDING') {
          throw new Error('A registration request with this email is already pending admin approval.');
        }
        throw new Error('This email address is already registered.');
      }

      const pendingUsnReq = db
        .prepare("SELECT id FROM account_requests WHERE request_role = 'student' AND upper(identifier) = ? AND status = 'PENDING'")
        .get(usn) as { id: number } | undefined;
      if (pendingUsnReq) {
        throw new Error(`A pending registration already exists for USN ${usn}.`);
      }

      const existingStudent = db
        .prepare('SELECT id, user_id, email FROM students WHERE upper(usn) = ?')
        .get(usn) as { id: number; user_id: number | null; email: string } | undefined;

      let linkedStudentId: number | null = null;
      if (existingStudent) {
        if (existingStudent.user_id !== null) {
          throw new Error(`USN ${usn} is already registered to an existing student account.`);
        }
        linkedStudentId = existingStudent.id;
      }

      const passwordHash = hashPassword(password);
      const userId = Number(
        db.prepare(`
          INSERT INTO users (email, password_hash, role, name, account_status, updated_at)
          VALUES (?, ?, 'student', ?, 'PENDING', datetime('now'))
        `).run(email, passwordHash, fullName).lastInsertRowid
      );

      const requestId = Number(
        db.prepare(`
          INSERT INTO account_requests (
            user_id, request_role, full_name, identifier, email,
            department_id, semester_id, section, academic_year_id,
            admission_batch, regulation, academic_session,
            linked_student_id, status
          ) VALUES (?, 'student', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
        `).run(
          userId, fullName, usn, email, dept.id, sem.id, section, ay.id,
          resolvedBatch, resolvedRegulation, resolvedSession, linkedStudentId
        ).lastInsertRowid
      );

      notifyAllAdmins({
        title: 'New Student Registration Request',
        message: `${fullName} (${usn}, ${dept.code} · ${sem.name} · ${resolvedBatch}) requested a student account.${linkedStudentId ? ' Matches existing academic record.' : ''}`,
        category: 'account_request',
        actionUrl: 'account-requests',
      });

      logActivity(
        userId,
        fullName,
        'student',
        'Student Registration Submitted',
        `${fullName} (${usn}, ${dept.code}) awaiting admin approval.`
      );

      return { requestId, linkedExistingRecord: Boolean(linkedStudentId) };
    })();

    res.status(201).json({
      ...result,
      status: 'PENDING',
      message:
        'Your student account registration has been submitted successfully. Please wait for admin approval. You will be able to log in after your account is approved.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to submit registration.' });
  }
});

router.post('/register/faculty', (req, res) => {
  const body = req.body as Record<string, unknown>;
  if (body.role && String(body.role).toLowerCase() === 'admin') {
    res.status(403).json({ error: 'Admin accounts cannot be created through public registration.' });
    return;
  }

  const fullName = String(body.fullName || body.name || '').trim();
  const facultyId = String(body.facultyId || body.employee_id || '').trim().toUpperCase();
  const email = String(body.email || '').trim().toLowerCase();
  const departmentId = Number(body.departmentId || body.department_id);
  const designation = String(body.designation || '').trim();
  const password = String(body.password || '');
  const confirmPassword = String(body.confirmPassword || '');

  if (!fullName || !facultyId || !email || !departmentId || !designation || designation.toLowerCase() === 'other' || !password) {
    res.status(400).json({ error: 'All faculty registration fields and a valid designation are required.' });
    return;
  }
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'Password and Confirm Password do not match.' });
    return;
  }

  const dept = db.prepare('SELECT id, code, name FROM departments WHERE id = ?').get(departmentId) as
    | { id: number; code: string; name: string }
    | undefined;
  if (!dept) {
    res.status(400).json({ error: 'Selected department was not found.' });
    return;
  }

  try {
    const result = db.transaction(() => {
      const existingUser = db.prepare('SELECT id, account_status FROM users WHERE lower(email) = ?').get(email) as
        | { id: number; account_status?: string }
        | undefined;
      if (existingUser) {
        if (existingUser.account_status === 'PENDING') {
          throw new Error('A registration request with this email is already pending admin approval.');
        }
        throw new Error('This email address is already registered.');
      }

      const pendingFacReq = db
        .prepare("SELECT id FROM account_requests WHERE request_role = 'faculty' AND upper(identifier) = ? AND status = 'PENDING'")
        .get(facultyId) as { id: number } | undefined;
      if (pendingFacReq) {
        throw new Error(`A pending registration already exists for Faculty ID ${facultyId}.`);
      }

      const existingFaculty = db
        .prepare('SELECT id, user_id FROM faculty WHERE upper(employee_id) = ?')
        .get(facultyId) as { id: number; user_id: number | null } | undefined;

      let linkedFacultyId: number | null = null;
      if (existingFaculty) {
        if (existingFaculty.user_id !== null) {
          throw new Error(`Faculty ID ${facultyId} is already registered to an active faculty account.`);
        }
        linkedFacultyId = existingFaculty.id;
      }

      const passwordHash = hashPassword(password);
      const userId = Number(
        db.prepare(`
          INSERT INTO users (email, password_hash, role, name, account_status, updated_at)
          VALUES (?, ?, 'faculty', ?, 'PENDING', datetime('now'))
        `).run(email, passwordHash, fullName).lastInsertRowid
      );

      const requestId = Number(
        db.prepare(`
          INSERT INTO account_requests (
            user_id, request_role, full_name, identifier, email,
            department_id, designation, linked_faculty_id, status
          ) VALUES (?, 'faculty', ?, ?, ?, ?, ?, ?, 'PENDING')
        `).run(userId, fullName, facultyId, email, dept.id, designation, linkedFacultyId).lastInsertRowid
      );

      notifyAllAdmins({
        title: 'New Faculty Registration Request',
        message: `${fullName} (${facultyId}, ${dept.code} · ${designation}) requested a faculty account.`,
        category: 'account_request',
        actionUrl: 'account-requests',
      });

      logActivity(
        userId,
        fullName,
        'faculty',
        'Faculty Registration Submitted',
        `${fullName} (${facultyId}, ${dept.code}) awaiting admin approval.`
      );

      return { requestId };
    })();

    res.status(201).json({
      ...result,
      status: 'PENDING',
      message:
        'Your faculty registration has been submitted successfully. Your account is waiting for admin approval.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to submit registration.' });
  }
});

router.post('/login', (req, res) => {
  const { email, password, role } = req.body as {
    email?: string;
    password?: string;
    role?: string;
  };

  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(normalizedEmail) as
    | {
        id: number;
        email: string;
        password_hash: string;
        role: 'admin' | 'faculty' | 'student';
        name: string;
        account_status?: string;
        rejection_reason?: string;
        is_activated?: number;
        must_change_password?: number;
        temp_password_expires_at?: string | null;
        token_version?: number;
        created_at?: string;
      }
    | undefined;

  if (!user) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const status = user.account_status || 'APPROVED';
  const isActivated = Boolean(user.is_activated ?? 1);
  const mustChangePassword = Boolean(user.must_change_password ?? 0);

  if (status === 'APPROVED' && !isActivated && !mustChangePassword) {
    res.status(403).json({
      error:
        'Your account has not been activated yet. Please check your email for the activation link and set your password before signing in.',
      code: 'ACCOUNT_NOT_ACTIVATED',
      canResendActivation: true,
      email: user.email,
    });
    return;
  }

  if (!verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (status === 'PENDING') {
    res.status(403).json({
      error: 'Your account is pending admin approval. You will be able to sign in once approved.',
      account_status: 'PENDING',
    });
    return;
  }
  if (status === 'REJECTED') {
    res.status(403).json({
      error: `Your account registration was rejected.${user.rejection_reason ? ` Reason: ${user.rejection_reason}` : ''}`,
      account_status: 'REJECTED',
    });
    return;
  }
  if (status === 'SUSPENDED') {
    res.status(403).json({
      error: 'Your account has been suspended by an administrator. Please contact the admin office.',
      account_status: 'SUSPENDED',
    });
    return;
  }

  if (mustChangePassword && user.temp_password_expires_at) {
    const expMs = new Date(user.temp_password_expires_at).getTime();
    if (Number.isFinite(expMs) && Date.now() > expMs) {
      res.status(403).json({
        error:
          'Your temporary password has expired. Please use Forgot Password or ask an administrator to resend your activation email.',
        code: 'TEMP_PASSWORD_EXPIRED',
        canResendActivation: true,
      });
      return;
    }
  }

  if (role && role !== user.role) {
    res.status(403).json({
      error: `Account belongs to role "${user.role}". Please select the ${user.role} role tab to sign in.`,
    });
    return;
  }

  const token = signToken({
    id: user.id,
    email: user.email,
    role: user.role,
    name: user.name,
    tv: Number(user.token_version ?? 1),
  });

  logActivity(
    user.id,
    user.name,
    user.role,
    'Signed In',
    mustChangePassword
      ? `${user.role.toUpperCase()} signed in using temporary password (password change required).`
      : `${user.role.toUpperCase()} portal session started.`
  );

  let profile: unknown = null;
  if (user.role === 'faculty') profile = getFacultyByUserId(user.id);
  if (user.role === 'student') profile = getStudentByUserId(user.id);

  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      name: user.name,
      account_status: status,
      is_activated: isActivated,
      must_change_password: mustChangePassword,
      created_at: user.created_at,
      profile,
    },
  });
});

router.get('/validate-token', (req, res) => {
  const rawToken = String(req.query.token || '').trim();
  const tokenType = String(req.query.type || '').trim();
  if (!rawToken || (tokenType !== 'activation' && tokenType !== 'password_reset')) {
    res.status(400).json({ valid: false, error: 'Invalid or missing verification link.' });
    return;
  }

  const tokenHash = hashAccountToken(rawToken);
  const row = db
    .prepare(`
      SELECT t.id, t.user_id, t.token_type, t.expires_at, t.used_at,
             u.name, u.email, u.role, COALESCE(u.account_status, 'APPROVED') as account_status
      FROM account_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ? AND t.token_type = ?
    `)
    .get(tokenHash, tokenType) as
    | {
        id: number;
        user_id: number;
        token_type: string;
        expires_at: string;
        used_at: string | null;
        name: string;
        email: string;
        role: 'admin' | 'faculty' | 'student';
        account_status: string;
      }
    | undefined;

  if (!row) {
    res.status(400).json({ valid: false, error: 'This link is invalid or has already been replaced.' });
    return;
  }
  if (row.used_at) {
    res.status(400).json({ valid: false, error: 'This link has already been used. Please sign in or request a new link.' });
    return;
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ valid: false, error: 'This link has expired. Please request a new link.' });
    return;
  }
  if (row.account_status !== 'APPROVED') {
    res.status(403).json({ valid: false, error: 'This account is not active. Please contact your administrator.' });
    return;
  }

  res.json({
    valid: true,
    type: row.token_type,
    user: {
      name: row.name,
      email: row.email,
      role: row.role,
    },
  });
});

router.post('/activate-account', (req, res) => {
  const { token, password, confirmPassword } = req.body as {
    token?: string;
    password?: string;
    confirmPassword?: string;
  };

  const rawToken = String(token || '').trim();
  const pwd = String(password || '');
  const confirm = String(confirmPassword || '');

  if (!rawToken) {
    res.status(400).json({ error: 'Activation token is required.' });
    return;
  }
  const strengthError = validatePasswordStrength(pwd);
  if (strengthError) {
    res.status(400).json({ error: strengthError });
    return;
  }
  if (pwd !== confirm) {
    res.status(400).json({ error: 'Password and Confirm Password do not match.' });
    return;
  }

  const tokenHash = hashAccountToken(rawToken);

  try {
    const result = db.transaction(() => {
      const row = db
        .prepare(`
          SELECT t.id, t.user_id, t.expires_at, t.used_at,
                 u.name, u.email, u.role, COALESCE(u.account_status, 'APPROVED') as account_status
          FROM account_tokens t
          JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = ? AND t.token_type = 'activation'
        `)
        .get(tokenHash) as
        | {
            id: number;
            user_id: number;
            expires_at: string;
            used_at: string | null;
            name: string;
            email: string;
            role: 'admin' | 'faculty' | 'student';
            account_status: string;
          }
        | undefined;

      if (!row) {
        throw new Error('Activation link is invalid or has been replaced.');
      }
      if (row.used_at) {
        throw new Error('This activation link has already been used. Please sign in with your password.');
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new Error('This activation link has expired. Please request a new activation email.');
      }
      if (row.account_status !== 'APPROVED') {
        throw new Error('This account is not active. Please contact your administrator.');
      }

      db.prepare(`
        UPDATE users
        SET password_hash = ?,
            is_activated = 1,
            activated_at = COALESCE(activated_at, datetime('now')),
            must_change_password = 0,
            temp_password_expires_at = NULL,
            token_version = COALESCE(token_version, 1) + 1,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(hashPassword(pwd), row.user_id);

      db.prepare("UPDATE account_tokens SET used_at = datetime('now') WHERE user_id = ? AND token_type = 'activation' AND used_at IS NULL")
        .run(row.user_id);

      logActivity(row.user_id, row.name, row.role, 'Activated Account', `Account activated and password configured for ${row.email}.`);
      return { email: row.email, role: row.role, name: row.name };
    })();

    res.json({
      ok: true,
      ...result,
      message: 'Your account is now active. You can sign in using your email and new password.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to activate account.' });
  }
});

router.post('/resend-activation', async (req, res) => {
  const email = String((req.body as { email?: string })?.email || '').trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const ip = getClientIp(req);
  if (isRateLimited(`resend-act:${ip}:${email}`, 5, 15 * 60_000) || isRateLimited(`resend-act-ip:${ip}`, 25, 15 * 60_000)) {
    res.status(429).json({ error: 'Too many activation email requests. Please wait a few minutes before trying again.' });
    return;
  }

  if (!isEmailConfigured()) {
    const issue = resolveEffectiveEmailConfig().configIssue || 'Email delivery is not configured on this server (SMTP_HOST missing).';
    res.status(503).json({
      error: issue,
      status: 'NOT_CONFIGURED',
    });
    return;
  }

  const user = db
    .prepare(
      "SELECT id, name, email, role, COALESCE(account_status, 'APPROVED') as account_status, COALESCE(is_activated, 1) as is_activated FROM users WHERE lower(email) = ?"
    )
    .get(email) as
    | { id: number; name: string; email: string; role: string; account_status: string; is_activated: number }
    | undefined;

  if (user && user.account_status === 'APPROVED' && user.is_activated === 0) {
    const rawToken = issueSingleUseToken(user.id, 'activation', 24 * 60);
    const activationUrl = `${resolveAppBaseUrl(req)}/?action=activate&token=${encodeURIComponent(rawToken)}`;
    const delivery = await sendAccountCreatedActivationEmail({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      departmentName: getDepartmentNameForUser(user.id, user.role),
      activationUrl,
      expiryHours: 24,
    });
    if (!delivery.sent) {
      res.status(502).json({
        error: `Failed to send activation email: ${delivery.error || 'SMTP delivery failed.'}`,
        emailDelivery: delivery,
      });
      return;
    }
    logActivity(user.id, user.name, user.role, 'Resent Activation Email', `Activation email re-issued to ${user.email}.`);
  }

  res.json({
    ok: true,
    message: 'If this email belongs to an unactivated account, a fresh activation link has been sent.',
  });
});

router.post('/forgot-password', async (req, res) => {
  const email = String((req.body as { email?: string })?.email || '').trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const ip = getClientIp(req);
  if (isRateLimited(`forgot:${ip}:${email}`, 5, 15 * 60_000) || isRateLimited(`forgot-ip:${ip}`, 30, 15 * 60_000)) {
    res.status(429).json({ error: 'Too many password reset requests. Please try again in 15 minutes.' });
    return;
  }

  if (!isEmailConfigured()) {
    const issue = resolveEffectiveEmailConfig().configIssue || 'SMTP server is not configured (SMTP_HOST missing).';
    db.prepare(`
      INSERT INTO email_delivery_logs (recipient_user_id, recipient_email, email_type, subject, status, error_message)
      VALUES (NULL, ?, 'password_reset', 'LearnPredict Password Reset Request', 'NOT_CONFIGURED', ?)
    `).run(email, issue);
    res.status(503).json({
      error: `Password reset emails cannot be sent yet: ${issue}`,
      status: 'NOT_CONFIGURED',
    });
    return;
  }

  const user = db
    .prepare("SELECT id, name, email, role, COALESCE(account_status, 'APPROVED') as account_status FROM users WHERE lower(email) = ?")
    .get(email) as { id: number; name: string; email: string; role: string; account_status: string } | undefined;

  if (user && user.account_status === 'APPROVED') {
    const rawToken = issueSingleUseToken(user.id, 'password_reset', 30);
    const resetUrl = `${resolveAppBaseUrl(req)}/?action=reset-password&token=${encodeURIComponent(rawToken)}`;
    const delivery = await sendPasswordResetEmail({
      userId: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      resetUrl,
      expiryMinutes: 30,
    });
    if (!delivery.sent) {
      res.status(502).json({
        error: `Failed to deliver password reset email: ${delivery.error || 'SMTP delivery error.'}`,
        status: delivery.status,
      });
      return;
    }
    logActivity(user.id, user.name, user.role, 'Requested Password Reset', `Password reset link emailed to ${user.email}.`);
  }

  res.json({
    ok: true,
    message: 'If an active account exists for this email address, password reset instructions have been sent.',
  });
});

router.post('/reset-password', (req, res) => {
  const { token, password, confirmPassword } = req.body as {
    token?: string;
    password?: string;
    confirmPassword?: string;
  };

  const rawToken = String(token || '').trim();
  const pwd = String(password || '');
  const confirm = String(confirmPassword || '');

  if (!rawToken) {
    res.status(400).json({ error: 'Reset token is required.' });
    return;
  }
  const strengthError = validatePasswordStrength(pwd);
  if (strengthError) {
    res.status(400).json({ error: strengthError });
    return;
  }
  if (pwd !== confirm) {
    res.status(400).json({ error: 'New Password and Confirm Password do not match.' });
    return;
  }

  const tokenHash = hashAccountToken(rawToken);

  try {
    const result = db.transaction(() => {
      const row = db
        .prepare(`
          SELECT t.id, t.user_id, t.expires_at, t.used_at,
                 u.name, u.email, u.role, COALESCE(u.account_status, 'APPROVED') as account_status
          FROM account_tokens t
          JOIN users u ON u.id = t.user_id
          WHERE t.token_hash = ? AND t.token_type = 'password_reset'
        `)
        .get(tokenHash) as
        | {
            id: number;
            user_id: number;
            expires_at: string;
            used_at: string | null;
            name: string;
            email: string;
            role: 'admin' | 'faculty' | 'student';
            account_status: string;
          }
        | undefined;

      if (!row) {
        throw new Error('Password reset link is invalid or has been replaced.');
      }
      if (row.used_at) {
        throw new Error('This password reset link has already been used. Please request a new reset email.');
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new Error('This password reset link has expired. Please request a new password reset.');
      }
      if (row.account_status !== 'APPROVED') {
        throw new Error('This account is suspended or inactive and cannot reset its password.');
      }

      db.prepare(`
        UPDATE users
        SET password_hash = ?,
            is_activated = 1,
            activated_at = COALESCE(activated_at, datetime('now')),
            must_change_password = 0,
            temp_password_expires_at = NULL,
            token_version = COALESCE(token_version, 1) + 1,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(hashPassword(pwd), row.user_id);

      db.prepare("UPDATE account_tokens SET used_at = datetime('now') WHERE user_id = ? AND token_type = 'password_reset' AND used_at IS NULL")
        .run(row.user_id);

      logActivity(row.user_id, row.name, row.role, 'Reset Password', `Password updated via secure reset link for ${row.email}.`);
      return { email: row.email, role: row.role };
    })();

    res.json({
      ok: true,
      ...result,
      message: 'Your password has been reset successfully. Please sign in with your new password.',
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reset password.' });
  }
});

router.post('/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  };

  const curr = String(currentPassword || '');
  const nextPwd = String(newPassword || '');
  const confirm = String(confirmPassword || '');

  if (!curr || !nextPwd || !confirm) {
    res.status(400).json({ error: 'Current password, new password, and confirm password are required.' });
    return;
  }
  const strengthError = validatePasswordStrength(nextPwd);
  if (strengthError) {
    res.status(400).json({ error: strengthError });
    return;
  }
  if (nextPwd !== confirm) {
    res.status(400).json({ error: 'New Password and Confirm Password do not match.' });
    return;
  }
  if (curr === nextPwd) {
    res.status(400).json({ error: 'New password must be different from your current password.' });
    return;
  }

  const dbUser = db
    .prepare('SELECT id, email, name, role, password_hash, token_version, created_at FROM users WHERE id = ?')
    .get(req.user!.id) as
    | {
        id: number;
        email: string;
        name: string;
        role: 'admin' | 'faculty' | 'student';
        password_hash: string;
        token_version?: number;
        created_at: string;
      }
    | undefined;

  if (!dbUser || !verifyPassword(curr, dbUser.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }

  const nextTokenVersion = Number(dbUser.token_version ?? 1) + 1;

  db.prepare(`
    UPDATE users
    SET password_hash = ?,
        is_activated = 1,
        activated_at = COALESCE(activated_at, datetime('now')),
        must_change_password = 0,
        temp_password_expires_at = NULL,
        token_version = ?,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(hashPassword(nextPwd), nextTokenVersion, dbUser.id);

  logActivity(dbUser.id, dbUser.name, dbUser.role, 'Changed Password', `${dbUser.role.toUpperCase()} account password updated.`);

  const refreshedToken = signToken({
    id: dbUser.id,
    email: dbUser.email,
    role: dbUser.role,
    name: dbUser.name,
    tv: nextTokenVersion,
  });

  let profile: unknown = null;
  if (dbUser.role === 'faculty') profile = getFacultyByUserId(dbUser.id);
  if (dbUser.role === 'student') profile = getStudentByUserId(dbUser.id);

  res.json({
    ok: true,
    token: refreshedToken,
    user: {
      id: dbUser.id,
      email: dbUser.email,
      role: dbUser.role,
      name: dbUser.name,
      account_status: 'APPROVED',
      is_activated: true,
      must_change_password: false,
      created_at: dbUser.created_at,
      profile,
    },
    message: 'Password updated successfully.',
  });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const meta = db
    .prepare('SELECT created_at, activated_at, is_activated, must_change_password FROM users WHERE id = ?')
    .get(user.id) as
    | { created_at: string; activated_at: string | null; is_activated: number; must_change_password: number }
    | undefined;

  let profile: unknown = null;
  if (user.role === 'faculty') profile = getFacultyByUserId(user.id);
  if (user.role === 'student') profile = getStudentByUserId(user.id);
  res.json({
    user: {
      ...user,
      account_status: 'APPROVED',
      is_activated: Boolean(meta?.is_activated ?? 1),
      must_change_password: Boolean(meta?.must_change_password ?? 0),
      created_at: meta?.created_at || null,
      activated_at: meta?.activated_at || null,
      profile,
    },
  });
});

router.post('/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  logActivity(user.id, user.name, user.role, 'Signed Out', 'Ended dashboard session.');
  res.json({ ok: true });
});

export default router;
