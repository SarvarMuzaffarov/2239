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
  if (merge) {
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

function setApiHeaders(res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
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
  setApiHeaders(res);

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

  try {
    if (action === 'getDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const docData = await getNeonDoc(body.collection.trim(), body.id.trim());
      return sendJson(res, 200, {
        ok: true,
        exists: Boolean(docData),
        doc: docData,
      });
    }

    if (action === 'query') {
      if (!isValidCollectionPath(body.collection)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection' });
      }
      const filters = sanitizeFilters(body.filters);
      const orderBy = sanitizeOrders(body.orderBy);
      const limitCount =
        typeof body.limitCount === 'number' && Number.isFinite(body.limitCount) && body.limitCount > 0
          ? Math.min(2000, Math.floor(body.limitCount))
          : undefined;
      const startAfterId = typeof body.startAfterId === 'string' && body.startAfterId ? body.startAfterId : undefined;

      const docs = await queryNeonDocs(body.collection.trim(), {
        filters,
        orderBy,
        limitCount,
        startAfterId,
      });
      return sendJson(res, 200, { ok: true, docs });
    }

    if (action === 'count') {
      if (!isValidCollectionPath(body.collection)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection' });
      }
      const filters = sanitizeFilters(body.filters);
      const count = await countNeonDocs(body.collection.trim(), filters);
      return sendJson(res, 200, { ok: true, count });
    }

    if (action === 'setDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      const data = body.data && typeof body.data === 'object' && !Array.isArray(body.data) ? body.data : {};
      const merge = Boolean(body.merge);
      const saved = await upsertNeonDoc(body.collection.trim(), body.id.trim(), data, merge);
      return sendJson(res, 200, { ok: true, doc: saved });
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
      const saved = await upsertNeonDoc(col, docId, data, true);
      return sendJson(res, 200, { ok: true, doc: saved });
    }

    if (action === 'deleteDoc') {
      if (!isValidCollectionPath(body.collection) || !isValidDocId(body.id)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid collection or id' });
      }
      await deleteNeonDoc(body.collection.trim(), body.id.trim());
      return sendJson(res, 200, { ok: true });
    }

    if (action === 'batch') {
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
        cleanOps.push({
          op: kind,
          collection: opItem.collection.trim(),
          id: opItem.id.trim(),
          data:
            opItem.data && typeof opItem.data === 'object' && !Array.isArray(opItem.data)
              ? opItem.data
              : {},
          merge: opItem.merge,
        });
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
