import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { neon } from '@neondatabase/serverless';

let cachedResetSql: any = null;
let resetSchemaReady: Promise<void> | null = null;

function getResetDbUrl(): string {
  return String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      ''
  ).trim();
}

function isNeonConfigured(): boolean {
  return Boolean(getResetDbUrl());
}

function getResetSql() {
  if (cachedResetSql) return cachedResetSql;
  const url = getResetDbUrl();
  if (!url) throw new Error('DATABASE_URL is not configured');
  cachedResetSql = neon(url);
  return cachedResetSql;
}

async function ensureResetSchema(): Promise<void> {
  if (resetSchemaReady) return resetSchemaReady;
  const sql = getResetSql();
  resetSchemaReady = (async () => {
    await sql`
      CREATE TABLE IF NOT EXISTS portal_docs (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        data JSONB NOT NULL,
        updated_at TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT '',
        is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
        student_id TEXT,
        supervisor_id TEXT,
        user_id TEXT,
        olympiad_id TEXT,
        event_id TEXT,
        phone TEXT,
        certificate_number TEXT,
        PRIMARY KEY (collection, id)
      )
    `;
  })().catch(err => {
    resetSchemaReady = null;
    throw err;
  });
  return resetSchemaReady;
}

async function getNeonDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  await ensureResetSchema();
  const sql = getResetSql();
  const rows = await sql`
    SELECT id, data FROM portal_docs
    WHERE collection = ${collectionName} AND id = ${docId}
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  return { ...(rows[0].data || {}), id: rows[0].id };
}

async function upsertNeonDoc(
  collectionName: string,
  docId: string,
  payload: Record<string, any>,
  merge = true
): Promise<void> {
  await ensureResetSchema();
  const sql = getResetSql();
  const existing = merge ? await getNeonDoc(collectionName, docId) : null;
  const merged: Record<string, any> = existing ? { ...existing, ...payload } : { ...payload };
  merged.id = docId;
  const updatedAt = typeof merged.updatedAt === 'string' ? merged.updatedAt : typeof merged.timestamp === 'string' ? merged.timestamp : '';
  const createdAt = typeof merged.createdAt === 'string' ? merged.createdAt : '';
  const isDeleted = Boolean(merged.isDeleted);
  const studentId = merged.studentId ? String(merged.studentId) : null;
  const supervisorId = merged.supervisorId ? String(merged.supervisorId) : null;
  const userId = merged.userId ? String(merged.userId) : null;
  const olympiadId = merged.olympiadId ? String(merged.olympiadId) : null;
  const eventId = merged.eventId ? String(merged.eventId) : null;
  const phone = merged.phone ? String(merged.phone) : merged.studentPhone ? String(merged.studentPhone) : null;
  const certificateNumber = merged.certificateNumber ? String(merged.certificateNumber) : null;

  await sql`
    INSERT INTO portal_docs (
      collection, id, data, updated_at, created_at, is_deleted,
      student_id, supervisor_id, user_id, olympiad_id, event_id, phone, certificate_number
    )
    VALUES (
      ${collectionName}, ${docId}, ${JSON.stringify(merged)}::jsonb, ${updatedAt}, ${createdAt}, ${isDeleted},
      ${studentId}, ${supervisorId}, ${userId}, ${olympiadId}, ${eventId}, ${phone}, ${certificateNumber}
    )
    ON CONFLICT (collection, id) DO UPDATE SET
      data = EXCLUDED.data,
      updated_at = EXCLUDED.updated_at,
      created_at = CASE WHEN portal_docs.created_at = '' THEN EXCLUDED.created_at ELSE portal_docs.created_at END,
      is_deleted = EXCLUDED.is_deleted,
      student_id = EXCLUDED.student_id,
      supervisor_id = EXCLUDED.supervisor_id,
      user_id = EXCLUDED.user_id,
      olympiad_id = EXCLUDED.olympiad_id,
      event_id = EXCLUDED.event_id,
      phone = EXCLUDED.phone,
      certificate_number = EXCLUDED.certificate_number
  `;
}

async function deleteNeonDoc(collectionName: string, docId: string): Promise<void> {
  await ensureResetSchema();
  const sql = getResetSql();
  await sql`DELETE FROM portal_docs WHERE collection = ${collectionName} AND id = ${docId}`;
}

async function queryNeonUsersByPhone(normalizedPhone: string): Promise<Record<string, any>[]> {
  await ensureResetSchema();
  const sql = getResetSql();
  const rows = await sql`
    SELECT id, data FROM portal_docs
    WHERE collection = 'users' AND phone = ${normalizedPhone}
    LIMIT 10
  `;
  return rows.map((r: any) => ({ ...(r.data || {}), id: r.id }));
}

const ALLOWED_RECOVERY_ROLES = new Set(['student', 'supervisor']);
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const PHONE_CACHE_TTL_MS = 15 * 60 * 1000;
const QUOTA_CIRCUIT_BREAKER_MS = 5 * 60 * 1000;
const EPHEMERAL_OTP_SECRET = crypto.randomBytes(32).toString('hex');

interface OtpMemoryRecord {
  phone: string;
  digits: string;
  userId: string;
  role: string;
  fullName: string;
  chatId: string;
  otpHash: string;
  nonce: string;
  expiresAtMs: number;
  lastSentAtMs: number;
  createdAtIso: string;
  attempts: number;
  used: boolean;
}

interface ChallengePayload {
  v: 1;
  ph: string;
  uid: string;
  rl: string;
  fn: string;
  cid: string;
  oh: string;
  exp: number;
  nc: string;
}

let botInfoCache: { username: string; firstName: string; fetchedAt: number } | null = null;
const registeredWebhooks = new Set<string>();
const phoneLookupCache = new Map<string, { user: Record<string, any> | null; cachedAt: number }>();
const telegramChatLinkCache = new Map<string, { chatId: string; username: string }>();
const otpMemoryStore = new Map<string, OtpMemoryRecord>();
const spentNonces = new Map<string, number>();
const tokenAttemptCounts = new Map<string, number>();
let snapshotUsersByPhone: Map<string, Record<string, any>> | null = null;
let firestoreReadBlockedUntil = 0;

class QuotaExceededError extends Error {
  status = 429;
  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function setCorsHeaders(req: any, res: any) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, X-Telegram-Bot-Api-Secret-Token'
  );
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

function getBotToken(): string {
  return String(
    process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN || process.env.TG_BOT_TOKEN || ''
  ).trim();
}

function getWebhookSecret(): string {
  return String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
}

function getOtpSecret(): string {
  return (
    getWebhookSecret() ||
    getBotToken() ||
    String(process.env.OLYMPIAD_SECRET || '').trim() ||
    EPHEMERAL_OTP_SECRET
  );
}

interface FirestoreRuntimeConfig {
  projectId: string;
  databaseId: string;
  apiKey: string;
}

let cachedFsConfig: FirestoreRuntimeConfig | null = null;

function getFirestoreConfig(): FirestoreRuntimeConfig {
  if (cachedFsConfig) return cachedFsConfig;

  let diskCfg: Record<string, any> = {};
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    '/var/task/firebase-applet-config.json',
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        diskCfg = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        break;
      }
    } catch {
      // ignore disk fallback failure
    }
  }

  const projectId = String(
    process.env.VITE_FIREBASE_PROJECT_ID ||
      process.env.FIREBASE_PROJECT_ID ||
      diskCfg.projectId ||
      'gen-lang-client-0838073296'
  ).trim();

  const databaseId = String(
    process.env.VITE_FIREBASE_DATABASE_ID ||
      process.env.FIREBASE_DATABASE_ID ||
      diskCfg.firestoreDatabaseId ||
      'ai-studio-remixiqtidorlita-781ff66a-fba6-4477-a01a-1d3625236339'
  ).trim();

  const apiKey = String(
    process.env.VITE_FIREBASE_API_KEY ||
      process.env.FIREBASE_API_KEY ||
      diskCfg.apiKey ||
      ''
  ).trim();

  cachedFsConfig = { projectId, databaseId, apiKey };
  return cachedFsConfig;
}

export function normalizePhone(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('998') && digits.length === 12) {
    return `+${digits}`;
  }
  if (digits.length === 9) {
    return `+998${digits}`;
  }
  if (digits.startsWith('8') && digits.length === 10) {
    return `+998${digits.slice(1)}`;
  }
  return `+${digits}`;
}

export function isValidUzbekPhone(phone: string): boolean {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('998');
}

export function isAllowedRecoveryRole(role: unknown): boolean {
  return typeof role === 'string' && ALLOWED_RECOVERY_ROLES.has(role);
}

export function isValidTelegramContactOwner(contact: any, from: any): boolean {
  if (!contact || !from) return false;
  const contactUserId = contact.user_id !== undefined && contact.user_id !== null ? String(contact.user_id) : '';
  const fromUserId = from.id !== undefined && from.id !== null ? String(from.id) : '';
  return Boolean(contactUserId && fromUserId && contactUserId === fromUserId);
}

export function validatePasswordStrength(password: string): { isValid: boolean; errors: string[] } {
  const pwd = String(password || '');
  const errors: string[] = [];
  if (pwd.length < 8) {
    errors.push("Kamida 8 ta belgidan iborat bo‘lishi kerak.");
  }
  if (!/[a-zA-Zа-яА-ЯўқғҳЎҚҒҲ]/.test(pwd)) {
    errors.push("Kamida bitta harf bo‘lishi kerak.");
  }
  if (!/[0-9]/.test(pwd)) {
    errors.push("Kamida bitta raqam bo‘lishi kerak.");
  }
  return { isValid: errors.length === 0, errors };
}

export function generateSalt(length = 16): string {
  return crypto.randomBytes(length).toString('hex');
}

export function hashUserPassword(password: string, salt: string): string {
  return crypto
    .createHash('sha256')
    .update(`${salt}:${password}:iqtidorli-talabalar-platform-salt`)
    .digest('hex');
}

export function hashOtp(phoneDigits: string, otp: string): string {
  return crypto
    .createHash('sha256')
    .update(`${getOtpSecret()}:${phoneDigits}:${otp}`)
    .digest('hex');
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length || !/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
  } catch {
    return false;
  }
}

function getRoleLabel(role: string): string {
  return role === 'supervisor' ? 'Ilmiy rahbar' : 'Talaba';
}

function loadSnapshotUsersMap(): Map<string, Record<string, any>> {
  if (snapshotUsersByPhone) return snapshotUsersByPhone;

  const map = new Map<string, Record<string, any>>();
  const candidates = [
    path.resolve(process.cwd(), 'src/data/realFirestoreSnapshot.json'),
    '/var/task/src/data/realFirestoreSnapshot.json',
    path.resolve(process.cwd(), 'realFirestoreSnapshot.json'),
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const users = Array.isArray(raw?.users) ? raw.users : [];
      for (const u of users) {
        if (!u || !u.phone) continue;
        const norm = normalizePhone(String(u.phone));
        if (!isValidUzbekPhone(norm)) continue;
        const existing = map.get(norm);
        if (!existing || (existing.isDeleted && !u.isDeleted) || (existing.isActive === false && u.isActive !== false)) {
          map.set(norm, { ...u, phone: norm });
        }
      }
      break;
    } catch {
      // ignore missing/malformed candidate
    }
  }

  snapshotUsersByPhone = map;
  return snapshotUsersByPhone;
}

function getSnapshotUserByPhone(normalizedPhone: string): Record<string, any> | null {
  const map = loadSnapshotUsersMap();
  const user = map.get(normalizedPhone);
  if (!user) return null;
  const digits = normalizedPhone.replace(/\D/g, '');
  const linked = telegramChatLinkCache.get(digits);
  if (linked) {
    return { ...user, telegramChatId: linked.chatId, telegramUsername: linked.username };
  }
  return { ...user };
}

function cleanupMemoryStores() {
  const now = Date.now();
  if (otpMemoryStore.size > 500) {
    for (const [k, v] of otpMemoryStore.entries()) {
      if (now > v.expiresAtMs + 60 * 1000) {
        otpMemoryStore.delete(k);
      }
    }
  }
  if (spentNonces.size > 500) {
    for (const [nc, exp] of spentNonces.entries()) {
      if (now > exp + 60 * 1000) {
        spentNonces.delete(nc);
        tokenAttemptCounts.delete(nc);
      }
    }
  }
}

export function signChallengeToken(payload: ChallengePayload): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getOtpSecret()).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${sig}`;
}

