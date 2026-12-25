import crypto from 'crypto';
import { neon } from '@neondatabase/serverless';

type FilterOp =
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | 'in'
  | 'not-in'
  | 'array-contains'
  | 'array-contains-any';

interface QueryFilterClause {
  field: string;
  op: FilterOp;
  value: any;
}

interface QueryOrderClause {
  field: string;
  direction: 'asc' | 'desc';
}

interface NeonBatchOp {
  op: 'set' | 'update' | 'delete';
  collection: string;
  id: string;
  data?: Record<string, any>;
  merge?: boolean;
}

const ALLOWED_FILTER_OPS = new Set<FilterOp>([
  '==',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  'in',
  'not-in',
  'array-contains',
  'array-contains-any',
]);

let cachedSql: any = null;
let schemaReadyPromise: Promise<void> | null = null;

function getDatabaseUrl(): string {
  return String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      ''
  ).trim();
}

function isNeonConfigured(): boolean {
  return Boolean(getDatabaseUrl());
}

function getNeonSql() {
  if (cachedSql) return cachedSql;
  const url = getDatabaseUrl();
  if (!url) {
    throw new Error('DATABASE_URL is not configured');
  }
  cachedSql = neon(url);
  return cachedSql;
}

async function ensureNeonSchema(): Promise<void> {
  if (schemaReadyPromise) return schemaReadyPromise;
  const sql = getNeonSql();
  schemaReadyPromise = (async () => {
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
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_updated ON portal_docs (collection, updated_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_created ON portal_docs (collection, created_at DESC)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_student ON portal_docs (collection, student_id) WHERE student_id IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_sup ON portal_docs (collection, supervisor_id) WHERE supervisor_id IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_user ON portal_docs (collection, user_id) WHERE user_id IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_olympiad ON portal_docs (collection, olympiad_id) WHERE olympiad_id IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_event ON portal_docs (collection, event_id) WHERE event_id IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_phone ON portal_docs (collection, phone) WHERE phone IS NOT NULL`;
    await sql`CREATE INDEX IF NOT EXISTS idx_portal_docs_col_certnum ON portal_docs (collection, certificate_number) WHERE certificate_number IS NOT NULL`;
  })().catch(err => {
    schemaReadyPromise = null;
    throw err;
  });
  return schemaReadyPromise;
}

function normalizeIsoString(val: any): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof val.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return '';
    }
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString();
  }
  return String(val);
}

function extractIndexedMeta(data: Record<string, any>) {
  return {
    updatedAt: normalizeIsoString(data.updatedAt || data.timestamp || data.submittedAt || data.createdAt),
    createdAt: normalizeIsoString(data.createdAt || data.timestamp || data.registeredAt),
    isDeleted: Boolean(data.isDeleted),
    studentId: typeof data.studentId === 'string' && data.studentId ? data.studentId : null,
    supervisorId: typeof data.supervisorId === 'string' && data.supervisorId ? data.supervisorId : null,
    userId: typeof data.userId === 'string' && data.userId ? data.userId : null,
    olympiadId: typeof data.olympiadId === 'string' && data.olympiadId ? data.olympiadId : null,
    eventId: typeof data.eventId === 'string' && data.eventId ? data.eventId : null,
    phone: typeof data.phone === 'string' && data.phone ? data.phone : null,
    certificateNumber:
      typeof data.certificateNumber === 'string' && data.certificateNumber ? data.certificateNumber : null,
  };
}

function sanitizeJsonForStorage(value: any): any {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map(item => (item === undefined ? null : sanitizeJsonForStorage(item)));
  }
  if ((value as any).__sentinel === 'serverTimestamp') {
    return new Date().toISOString();
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && (v as any).__sentinel === 'deleteField') {
      continue;
    }
    out[k] = sanitizeJsonForStorage(v);
  }
  return out;
}

function setNestedValue(target: Record<string, any>, dottedKey: string, val: any, isDelete: boolean) {
  const parts = dottedKey.split('.');
  let cur: Record<string, any> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!cur[part] || typeof cur[part] !== 'object' || Array.isArray(cur[part])) {
      if (isDelete) return;
      cur[part] = {};
    } else {
      cur[part] = { ...cur[part] };
    }
    cur = cur[part];
  }
  const leaf = parts[parts.length - 1];
  if (isDelete) {
    delete cur[leaf];
  } else {
    cur[leaf] = val;
  }
}

function getNestedValue(target: Record<string, any>, dottedKey: string): any {
  const parts = dottedKey.split('.');
  let cur: any = target;
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

const MEDIA_URL_FIELDS = new Set(['fileUrl', 'avatarUrl', 'photoURL', 'photoUrl']);

function isVirtualMediaProxyUrl(val: unknown): boolean {
  return typeof val === 'string' && val.startsWith('/api/media?');
}

function patchHasVirtualMediaUrl(patch: Record<string, any>): boolean {
  for (const field of MEDIA_URL_FIELDS) {
    if (isVirtualMediaProxyUrl(patch?.[field])) return true;
  }
  return false;
}

function applyPatchWithSentinels(
  existing: Record<string, any> | null,
  patch: Record<string, any>,
  merge: boolean
): Record<string, any> {
  const base = merge && existing ? { ...existing } : {};
  const nowIso = new Date().toISOString();

  for (const [key, rawVal] of Object.entries(patch)) {
    if (rawVal === undefined) continue;
    const isDotted = key.includes('.');
    if (
      !isDotted &&
      MEDIA_URL_FIELDS.has(key) &&
      isVirtualMediaProxyUrl(rawVal) &&
      existing &&
      typeof existing[key] === 'string' &&
      existing[key] &&
      !isVirtualMediaProxyUrl(existing[key])
    ) {
      base[key] = existing[key];
      if (key === 'fileUrl' && typeof existing.fileDataUrl === 'string' && !('fileDataUrl' in patch)) {
        base.fileDataUrl = existing.fileDataUrl;
      }
      continue;
    }
    if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
      const sentinel = (rawVal as any).__sentinel;
      if (sentinel === 'deleteField') {
        if (isDotted) setNestedValue(base, key, undefined, true);
        else delete base[key];
        continue;
      }
      if (sentinel === 'serverTimestamp') {
        if (isDotted) setNestedValue(base, key, nowIso, false);
        else base[key] = nowIso;
        continue;
      }
      if (sentinel === 'increment') {
        const delta = Number((rawVal as any).delta || 0);
        const curVal = isDotted ? getNestedValue(base, key) : base[key];
        const nextVal = (Number(curVal) || 0) + delta;
        if (isDotted) setNestedValue(base, key, nextVal, false);
        else base[key] = nextVal;
        continue;
      }
    }
    const cleanVal = sanitizeJsonForStorage(rawVal);
    if (isDotted) {
      setNestedValue(base, key, cleanVal, false);
    } else {
      base[key] = cleanVal;
    }
  }

  return base;
}

async function getNeonDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, data
    FROM portal_docs
    WHERE collection = ${collectionName} AND id = ${docId}
    LIMIT 1
  `;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const row = rows[0];
  return { ...(row.data || {}), id: row.id };
}

async function upsertNeonDoc(
  collectionName: string,
  docId: string,
  payload: Record<string, any>,
  merge = true
): Promise<Record<string, any>> {
  await ensureNeonSchema();
  const sql = getNeonSql();

  let existing: Record<string, any> | null = null;
  if (merge || patchHasVirtualMediaUrl(payload)) {
    existing = await getNeonDoc(collectionName, docId);
  }

  const finalObj = applyPatchWithSentinels(existing, payload, merge);
  finalObj.id = docId;

  const meta = extractIndexedMeta(finalObj);
  const jsonText = JSON.stringify(finalObj);

  await sql`
    INSERT INTO portal_docs (
      collection, id, data, updated_at, created_at, is_deleted,
      student_id, supervisor_id, user_id, olympiad_id, event_id, phone, certificate_number
    ) VALUES (
      ${collectionName},
      ${docId},
      ${jsonText}::jsonb,
      ${meta.updatedAt},
      ${meta.createdAt},
      ${meta.isDeleted},
      ${meta.studentId},
      ${meta.supervisorId},
      ${meta.userId},
      ${meta.olympiadId},
      ${meta.eventId},
      ${meta.phone},
      ${meta.certificateNumber}
    )
    ON CONFLICT (collection, id) DO UPDATE SET
      data = EXCLUDED.data,
      updated_at = EXCLUDED.updated_at,
      created_at = EXCLUDED.created_at,
      is_deleted = EXCLUDED.is_deleted,
      student_id = EXCLUDED.student_id,
      supervisor_id = EXCLUDED.supervisor_id,
      user_id = EXCLUDED.user_id,
      olympiad_id = EXCLUDED.olympiad_id,
      event_id = EXCLUDED.event_id,
      phone = EXCLUDED.phone,
      certificate_number = EXCLUDED.certificate_number
  `;

  return finalObj;
}

async function upsertNeonDocsBatch(
  collectionName: string,
  docs: Array<Record<string, any>>
): Promise<number> {
  if (!docs || docs.length === 0) return 0;
  await ensureNeonSchema();
  const sql = getNeonSql();

  const dedupedMap = new Map<string, Record<string, any>>();
  for (const raw of docs) {
    if (!raw || !raw.id) continue;
    const docId = String(raw.id);
    const clean = sanitizeJsonForStorage({ ...raw, id: docId });
    const meta = extractIndexedMeta(clean);
    dedupedMap.set(docId, {
      collection: collectionName,
      id: docId,
      data: clean,
      updated_at: meta.updatedAt,
      created_at: meta.createdAt,
      is_deleted: meta.isDeleted,
      student_id: meta.studentId,
      supervisor_id: meta.supervisorId,
      user_id: meta.userId,
      olympiad_id: meta.olympiadId,
      event_id: meta.eventId,
      phone: meta.phone,
      certificate_number: meta.certificateNumber,
    });
  }

  const uniqueRows = Array.from(dedupedMap.values());
  if (uniqueRows.length === 0) return 0;

  let count = 0;
  const MAX_CHUNK_DOCS = 80;
  const MAX_CHUNK_BYTES = 1_500_000;
  let i = 0;

  while (i < uniqueRows.length) {
    const chunk: Record<string, any>[] = [];
    let chunkBytes = 2;
    while (i < uniqueRows.length && chunk.length < MAX_CHUNK_DOCS) {
      const itemJsonLen = JSON.stringify(uniqueRows[i]).length;
      if (chunk.length > 0 && chunkBytes + itemJsonLen > MAX_CHUNK_BYTES) {
        break;
      }
      chunk.push(uniqueRows[i]);
      chunkBytes += itemJsonLen + 1;
      i++;
    }

    const payloadJson = JSON.stringify(chunk);
    await sql`
      INSERT INTO portal_docs (
        collection, id, data, updated_at, created_at, is_deleted,
        student_id, supervisor_id, user_id, olympiad_id, event_id, phone, certificate_number
      )
      SELECT
        r.collection, r.id, r.data, r.updated_at, r.created_at, r.is_deleted,
        r.student_id, r.supervisor_id, r.user_id, r.olympiad_id, r.event_id, r.phone, r.certificate_number
      FROM jsonb_to_recordset(${payloadJson}::jsonb) AS r(
        collection TEXT,
        id TEXT,
        data JSONB,
        updated_at TEXT,
        created_at TEXT,
        is_deleted BOOLEAN,
        student_id TEXT,
        supervisor_id TEXT,
        user_id TEXT,
        olympiad_id TEXT,
        event_id TEXT,
        phone TEXT,
        certificate_number TEXT
      )
      ON CONFLICT (collection, id) DO UPDATE SET
        data = EXCLUDED.data,
        updated_at = EXCLUDED.updated_at,
        created_at = EXCLUDED.created_at,
        is_deleted = EXCLUDED.is_deleted,
        student_id = EXCLUDED.student_id,
        supervisor_id = EXCLUDED.supervisor_id,
        user_id = EXCLUDED.user_id,
        olympiad_id = EXCLUDED.olympiad_id,
        event_id = EXCLUDED.event_id,
        phone = EXCLUDED.phone,
        certificate_number = EXCLUDED.certificate_number
    `;
    count += chunk.length;
  }

  return count;
}

async function deleteNeonDoc(collectionName: string, docId: string): Promise<void> {
  await ensureNeonSchema();
  const sql = getNeonSql();
  await sql`
    DELETE FROM portal_docs
    WHERE collection = ${collectionName} AND id = ${docId}
  `;
}

async function executeNeonBatch(ops: NeonBatchOp[]): Promise<number> {
  if (!Array.isArray(ops) || ops.length === 0) return 0;
  await ensureNeonSchema();
  const sql = getNeonSql();

  const deletesByCol = new Map<string, string[]>();
  const writesByCol = new Map<string, NeonBatchOp[]>();

  for (const item of ops) {
    if (!item || !item.collection || !item.id) continue;
    const col = String(item.collection);
    const id = String(item.id);
    if (item.op === 'delete') {
      const list = deletesByCol.get(col) || [];
      list.push(id);
      deletesByCol.set(col, list);
    } else {
      const list = writesByCol.get(col) || [];
      list.push({ ...item, collection: col, id });
      writesByCol.set(col, list);
    }
  }

  let applied = 0;

  for (const [col, ids] of deletesByCol.entries()) {
    const uniqueIds = Array.from(new Set(ids));
    await sql`
      DELETE FROM portal_docs
      WHERE collection = ${col} AND id = ANY(${uniqueIds}::text[])
    `;
    applied += uniqueIds.length;
  }

  for (const [col, colOps] of writesByCol.entries()) {
    const mergeIds = Array.from(
      new Set(colOps.filter(o => o.op === 'update' || o.merge !== false).map(o => o.id))
    );

    const existingMap = new Map<string, Record<string, any>>();
    if (mergeIds.length > 0) {
      const existingRows = await sql`
        SELECT id, data FROM portal_docs
        WHERE collection = ${col} AND id = ANY(${mergeIds}::text[])
      `;
      for (const r of existingRows as Array<{ id: string; data: Record<string, any> }>) {
        existingMap.set(r.id, { ...(r.data || {}), id: r.id });
      }
    }

    const docsToUpsert = new Map<string, Record<string, any>>();
    for (const opItem of colOps) {
      const shouldMerge = opItem.op === 'update' || opItem.merge !== false;
      const baseExisting =
        docsToUpsert.get(opItem.id) ?? (shouldMerge ? existingMap.get(opItem.id) || null : null);
      const merged = applyPatchWithSentinels(baseExisting, opItem.data || {}, shouldMerge);
      merged.id = opItem.id;
      docsToUpsert.set(opItem.id, merged);
    }

    applied += await upsertNeonDocsBatch(col, Array.from(docsToUpsert.values()));
  }

  return applied;
}

const INDEXED_COLUMN_MAP: Record<string, string> = {
  studentId: 'student_id',
  supervisorId: 'supervisor_id',
  userId: 'user_id',
  olympiadId: 'olympiad_id',
  eventId: 'event_id',
  phone: 'phone',
  certificateNumber: 'certificate_number',
};

function getDocFieldValue(docObj: Record<string, any>, field: string): any {
  if (field === '__name__') return docObj.id;
  if (!field.includes('.')) return docObj[field];
  const parts = field.split('.');
  let cur: any = docObj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

function matchesClause(docObj: Record<string, any>, clause: QueryFilterClause): boolean {
  const actual = getDocFieldValue(docObj, clause.field);
  const expected = clause.value;

  switch (clause.op) {
    case '==':
      return actual === expected;
    case '!=':
      return actual !== expected;
    case '<':
      return actual !== undefined && actual < expected;
    case '<=':
      return actual !== undefined && actual <= expected;
    case '>':
      return actual !== undefined && actual > expected;
    case '>=':
      return actual !== undefined && actual >= expected;
    case 'in':
      return Array.isArray(expected) && expected.includes(actual);
    case 'not-in':
      return Array.isArray(expected) && !expected.includes(actual);
    case 'array-contains':
      return Array.isArray(actual) && actual.includes(expected);
    case 'array-contains-any':
      return Array.isArray(actual) && Array.isArray(expected) && expected.some(v => actual.includes(v));
    default:
      return true;
  }
}

async function queryNeonDocs(
  collectionName: string,
  options: {
    filters?: QueryFilterClause[];
    orderBy?: QueryOrderClause[];
    limitCount?: number;
    startAfterId?: string;
  } = {}
): Promise<Record<string, any>[]> {
  await ensureNeonSchema();
  const sql = getNeonSql();

  const filters = Array.isArray(options.filters) ? options.filters : [];
  const orders = Array.isArray(options.orderBy) ? options.orderBy : [];

  let sqlRows: any[] | null = null;
  const eqFilter = filters.find(f => f.op === '==' && typeof f.value === 'string' && INDEXED_COLUMN_MAP[f.field]);
  const updatedSinceFilter = filters.find(
    f => (f.field === 'updatedAt' || f.field === 'timestamp') && f.op === '>=' && typeof f.value === 'string'
  );

  if (eqFilter) {
    const col = INDEXED_COLUMN_MAP[eqFilter.field];
    if (col === 'student_id') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND student_id = ${eqFilter.value}`;
    } else if (col === 'supervisor_id') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND supervisor_id = ${eqFilter.value}`;
    } else if (col === 'user_id') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND user_id = ${eqFilter.value}`;
    } else if (col === 'olympiad_id') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND olympiad_id = ${eqFilter.value}`;
    } else if (col === 'event_id') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND event_id = ${eqFilter.value}`;
    } else if (col === 'phone') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND phone = ${eqFilter.value}`;
    } else if (col === 'certificate_number') {
      sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName} AND certificate_number = ${eqFilter.value}`;
    }
  } else if (updatedSinceFilter && filters.length === 1) {
    sqlRows = await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${collectionName} AND updated_at >= ${updatedSinceFilter.value}
    `;
  }

  if (!sqlRows) {
    sqlRows = await sql`SELECT id, data FROM portal_docs WHERE collection = ${collectionName}`;
  }

  let docs = (Array.isArray(sqlRows) ? sqlRows : []).map(r => ({
    ...(r.data || {}),
    id: r.id,
  }));

  if (filters.length > 0) {
    docs = docs.filter(d => filters.every(clause => matchesClause(d, clause)));
  }

  if (orders.length > 0) {
    docs.sort((a, b) => {
      for (const ord of orders) {
        const av = getDocFieldValue(a, ord.field);
        const bv = getDocFieldValue(b, ord.field);
        if (av === bv) continue;
        if (av === undefined || av === null) return ord.direction === 'asc' ? -1 : 1;
        if (bv === undefined || bv === null) return ord.direction === 'asc' ? 1 : -1;
        if (av < bv) return ord.direction === 'asc' ? -1 : 1;
        if (av > bv) return ord.direction === 'asc' ? 1 : -1;
      }
      return 0;
    });
  }

  if (options.startAfterId) {
    const idx = docs.findIndex(d => d.id === options.startAfterId);
    if (idx >= 0) {
      docs = docs.slice(idx + 1);
    }
  }

  if (typeof options.limitCount === 'number' && options.limitCount > 0) {
    docs = docs.slice(0, options.limitCount);
  }

  return docs;
}

async function countNeonDocs(collectionName: string, filters: QueryFilterClause[] = []): Promise<number> {
  if (filters.length === 0) {
    await ensureNeonSchema();
    const sql = getNeonSql();
    const rows = await sql`SELECT COUNT(*)::int AS cnt FROM portal_docs WHERE collection = ${collectionName}`;
    return Number(rows?.[0]?.cnt || 0);
  }
  const docs = await queryNeonDocs(collectionName, { filters });
  return docs.length;
}

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function setApiHeaders(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
}

interface SessionClaims {
  uid: string;
  role: string;
  stuId?: string;
  supId?: string;
}

function getSessionSecret(): string {
  const explicit = String(process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const dbUrl = getDatabaseUrl() || String(process.env.GOOGLE_DRIVE_SECRET || 'iqtidor-fallback-dev-secret').trim();
  return crypto.createHmac('sha256', dbUrl).update('iqtidor-session-key-v1').digest('hex');
}

function verifyBearerToken(authHeader: string | undefined): SessionClaims | null {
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

const PUBLIC_READ_COLLECTIONS = new Set([
  'students',
  'supervisors',
  'projects',
  'achievements',
  'certificates',
  'languageCertificates',
  'events',
  'announcements',
  'clubs',
  'olympiadTests',
  'olympiadAttempts',
  'polls',
  'scholarships',
  'settings',
  'profile_photos',
  'firebase_storage_files',
]);

const OFFLOAD_LIST_MEDIA_COLLECTIONS = new Set([
  'students',
  'supervisors',
  'languageCertificates',
  'certificates',
  'projects',
  'achievements',
  'events',
  'announcements',
]);

function isAdminRole(role?: string): boolean {
  return role === 'admin' || role === 'superAdmin';
}

function offloadListMediaFields(colPath: string, rawDoc: Record<string, any>): Record<string, any> {
  const baseCol = colPath.split('/')[0];
  if (!OFFLOAD_LIST_MEDIA_COLLECTIONS.has(baseCol)) return rawDoc;
  const docId = String(rawDoc?.id || '').trim();
  if (!docId) return rawDoc;

  const out = { ...rawDoc };
  const hasDataFileUrl = typeof out.fileUrl === 'string' && out.fileUrl.startsWith('data:');
  const hasInlineFileData = typeof out.fileDataUrl === 'string' && out.fileDataUrl.startsWith('data:');
  if (hasDataFileUrl || hasInlineFileData) {
    delete out.fileDataUrl;
    const cur = typeof out.fileUrl === 'string' ? out.fileUrl : '';
    if (!cur || cur.startsWith('data:') || cur.startsWith('local-cert-cache://')) {
      out.fileUrl = `/api/media?col=${encodeURIComponent(baseCol)}&id=${encodeURIComponent(docId)}`;
    }
    out.hasFile = true;
  } else if (typeof out.fileDataUrl === 'string' && out.fileDataUrl.length > 4096) {
    delete out.fileDataUrl;
  }

  const avatarUrl =
    (typeof out.avatarUrl === 'string' && out.avatarUrl.startsWith('data:') ? out.avatarUrl : '') ||
    (typeof out.photoURL === 'string' && out.photoURL.startsWith('data:') ? out.photoURL : '') ||
    (typeof out.photoUrl === 'string' && out.photoUrl.startsWith('data:') ? out.photoUrl : '');
  if (avatarUrl) {
    const mediaAvatar = `/api/media?col=${encodeURIComponent(baseCol)}&id=${encodeURIComponent(docId)}&kind=avatar`;
    if (typeof out.avatarUrl === 'string' && out.avatarUrl.startsWith('data:')) out.avatarUrl = mediaAvatar;
    if (typeof out.photoURL === 'string' && out.photoURL.startsWith('data:')) out.photoURL = mediaAvatar;
    if (typeof out.photoUrl === 'string' && out.photoUrl.startsWith('data:')) out.photoUrl = mediaAvatar;
  }
  return out;
}

function sanitizeDocForReader(
  colPath: string,
  doc: Record<string, any>,
  session: SessionClaims | null,
  isListQuery: boolean
): Record<string, any> {
  const baseCol = colPath.split('/')[0];
  let out = isListQuery ? offloadListMediaFields(colPath, doc) : { ...doc };

  if (baseCol === 'users') {
    const { passwordHash: _ph, salt: _s, password: _pw, ...safeUser } = out;
    out = { ...safeUser, passwordHash: '', salt: '' };
  }

  if (!session) {
    if (baseCol === 'students') {
      const { phone: _p, passport: _pass, userId: _uid, email: _em, ...rest } = out;
      return rest;
    }
    if (baseCol === 'supervisors') {
      const { phone: _p, email: _em, userId: _uid, ...rest } = out;
      return rest;
    }
    if (baseCol === 'projects' || baseCol === 'languageCertificates') {
      const { studentPhone: _sp, phone: _p, ...rest } = out;
      return rest;
    }
    if (baseCol === 'olympiadTests') {
      const { encryptedBank: _eb, ...rest } = out;
      return rest;
    }
    if (baseCol === 'olympiadAttempts') {
      const { answers: _a, reviewItems: _r, ...rest } = out;
      return rest;
    }
  }

  return out;
}

function canReadCollection(
  colPath: string,
  session: SessionClaims | null,
  docId?: string,
  filters: QueryFilterClause[] = []
): boolean {
  const baseCol = colPath.split('/')[0];
  if (session && isAdminRole(session.role)) return true;

  if (!session) {
    return PUBLIC_READ_COLLECTIONS.has(baseCol);
  }

  if (PUBLIC_READ_COLLECTIONS.has(baseCol)) return true;

  if (baseCol === 'users') {
    return Boolean(docId && docId === session.uid);
  }

  if (baseCol === 'clubEnrollments' || baseCol === 'eventRegistrations' || baseCol === 'scholarshipApplications') {
    if (session.role === 'supervisor' && (baseCol === 'clubEnrollments' || baseCol === 'eventRegistrations')) {
      return true;
    }
    if (session.stuId && filters.some(f => f.field === 'studentId' && f.op === '==' && f.value === session.stuId)) {
      return true;
    }
    return Boolean(docId);
  }

  return false;
}

function canWriteDoc(
  session: SessionClaims | null,
  op: 'set' | 'update' | 'delete',
  colPath: string,
  docId: string,
  data: Record<string, any>,
  existing: Record<string, any> | null
): { allowed: boolean; sanitizedData?: Record<string, any>; reason?: string } {
  const baseCol = colPath.split('/')[0];

  // Guest / authenticated safe poll voting only
  if (baseCol === 'polls' && op !== 'delete' && existing && !existing.isDeleted && existing.status === 'Faol') {
    if (!session) {
      const allowedPollKeys = new Set(['id', 'options', 'totalVotes', 'voterVotes', 'updatedAt']);
      const changingUnrelated = Object.keys(data).some(k => {
        if (allowedPollKeys.has(k)) return false;
        return JSON.stringify(data[k]) !== JSON.stringify(existing[k]);
      });
      if (!changingUnrelated && data.voterVotes && typeof data.voterVotes === 'object') {
        return {
          allowed: true,
          sanitizedData: {
            options: data.options,
            totalVotes: data.totalVotes,
            voterVotes: data.voterVotes,
            updatedAt: data.updatedAt || new Date().toISOString(),
          },
        };
      }
    }
  }

  if (!session) {
    return { allowed: false, reason: 'Tizimga kirish talab etiladi.' };
  }

  if (session.role === 'superAdmin') {
    return { allowed: true };
  }

  if (session.role === 'admin') {
    if (baseCol === 'users') {
      const targetRole = String(data?.role || existing?.role || '');
      if (targetRole === 'admin' || targetRole === 'superAdmin' || 'permissions' in data) {
        return { allowed: false, reason: 'Faqat Super Admin administrator huquqlarini o‘zgartira oladi.' };
      }
    }
    return { allowed: true };
  }

  if (baseCol === 'auditLogs' && op === 'set') {
    if (data?.actorId === session.uid) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Audit yozuvi ruxsatsiz.' };
  }

  if (baseCol === 'users' && op !== 'delete' && docId === session.uid) {
    const {
      role: _r,
      permissions: _p,
      isActive: _a,
      isDeleted: _d,
      studentId: _sid,
      supervisorId: _supid,
      ...safeUpdates
    } = data;
    return { allowed: true, sanitizedData: safeUpdates };
  }

  if (baseCol === 'firebase_storage_files') {
    if (colPath.includes('/chunks')) {
      return { allowed: op !== 'delete' };
    }
    const ownerStuId = existing?.studentId || data?.studentId;
    if (!existing || !ownerStuId || ownerStuId === session.stuId || ownerStuId === session.uid || ownerStuId === 'admin') {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Faylga ruxsat yo‘q.' };
  }

  if (baseCol === 'profile_photos') {
    if (docId === session.uid || (session.stuId && docId === session.stuId) || (session.supId && docId === session.supId)) {
      return { allowed: true };
    }
    return { allowed: false, reason: 'Boshqa foydalanuvchi rasmini o‘zgartirish mumkin emas.' };
  }

  if (session.role === 'student') {
    if (baseCol === 'students' && op !== 'delete') {
      if (
        (session.stuId && docId === session.stuId) ||
        existing?.userId === session.uid ||
        data?.userId === session.uid
      ) {
        const { isDeleted: _d, ...safeStu } = data;
        return { allowed: true, sanitizedData: safeStu };
      }
      return { allowed: false, reason: 'Faqat o‘z profilingizni tahrirlashingiz mumkin.' };
    }

    if (
      baseCol === 'projects' ||
      baseCol === 'achievements' ||
      baseCol === 'certificates' ||
      baseCol === 'languageCertificates' ||
      baseCol === 'clubEnrollments' ||
      baseCol === 'eventRegistrations' ||
      baseCol === 'scholarshipApplications' ||
      baseCol === 'olympiadAttempts'
    ) {
      const targetStuId = existing?.studentId || data?.studentId;
      const targetUserId = existing?.userId || data?.userId;
      const matchesStudent =
        (session.stuId && targetStuId === session.stuId) ||
        targetUserId === session.uid ||
        (baseCol === 'eventRegistrations' && session.stuId && docId.endsWith(`_${session.stuId}`));
      if (matchesStudent) {
        return { allowed: true };
      }
      return { allowed: false, reason: 'Faqat o‘zingizga tegishli yozuvlarni boshqarishingiz mumkin.' };
    }

    if (baseCol === 'clubs' && op !== 'delete') {
      const keys = Object.keys(data);
      const allowedKeys = new Set(['enrolledStudentIds', 'enrolledStudentsCount', 'updatedAt']);
      if (keys.every(k => allowedKeys.has(k))) {
        return { allowed: true };
      }
    }

    if (baseCol === 'events' && op !== 'delete') {
      const keys = Object.keys(data);
      const allowedKeys = new Set(['participantIds', 'updatedAt']);
      if (keys.every(k => allowedKeys.has(k))) {
        return { allowed: true };
      }
    }

    if (baseCol === 'polls' && op !== 'delete') {
      const allowedKeys = new Set(['id', 'options', 'totalVotes', 'voterVotes', 'updatedAt']);
      if (existing && Object.keys(data).every(k => allowedKeys.has(k) || JSON.stringify(data[k]) === JSON.stringify(existing[k]))) {
        return {
          allowed: true,
          sanitizedData: {
            options: data.options,
            totalVotes: data.totalVotes,
            voterVotes: data.voterVotes,
            updatedAt: data.updatedAt || new Date().toISOString(),
          },
        };
      }
    }
  }

  if (session.role === 'supervisor') {
    if (baseCol === 'supervisors' && op !== 'delete') {
      if (
        (session.supId && docId === session.supId) ||
        existing?.userId === session.uid ||
        data?.userId === session.uid
      ) {
        const { isDeleted: _d, ...safeSup } = data;
        return { allowed: true, sanitizedData: safeSup };
      }
    }
    if (baseCol === 'projects' && op !== 'delete' && session.supId) {
      if (existing?.supervisorId === session.supId) {
        return { allowed: true };
      }
    }
    if (baseCol === 'polls' && op !== 'delete' && existing) {
      return {
        allowed: true,
        sanitizedData: {
          options: data.options,
          totalVotes: data.totalVotes,
          voterVotes: data.voterVotes,
          updatedAt: data.updatedAt || new Date().toISOString(),
        },
      };
    }
  }

  return { allowed: false, reason: 'Bu amal uchun ruxsatingiz yetarli emas.' };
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

function isValidCollectionPath(col: unknown): col is string {
  if (typeof col !== 'string') return false;
  const trimmed = col.trim();
  if (!trimmed || trimmed.length > 180 || trimmed.includes('..') || trimmed.startsWith('/') || trimmed.endsWith('/')) {
    return false;
  }
  return /^[a-zA-Z0-9_/-]+$/.test(trimmed);
}

function isValidDocId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  return Boolean(trimmed && trimmed.length <= 200 && !trimmed.includes('/'));
}

function sanitizeFilters(rawFilters: unknown): QueryFilterClause[] {
  if (!Array.isArray(rawFilters)) return [];
  const out: QueryFilterClause[] = [];
  for (const item of rawFilters) {
    if (!item || typeof item !== 'object') continue;
    const field = typeof (item as any).field === 'string' ? (item as any).field.trim() : '';
    const op = (item as any).op;
    if (!field || !ALLOWED_FILTER_OPS.has(op)) continue;
    out.push({ field, op, value: (item as any).value });
  }
  return out;
}

function sanitizeOrders(rawOrders: unknown): QueryOrderClause[] {
  if (!Array.isArray(rawOrders)) return [];
  const out: QueryOrderClause[] = [];
  for (const item of rawOrders) {
    if (!item || typeof item !== 'object') continue;
    const field = typeof (item as any).field === 'string' ? (item as any).field.trim() : '';
    const dir = (item as any).direction === 'desc' ? 'desc' : 'asc';
    if (!field) continue;
    out.push({ field, direction: dir });
  }
  return out;
}

export default async function handler(req: any, res: any) {
  setApiHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  if (req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      backend: 'neon',
      configured: isNeonConfigured(),
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  if (!isNeonConfigured()) {
    return sendJson(res, 503, {
      ok: false,
      code: 'unavailable',
      error: 'DATABASE_URL sozlanmagan.',
    });
  }

  const body = parseBody(req);
  const action = String(body.action || '').trim();
  const session = verifyBearerToken(req.headers?.authorization);

  try {
    if (action === 'getDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const col = body.collection.trim();
      const docId = body.id.trim();
      if (!canReadCollection(col, session, docId)) {
        return sendJson(res, session ? 403 : 401, { ok: false, code: 'permission-denied', error: 'Ruxsat berilmadi.' });
      }
      const docData = await getNeonDoc(col, docId);
      if (docData && session && !isAdminRole(session.role)) {
        const baseCol = col.split('/')[0];
        if (
          (baseCol === 'clubEnrollments' || baseCol === 'eventRegistrations' || baseCol === 'scholarshipApplications') &&
          session.role === 'student' &&
          session.stuId &&
          docData.studentId !== session.stuId
        ) {
          return sendJson(res, 403, { ok: false, code: 'permission-denied', error: 'Ruxsat berilmadi.' });
        }
      }
      return sendJson(res, 200, {
        ok: true,
        exists: Boolean(docData),
        doc: docData ? sanitizeDocForReader(col, docData, session, false) : null,
      });
    }

    if (action === 'query') {
      if (!isValidCollectionPath(body.collection)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection' });
      }
      const col = body.collection.trim();
      const filters = sanitizeFilters(body.filters);
      if (!canReadCollection(col, session, undefined, filters)) {
        return sendJson(res, session ? 403 : 401, { ok: false, code: 'permission-denied', error: 'Ruxsat berilmadi.' });
      }
      const orderBy = sanitizeOrders(body.orderBy);
      const limitCount =
        typeof body.limitCount === 'number' && Number.isFinite(body.limitCount) && body.limitCount > 0
          ? Math.min(2000, Math.floor(body.limitCount))
          : undefined;
      const startAfterId = typeof body.startAfterId === 'string' && body.startAfterId ? body.startAfterId : undefined;

      const rawDocs = await queryNeonDocs(col, {
        filters,
        orderBy,
        limitCount,
        startAfterId,
      });
      const docs = rawDocs.map(d => sanitizeDocForReader(col, d, session, true));
      return sendJson(res, 200, { ok: true, docs });
    }

    if (action === 'count') {
      if (!isValidCollectionPath(body.collection)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection' });
      }
      const col = body.collection.trim();
      const filters = sanitizeFilters(body.filters);
      if (!canReadCollection(col, session, undefined, filters)) {
        return sendJson(res, session ? 403 : 401, { ok: false, code: 'permission-denied', error: 'Ruxsat berilmadi.' });
      }
      const count = await countNeonDocs(col, filters);
      return sendJson(res, 200, { ok: true, count });
    }

    if (action === 'setDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const col = body.collection.trim();
      const docId = body.id.trim();
      const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
      const existing = await getNeonDoc(col, docId);
      const check = canWriteDoc(session, 'set', col, docId, data, existing);
      if (!check.allowed) {
        return sendJson(res, session ? 403 : 401, {
          ok: false,
          code: 'permission-denied',
          error: check.reason || 'Ruxsat berilmadi.',
        });
      }
      const merge = Boolean(body.merge);
      const saved = await upsertNeonDoc(col, docId, check.sanitizedData ?? data, merge);
      return sendJson(res, 200, { ok: true, doc: sanitizeDocForReader(col, saved, session, false) });
    }

    if (action === 'updateDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const col = body.collection.trim();
      const docId = body.id.trim();
      const existing = await getNeonDoc(col, docId);
      if (!existing) {
        return sendJson(res, 404, { ok: false, code: 'not-found', error: 'Document not found' });
      }
      const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
      const check = canWriteDoc(session, 'update', col, docId, data, existing);
      if (!check.allowed) {
        return sendJson(res, session ? 403 : 401, {
          ok: false,
          code: 'permission-denied',
          error: check.reason || 'Ruxsat berilmadi.',
        });
      }
      const saved = await upsertNeonDoc(col, docId, check.sanitizedData ?? data, true);
      return sendJson(res, 200, { ok: true, doc: sanitizeDocForReader(col, saved, session, false) });
    }

    if (action === 'deleteDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const col = body.collection.trim();
      const docId = body.id.trim();
      const existing = await getNeonDoc(col, docId);
      const check = canWriteDoc(session, 'delete', col, docId, {}, existing);
      if (!check.allowed) {
        return sendJson(res, session ? 403 : 401, {
          ok: false,
          code: 'permission-denied',
          error: check.reason || 'Ruxsat berilmadi.',
        });
      }
      await deleteNeonDoc(col, docId);
      return sendJson(res, 200, { ok: true });
    }

    if (action === 'batch') {
      if (!session) {
        return sendJson(res, 401, { ok: false, code: 'permission-denied', error: 'Tizimga kirish talab etiladi.' });
      }
      const rawOps = Array.isArray(body.ops) ? body.ops : [];
      if (rawOps.length > 600) {
        return sendJson(res, 400, { ok: false, error: 'Batch size exceeds 600 limit' });
      }
      const cleanOps: NeonBatchOp[] = [];
      for (const opItem of rawOps) {
        if (!opItem || typeof opItem !== 'object') continue;
        if (!isValidCollectionPath(opItem.collection) || !isValidDocId(opItem.id)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid batch operation target' });
        }
        const kind = opItem.op === 'delete' ? 'delete' : opItem.op === 'update' ? 'update' : 'set';
        const col = opItem.collection.trim();
        const docId = opItem.id.trim();
        const opData =
          opItem.data && typeof opItem.data === 'object' && !Array.isArray(opItem.data)
            ? opItem.data
            : {};

        if (!isAdminRole(session.role)) {
          const existing = await getNeonDoc(col, docId);
          const check = canWriteDoc(session, kind, col, docId, opData, existing);
          if (!check.allowed) {
            return sendJson(res, 403, {
              ok: false,
              code: 'permission-denied',
              error: check.reason || 'Batch amaliga ruxsat berilmadi.',
            });
          }
          cleanOps.push({
            op: kind,
            collection: col,
            id: docId,
            data: check.sanitizedData ?? opData,
            merge: opItem.merge,
          });
        } else {
          cleanOps.push({
            op: kind,
            collection: col,
            id: docId,
            data: opData,
            merge: opItem.merge,
          });
        }
      }
      const count = await executeNeonBatch(cleanOps);
      return sendJson(res, 200, { ok: true, count });
    }

    return sendJson(res, 400, { ok: false, error: 'Unknown database action' });
  } catch (err: any) {
    console.error('Neon /api/db error:', err?.message || err);
    return sendJson(res, 500, {
      ok: false,
      code: 'internal',
      error: 'Ma’lumotlar bazasi bilan ishlashda xatolik yuz berdi.',
    });
  }
}
