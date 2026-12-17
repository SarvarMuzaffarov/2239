import {
  isNeonConfigured,
  getNeonDoc,
  upsertNeonDoc,
  deleteNeonDoc,
  queryNeonDocs,
  countNeonDocs,
  executeNeonBatch,
  type QueryFilterClause,
  type QueryOrderClause,
  type NeonBatchOp,
} from '../src/server/neonDb';

const ALLOWED_FILTER_OPS = new Set<QueryFilterClause['op']>([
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