export function verifyChallengeToken(token: string): ChallengePayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, incomingSig] = parts;
  if (!encodedPayload || !incomingSig) return null;

  try {
    const expectedSig = crypto.createHmac('sha256', getOtpSecret()).update(encodedPayload).digest('base64url');
    const a = Buffer.from(expectedSig, 'utf8');
    const b = Buffer.from(incomingSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!decoded || decoded.v !== 1 || !decoded.ph || !decoded.uid || !decoded.oh || !decoded.exp || !decoded.nc) {
      return null;
    }
    return decoded as ChallengePayload;
  } catch {
    return null;
  }
}

function encodeFsValue(value: any): Record<string, any> {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(v => encodeFsValue(v)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        fields[k] = encodeFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function decodeFsValue(wrapped: any): any {
  if (!wrapped || typeof wrapped !== 'object') return undefined;
  if ('nullValue' in wrapped) return null;
  if ('booleanValue' in wrapped) return Boolean(wrapped.booleanValue);
  if ('integerValue' in wrapped) return Number(wrapped.integerValue);
  if ('doubleValue' in wrapped) return Number(wrapped.doubleValue);
  if ('stringValue' in wrapped) return String(wrapped.stringValue);
  if ('timestampValue' in wrapped) return String(wrapped.timestampValue);
  if ('arrayValue' in wrapped) {
    const vals = wrapped.arrayValue?.values;
    return Array.isArray(vals) ? vals.map(decodeFsValue) : [];
  }
  if ('mapValue' in wrapped) {
    return decodeFsFields(wrapped.mapValue?.fields || {});
  }
  return undefined;
}

function decodeFsFields(fields: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function buildFsBaseUrl(): { baseUrl: string; keyParam: string } {
  const cfg = getFirestoreConfig();
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents`;
  const keyParam = cfg.apiKey ? `key=${encodeURIComponent(cfg.apiKey)}` : '';
  return { baseUrl, keyParam };
}

function appendQuery(url: string, extraParams: string[]): string {
  const { keyParam } = buildFsBaseUrl();
  const parts = [...extraParams];
  if (keyParam) parts.push(keyParam);
  const filtered = parts.filter(Boolean);
  if (filtered.length === 0) return url;
  return `${url}${url.includes('?') ? '&' : '?'}${filtered.join('&')}`;
}

async function fsGetDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  if (isNeonConfigured()) {
    return getNeonDoc(collectionName, docId);
  }
  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker open');
  }
  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, []);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timeout);
    if (resp.status === 404) return null;
    if (resp.status === 429) {
      firestoreReadBlockedUntil = Date.now() + QUOTA_CIRCUIT_BREAKER_MS;
      throw new QuotaExceededError('Firestore daily quota exceeded');
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Firestore read failed (${resp.status}): ${errText}`);
    }
    const json: any = await resp.json();
    const decoded = decodeFsFields(json.fields || {});
    const parts = String(json.name || '').split('/');
    const resolvedId = parts[parts.length - 1] || docId;
    return { id: resolvedId, ...decoded };
  } finally {
    clearTimeout(timeout);
  }
}

