import crypto from 'crypto';
import { neon } from '@neondatabase/serverless';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

let cachedSql: any = null;

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function setCorsHeaders(req: any, res: any) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res: any, status: number, payload: Record<string, any>) {
  if (typeof res.status === 'function') {
    return res.status(status).json(payload);
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

function parseBody(req: any): Record<string, any> {
  if (!req?.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

function getDbUrl(): string {
  return String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      ''
  ).trim();
}

function getSql() {
  if (cachedSql) return cachedSql;
  const url = getDbUrl();
  if (!url) throw new Error('DATABASE_URL is not configured');
  cachedSql = neon(url);
  return cachedSql;
}

function getSessionSecret(): string {
  const explicit = String(process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const dbUrl = getDbUrl() || String(process.env.GOOGLE_DRIVE_SECRET || 'iqtidor-fallback-dev-secret').trim();
  return crypto.createHmac('sha256', dbUrl).update('iqtidor-session-key-v1').digest('hex');
}

function signSessionToken(payload: { uid: string; role: string; stuId?: string; supId?: string }): string {
  const now = Date.now();
  const full = {
    uid: payload.uid,
    role: payload.role,
    ...(payload.stuId ? { stuId: payload.stuId } : {}),
    ...(payload.supId ? { supId: payload.supId } : {}),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

function verifyBearerToken(authHeader: string | undefined): { uid: string; role: string; stuId?: string; supId?: string } | null {
  const raw = String(authHeader || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) return null;
  const token = raw.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.role !== 'string') return null;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return {
      uid: parsed.uid,
      role: parsed.role,
      ...(typeof parsed.stuId === 'string' ? { stuId: parsed.stuId } : {}),
      ...(typeof parsed.supId === 'string' ? { supId: parsed.supId } : {}),
    };
  } catch {
    return null;
  }
}

function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('998') && digits.length === 12) return `+${digits}`;
  if (digits.length === 9) return `+998${digits}`;
  if (digits.startsWith('8') && digits.length === 10) return `+998${digits.slice(1)}`;
  return `+${digits}`;
}

function isValidUzbekPhone(phone: string): boolean {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('998');
}

function validatePasswordStrength(password: string): { isValid: boolean; errors: string[] } {
  const pwd = String(password || '');
  const errors: string[] = [];
  if (pwd.length < 8) errors.push("Kamida 8 ta belgidan iborat bo'lishi kerak.");
  if (!/[a-zA-Zа-яА-ЯўқғҳЎҚҒҲ]/.test(pwd)) errors.push("Kamida bitta harf bo'lishi kerak.");
  if (!/[0-9]/.test(pwd)) errors.push("Kamida bitta raqam bo'lishi kerak.");
  return { isValid: errors.length === 0, errors };
}

function generateSalt(length = 16): string {
  return crypto.randomBytes(length).toString('hex');
}

function hashPassword(password: string, salt: string): string {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${password}:iqtidorli-talabalar-platform-salt`)
    .digest('hex');
}

function verifyPasswordHash(password: string, salt: string, expectedHash: string): boolean {
  const computed = hashPassword(password, salt);
  if (computed.length !== expectedHash.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(computed, 'utf8'), Buffer.from(expectedHash, 'utf8'));
  } catch {
    return false;
  }
}

function generateAutoId(length = 20): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function stripUserSecrets(user: Record<string, any>): Record<string, any> {
  const { passwordHash: _ph, salt: _s, password: _pw, ...safe } = user;
  return { ...safe, passwordHash: '', salt: '' };
}

function formatRemainingSeconds(totalSeconds: number): string {
  if (totalSeconds <= 0) return '0 soniya';
  const min = Math.floor(totalSeconds / 60);
  const sec = totalSeconds % 60;
  if (min > 0) return `${min} daqiqa ${sec > 0 ? `${sec} soniya` : ''}`.trim();
  return `${sec} soniya`;
}

async function getDoc(col: string, id: string): Promise<Record<string, any> | null> {
  const sql = getSql();
  const rows = await sql`
    SELECT id, data FROM portal_docs
    WHERE collection = ${col} AND id = ${id}
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  return { ...(rows[0].data || {}), id: rows[0].id };
}

async function upsertDoc(col: string, id: string, data: Record<string, any>): Promise<void> {
  const sql = getSql();
  const merged: Record<string, any> = { ...data, id };
  const updatedAt = typeof merged.updatedAt === 'string' ? merged.updatedAt : typeof merged.timestamp === 'string' ? merged.timestamp : '';
  const createdAt = typeof merged.createdAt === 'string' ? merged.createdAt : '';
  const isDeleted = Boolean(merged.isDeleted);
  const studentId = merged.studentId ? String(merged.studentId) : null;
  const supervisorId = merged.supervisorId ? String(merged.supervisorId) : null;
  const userId = merged.userId ? String(merged.userId) : null;
  const phone = merged.phone ? String(merged.phone) : null;

  await sql`
    INSERT INTO portal_docs (
      collection, id, data, updated_at, created_at, is_deleted,
      student_id, supervisor_id, user_id, phone
    )
    VALUES (
      ${col}, ${id}, ${JSON.stringify(merged)}::jsonb, ${updatedAt}, ${createdAt}, ${isDeleted},
      ${studentId}, ${supervisorId}, ${userId}, ${phone}
    )
    ON CONFLICT (collection, id) DO UPDATE SET
      data = EXCLUDED.data,
      updated_at = EXCLUDED.updated_at,
      created_at = CASE WHEN portal_docs.created_at = '' THEN EXCLUDED.created_at ELSE portal_docs.created_at END,
      is_deleted = EXCLUDED.is_deleted,
      student_id = EXCLUDED.student_id,
      supervisor_id = EXCLUDED.supervisor_id,
      user_id = EXCLUDED.user_id,
      phone = EXCLUDED.phone
  `;
}

async function deleteDocById(col: string, id: string): Promise<void> {
  const sql = getSql();
  await sql`DELETE FROM portal_docs WHERE collection = ${col} AND id = ${id}`;
}

async function logAuthAudit(
  actor: { id: string; fullName: string; role: string },
  action: string,
  entityType: string,
  entityId: string,
  details: string
): Promise<void> {
  try {
    const id = generateAutoId();
    await upsertDoc('auditLogs', id, {
      id,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action,
      entityType,
      entityId,
      details,
      timestamp: new Date().toISOString(),
    });
  } catch {
    // non-fatal
  }
}

async function resolveLinkedProfileIds(user: Record<string, any>): Promise<{ stuId?: string; supId?: string }> {
  const sql = getSql();
  let stuId = typeof user.studentId === 'string' && user.studentId ? user.studentId : undefined;
  let supId = typeof user.supervisorId === 'string' && user.supervisorId ? user.supervisorId : undefined;
  const userPhone = typeof user.phone === 'string' && user.phone ? user.phone : null;

  if (user.role === 'student' && !stuId) {
    const rows = await sql`
      SELECT id FROM portal_docs
      WHERE collection = 'students'
        AND NOT is_deleted
        AND (user_id = ${user.id} OR id = ${user.id} OR (${userPhone}::text IS NOT NULL AND phone = ${userPhone}))
      ORDER BY CASE WHEN user_id = ${user.id} THEN 0 WHEN id = ${user.id} THEN 1 ELSE 2 END
      LIMIT 1
    `;
    if (rows.length > 0) stuId = rows[0].id;
  } else if (user.role === 'supervisor' && !supId) {
    const rows = await sql`
      SELECT id FROM portal_docs
      WHERE collection = 'supervisors'
        AND NOT is_deleted
        AND (user_id = ${user.id} OR id = ${user.id} OR (${userPhone}::text IS NOT NULL AND phone = ${userPhone}))
      ORDER BY CASE WHEN user_id = ${user.id} THEN 0 WHEN id = ${user.id} THEN 1 ELSE 2 END
      LIMIT 1
    `;
    if (rows.length > 0) supId = rows[0].id;
  }
  return { stuId, supId };
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  if (!getDbUrl()) {
    return sendJson(res, 503, { ok: false, error: 'DATABASE_URL sozlanmagan.' });
  }

  const body = parseBody(req);
  const action = String(body.action || '').trim();
  const sql = getSql();

  try {
    if (action === 'checkSuperAdmin') {
      const rows = await sql`
        SELECT id FROM portal_docs
        WHERE collection = 'users' AND NOT is_deleted
          AND (data->>'role' = 'superAdmin' OR data->>'role' = 'admin')
          AND COALESCE((data->>'isActive')::boolean, true) = true
        LIMIT 1
      `;
      return sendJson(res, 200, { ok: true, exists: rows.length > 0 });
    }

    if (action === 'me') {
      const verified = verifyBearerToken(req.headers?.authorization);
      if (!verified) {
        return sendJson(res, 401, { ok: false, code: 'unauthorized', error: 'Sessiya muddati tugagan.' });
      }
      const fresh = await getDoc('users', verified.uid);
      if (!fresh || fresh.isActive === false || fresh.isDeleted) {
        return sendJson(res, 401, { ok: false, code: 'unauthorized', error: 'Hisob faol emas.' });
      }
      const linked = await resolveLinkedProfileIds(fresh);
      const token = signSessionToken({
        uid: fresh.id,
        role: String(fresh.role || verified.role),
        stuId: linked.stuId,
        supId: linked.supId,
      });
      return sendJson(res, 200, { ok: true, user: stripUserSecrets(fresh), token });
    }

    if (action === 'login') {
      const normalized = normalizePhone(String(body.phone || ''));
      const password = String(body.password || '');
      if (!normalized || normalized === '+') {
        return sendJson(res, 400, { ok: false, error: 'Telefon raqami kiritilmadi.' });
      }
      if (!password) {
        return sendJson(res, 400, { ok: false, error: 'Parol kiritilmadi.' });
      }

      const attemptDocId = `phone_${normalized.replace(/\D/g, '')}`;
      const attemptDoc = await getDoc('loginAttempts', attemptDocId);
      if (attemptDoc?.lockedUntil) {
        const lockMs = new Date(attemptDoc.lockedUntil).getTime();
        const diff = lockMs - Date.now();
        if (diff > 0) {
          return sendJson(res, 429, {
            ok: false,
            error: `Xavfsizlik himoyasi: ketma-ket ${MAX_FAILED_LOGIN_ATTEMPTS} marta noto‘g‘ri parol kiritilgani sababli ushbu hisobga kirish vaqtincha to‘xtatildi. Qayta urinish uchun ${formatRemainingSeconds(Math.ceil(diff / 1000))} kuting.`,
          });
        }
      }

      const userRows = await sql`
        SELECT id, data FROM portal_docs
        WHERE collection = 'users' AND phone = ${normalized}
        LIMIT 5
      `;
      let user: Record<string, any> | null = null;
      if (userRows.length > 0) {
        const activeRow = userRows.find((r: any) => !r.data?.isDeleted && r.data?.isActive !== false) || userRows[0];
        user = { ...(activeRow.data || {}), id: activeRow.id };
      }

      if (user?.isDeleted) {
        if (user.role === 'student') {
          const sRows = await sql`
            SELECT id, data FROM portal_docs
            WHERE collection = 'students' AND phone = ${normalized}
            LIMIT 1
          `;
          if (sRows.length > 0 && !sRows[0].data?.isDeleted) {
            user.isDeleted = false;
            user.isActive = true;
          }
        } else if (user.role === 'supervisor') {
          const supRows = await sql`
            SELECT id, data FROM portal_docs
            WHERE collection = 'supervisors' AND phone = ${normalized}
            LIMIT 1
          `;
          if (supRows.length > 0 && !supRows[0].data?.isDeleted) {
            user.isDeleted = false;
            user.isActive = true;
          }
        }
      }

      if (!user) {
        const currentFailed = Number(attemptDoc?.failedCount || 0) + 1;
        const lockedUntil =
          currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS
            ? new Date(Date.now() + LOGIN_LOCKOUT_DURATION_MS).toISOString()
            : null;
        await upsertDoc('loginAttempts', attemptDocId, {
          phone: normalized,
          failedCount: currentFailed,
          lockedUntil,
          lastFailedAt: new Date().toISOString(),
        });
        if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
          return sendJson(res, 429, {
            ok: false,
            error: `Ketma-ket ${MAX_FAILED_LOGIN_ATTEMPTS} marta noto‘g‘ri ma’lumot kiritildi! Xavfsizlik yuzasidan tizimga kirish 15 daqiqaga bloklandi.`,
          });
        }
        const remaining = MAX_FAILED_LOGIN_ATTEMPTS - currentFailed;
        return sendJson(res, 401, {
          ok: false,
          error: `Telefon raqami yoki parol noto‘g‘ri. (Xavfsizlik ogohlantirishi: yana ${remaining} ta urinish qoldi)`,
        });
      }

      if (user.isActive === false || user.isDeleted) {
        return sendJson(res, 403, {
          ok: false,
          error: "Ushbu hisob ma'muriyat tomonidan vaqtincha bloklangan yoki o‘chirilgan.",
        });
      }

      let valid = false;
      if (user.passwordHash && user.salt) {
        valid = verifyPasswordHash(password, String(user.salt), String(user.passwordHash));
      } else {
        let matchesInitial = false;
        if ((user.role === 'superAdmin' || user.role === 'admin') && (password === 'Admin2024!' || password === 'admin123')) {
          matchesInitial = true;
        } else if (user.role === 'supervisor' && (password === 'Rahbar2024!' || password === 'rahbar123')) {
          matchesInitial = true;
        } else if (user.role === 'student' && (password === 'Talaba2024!' || password === 'Magistr2024!' || password === 'talaba123')) {
          matchesInitial = true;
        }
        if (matchesInitial) {
          valid = true;
          const newSalt = generateSalt();
          const newHash = hashPassword(password, newSalt);
          user.salt = newSalt;
          user.passwordHash = newHash;
        }
      }

      if (!valid) {
        const currentFailed = Number(attemptDoc?.failedCount || 0) + 1;
        let lockedUntil: string | null = null;
        if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
          lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_DURATION_MS).toISOString();
          await logAuthAudit(
            { id: user.id, fullName: String(user.fullName || ''), role: String(user.role || 'student') },
            "Xavfsizlik ogohlantirishi: Hisob bloklandi",
            'users',
            user.id,
            `Ketma-ket 5 marta noto'g'ri parol terildi. Brute-force himoyasi faollashdi (15 daqiqa blok).`
          );
        }
        await upsertDoc('loginAttempts', attemptDocId, {
          phone: normalized,
          failedCount: currentFailed,
          lockedUntil,
          lastFailedAt: new Date().toISOString(),
        });
        if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
          return sendJson(res, 429, {
            ok: false,
            error: `Ketma-ket ${MAX_FAILED_LOGIN_ATTEMPTS} marta noto‘g‘ri parol kiritildi! Xavfsizlik yuzasidan hisobga kirish 15 daqiqaga bloklandi.`,
          });
        }
        const remaining = MAX_FAILED_LOGIN_ATTEMPTS - currentFailed;
        return sendJson(res, 401, {
          ok: false,
          error: `Telefon raqami yoki parol noto‘g‘ri. (Xavfsizlik ogohlantirishi: yana ${remaining} ta urinish qoldi)`,
        });
      }

      await deleteDocById('loginAttempts', attemptDocId).catch(() => {});
      const nowIso = new Date().toISOString();
      user.lastLoginAt = nowIso;
      user.updatedAt = nowIso;
      await upsertDoc('users', user.id, user);

      const linked = await resolveLinkedProfileIds(user);
      const token = signSessionToken({
        uid: user.id,
        role: String(user.role || 'student'),
        stuId: linked.stuId,
        supId: linked.supId,
      });

      await logAuthAudit(
        { id: user.id, fullName: String(user.fullName || ''), role: String(user.role || 'student') },
        'Tizimga kirildi',
        'users',
        user.id,
        'Foydalanuvchi tizimga muvaffaqiyatli kirdi.'
      );

      return sendJson(res, 200, { ok: true, user: stripUserSecrets(user), token });
    }

    if (action === 'initSuperAdmin') {
      const existingAdmins = await sql`
        SELECT id FROM portal_docs
        WHERE collection = 'users' AND NOT is_deleted
          AND (data->>'role' = 'superAdmin' OR data->>'role' = 'admin')
          AND COALESCE((data->>'isActive')::boolean, true) = true
        LIMIT 1
      `;
      if (existingAdmins.length > 0) {
        return sendJson(res, 409, {
          ok: false,
          error: 'Tizimda Super Admin allaqachon mavjud. Yangi adminni faqat Super Admin yaratishi mumkin.',
        });
      }

      const fullName = String(body.fullName || '').trim();
      const normalized = normalizePhone(String(body.phone || ''));
      const password = String(body.password || '');
      if (!fullName) return sendJson(res, 400, { ok: false, error: "F.I.Sh. kiritilishi shart." });
      if (!isValidUzbekPhone(normalized)) {
        return sendJson(res, 400, { ok: false, error: "Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67" });
      }
      const pwdCheck = validatePasswordStrength(password);
      if (!pwdCheck.isValid) {
        return sendJson(res, 400, { ok: false, error: 'Parol xavfsizlik talablariga javob bermaydi: ' + pwdCheck.errors.join(' ') });
      }

      const salt = generateSalt();
      const passwordHash = hashPassword(password, salt);
      const userId = generateAutoId();
      const nowIso = new Date().toISOString();
      const superAdminUser = {
        id: userId,
        phone: normalized,
        passwordHash,
        salt,
        role: 'superAdmin',
        fullName,
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await upsertDoc('users', userId, superAdminUser);
      await logAuthAudit(
        { id: userId, fullName, role: 'superAdmin' },
        'Super Admin dastlabki sozlandi',
        'users',
        userId,
        "Bosh Super Admin muvaffaqiyatli ro'yxatdan o'tdi."
      );
      const token = signSessionToken({ uid: userId, role: 'superAdmin' });
      return sendJson(res, 200, { ok: true, user: stripUserSecrets(superAdminUser), token });
    }

    if (action === 'registerStudent') {
      const fullName = String(body.fullName || '').trim();
      const normalized = normalizePhone(String(body.phone || ''));
      const password = String(body.password || '');
      const course = Number(body.course) || 1;
      const group = String(body.group || '').trim();
      const facultyOrField = String(body.facultyOrField || '').trim();
      const supervisorId = String(body.supervisorId || '').trim();
      const customSupervisorName = String(body.customSupervisorName || '').trim();

      if (!fullName) return sendJson(res, 400, { ok: false, error: 'F.I.Sh. kiritilishi shart.' });
      if (!isValidUzbekPhone(normalized)) {
        return sendJson(res, 400, { ok: false, error: "Telefon raqami noto'g'ri." });
      }
      if (!group) return sendJson(res, 400, { ok: false, error: 'Guruh nomi kiritilishi shart.' });
      if (!facultyOrField) return sendJson(res, 400, { ok: false, error: "Ta'lim yo'nalishini tanlang." });

      const pwdCheck = validatePasswordStrength(password);
      if (!pwdCheck.isValid) {
        return sendJson(res, 400, { ok: false, error: 'Parol xavfsizlik talablariga javob bermaydi: ' + pwdCheck.errors.join(' ') });
      }

      const existing = await sql`
        SELECT id FROM portal_docs
        WHERE collection = 'users' AND phone = ${normalized} AND NOT is_deleted
        LIMIT 1
      `;
      if (existing.length > 0) {
        return sendJson(res, 409, { ok: false, error: "Bu telefon raqami bilan allaqachon ro'yxatdan o'tilgan." });
      }

      let supervisorName = '';
      if (supervisorId) {
        const supDoc = await getDoc('supervisors', supervisorId);
        if (supDoc?.fullName) supervisorName = String(supDoc.fullName);
      }

      const salt = generateSalt();
      const passwordHash = hashPassword(password, salt);
      const userId = generateAutoId();
      const studentId = generateAutoId();
      const nowIso = new Date().toISOString();

      const userAccount = {
        id: userId,
        phone: normalized,
        passwordHash,
        salt,
        role: 'student',
        fullName,
        isActive: true,
        studentId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const studentProfile = {
        id: studentId,
        userId,
        fullName,
        phone: normalized,
        course,
        group,
        facultyOrField,
        supervisorId: supervisorId || '',
        supervisorName: supervisorName || customSupervisorName || 'Biriktirilmagan',
        ...(customSupervisorName ? { customSupervisorName } : {}),
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await upsertDoc('users', userId, userAccount);
      await upsertDoc('students', studentId, studentProfile);
      await logAuthAudit(
        { id: userId, fullName, role: 'student' },
        "Talaba ro'yxatdan o'tdi",
        'students',
        studentId,
        `Yangi talaba o'z-o'zini ro'yxatdan o'tkazdi: ${fullName} (${group}, ${course}-kurs)`
      );

      const token = signSessionToken({ uid: userId, role: 'student', stuId: studentId });
      return sendJson(res, 200, {
        ok: true,
        user: stripUserSecrets(userAccount),
        student: studentProfile,
        token,
      });
    }

    if (action === 'registerSupervisor') {
      const fullName = String(body.fullName || '').trim();
      const normalized = normalizePhone(String(body.phone || ''));
      const password = String(body.password || '');
      const department = String(body.department || '').trim();
      const position = String(body.position || '').trim();
      const academicDegree = String(body.academicDegree || '').trim();
      const researchField = String(body.researchField || '').trim();
      const workPlace = String(body.workPlace || '').trim();
      const bio = String(body.bio || '').trim();

      if (!fullName) return sendJson(res, 400, { ok: false, error: 'F.I.Sh. kiritilishi shart.' });
      if (!isValidUzbekPhone(normalized)) {
        return sendJson(res, 400, { ok: false, error: "Telefon raqami noto'g'ri." });
      }
      const pwdCheck = validatePasswordStrength(password);
      if (!pwdCheck.isValid) {
        return sendJson(res, 400, { ok: false, error: 'Parol xavfsizlik talablariga javob bermaydi: ' + pwdCheck.errors.join(' ') });
      }

      const existing = await sql`
        SELECT id FROM portal_docs
        WHERE collection = 'users' AND phone = ${normalized} AND NOT is_deleted
        LIMIT 1
      `;
      if (existing.length > 0) {
        return sendJson(res, 409, { ok: false, error: "Bu telefon raqami bilan allaqachon ro'yxatdan o'tilgan." });
      }

      const salt = generateSalt();
      const passwordHash = hashPassword(password, salt);
      const userId = generateAutoId();
      const supervisorId = generateAutoId();
      const nowIso = new Date().toISOString();

      const userAccount = {
        id: userId,
        phone: normalized,
        passwordHash,
        salt,
        role: 'supervisor',
        fullName,
        isActive: true,
        supervisorId,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const supervisorProfile = {
        id: supervisorId,
        userId,
        fullName,
        phone: normalized,
        department,
        position,
        academicDegree,
        researchField,
        ...(workPlace ? { workPlace } : {}),
        ...(bio ? { bio } : {}),
        isActive: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await upsertDoc('users', userId, userAccount);
      await upsertDoc('supervisors', supervisorId, supervisorProfile);
      await logAuthAudit(
        { id: userId, fullName, role: 'supervisor' },
        "Ilmiy rahbar ro'yxatdan o'tdi",
        'supervisors',
        supervisorId,
        `Yangi ilmiy rahbar ro'yxatdan o'tdi: ${fullName}`
      );

      const token = signSessionToken({ uid: userId, role: 'supervisor', supId: supervisorId });
      return sendJson(res, 200, {
        ok: true,
        user: stripUserSecrets(userAccount),
        supervisor: supervisorProfile,
        token,
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unknown auth action' });
  } catch (err: any) {
    console.error('Auth error:', err?.message || err);
    return sendJson(res, 500, { ok: false, error: 'Autentifikatsiya server xatoligi.' });
  }
}
