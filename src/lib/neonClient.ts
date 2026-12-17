export type DocumentData = Record<string, any>;
export type Unsubscribe = () => void;

export interface CollectionReference<T = DocumentData> {
  __type: 'collection';
  id: string;
  path: string;
  collectionPath: string;
  _brand?: T;
}

export interface DocumentReference<T = DocumentData> {
  __type: 'doc';
  id: string;
  path: string;
  collectionPath: string;
  parent: CollectionReference<T>;
  _brand?: T;
}

export type WhereFilterOp =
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

export type OrderByDirection = 'asc' | 'desc';

export type QueryConstraint =
  | { __constraint: 'where'; field: string; op: WhereFilterOp; value: any }
  | { __constraint: 'orderBy'; field: string; direction: OrderByDirection }
  | { __constraint: 'limit'; limitCount: number }
  | { __constraint: 'startAfter'; startAfterId?: string };

export interface Query<T = DocumentData> {
  __type: 'query';
  collectionPath: string;
  constraints: QueryConstraint[];
  _brand?: T;
}

export interface DocumentSnapshot<T = DocumentData> {
  id: string;
  ref: DocumentReference<T>;
  exists: () => boolean;
  data: () => T | undefined;
  metadata: { fromCache: boolean };
}

export interface QueryDocumentSnapshot<T = DocumentData> {
  id: string;
  ref: DocumentReference<T>;
  exists: () => true;
  data: () => T;
  metadata: { fromCache: boolean };
}

export interface QuerySnapshot<T = DocumentData> {
  empty: boolean;
  size: number;
  docs: QueryDocumentSnapshot<T>[];
  metadata: { fromCache: boolean };
  forEach: (callback: (result: QueryDocumentSnapshot<T>) => void) => void;
}

export const db = { __neonDb: true } as const;

const ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function generateAutoId(length = 20): string {
  const bytes =
    typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
      ? crypto.getRandomValues(new Uint8Array(length))
      : Array.from({ length }, () => Math.floor(Math.random() * 256));
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ALPHANUM[bytes[i] % ALPHANUM.length];
  }
  return id;
}

function splitCleanSegments(input: string[]): string[] {
  const out: string[] = [];
  for (const s of input) {
    if (!s) continue;
    for (const part of String(s).split('/')) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

export function collection<T = DocumentData>(
  parent: typeof db | DocumentReference<any> | CollectionReference<any>,
  ...pathSegments: string[]
): CollectionReference<T> {
  const baseSegs =
    parent && '__type' in parent && parent.path ? splitCleanSegments([parent.path]) : [];
  const all = [...baseSegs, ...splitCleanSegments(pathSegments)];
  const colPath = all.join('/');
  const colId = all[all.length - 1] || '';
  return {
    __type: 'collection',
    id: colId,
    path: colPath,
    collectionPath: colPath,
  };
}

export function doc<T = DocumentData>(
  parent: typeof db | CollectionReference<T> | DocumentReference<any>,
  ...pathSegments: string[]
): DocumentReference<T> {
  const baseSegs =
    parent && '__type' in parent && parent.path ? splitCleanSegments([parent.path]) : [];
  const all = [...baseSegs, ...splitCleanSegments(pathSegments)];

  let docId: string;
  let colSegs: string[];
  if (all.length % 2 === 1) {
    docId = generateAutoId();
    colSegs = all;
  } else {
    docId = all[all.length - 1];
    colSegs = all.slice(0, -1);
  }

  const colPath = colSegs.join('/');
  const parentCol: CollectionReference<T> = {
    __type: 'collection',
    id: colSegs[colSegs.length - 1] || '',
    path: colPath,
    collectionPath: colPath,
  };

  return {
    __type: 'doc',
    id: docId,
    path: colPath ? `${colPath}/${docId}` : docId,
    collectionPath: colPath,
    parent: parentCol,
  };
}

export function where(fieldPath: string, opStr: WhereFilterOp, value: any): QueryConstraint {
  return {
    __constraint: 'where',
    field: String(fieldPath),
    op: opStr,
    value,
  };
}

export function orderBy(fieldPath: string, directionStr: OrderByDirection = 'asc'): QueryConstraint {
  return {
    __constraint: 'orderBy',
    field: String(fieldPath),
    direction: directionStr,
  };
}

export function limit(limitCount: number): QueryConstraint {
  return {
    __constraint: 'limit',
    limitCount,
  };
}

export function startAfter(...fieldValues: any[]): QueryConstraint {
  const first = fieldValues[0];
  const startAfterId =
    first && typeof first === 'object' && typeof first.id === 'string'
      ? first.id
      : typeof first === 'string'
      ? first
      : undefined;
  return {
    __constraint: 'startAfter',
    startAfterId,
  };
}

export function query<T = DocumentData>(
  target: CollectionReference<T> | Query<T>,
  ...constraints: QueryConstraint[]
): Query<T> {
  const existing = target.__type === 'query' ? target.constraints : [];
  return {
    __type: 'query',
    collectionPath: target.collectionPath,
    constraints: [...existing, ...constraints],
  };
}

export function serverTimestamp(): { __sentinel: 'serverTimestamp' } {
  return { __sentinel: 'serverTimestamp' };
}

export function deleteField(): { __sentinel: 'deleteField' } {
  return { __sentinel: 'deleteField' };
}

export function increment(delta: number): { __sentinel: 'increment'; delta: number } {
  return { __sentinel: 'increment', delta };
}

function serializeValue(val: any): any {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== 'object') return val;
  if (val instanceof Date) return val.toISOString();
  if (Array.isArray(val)) {
    return val.map(v => (v === undefined ? null : serializeValue(v)));
  }
  if ((val as any).__sentinel) {
    return val;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== undefined) {
      out[k] = serializeValue(v);
    }
  }
  return out;
}