async function fsSetDoc(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  updateMaskFields?: string[]
): Promise<void> {
  if (isNeonConfigured()) {
    await upsertNeonDoc(collectionName, docId, data, Boolean(updateMaskFields && updateMaskFields.length > 0));
    return;
  }
  const { baseUrl } = buildFsBaseUrl();
  const maskParams = (updateMaskFields || []).map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`);
  const url = appendQuery(
    `${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`,
    maskParams
  );

  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v !== undefined) {
      fields[k] = encodeFsValue(v);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (resp.status === 429) {
      throw new QuotaExceededError('Firestore daily quota exceeded');
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Firestore write failed (${resp.status}): ${errText}`);
    }
  } finally {
    clearTimeout(timeout);
  }
}

async function fsDeleteDoc(collectionName: string, docId: string): Promise<void> {
  if (isNeonConfigured()) {
    await deleteNeonDoc(collectionName, docId);
    return;
  }
  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`, []);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    await fetch(url, { method: 'DELETE', signal: controller.signal }).catch(() => {});
  } finally {
    clearTimeout(timeout);
  }
}

async function fsFindUserByPhoneQuery(normalizedPhone: string): Promise<Record<string, any> | null> {
  if (isNeonConfigured()) {
    const docs = await queryNeonUsersByPhone(normalizedPhone);
    return docs.length === 0 ? null : docs.find(d => d.isActive !== false && !d.isDeleted) || docs[0];
  }
  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker open');
  }

  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}:runQuery`, []);
  const body = {
    structuredQuery: {
      from: [{ collectionId: 'users' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'phone' },
          op: 'EQUAL',
          value: { stringValue: normalizedPhone },
        },
      },
      limit: 5,
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (resp.status === 429) {
      firestoreReadBlockedUntil = Date.now() + QUOTA_CIRCUIT_BREAKER_MS;
      throw new QuotaExceededError('Firestore daily quota exceeded');
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Firestore query failed (${resp.status}): ${errText}`);
    }
    const rows: any[] = await resp.json();
    const docs: Record<string, any>[] = [];
    for (const row of rows) {
      if (row?.document?.fields) {
        const parts = String(row.document.name || '').split('/');
        const id = parts[parts.length - 1] || '';
        const decoded = decodeFsFields(row.document.fields);
        docs.push({ id, ...decoded });
      }
    }
    return docs.length === 0 ? null : docs.find(d => d.isActive !== false && !d.isDeleted) || docs[0];
  } finally {
    clearTimeout(timeout);
  }
}

async function findUserForRecovery(normalizedPhone: string): Promise<Record<string, any> | null> {
  const digits = normalizedPhone.replace(/\D/g, '');
  const linked = telegramChatLinkCache.get(digits);

  const cached = phoneLookupCache.get(normalizedPhone);
  if (cached && Date.now() - cached.cachedAt < PHONE_CACHE_TTL_MS) {
    if (cached.user && linked && !cached.user.telegramChatId) {
      return { ...cached.user, telegramChatId: linked.chatId, telegramUsername: linked.username };
    }
    return cached.user;
  }

  // Zero-read fallback if Firestore daily read quota is exhausted or circuit-broken
  try {
    const liveUser = await fsFindUserByPhoneQuery(normalizedPhone);
    if (liveUser) {
      const enriched = linked && !liveUser.telegramChatId
        ? { ...liveUser, telegramChatId: linked.chatId, telegramUsername: linked.username }
        : liveUser;
      if (phoneLookupCache.size > 300) phoneLookupCache.clear();
      phoneLookupCache.set(normalizedPhone, { user: enriched, cachedAt: Date.now() });
      return enriched;
    }
    // Check snapshot as well in case user hasn't synced
    const snapUser = getSnapshotUserByPhone(normalizedPhone);
    if (phoneLookupCache.size > 300) phoneLookupCache.clear();
    phoneLookupCache.set(normalizedPhone, { user: snapUser, cachedAt: Date.now() });
    return snapUser;
  } catch (err: any) {
    const snapUser = getSnapshotUserByPhone(normalizedPhone);
    if (snapUser) {
      if (phoneLookupCache.size > 300) phoneLookupCache.clear();
      phoneLookupCache.set(normalizedPhone, { user: snapUser, cachedAt: Date.now() });
      return snapUser;
    }
    if (err instanceof QuotaExceededError) {
      throw err;
    }
    throw err;
  }
}

async function callTelegramApi(method: string, payload?: Record<string, any>, timeoutMs = 10000): Promise<any> {
  const token = getBotToken();
  if (!token) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data: any = await resp.json().catch(() => null);
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function getBotInfoCached(): Promise<{ username: string; firstName: string } | null> {
  const token = getBotToken();
  if (!token) return null;
  if (botInfoCache && Date.now() - botInfoCache.fetchedAt < 10 * 60 * 1000) {
    return { username: botInfoCache.username, firstName: botInfoCache.firstName };
  }
  const resp = await callTelegramApi('getMe', {}, 4000);
  if (resp?.ok && resp.result?.username) {
    botInfoCache = {
      username: String(resp.result.username),
      firstName: String(resp.result.first_name || 'Portal Bot'),
      fetchedAt: Date.now(),
    };
    return { username: botInfoCache.username, firstName: botInfoCache.firstName };
  }
  if (botInfoCache?.username) {
    return { username: botInfoCache.username, firstName: botInfoCache.firstName };
  }
  return null;
}

function isUnreachablePreviewHost(hostname: string): boolean {
  const lower = String(hostname || '').toLowerCase();
  return (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower.startsWith('ais-dev-') ||
    lower.startsWith('ais-pre-')
  );
}

function resolvePublicOrigin(req: any): string | null {
  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const forwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
  const hostHeader = forwardedHost || String(req?.headers?.host || '').trim();
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() || 'https';

  const candidates = [
    hostHeader ? `${proto}://${hostHeader}` : '',
    envUrl,
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'https:' && !isUnreachablePreviewHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch {
      // skip invalid URL
    }
  }
  return null;
}

async function ensureWebhookRegistered(req: any, force = false): Promise<{ registered: boolean; webhookUrl?: string }> {
  const token = getBotToken();
  if (!token) return { registered: false };
  const origin = resolvePublicOrigin(req);
  if (!origin) return { registered: false };

  const webhookUrl = `${origin}/api/telegram/reset`;
  if (!force && registeredWebhooks.has(webhookUrl)) {
    return { registered: true, webhookUrl };
  }

  const secret = getWebhookSecret();
  const payload: Record<string, any> = {
    url: webhookUrl,
    allowed_updates: ['message'],
    drop_pending_updates: false,
  };
  if (secret) {
    payload.secret_token = secret;
  }

  const result = await callTelegramApi('setWebhook', payload);
  if (result?.ok) {
    registeredWebhooks.add(webhookUrl);
    return { registered: true, webhookUrl };
  }
  return { registered: false, webhookUrl };
}

function sendTelegramContactKeyboard(chatId: string, text: string) {
  return callTelegramApi('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      keyboard: [[{ text: '📱 Telefon raqamimni yuborish', request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
}

function sendTelegramMessage(chatId: string, text: string, removeKeyboard = false) {
  return callTelegramApi('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    ...(removeKeyboard ? { reply_markup: { remove_keyboard: true } } : {}),
  });
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function issueAndSendOtp(
  user: Record<string, any>,
  normalizedPhone: string,
  chatId: string
): Promise<{ ok: boolean; cooldownSeconds?: number; deliveryFailed?: boolean; challengeToken?: string }> {
  cleanupMemoryStores();

  const digits = normalizedPhone.replace(/\D/g, '');
  const now = Date.now();
  const existingMem = otpMemoryStore.get(digits);

  // Zero-read cooldown enforcement via RAM store
  if (existingMem && !existingMem.used) {
    const elapsed = now - existingMem.lastSentAtMs;
    if (elapsed >= 0 && elapsed < OTP_COOLDOWN_MS) {
      return { ok: false, cooldownSeconds: Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000) };
    }
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const nonce = crypto.randomBytes(10).toString('hex');
  const nowIso = new Date(now).toISOString();
  const expiresAtMs = now + OTP_TTL_MS;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const otpHash = hashOtp(digits, otp);

  const memRecord: OtpMemoryRecord = {
    phone: normalizedPhone,
    digits,
    userId: String(user.id),
    role: String(user.role),
    fullName: String(user.fullName || ''),
    chatId,
    otpHash,
    nonce,
    expiresAtMs,
    lastSentAtMs: now,
    createdAtIso: existingMem?.createdAtIso || nowIso,
    attempts: 0,
    used: false,
  };
  otpMemoryStore.set(digits, memRecord);

  const challengeToken = signChallengeToken({
    v: 1,
    ph: digits,
    uid: String(user.id),
    rl: String(user.role),
    fn: String(user.fullName || ''),
    cid: chatId,
    oh: otpHash,
    exp: expiresAtMs,
    nc: nonce,
  });

  const roleLabel = getRoleLabel(String(user.role));
  const safeName = escapeHtml(String(user.fullName || 'Foydalanuvchi'));
  const sendMsgPromise = sendTelegramMessage(
    chatId,
    [
      `🔐 <b>Parolni tiklash tasdiqlash kodi</b>`,
      ``,
      `👤 Foydalanuvchi: <b>${safeName}</b>`,
      `🎓 Lavozim: <b>${roleLabel}</b>`,
      `📱 Telefon: <code>${escapeHtml(normalizedPhone)}</code>`,
      ``,
      `🔑 Tasdiqlash kodingiz: <code>${otp}</code>`,
      ``,
      `⏳ Ushbu kod <b>5 daqiqa</b> davomida amal qiladi.`,
      `⚠️ Kodni hech kimga bermang! Uni saytdagi «Parolni tiklash» oynasiga kiriting.`,
    ].join('\n'),
    true
  );

  // On Vercel serverless, await passwordResets mirror in parallel with Telegram send so lambda doesn't freeze mid-write
  let tgResp: any = null;
  if (process.env.VERCEL) {
    const resetId = `tg_${digits}`;
    const mirrorPromise = fsSetDoc('passwordResets', resetId, {
      id: resetId,
      phone: normalizedPhone,
      userId: String(user.id),
      role: String(user.role),
      telegramChatId: chatId,
      otpHash,
      expiresAt,
      attempts: 0,
      used: false,
      lastSentAt: nowIso,
      createdAt: memRecord.createdAtIso,
    }).catch(() => {});
    const [, msgResult] = await Promise.all([mirrorPromise, sendMsgPromise]);
    tgResp = msgResult;
  } else {
    tgResp = await sendMsgPromise;
  }

  if (!tgResp?.ok) {
    otpMemoryStore.delete(digits);
    return { ok: false, deliveryFailed: true };
  }

  return { ok: true, challengeToken };
}

export async function processTelegramUpdate(body: Record<string, any>): Promise<void> {
  const msg = body?.message || body?.edited_message;
  if (!msg || !msg.chat?.id) {
    return;
  }

  const chatId = String(msg.chat.id);
  const username = msg.from?.username ? String(msg.from.username) : '';

  if (msg.contact) {
    if (!isValidTelegramContactOwner(msg.contact, msg.from)) {
      await sendTelegramContactKeyboard(
        chatId,
        [
          `⚠️ <b>Xavfsizlik tekshiruvi rad etildi!</b>`,
          ``,
          `Parolni tiklash uchun boshqa shaxsning kontaktini yuborish mumkin emas.`,
          `Iltimos, pastdagi <b>«📱 Telefon raqamimni yuborish»</b> tugmasi orqali faqat o‘z raqamingizni yuboring.`,
        ].join('\n')
      );
      return;
    }

    const normalized = normalizePhone(String(msg.contact.phone_number || ''));
    if (!isValidUzbekPhone(normalized)) {
      await sendTelegramMessage(
        chatId,
        `❌ Kechirasiz, faqat O‘zbekiston (+998) telefon raqamlari qo‘llab-quvvatlanadi. Siz yuborgan raqam: <code>${escapeHtml(normalized)}</code>`,
        true
      );
      return;
    }

    let user: Record<string, any> | null = null;
    try {
      user = await findUserForRecovery(normalized);
    } catch (err: any) {
      if (err instanceof QuotaExceededError) {
        await sendTelegramMessage(
          chatId,
          `⏳ Hozirda platforma ma’lumotlar bazasining kunlik bepul limiti vaqtincha to‘lgan. Iltimos, birozdan so‘ng qayta urinib ko‘ring.`
        );
        return;
      }
      await sendTelegramMessage(
        chatId,
        `⚠️ Tizim bilan vaqtinchalik bog‘lanish xatoligi yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.`
      );
      return;
    }

    if (!user) {
      await sendTelegramMessage(
        chatId,
        [
          `❌ <b>${escapeHtml(normalized)}</b> telefon raqami bo‘yicha portalda hisob topilmadi.`,
          ``,
          `Avval portalda ro‘yxatdan o‘tgan raqamingiz bilan Telegramingiz mos ekanligini tekshiring.`,
        ].join('\n'),
        true
      );
      return;
    }

    if (user.isDeleted || user.isActive === false) {
      await sendTelegramMessage(
        chatId,
        `⛔ Ushbu hisob ma'muriyat tomonidan bloklangan yoki o‘chirilgan.`,
        true
      );
      return;
    }

    if (!isAllowedRecoveryRole(user.role)) {
      await sendTelegramMessage(
        chatId,
        [
          `🔒 <b>Xavfsizlik cheklovi</b>`,
          ``,
          `Administrator va Super Admin hisoblari parolini Telegram bot orqali tiklash taqiqlangan.`,
          `Ushbu xizmat faqat <b>Talaba</b> va <b>Ilmiy rahbar</b> hisoblari uchun mo‘ljallangan.`,
        ].join('\n'),
        true
      );
      return;
    }

    const digits = normalized.replace(/\D/g, '');
    telegramChatLinkCache.set(digits, { chatId, username });

    // Link verified Telegram chat ID onto allowed student/supervisor user record
    let linkWritePromise: Promise<void> | null = null;
    if (String(user.telegramChatId || '') !== chatId || String(user.telegramUsername || '') !== username) {
      user.telegramChatId = chatId;
      user.telegramUsername = username;
      phoneLookupCache.set(normalized, { user, cachedAt: Date.now() });
      linkWritePromise = fsSetDoc(
        'users',
        String(user.id),
        {
          telegramChatId: chatId,
          telegramUsername: username,
          updatedAt: new Date().toISOString(),
        },
        ['telegramChatId', 'telegramUsername', 'updatedAt']
      ).catch(() => {});
    }

    const [issued] = await Promise.all([
      issueAndSendOtp(user, normalized, chatId),
      linkWritePromise || Promise.resolve(),
    ]);
    if (!issued.ok && issued.cooldownSeconds) {
      await sendTelegramMessage(
        chatId,
        `⏳ Tasdiqlash kodi yaqinda yuborilgan. Yangi kod olish uchun <b>${issued.cooldownSeconds} soniya</b> kuting.`
      );
    }
    return;
  }

  const text = String(msg.text || '').trim();
  if (text.startsWith('/start')) {
    await sendTelegramContactKeyboard(
      chatId,
      [
        `Assalomu alaykum! 👋`,
        `Bu <b>TKTI Yangiyer filiali «Iqtidorli talabalar portali»</b>ning rasmiy parol tiklash boti.`,
        ``,
        `ℹ️ <i>Eslatma: Xizmat faqat <b>Talaba</b> va <b>Ilmiy rahbar</b> hisoblari uchun ishlaydi (Admin hisoblar tiklanmaydi).</i>`,
        ``,
        `Davom etish uchun pastdagi <b>«📱 Telefon raqamimni yuborish»</b> tugmasini bosing 👇`,
      ].join('\n')
    );
    return;
  }

  await sendTelegramContactKeyboard(
    chatId,
    [
      `Parolni tiklash kodi olish uchun telefon raqamni qo‘lda yozmang.`,
      `Pastdagi <b>«📱 Telefon raqamimni yuborish»</b> tugmasini bosing 👇`,
    ].join('\n')
  );
}

let pollingActive = false;

export async function startTelegramPolling(): Promise<() => void> {
  const token = getBotToken();
  if (!token || pollingActive) {
    return () => {};
  }

  pollingActive = true;
  let offset = 0;

  const loop = async () => {
    try {
      const botInfo = await getBotInfoCached();
      const whInfo = await callTelegramApi('getWebhookInfo', {});
      const currentUrl = String(whInfo?.result?.url || '');
      const hasError = Boolean(whInfo?.result?.last_error_message);
      let isPreviewUrl = false;
      if (currentUrl) {
        try {
          isPreviewUrl = isUnreachablePreviewHost(new URL(currentUrl).hostname);
        } catch {
          isPreviewUrl = true;
        }
      }

      if (currentUrl && (isPreviewUrl || hasError || !process.env.VERCEL)) {
        await callTelegramApi('deleteWebhook', { drop_pending_updates: false });
      }

      if (botInfo?.username) {
        console.log(`Telegram bot polling active (@${botInfo.username})`);
      }
    } catch {
      // ignore startup webhook inspection error
    }

    while (pollingActive) {
      try {
        const resp = await callTelegramApi(
          'getUpdates',
          {
            offset,
            timeout: 25,
            allowed_updates: ['message'],
          },
          32000
        );

        if (!pollingActive) break;

        if (resp?.ok && Array.isArray(resp.result)) {
          for (const update of resp.result) {
            if (typeof update?.update_id === 'number') {
              offset = Math.max(offset, update.update_id + 1);
            }
            await processTelegramUpdate(update).catch(err => {
              console.error('Telegram update error:', err?.message || err);
            });
          }
        } else if (resp?.error_code === 409) {
          await new Promise(r => setTimeout(r, 4000));
        } else {
          await new Promise(r => setTimeout(r, 2000));
        }
      } catch {
        if (!pollingActive) break;
        await new Promise(r => setTimeout(r, 3000));
      }
    }
  };

  loop().catch(() => {});

  return () => {
    pollingActive = false;
  };
}

async function handleTelegramWebhook(req: any, res: any) {
  const configuredSecret = getWebhookSecret();
  if (configuredSecret) {
    const incomingSecret = String(req?.headers?.['x-telegram-bot-api-secret-token'] || '');
    const expectedBuf = Buffer.from(configuredSecret, 'utf8');
    const actualBuf = Buffer.from(incomingSecret, 'utf8');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized webhook token' });
    }
  }

  const body = parseBody(req);
  await processTelegramUpdate(body);
  return sendJson(res, 200, { ok: true });
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  const botToken = getBotToken();

  if (req.method === 'GET') {
    if (!botToken) {
      return sendJson(res, 200, {
        ok: true,
        configured: false,
        reason: 'missing_env_token',
        botUsername: null,
        botUrl: null,
        allowedRoles: ['student', 'supervisor'],
      });
    }

    const [botInfoResult] = await Promise.allSettled([
      getBotInfoCached(),
      ensureWebhookRegistered(req, false),
    ]);
    const botInfo = botInfoResult.status === 'fulfilled' ? botInfoResult.value : null;

    const envBotUsername = String(process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
    const resolvedUsername = botInfo?.username || envBotUsername || null;

    return sendJson(res, 200, {
      ok: true,
      configured: true,
      botUsername: resolvedUsername,
      botUrl: resolvedUsername ? `https://t.me/${resolvedUsername}` : null,
      allowedRoles: ['student', 'supervisor'],
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const body = parseBody(req);

  // Route 1: Incoming Telegram Bot Webhook Update
  if (typeof body.update_id === 'number' || body.message || body.edited_message) {
    if (!botToken) {
      return sendJson(res, 200, { ok: true, skipped: true });
    }
    try {
      return await handleTelegramWebhook(req, res);
    } catch (err: any) {
      console.error('Telegram webhook processing error:', err?.message || err);
      return sendJson(res, 200, { ok: true });
    }
  }

  // Route 2: Portal Client Actions
  const action = String(body.action || '').trim();

  if (action === 'setup_webhook') {
    if (!botToken) {
      return sendJson(res, 503, { ok: false, error: 'TELEGRAM_BOT_TOKEN serverda sozlanmagan.' });
    }
    const result = await ensureWebhookRegistered(req, true);
    return sendJson(res, 200, { ok: result.registered, webhookUrl: result.webhookUrl || null });
  }

  if (!botToken) {
    return sendJson(res, 503, {
      ok: false,
      configured: false,
      error: 'Telegram bot serverda sozlanmagan (TELEGRAM_BOT_TOKEN talab qilinadi).',
    });
  }

  if (action === 'request_code') {
    const normalized = normalizePhone(String(body.phone || ''));
    if (!isValidUzbekPhone(normalized)) {
      return sendJson(res, 400, { ok: false, error: 'To‘g‘ri O‘zbekiston telefon raqamini kiriting (+998 ...).' });
    }

    try {
      const botInfo = await getBotInfoCached();
      await ensureWebhookRegistered(req, false);

      const user = await findUserForRecovery(normalized);
      if (!user) {
        return sendJson(res, 404, { ok: false, error: 'Ushbu telefon raqami bilan ro‘yxatdan o‘tgan hisob topilmadi.' });
      }

      if (user.isDeleted || user.isActive === false) {
        return sendJson(res, 403, { ok: false, error: 'Ushbu hisob bloklangan yoki faol emas.' });
      }

      if (!isAllowedRecoveryRole(user.role)) {
        return sendJson(res, 403, {
          ok: false,
          roleBlocked: true,
          error:
            'Xavfsizlik siyosati: Admin va Super Admin hisoblarining parolini Telegram bot orqali tiklash taqiqlangan. Bu funksiya faqat Talaba va Ilmiy rahbarlar uchundir.',
        });
      }

      const roleLabel = getRoleLabel(String(user.role));
      const botUsername = botInfo?.username || null;
      const botUrl = botUsername ? `https://t.me/${botUsername}?start=reset` : null;

      if (user.telegramChatId) {
        const issued = await issueAndSendOtp(user, normalized, String(user.telegramChatId));
        if (issued.ok) {
          return sendJson(res, 200, {
            ok: true,
            sent: true,
            needsBotLink: false,
            roleLabel,
            botUsername,
            botUrl,
            challengeToken: issued.challengeToken,
            message: '6 xonali tasdiqlash kodi ulangan Telegram hisobingizga yuborildi.',
          });
        }
        if (issued.cooldownSeconds) {
          return sendJson(res, 429, {
            ok: false,
            cooldownSeconds: issued.cooldownSeconds,
            error: `Yangi kod so‘rash uchun ${issued.cooldownSeconds} soniya kuting.`,
          });
        }
      }

      return sendJson(res, 200, {
        ok: true,
        sent: false,
        needsBotLink: true,
        roleLabel,
        botUsername,
        botUrl,
        message: 'Telegram botni oching va «📱 Telefon raqamimni yuborish» tugmasini bosing — kod darhol botga keladi.',
      });
    } catch (err: any) {
      if (err instanceof QuotaExceededError) {
        return sendJson(res, 429, {
          ok: false,
          error: 'Ma’lumotlar bazasining kunlik bepul so‘rov limiti vaqtincha to‘lgan. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
        });
      }
      console.error('Telegram reset request_code error:', err?.message || err);
      return sendJson(res, 500, { ok: false, error: 'So‘rovni bajarishda server xatoligi yuz berdi.' });
    }
  }

  if (action === 'confirm_reset') {
    const normalized = normalizePhone(String(body.phone || ''));
    const code = String(body.code || '').trim();
    const newPassword = String(body.newPassword || '');
    const challengeToken = typeof body.challengeToken === 'string' ? body.challengeToken.trim() : '';

    if (!isValidUzbekPhone(normalized)) {
      return sendJson(res, 400, { ok: false, error: 'Telefon raqami noto‘g‘ri kiritildi.' });
    }
    if (!/^\d{6}$/.test(code)) {
      return sendJson(res, 400, { ok: false, error: 'Tasdiqlash kodi 6 ta raqamdan iborat bo‘lishi kerak.' });
    }

    const pwdCheck = validatePasswordStrength(newPassword);
    if (!pwdCheck.isValid) {
      return sendJson(res, 400, { ok: false, error: pwdCheck.errors.join(' ') });
    }

    try {
      const digits = normalized.replace(/\D/g, '');
      const resetId = `tg_${digits}`;
      const candidateHash = hashOtp(digits, code);

      let verifiedUserId = '';
      let verifiedRole = '';
      let verifiedFullName = '';
      let verifiedChatId = '';
      let matchedVia: 'memory' | 'token' | 'firestore' | null = null;
      let usedNonce = '';
      let usedExpMs = Date.now() + OTP_TTL_MS;

      // 1. Primary path: In-memory OTP store (0 Firestore reads)
      const memRec = otpMemoryStore.get(digits);
      if (memRec) {
        if (memRec.used || memRec.attempts >= MAX_OTP_ATTEMPTS) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Bu koddan allaqachon foydalanilgan yoki urinishlar limiti tugagan. Yangi kod oling.',
          });
        }
        if (Date.now() > memRec.expiresAtMs) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Tasdiqlash kodining 5 daqiqalik muddati tugagan. Botdan yangi kod oling.',
          });
        }
        if (!isAllowedRecoveryRole(memRec.role)) {
          return sendJson(res, 403, {
            ok: false,
            roleBlocked: true,
            error: 'Xavfsizlik siyosati: Admin va Super Admin parollarini tiklash taqiqlangan.',
          });
        }
        if (!constantTimeEqualHex(candidateHash, memRec.otpHash)) {
          memRec.attempts += 1;
          const exhausted = memRec.attempts >= MAX_OTP_ATTEMPTS;
          if (exhausted) {
            memRec.used = true;
            return sendJson(res, 429, {
              ok: false,
              error: 'Ketma-ket 5 marta noto‘g‘ri kod kiritildi. Telegram botdan yangi kod oling.',
            });
          }
          const remaining = MAX_OTP_ATTEMPTS - memRec.attempts;
          return sendJson(res, 400, {
            ok: false,
            error: `Tasdiqlash kodi noto‘g‘ri. Yana ${remaining} ta urinish qoldi.`,
          });
        }

        verifiedUserId = memRec.userId;
        verifiedRole = memRec.role;
        verifiedFullName = memRec.fullName;
        verifiedChatId = memRec.chatId;
        usedNonce = memRec.nonce;
        usedExpMs = memRec.expiresAtMs;
        matchedVia = 'memory';
      }

      // 2. Secondary path: Stateless HMAC-SHA256 signed challengeToken (0 Firestore reads)
      if (!matchedVia && challengeToken) {
        const tokenPayload = verifyChallengeToken(challengeToken);
        if (tokenPayload && tokenPayload.ph === digits) {
          if (spentNonces.has(tokenPayload.nc)) {
            return sendJson(res, 400, {
              ok: false,
              error: 'Bu koddan allaqachon foydalanilgan. Yangi kod oling.',
            });
          }
          if (Date.now() > tokenPayload.exp) {
            return sendJson(res, 400, {
              ok: false,
              error: 'Tasdiqlash kodining 5 daqiqalik muddati tugagan. Botdan yangi kod oling.',
            });
          }
          const attempts = tokenAttemptCounts.get(tokenPayload.nc) || 0;
          if (attempts >= MAX_OTP_ATTEMPTS) {
            return sendJson(res, 429, {
              ok: false,
              error: 'Juda ko‘p noto‘g‘ri kod terildi. Telegram botdan yangi kod oling.',
            });
          }
          if (!isAllowedRecoveryRole(tokenPayload.rl)) {
            return sendJson(res, 403, {
              ok: false,
              roleBlocked: true,
              error: 'Xavfsizlik siyosati: Admin va Super Admin parollarini tiklash taqiqlangan.',
            });
          }
          if (!constantTimeEqualHex(candidateHash, tokenPayload.oh)) {
            const nextAttempts = attempts + 1;
            tokenAttemptCounts.set(tokenPayload.nc, nextAttempts);
            if (nextAttempts >= MAX_OTP_ATTEMPTS) {
              spentNonces.set(tokenPayload.nc, tokenPayload.exp);
              return sendJson(res, 429, {
                ok: false,
                error: 'Ketma-ket 5 marta noto‘g‘ri kod kiritildi. Telegram botdan yangi kod oling.',
              });
            }
            return sendJson(res, 400, {
              ok: false,
              error: `Tasdiqlash kodi noto‘g‘ri. Yana ${MAX_OTP_ATTEMPTS - nextAttempts} ta urinish qoldi.`,
            });
          }

          verifiedUserId = tokenPayload.uid;
          verifiedRole = tokenPayload.rl;
          verifiedFullName = tokenPayload.fn;
          verifiedChatId = tokenPayload.cid;
          usedNonce = tokenPayload.nc;
          usedExpMs = tokenPayload.exp;
          matchedVia = 'token';
        }
      }

      // 3. Last-resort fallback: Firestore passwordResets doc (only if RAM & token absent, e.g. serverless restart)
      let fsResetDoc: Record<string, any> | null = null;
      if (!matchedVia) {
        try {
          fsResetDoc = await fsGetDoc('passwordResets', resetId);
        } catch (err: any) {
          if (err instanceof QuotaExceededError) {
            return sendJson(res, 404, {
              ok: false,
              error: 'Tasdiqlash sessiyasi topilmadi yoki muddati tugagan. Telegram botdan yangi kod oling.',
            });
          }
          throw err;
        }

        if (!fsResetDoc) {
          return sendJson(res, 404, {
            ok: false,
            error: 'Tasdiqlash kodi topilmadi. Avval Telegram bot orqali kod oling.',
          });
        }
        if (fsResetDoc.used) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Bu koddan allaqachon foydalanilgan yoki urinishlar limiti tugagan. Yangi kod oling.',
          });
        }
        if (Date.now() > Date.parse(String(fsResetDoc.expiresAt || ''))) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Tasdiqlash kodining 5 daqiqalik muddati tugagan. Botdan yangi kod oling.',
          });
        }
        const attempts = Number(fsResetDoc.attempts || 0);
        if (attempts >= MAX_OTP_ATTEMPTS) {
          return sendJson(res, 429, {
            ok: false,
            error: 'Juda ko‘p noto‘g‘ri kod terildi. Telegram botdan yangi kod oling.',
          });
        }
        if (!isAllowedRecoveryRole(fsResetDoc.role)) {
          return sendJson(res, 403, {
            ok: false,
            roleBlocked: true,
            error: 'Xavfsizlik siyosati: Admin va Super Admin parollarini tiklash taqiqlangan.',
          });
        }
        if (!constantTimeEqualHex(candidateHash, String(fsResetDoc.otpHash || ''))) {
          const nextAttempts = attempts + 1;
          const exhausted = nextAttempts >= MAX_OTP_ATTEMPTS;
          fsSetDoc('passwordResets', resetId, { attempts: nextAttempts, used: exhausted }, ['attempts', 'used']).catch(
            () => {}
          );
          if (exhausted) {
            return sendJson(res, 429, {
              ok: false,
              error: 'Ketma-ket 5 marta noto‘g‘ri kod kiritildi. Telegram botdan yangi kod oling.',
            });
          }
          return sendJson(res, 400, {
            ok: false,
            error: `Tasdiqlash kodi noto‘g‘ri. Yana ${MAX_OTP_ATTEMPTS - nextAttempts} ta urinish qoldi.`,
          });
        }

        verifiedUserId = String(fsResetDoc.userId);
        verifiedRole = String(fsResetDoc.role);
        verifiedChatId = String(fsResetDoc.telegramChatId || '');
        matchedVia = 'firestore';
      }

      if (!verifiedUserId || !isAllowedRecoveryRole(verifiedRole)) {
        return sendJson(res, 403, {
          ok: false,
          roleBlocked: true,
          error: 'Xavfsizlik siyosati: Admin va Super Admin parollarini tiklash taqiqlangan.',
        });
      }

      // Mark OTP spent in RAM immediately (prevents replay even on concurrent requests)
      if (memRec) {
        memRec.used = true;
        memRec.attempts += 1;
      }
      if (usedNonce) {
        spentNonces.set(usedNonce, usedExpMs);
      }

      // Hash new password identically to src/lib/crypto.ts
      const newSalt = generateSalt(16);
      const newHash = hashUserPassword(newPassword, newSalt);
      const nowIso = new Date().toISOString();

      // Single Firestore PATCH write on users/{verifiedUserId} (0 Firestore reads!)
      await fsSetDoc(
        'users',
        verifiedUserId,
        {
          salt: newSalt,
          passwordHash: newHash,
          updatedAt: nowIso,
        },
        ['salt', 'passwordHash', 'updatedAt']
      );

      // Keep server caches synchronized
      const cachedEntry = phoneLookupCache.get(normalized)?.user;
      if (cachedEntry && String(cachedEntry.id) === verifiedUserId) {
        phoneLookupCache.set(normalized, {
          user: { ...cachedEntry, salt: newSalt, passwordHash: newHash, updatedAt: nowIso },
          cachedAt: Date.now(),
        });
      } else {
        phoneLookupCache.delete(normalized);
      }
      const snapMap = loadSnapshotUsersMap();
      const snapEntry = snapMap.get(normalized);
      if (snapEntry && String(snapEntry.id) === verifiedUserId) {
        snapMap.set(normalized, { ...snapEntry, salt: newSalt, passwordHash: newHash, updatedAt: nowIso });
      }

      // Cleanup / audit / Telegram confirmation (await in parallel on Vercel so lambda doesn't freeze mid-flight)
      const bgTasks: Promise<any>[] = [];
      if (fsResetDoc || process.env.VERCEL) {
        bgTasks.push(
          fsSetDoc(
            'passwordResets',
            resetId,
            {
              used: true,
              attempts: Number(fsResetDoc?.attempts || 0) + 1,
            },
            ['used', 'attempts']
          ).catch(() => {})
        );
      }

      bgTasks.push(fsDeleteDoc('loginAttempts', `phone_${digits}`).catch(() => {}));

      const logId = `log_tg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      bgTasks.push(
        fsSetDoc('auditLogs', logId, {
          id: logId,
          actorId: verifiedUserId,
          actorName: verifiedFullName || normalized,
          actorRole: verifiedRole,
          action: 'Parol Telegram orqali tiklandi',
          entityType: 'users',
          entityId: verifiedUserId,
          details: `${getRoleLabel(verifiedRole)} (${normalized}) parolini Telegram bot tasdiqlash kodi orqali yangiladi.`,
          timestamp: nowIso,
        }).catch(() => {})
      );

      const notifyChatId = String(verifiedChatId || telegramChatLinkCache.get(digits)?.chatId || '').trim();
      if (notifyChatId) {
        bgTasks.push(
          sendTelegramMessage(
            notifyChatId,
            [
              `✅ <b>Parolingiz muvaffaqiyatli yangilandi!</b>`,
              ``,
              `👤 Hisob: <b>${escapeHtml(verifiedFullName || normalized)}</b> (${getRoleLabel(verifiedRole)})`,
              `🕒 Vaqt: ${nowIso.replace('T', ' ').slice(0, 19)} UTC`,
              ``,
              `Agar bu amalni siz bajarmagan bo‘lsangiz, darhol ma'muriyatga xabar bering.`,
            ].join('\n'),
            true
          ).catch(() => {})
        );
      }

      if (process.env.VERCEL && bgTasks.length > 0) {
        await Promise.race([
          Promise.allSettled(bgTasks),
          new Promise(r => setTimeout(r, 2500)),
        ]);
      }

      return sendJson(res, 200, {
        ok: true,
        message: 'Parolingiz muvaffaqiyatli yangilandi! Endi yangi parol bilan tizimga kirishingiz mumkin.',
        updatedCredentials: {
          id: verifiedUserId,
          phone: normalized,
          salt: newSalt,
          passwordHash: newHash,
          updatedAt: nowIso,
        },
      });
    } catch (err: any) {
      if (err instanceof QuotaExceededError) {
        return sendJson(res, 429, {
          ok: false,
          error: 'Ma’lumotlar bazasining kunlik bepul limiti vaqtincha to‘lgan. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
        });
      }
      console.error('Telegram reset confirm_reset error:', err?.message || err);
      return sendJson(res, 500, { ok: false, error: 'Parolni yangilashda server xatoligi yuz berdi.' });
    }
  }

  return sendJson(res, 400, { ok: false, error: 'Noto‘g‘ri so‘rov amali.' });
}