class DbClientError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
    this.name = 'DbClientError';
  }
}

const AUTH_TOKEN_KEY = 'iqtidorli_talabalar_auth_token_v1';

export function getNeonAuthToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return sessionStorage.getItem(AUTH_TOKEN_KEY) || localStorage.getItem(AUTH_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setNeonAuthToken(token: string, persist?: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (!token) {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.removeItem(AUTH_TOKEN_KEY);
      return;
    }
    const shouldPersist =
      typeof persist === 'boolean'
        ? persist
        : Boolean(localStorage.getItem(AUTH_TOKEN_KEY) && !sessionStorage.getItem(AUTH_TOKEN_KEY));
    if (shouldPersist) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
    } else {
      sessionStorage.setItem(AUTH_TOKEN_KEY, token);
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearNeonAuthToken(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // ignore
  }
}

async function callNeonApi<T = any>(payload: Record<string, any>): Promise<T> {
  const token = getNeonAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let resp: Response;
  try {
    resp = await fetch('/api/db', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch (netErr: any) {
    throw new DbClientError(netErr?.message || 'Network unavailable', 'unavailable');
  }

  let data: any = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }

  if (!resp.ok || !data?.ok) {
    const code =
      data?.code ||
      (resp.status === 401 || resp.status === 403
        ? 'permission-denied'
        : resp.status === 404
        ? 'not-found'
        : resp.status === 503
        ? 'unavailable'
        : resp.status === 429
        ? 'resource-exhausted'
        : 'internal');
    throw new DbClientError(data?.error || `Database error (${resp.status})`, code);
  }

  return data as T;
}

const mutationListeners = new Map<string, Set<() => void>>();

function notifyLocalListeners(collectionPath: string, docId?: string) {
  const keys = [collectionPath];
  if (docId) keys.push(`${collectionPath}/${docId}`);
  for (const k of keys) {
    const set = mutationListeners.get(k);
    if (!set) continue;
    for (const cb of set) {
      try {
        cb();
      } catch {
        // ignore listener failure
      }
    }
  }
}

function subscribeMutationKey(key: string, cb: () => void): () => void {
  let set = mutationListeners.get(key);
  if (!set) {
    set = new Set();
    mutationListeners.set(key, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set && set.size === 0) {
      mutationListeners.delete(key);
    }
  };
}

function extractQueryParams(target: CollectionReference<any> | Query<any>) {
  const constraints = target.__type === 'query' ? target.constraints : [];
  const filters: Array<{ field: string; op: WhereFilterOp; value: any }> = [];
  const orderBys: Array<{ field: string; direction: OrderByDirection }> = [];
  let limitCount: number | undefined;
  let startAfterId: string | undefined;

  for (const c of constraints) {
    if (c.__constraint === 'where') {
      filters.push({ field: c.field, op: c.op, value: c.value });
    } else if (c.__constraint === 'orderBy') {
      orderBys.push({ field: c.field, direction: c.direction });
    } else if (c.__constraint === 'limit') {
      limitCount = c.limitCount;
    } else if (c.__constraint === 'startAfter' && c.startAfterId) {
      startAfterId = c.startAfterId;
    }
  }

  return {
    collection: target.collectionPath,
    filters,
    orderBy: orderBys,
    limitCount,
    startAfterId,
  };
}

export async function getDoc<T = DocumentData>(
  docRef: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  const res = await callNeonApi<{ ok: boolean; exists: boolean; doc: T | null }>({
    action: 'getDoc',
    collection: docRef.collectionPath,
    id: docRef.id,
  });

  const existsBool = Boolean(res.exists && res.doc);
  const docObj = res.doc ? (res.doc as T) : undefined;

  return {
    id: docRef.id,
    ref: docRef,
    exists: () => existsBool,
    data: () => (existsBool ? docObj : undefined),
    metadata: { fromCache: false },
  };
}

export async function getDocs<T = DocumentData>(
  target: CollectionReference<T> | Query<T>
): Promise<QuerySnapshot<T>> {
  const params = extractQueryParams(target);
  const res = await callNeonApi<{ ok: boolean; docs: Array<Record<string, any>> }>({
    action: 'query',
    ...params,
  });

  const rawDocs = Array.isArray(res.docs) ? res.docs : [];
  const colRef = collection<T>(db, target.collectionPath);

  const docs: QueryDocumentSnapshot<T>[] = rawDocs.map(item => {
    const id = String(item.id || '');
    const ref = doc<T>(colRef, id);
    return {
      id,
      ref,
      exists: () => true,
      data: () => item as T,
      metadata: { fromCache: false },
    };
  });

  return {
    empty: docs.length === 0,
    size: docs.length,
    docs,
    metadata: { fromCache: false },
    forEach: cb => {
      for (const d of docs) cb(d);
    },
  };
}

export async function getCountFromServer(
  target: CollectionReference<any> | Query<any>
): Promise<{ data: () => { count: number } }> {
  const params = extractQueryParams(target);
  const res = await callNeonApi<{ ok: boolean; count: number }>({
    action: 'count',
    collection: params.collection,
    filters: params.filters,
  });
  const count = Number(res.count || 0);
  return {
    data: () => ({ count }),
  };
}

export async function setDoc<T = DocumentData>(
  docRef: DocumentReference<T>,
  data: T | Partial<T>,
  options?: { merge?: boolean }
): Promise<void> {
  await callNeonApi({
    action: 'setDoc',
    collection: docRef.collectionPath,
    id: docRef.id,
    data: serializeValue(data) || {},
    merge: Boolean(options?.merge),
  });
  notifyLocalListeners(docRef.collectionPath, docRef.id);
}

export async function updateDoc<T = DocumentData>(
  docRef: DocumentReference<T>,
  data: Partial<T> | Record<string, any>
): Promise<void> {
  await callNeonApi({
    action: 'updateDoc',
    collection: docRef.collectionPath,
    id: docRef.id,
    data: serializeValue(data) || {},
  });
  notifyLocalListeners(docRef.collectionPath, docRef.id);
}

export async function deleteDoc(docRef: DocumentReference<any>): Promise<void> {
  await callNeonApi({
    action: 'deleteDoc',
    collection: docRef.collectionPath,
    id: docRef.id,
  });
  notifyLocalListeners(docRef.collectionPath, docRef.id);
}

interface BatchOperation {
  op: 'set' | 'update' | 'delete';
  collection: string;
  id: string;
  data?: Record<string, any>;
  merge?: boolean;
}

export function writeBatch(_db: typeof db) {
  const ops: BatchOperation[] = [];
  let committed = false;

  return {
    set<T = DocumentData>(
      docRef: DocumentReference<T>,
      data: T | Partial<T>,
      options?: { merge?: boolean }
    ) {
      if (committed) throw new Error('Batch already committed');
      ops.push({
        op: 'set',
        collection: docRef.collectionPath,
        id: docRef.id,
        data: serializeValue(data) || {},
        merge: Boolean(options?.merge),
      });
    },
    update<T = DocumentData>(
      docRef: DocumentReference<T>,
      data: Partial<T> | Record<string, any>
    ) {
      if (committed) throw new Error('Batch already committed');
      ops.push({
        op: 'update',
        collection: docRef.collectionPath,
        id: docRef.id,
        data: serializeValue(data) || {},
      });
    },
    delete(docRef: DocumentReference<any>) {
      if (committed) throw new Error('Batch already committed');
      ops.push({
        op: 'delete',
        collection: docRef.collectionPath,
        id: docRef.id,
      });
    },
    async commit() {
      if (committed) return;
      committed = true;
      if (ops.length === 0) return;

      const CHUNK = 450;
      for (let i = 0; i < ops.length; i += CHUNK) {
        const slice = ops.slice(i, i + CHUNK);
        await callNeonApi({
          action: 'batch',
          ops: slice,
        });
      }

      const notified = new Set<string>();
      for (const o of ops) {
        const key = `${o.collection}/${o.id}`;
        if (!notified.has(key)) {
          notified.add(key);
          notifyLocalListeners(o.collection, o.id);
        }
      }
    },
  };
}

export interface Transaction {
  get: <T = DocumentData>(docRef: DocumentReference<T>) => Promise<DocumentSnapshot<T>>;
  set: <T = DocumentData>(
    docRef: DocumentReference<T>,
    data: T | Partial<T>,
    options?: { merge?: boolean }
  ) => Transaction;
  update: <T = DocumentData>(
    docRef: DocumentReference<T>,
    data: Partial<T> | Record<string, any>
  ) => Transaction;
  delete: (docRef: DocumentReference<any>) => Transaction;
}

export async function runTransaction<T>(
  _db: typeof db,
  updateFunction: (transaction: Transaction) => Promise<T>
): Promise<T> {
  const ops: BatchOperation[] = [];
  const tx: Transaction = {
    async get(docRef) {
      return getDoc(docRef);
    },
    set(docRef, data, options) {
      ops.push({
        op: 'set',
        collection: docRef.collectionPath,
        id: docRef.id,
        data: serializeValue(data) || {},
        merge: Boolean(options?.merge),
      });
      return tx;
    },
    update(docRef, data) {
      ops.push({
        op: 'update',
        collection: docRef.collectionPath,
        id: docRef.id,
        data: serializeValue(data) || {},
      });
      return tx;
    },
    delete(docRef) {
      ops.push({
        op: 'delete',
        collection: docRef.collectionPath,
        id: docRef.id,
      });
      return tx;
    },
  };

  const result = await updateFunction(tx);
  if (ops.length > 0) {
    await callNeonApi({ action: 'batch', ops });
    for (const o of ops) {
      notifyLocalListeners(o.collection, o.id);
    }
  }
  return result;
}

export function onSnapshot<T = DocumentData>(
  target: DocumentReference<T>,
  onNext: (snapshot: DocumentSnapshot<T>) => void,
  onError?: (error: any) => void
): Unsubscribe;
export function onSnapshot<T = DocumentData>(
  target: CollectionReference<T> | Query<T>,
  onNext: (snapshot: QuerySnapshot<T>) => void,
  onError?: (error: any) => void
): Unsubscribe;
export function onSnapshot(
  target: DocumentReference<any> | CollectionReference<any> | Query<any>,
  onNext: (snapshot: any) => void,
  onError?: (error: any) => void
): Unsubscribe {
  let cancelled = false;
  let lastHash = '';
  let inFlight = false;

  const isDocTarget = target.__type === 'doc';
  const listenKey = isDocTarget ? `${target.collectionPath}/${target.id}` : target.collectionPath;
  const pollMs = isDocTarget ? 25000 : 15000;

  const runFetch = async () => {
    if (cancelled || inFlight) return;
    inFlight = true;
    try {
      if (isDocTarget) {
        const snap = await getDoc(target as DocumentReference<any>);
        if (cancelled) return;
        const hash = snap.exists() ? JSON.stringify(snap.data()) : '__MISSING__';
        if (hash !== lastHash) {
          lastHash = hash;
          onNext(snap);
        }
      } else {
        const snap = await getDocs(target as CollectionReference<any> | Query<any>);
        if (cancelled) return;
        const hash = JSON.stringify(snap.docs.map(d => d.data()));
        if (hash !== lastHash) {
          lastHash = hash;
          onNext(snap);
        }
      }
    } catch (err) {
      if (!cancelled && onError) {
        onError(err);
      }
    } finally {
      inFlight = false;
    }
  };

  runFetch();

  const unsubBus = subscribeMutationKey(listenKey, () => {
    runFetch();
  });

  const timer =
    typeof window !== 'undefined'
      ? setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            runFetch();
          }
        }, pollMs)
      : undefined;

  return () => {
    cancelled = true;
    unsubBus();
    if (timer) clearInterval(timer);
  };
}
