import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { neon } from '@neondatabase/serverless';

const NEON_FEED_CACHE_TTL_MS = 15 * 1000; // 15s RAM cache on Neon
const NEON_CATALOG_CACHE_TTL_MS = 15 * 1000; // 15s RAM cache for catalog stats on Neon
const NEON_FOOTER_CACHE_TTL_MS = 30 * 1000; // 30s RAM cache for footer settings on Neon
const NEON_LEADERBOARD_CACHE_TTL_MS = 15 * 1000; // 15s RAM cache for leaderboard on Neon
const FEED_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes fallback RAM cache for Firestore
const CATALOG_CACHE_TTL_MS = 45 * 60 * 1000; // 45 minutes fallback RAM cache for Firestore
const SITE_FOOTER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes fallback RAM cache for Firestore
const LEADERBOARD_CACHE_TTL_MS = 60 * 1000; // 60 seconds fallback RAM cache for Firestore
const QUOTA_CIRCUIT_BREAKER_MS = 5 * 60 * 1000;
const DELTA_OVERLAP_MS = 5 * 60 * 1000;
const MIN_BUST_GAP_MS = 5000;
const SNAPSHOT_BASELINE_ISO = '2026-09-28T00:00:00.000Z';

let cachedNeonSql: any = null;
function getNeonDatabaseUrl(): string {
  return String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      ''
  ).trim();
}
function isNeonConfigured(): boolean {
  return Boolean(getNeonDatabaseUrl());
}
function getNeonSql() {
  if (cachedNeonSql) return cachedNeonSql;
  const url = getNeonDatabaseUrl();
  if (!url) throw new Error('DATABASE_URL is not configured');
  cachedNeonSql = neon(url);
  return cachedNeonSql;
}
async function queryNeonDocs(
  collectionName: string,
  opts?: { field?: string; value?: any; limitCount?: number }
): Promise<Record<string, any>[]> {
  const sql = getNeonSql();
  const limitNum = opts?.limitCount && Number.isFinite(opts.limitCount) ? Math.max(1, Math.min(2000, Math.floor(opts.limitCount))) : 5000;
  let rows: any[];
  if (opts?.field === 'olympiadId' && opts.value !== undefined) {
    rows = await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${collectionName} AND olympiad_id = ${String(opts.value)}
      LIMIT ${limitNum}
    `;
  } else {
    rows = await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${collectionName}
      LIMIT ${limitNum}
    `;
  }
  return rows.map((r: any) => ({ ...(r.data || {}), id: r.id }));
}
async function getNeonDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  const sql = getNeonSql();
  const rows = await sql`
    SELECT id, data FROM portal_docs
    WHERE collection = ${collectionName} AND id = ${docId}
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  return { ...(rows[0].data || {}), id: rows[0].id };
}

const PUBLIC_COLLECTIONS = [
  'events',
  'announcements',
  'clubs',
  'olympiadTests',
  'polls',
  'scholarships',
] as const;

const PUBLIC_CATALOG_COLLECTIONS = [
  'students',
  'supervisors',
  'projects',
  'achievements',
  'certificates',
  'languageCertificates',
] as const;

type PublicCollectionName = (typeof PUBLIC_COLLECTIONS)[number];
type PublicCatalogName = (typeof PUBLIC_CATALOG_COLLECTIONS)[number];
type AnyPublicCollection = PublicCollectionName | PublicCatalogName;

interface FirestoreRuntimeConfig {
  projectId: string;
  databaseId: string;
  apiKey: string;
}

class QuotaExceededError extends Error {
  status = 429;
  constructor(message: string) {
    super(message);
    this.name = 'QuotaExceededError';
  }
}

let cachedFsConfig: FirestoreRuntimeConfig | null = null;
let firestoreReadBlockedUntil = 0;
let lastFeedFetchedAtMs = 0;
let lastCatalogFetchedAtMs = 0;
let lastSiteFooterFetchedAtMs = 0;
let lastRefreshRequestedAtMs = 0;
let lastBustAtMs = 0;
let inFlightFetch: Promise<Record<string, any>> | null = null;
let inFlightFooterFetch: Promise<Record<string, any>> | null = null;
let snapshotLoaded = false;

const collectionStores = new Map<AnyPublicCollection, Map<string, Record<string, any>>>();
const initializedCollections = new Set<AnyPublicCollection>();
const seededFromSnapshot = new Set<AnyPublicCollection>();
const lastSyncIsoByCollection = new Map<string, string>();
const dirtyCollections = new Set<AnyPublicCollection>();
let dirtyFeatured = false;
const leaderboardCache = new Map<string, { fetchedAtMs: number; items: Record<string, any>[] }>();
const inFlightLeaderboardFetches = new Map<string, Promise<Record<string, any>>>();
let featuredStudentsCache: any[] = [];
let featuredInitialized = false;
let siteFooterCache: Record<string, any> | null = null;
let siteFooterInitialized = false;
let snapshotSiteFooterFallback: Record<string, any> | null = {
  id: 'siteFooter',
  organizationName: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
  departmentName: 'Iqtidorli talabalarning ilmiy-tadqiqot faoliyatini tashkil etish bo‘limi',
  platformDescription:
    'Talabalarning ilmiy-innovatsion loyihalari, startap tashabbuslari, online olimpiadalari va elektron portfoliolarini birlashtiruvchi yagona raqamli platforma.',
  authorName: 'Muzaffarov Sarvar',
  authorTitle: 'Iqtidorli talabalarning ilmiy tadqiqot faoliyatini tashkil etish bo‘limi boshlig‘i',
  authorBio: 'TKTI Yangiyer filiali iqtidorli talabalari uchun\nraqamli ekotizim loyihasi muallifi.',
  showAuthorCard: true,
  phone: '+998996782239',
  telegramUrl: 'https://t.me/Muzaffarov_Sarvar',
  email: 'sarvarmuzaffaroov@gmail.com',
  websiteUrl: 'https://ticty.uz',
  address: 'Sirdaryo viloyati, Yangiyer shahri',
  workHours: 'Dushanba – Shanba, 09:00 – 18:00',
};

function offloadHeavyMediaFields(colName: AnyPublicCollection, rawDoc: Record<string, any>): Record<string, any> {
  const docId = String(rawDoc?.id || '').trim();
  if (!docId) return rawDoc;
  const out: Record<string, any> = { ...rawDoc };

  const hasDataFileUrl = typeof out.fileUrl === 'string' && out.fileUrl.startsWith('data:');
  const hasInlineFileData = typeof out.fileDataUrl === 'string' && out.fileDataUrl.startsWith('data:');
  if (hasDataFileUrl || hasInlineFileData) {
    delete out.fileDataUrl;
    const currentUrl = typeof out.fileUrl === 'string' ? out.fileUrl : '';
    if (!currentUrl || currentUrl.startsWith('data:') || currentUrl.startsWith('local-cert-cache://')) {
      out.fileUrl = `/api/media?col=${encodeURIComponent(colName)}&id=${encodeURIComponent(docId)}`;
    }
    out.hasFile = true;
  } else if (typeof out.fileDataUrl === 'string' && out.fileDataUrl.length > 4096) {
    delete out.fileDataUrl;
  }

  const avatarCandidate =
    (typeof out.avatarUrl === 'string' && out.avatarUrl.startsWith('data:') ? out.avatarUrl : '') ||
    (typeof out.photoURL === 'string' && out.photoURL.startsWith('data:') ? out.photoURL : '') ||
    (typeof out.photoUrl === 'string' && out.photoUrl.startsWith('data:') ? out.photoUrl : '');

  if (avatarCandidate) {
    const mediaAvatarUrl = `/api/media?col=${encodeURIComponent(colName)}&id=${encodeURIComponent(docId)}&kind=avatar`;
    if (typeof out.avatarUrl === 'string' && out.avatarUrl.startsWith('data:')) out.avatarUrl = mediaAvatarUrl;
    if (typeof out.photoURL === 'string' && out.photoURL.startsWith('data:')) out.photoURL = mediaAvatarUrl;
    if (typeof out.photoUrl === 'string' && out.photoUrl.startsWith('data:')) out.photoUrl = mediaAvatarUrl;
  }

  return out;
}

function sanitizePublicDoc(colName: AnyPublicCollection, doc: Record<string, any>): Record<string, any> {
  const lightDoc = offloadHeavyMediaFields(colName, doc);
  if (colName === 'students') {
    const {
      phone: _p,
      passport: _pass,
      userId: _uid,
      email: _em,
      ...rest
    } = lightDoc;
    return rest;
  }
  if (colName === 'supervisors') {
    const {
      phone: _p,
      email: _em,
      userId: _uid,
      ...rest
    } = lightDoc;
    return rest;
  }
  if (colName === 'projects' || colName === 'languageCertificates') {
    const { studentPhone: _sp, phone: _p, ...rest } = lightDoc;
    return rest;
  }
  return lightDoc;
}

function ensureSnapshotSeeded() {
  if (snapshotLoaded) return;
  snapshotLoaded = true;

  const candidates = [
    path.resolve(process.cwd(), 'src/data/realFirestoreSnapshot.json'),
    '/var/task/src/data/realFirestoreSnapshot.json',
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (!raw || typeof raw !== 'object') break;

      if (raw.siteFooter && typeof raw.siteFooter === 'object') {
        snapshotSiteFooterFallback = raw.siteFooter;
      }

      const allCols: AnyPublicCollection[] = [...PUBLIC_COLLECTIONS, ...PUBLIC_CATALOG_COLLECTIONS];
      for (const col of allCols) {
        const items = raw[col];
        if (!Array.isArray(items) || items.length === 0) continue;

        const map = new Map<string, Record<string, any>>();
        for (const item of items) {
          if (item && item.id) {
            map.set(String(item.id), sanitizePublicDoc(col, item));
          }
        }
        if (map.size > 0) {
          collectionStores.set(col, map);
          seededFromSnapshot.add(col);
          // Seed delta sync from snapshot baseline so cold starts don't re-scan static docs
          lastSyncIsoByCollection.set(col, SNAPSHOT_BASELINE_ISO);
        }
      }
      break;
    } catch {
      // ignore snapshot load error
    }
  }
}

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return ALLOWED_ORIGIN_RE.test(origin.trim());
}

function setCorsHeaders(req: any, res: any) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && isAllowedOrigin(origin)) {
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
  const dbUrl = getNeonDatabaseUrl() || String(process.env.GOOGLE_DRIVE_SECRET || 'iqtidor-fallback-dev-secret').trim();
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

let lastPollsBustAtMs = 0;

function sendJson(res: any, status: number, payload: Record<string, any>) {
  if (typeof res.status === 'function') {
    return res.status(status).json(payload);
  }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(payload));
}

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

async function fetchCollectionFull(collectionName: AnyPublicCollection): Promise<Record<string, any>[]> {
  if (isNeonConfigured()) {
    const docs = await queryNeonDocs(collectionName);
    return docs.map(d => sanitizePublicDoc(collectionName, d));
  }

  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker active');
  }

  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}:runQuery`, []);
  const docs: Record<string, any>[] = [];
  let lastDocResourceName = '';
  const pageSize = 500;

  for (let page = 0; page < 6; page++) {
    const structuredQuery: Record<string, any> = {
      from: [{ collectionId: collectionName }],
      orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: pageSize,
    };
    if (lastDocResourceName) {
      structuredQuery.startAt = {
        values: [{ referenceValue: lastDocResourceName }],
        before: false,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (resp.status === 429) {
        firestoreReadBlockedUntil = Date.now() + QUOTA_CIRCUIT_BREAKER_MS;
        throw new QuotaExceededError('Firestore daily quota exceeded');
      }
      if (!resp.ok) {
        throw new Error(`Firestore runQuery list failed (${resp.status})`);
      }
      const rows: any[] = await resp.json();
      let pageDocCount = 0;
      let latestName = '';
      for (const row of rows) {
        if (!row?.document?.fields) continue;
        pageDocCount++;
        latestName = String(row.document.name || '');
        const parts = latestName.split('/');
        const id = parts[parts.length - 1] || '';
        if (!id) continue;
        docs.push(sanitizePublicDoc(collectionName, { id, ...decodeFsFields(row.document.fields) }));
      }
      if (pageDocCount < pageSize || !latestName) break;
      lastDocResourceName = latestName;
    } finally {
      clearTimeout(timeout);
    }
  }

  return docs;
}

async function fetchCollectionDelta(
  collectionName: AnyPublicCollection,
  sinceIso: string
): Promise<Record<string, any>[]> {
  if (isNeonConfigured()) {
    const docs = await queryNeonDocs(collectionName);
    return docs
      .filter(d => String(d?.updatedAt || '') >= sinceIso)
      .map(d => sanitizePublicDoc(collectionName, d));
  }

  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker active');
  }

  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}:runQuery`, []);
  const body = {
    structuredQuery: {
      from: [{ collectionId: collectionName }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'updatedAt' },
          op: 'GREATER_THAN_OR_EQUAL',
          value: { stringValue: sinceIso },
        },
      },
      limit: 500,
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
      throw new Error(`Firestore delta query failed (${resp.status})`);
    }
    const rows: any[] = await resp.json();
    const docs: Record<string, any>[] = [];
    for (const row of rows) {
      if (row?.document?.fields) {
        const parts = String(row.document.name || '').split('/');
        const id = parts[parts.length - 1] || '';
        if (!id) continue;
        docs.push(sanitizePublicDoc(collectionName, { id, ...decodeFsFields(row.document.fields) }));
      }
    }
    return docs;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchFeaturedStudentsDoc(): Promise<any[] | null> {
  if (isNeonConfigured()) {
    const docData = await getNeonDoc('settings', 'featuredStudents');
    return docData && Array.isArray(docData.assignments) ? docData.assignments : [];
  }

  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker active');
  }

  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}/settings/featuredStudents`, []);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timeout);
    if (resp.status === 404) return [];
    if (resp.status === 429) {
      firestoreReadBlockedUntil = Date.now() + QUOTA_CIRCUIT_BREAKER_MS;
      throw new QuotaExceededError('Firestore daily quota exceeded');
    }
    if (!resp.ok) return null;
    const json: any = await resp.json();
    const decoded = decodeFsFields(json.fields || {});
    return Array.isArray(decoded.assignments) ? decoded.assignments : [];
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchSiteFooterDoc(): Promise<Record<string, any> | null> {
  if (isNeonConfigured()) {
    const docData = await getNeonDoc('settings', 'siteFooter');
    return docData || {};
  }

  if (Date.now() < firestoreReadBlockedUntil) {
    throw new QuotaExceededError('Firestore read circuit breaker active');
  }

  const { baseUrl } = buildFsBaseUrl();
  const url = appendQuery(`${baseUrl}/settings/siteFooter`, []);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetch(url, { method: 'GET', signal: controller.signal });
    clearTimeout(timeout);
    if (resp.status === 404) return {};
    if (resp.status === 429) {
      firestoreReadBlockedUntil = Date.now() + QUOTA_CIRCUIT_BREAKER_MS;
      throw new QuotaExceededError('Firestore daily quota exceeded');
    }
    if (!resp.ok) return null;
    const json: any = await resp.json();
    return decodeFsFields(json.fields || {});
  } finally {
    clearTimeout(timeout);
  }
}

function getCollectionArray(name: AnyPublicCollection): Record<string, any>[] {
  const map = collectionStores.get(name);
  if (!map) return [];
  return Array.from(map.values());
}

function buildSnapshotResponse(extra: Record<string, any> = {}): Record<string, any> {
  if (!isNeonConfigured() || (initializedCollections.size === 0 && extra.fallback)) {
    ensureSnapshotSeeded();
  }
  const effectiveFooter = siteFooterCache ?? snapshotSiteFooterFallback;
  const effectiveFooterInitialized = siteFooterInitialized || Boolean(snapshotSiteFooterFallback);

  return {
    ok: true,
    events: getCollectionArray('events'),
    announcements: getCollectionArray('announcements'),
    clubs: getCollectionArray('clubs'),
    olympiadTests: getCollectionArray('olympiadTests'),
    polls: getCollectionArray('polls'),
    scholarships: getCollectionArray('scholarships'),
    students: getCollectionArray('students'),
    supervisors: getCollectionArray('supervisors'),
    projects: getCollectionArray('projects'),
    achievements: getCollectionArray('achievements'),
    certificates: getCollectionArray('certificates'),
    languageCertificates: getCollectionArray('languageCertificates'),
    featuredStudents: featuredStudentsCache,
    siteFooter: effectiveFooter,
    initializedCollections: Array.from(new Set([...initializedCollections, ...seededFromSnapshot])),
    featuredInitialized,
    siteFooterInitialized: effectiveFooterInitialized,
    syncedAt: lastFeedFetchedAtMs ? new Date(lastFeedFetchedAtMs).toISOString() : new Date().toISOString(),
    ...extra,
  };
}

async function syncSingleCollection(colName: AnyPublicCollection): Promise<'ok' | 'quota' | 'error'> {
  try {
    const neonActive = isNeonConfigured();
    const useDelta = !neonActive && (initializedCollections.has(colName) || seededFromSnapshot.has(colName));
    const lastIso = lastSyncIsoByCollection.get(colName);
    let docs: Record<string, any>[];

    if (useDelta && lastIso) {
      const overlapIso = new Date(Math.max(0, Date.parse(lastIso) - DELTA_OVERLAP_MS)).toISOString();
      docs = await fetchCollectionDelta(colName, overlapIso);
      let map = collectionStores.get(colName);
      if (!map) {
        map = new Map();
        collectionStores.set(colName, map);
      }
      for (const d of docs) {
        map.set(String(d.id), d);
      }
      initializedCollections.add(colName);
    } else {
      docs = await fetchCollectionFull(colName);
      const map = new Map<string, Record<string, any>>();
      for (const d of docs) {
        map.set(String(d.id), d);
      }
      collectionStores.set(colName, map);
      initializedCollections.add(colName);
    }

    lastSyncIsoByCollection.set(colName, new Date().toISOString());
    return 'ok';
  } catch (err: any) {
    if (err instanceof QuotaExceededError) {
      return 'quota';
    }
    return 'error';
  }
}

async function refreshFooterOnly(forceRefresh: boolean): Promise<Record<string, any>> {
  if (!isNeonConfigured()) {
    ensureSnapshotSeeded();
  }
  const now = Date.now();
  const footerTtl = isNeonConfigured() ? NEON_FOOTER_CACHE_TTL_MS : SITE_FOOTER_CACHE_TTL_MS;
  const fresh =
    !forceRefresh &&
    siteFooterInitialized &&
    lastSiteFooterFetchedAtMs > 0 &&
    now - lastSiteFooterFetchedAtMs < footerTtl;

  if (fresh) {
    return {
      ok: true,
      cached: true,
      siteFooter: siteFooterCache,
      siteFooterInitialized: true,
      quotaLimited: false,
    };
  }

  if (now < firestoreReadBlockedUntil) {
    const fallbackFooter = siteFooterCache ?? snapshotSiteFooterFallback;
    return {
      ok: true,
      cached: Boolean(siteFooterCache),
      fallback: !siteFooterInitialized,
      siteFooter: fallbackFooter,
      siteFooterInitialized: siteFooterInitialized || Boolean(snapshotSiteFooterFallback),
      quotaLimited: true,
    };
  }

  if (inFlightFooterFetch) {
    return inFlightFooterFetch;
  }

  inFlightFooterFetch = (async () => {
    try {
      const docData = await fetchSiteFooterDoc();
      if (docData && typeof docData === 'object') {
        siteFooterCache = Object.keys(docData).length > 0 ? docData : null;
        siteFooterInitialized = true;
        lastSiteFooterFetchedAtMs = Date.now();
      }
      return {
        ok: true,
        cached: false,
        siteFooter: siteFooterCache ?? snapshotSiteFooterFallback,
        siteFooterInitialized: siteFooterInitialized || Boolean(snapshotSiteFooterFallback),
        quotaLimited: false,
      };
    } catch (err: any) {
      const quotaLimited = err instanceof QuotaExceededError;
      const fallbackFooter = siteFooterCache ?? snapshotSiteFooterFallback;
      return {
        ok: true,
        cached: Boolean(siteFooterCache),
        fallback: !siteFooterInitialized,
        siteFooter: fallbackFooter,
        siteFooterInitialized: siteFooterInitialized || Boolean(snapshotSiteFooterFallback),
        quotaLimited,
      };
    }
  })();

  try {
    return await inFlightFooterFetch;
  } finally {
    inFlightFooterFetch = null;
  }
}

async function refreshOlympiadLeaderboard(
  olympiadId: string,
  forceRefresh: boolean
): Promise<Record<string, any>> {
  const cleanId = String(olympiadId || '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Missing olympiadId', attempts: [] };
  }

  const now = Date.now();
  const cachedEntry = leaderboardCache.get(cleanId);
  const leaderboardTtl = isNeonConfigured() ? NEON_LEADERBOARD_CACHE_TTL_MS : LEADERBOARD_CACHE_TTL_MS;
  if (!forceRefresh && cachedEntry && now - cachedEntry.fetchedAtMs < leaderboardTtl) {
    return {
      ok: true,
      cached: true,
      olympiadId: cleanId,
      attempts: cachedEntry.items,
      quotaLimited: false,
    };
  }

  if (isNeonConfigured()) {
    const existingFlight = inFlightLeaderboardFetches.get(cleanId);
    if (existingFlight) return existingFlight;

    const flight = (async () => {
      try {
        const docs = await queryNeonDocs('olympiadAttempts', {
          field: 'olympiadId',
          value: cleanId,
          limitCount: 350,
        });
        const items: Record<string, any>[] = [];
        for (const decoded of docs) {
          if (decoded.isDeleted) continue;
          const { answers: _a, reviewItems: _r, ...summary } = decoded;
          items.push(summary);
        }
        leaderboardCache.set(cleanId, { fetchedAtMs: Date.now(), items });
        return {
          ok: true,
          cached: false,
          olympiadId: cleanId,
          attempts: items,
          quotaLimited: false,
        };
      } catch {
        return {
          ok: Boolean(cachedEntry),
          cached: Boolean(cachedEntry),
          olympiadId: cleanId,
          attempts: cachedEntry?.items || [],
          quotaLimited: false,
        };
      } finally {
        inFlightLeaderboardFetches.delete(cleanId);
      }
    })();

    inFlightLeaderboardFetches.set(cleanId, flight);
    return flight;
  }

  if (now < firestoreReadBlockedUntil) {
    return {
      ok: true,
      cached: Boolean(cachedEntry),
      olympiadId: cleanId,
      attempts: cachedEntry?.items || [],
      quotaLimited: true,
    };
  }

  const existingFlight = inFlightLeaderboardFetches.get(cleanId);
  if (existingFlight) {
    return existingFlight;
  }

  const flight = (async () => {
    const { baseUrl } = buildFsBaseUrl();
    const url = appendQuery(`${baseUrl}:runQuery`, []);
    const body = {
      structuredQuery: {
        from: [{ collectionId: 'olympiadAttempts' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'olympiadId' },
            op: 'EQUAL',
            value: { stringValue: cleanId },
          },
        },
        limit: 350,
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
        return {
          ok: true,
          cached: Boolean(cachedEntry),
          olympiadId: cleanId,
          attempts: cachedEntry?.items || [],
          quotaLimited: true,
        };
      }
      if (!resp.ok) {
        return {
          ok: Boolean(cachedEntry),
          cached: Boolean(cachedEntry),
          olympiadId: cleanId,
          attempts: cachedEntry?.items || [],
          error: `Leaderboard fetch failed (${resp.status})`,
        };
      }

      const rows: any[] = await resp.json();
      const items: Record<string, any>[] = [];
      for (const row of rows) {
        if (row?.document?.fields) {
          const parts = String(row.document.name || '').split('/');
          const id = parts[parts.length - 1] || '';
          if (!id) continue;
          const decoded = decodeFsFields(row.document.fields);
          if (decoded.isDeleted) continue;
          // Keep full leaderboard fields, omit heavy per-question answer/review payload if present
          const { answers: _a, reviewItems: _r, ...summary } = decoded;
          items.push({ id, ...summary });
        }
      }

      leaderboardCache.set(cleanId, { fetchedAtMs: Date.now(), items });
      return {
        ok: true,
        cached: false,
        olympiadId: cleanId,
        attempts: items,
        quotaLimited: false,
      };
    } catch {
      return {
        ok: Boolean(cachedEntry),
        cached: Boolean(cachedEntry),
        olympiadId: cleanId,
        attempts: cachedEntry?.items || [],
        quotaLimited: Date.now() < firestoreReadBlockedUntil,
      };
    } finally {
      clearTimeout(timeout);
      inFlightLeaderboardFetches.delete(cleanId);
    }
  })();

  inFlightLeaderboardFetches.set(cleanId, flight);
  return flight;
}

async function refreshPublicFeed(forceDeltaRefresh: boolean): Promise<Record<string, any>> {
  const neonActive = isNeonConfigured();
  if (!neonActive) {
    ensureSnapshotSeeded();
  }
  const now = Date.now();
  const feedTtl = neonActive ? NEON_FEED_CACHE_TTL_MS : FEED_CACHE_TTL_MS;
  const catalogTtl = neonActive ? NEON_CATALOG_CACHE_TTL_MS : CATALOG_CACHE_TTL_MS;
  const footerTtl = neonActive ? NEON_FOOTER_CACHE_TTL_MS : SITE_FOOTER_CACHE_TTL_MS;
  const feedFresh = !forceDeltaRefresh && lastFeedFetchedAtMs > 0 && now - lastFeedFetchedAtMs < feedTtl;
  const catalogFresh = !forceDeltaRefresh && lastCatalogFetchedAtMs > 0 && now - lastCatalogFetchedAtMs < catalogTtl;
  const footerFresh =
    !forceDeltaRefresh &&
    siteFooterInitialized &&
    lastSiteFooterFetchedAtMs > 0 &&
    now - lastSiteFooterFetchedAtMs < footerTtl;

  if (feedFresh && catalogFresh && footerFresh && dirtyCollections.size === 0 && !dirtyFeatured) {
    return buildSnapshotResponse({ cached: true });
  }

  if (now < firestoreReadBlockedUntil) {
    return buildSnapshotResponse({
      cached: initializedCollections.size > 0 || seededFromSnapshot.size > 0,
      fallback: initializedCollections.size === 0,
      quotaLimited: true,
    });
  }

  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    let hitQuota = false;

    const siteFooterTask = !footerFresh
      ? (async () => {
          if (hitQuota) return;
          try {
            const docData = await fetchSiteFooterDoc();
            if (docData && typeof docData === 'object') {
              siteFooterCache = Object.keys(docData).length > 0 ? docData : null;
              siteFooterInitialized = true;
              lastSiteFooterFetchedAtMs = Date.now();
            }
          } catch (err: any) {
            if (err instanceof QuotaExceededError) {
              hitQuota = true;
            }
          }
        })()
      : Promise.resolve();

    const featuredTask = !feedFresh || dirtyFeatured
      ? (async () => {
          if (hitQuota) return;
          try {
            const list = await fetchFeaturedStudentsDoc();
            if (Array.isArray(list)) {
              featuredStudentsCache = list;
              featuredInitialized = true;
              dirtyFeatured = false;
            }
          } catch (err: any) {
            if (err instanceof QuotaExceededError) {
              hitQuota = true;
            }
          }
        })()
      : Promise.resolve();

    const primaryTargets = !feedFresh
      ? [...PUBLIC_COLLECTIONS]
      : PUBLIC_COLLECTIONS.filter(col => dirtyCollections.has(col));

    const primaryTasks = primaryTargets.map(async colName => {
      if (hitQuota) return;
      const res = await syncSingleCollection(colName);
      if (res === 'quota') {
        hitQuota = true;
      } else if (res === 'ok') {
        dirtyCollections.delete(colName);
      }
    });

    await Promise.all([siteFooterTask, featuredTask, ...primaryTasks]);

    const catalogTargets = !hitQuota
      ? (!catalogFresh
          ? [...PUBLIC_CATALOG_COLLECTIONS]
          : PUBLIC_CATALOG_COLLECTIONS.filter(col => dirtyCollections.has(col)))
      : [];

    if (catalogTargets.length > 0) {
      const catalogTasks = catalogTargets.map(async colName => {
        if (hitQuota) return;
        const res = await syncSingleCollection(colName);
        if (res === 'quota') {
          hitQuota = true;
        } else if (res === 'ok') {
          dirtyCollections.delete(colName);
        }
      });
      await Promise.all(catalogTasks);
    }

    if (!hitQuota && (initializedCollections.size > 0 || featuredInitialized || siteFooterInitialized)) {
      if (!feedFresh) lastFeedFetchedAtMs = Date.now();
      if (!catalogFresh) lastCatalogFetchedAtMs = Date.now();
    }

    return buildSnapshotResponse({
      cached: false,
      quotaLimited: hitQuota,
      fallback: hitQuota && initializedCollections.size === 0,
    });
  })();

  try {
    return await inFlightFetch;
  } finally {
    inFlightFetch = null;
  }
}

/* -------------------------------------------------------------------------- */
/* Dynamic SEO Endpoints: sitemap.xml, news-sitemap.xml, rss.xml & SSR pages  */
/* (Zero extra serverless functions — reuses Neon/snapshot cache & CDN)       */
/* -------------------------------------------------------------------------- */

const DEFAULT_CANONICAL_ORIGIN = 'https://www.iqtidorlitalabalar.uz';
const DEFAULT_OG_IMAGE_PATH = '/api/drive/file/1P1nTyVGVE7AH0xCxePi3CnXQJWw3-hCB';
const SITE_LOGO_PATH = '/assets/aistudio/image_d26809be.png';
const BRANCH_FALLBACK_IMAGE_PATH = '/assets/aistudio/image_22fe2b54.png';

function getCanonicalOrigin(): string {
  const configured = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (configured.startsWith('https://')) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:') return parsed.origin;
    } catch {
      // ignore invalid env value
    }
  }
  return DEFAULT_CANONICAL_ORIGIN;
}

function escapeHtml(raw: any): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(raw: any): string {
  return String(raw ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function safeAbsoluteUrl(raw: any, origin: string): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/api/drive/') || val.startsWith('/assets/')) {
    return `${origin}${val}`;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function stripWhitespace(raw: any): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

const UZBEK_CYRILLIC_SLUG_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu',
  я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
};

function slugifyUzbek(input: any, maxLen = 65): string {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';
  let normalized = raw
    .replace(/o[\u2018\u2019\u02BB\u02BC'`]/g, 'o')
    .replace(/g[\u2018\u2019\u02BB\u02BC'`]/g, 'g')
    .replace(/[\u2018\u2019\u02BB\u02BC'`"]/g, '')
    .replace(/ş/g, 'sh')
    .replace(/ç/g, 'ch')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u');
  let out = '';
  for (const ch of normalized) {
    out += UZBEK_CYRILLIC_SLUG_MAP[ch] !== undefined ? UZBEK_CYRILLIC_SLUG_MAP[ch] : ch;
  }
  out = out
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (out.length > maxLen) {
    const sliced = out.slice(0, maxLen);
    const lastDash = sliced.lastIndexOf('-');
    out = (lastDash >= Math.floor(maxLen * 0.5) ? sliced.slice(0, lastDash) : sliced).replace(/-+$/g, '');
  }
  return out;
}

function buildEntitySlug(title: any, id: any): string {
  const cleanId = String(id || '').trim();
  const encodedId = encodeURIComponent(cleanId);
  const slug = slugifyUzbek(title);
  return slug ? `${slug}--${encodedId}` : encodedId;
}

function extractIdFromSlug(rawParam: any): string {
  const raw = String(rawParam || '').trim();
  if (!raw) return '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const sepIndex = decoded.lastIndexOf('--');
  if (sepIndex !== -1) {
    const candidate = decoded.slice(sepIndex + 2).trim();
    if (candidate) return candidate;
  }
  return decoded;
}

function findItemBySlugOrId(items: Record<string, any>[], rawParam: string): Record<string, any> | undefined {
  const raw = String(rawParam || '').trim();
  if (!raw) return undefined;
  const extracted = extractIdFromSlug(raw);
  let exact = items.find(item => String(item.id) === raw || String(item.id) === extracted);
  if (exact) return exact;
  // Extra safety fallback if a single-hyphen legacy slug was shared
  if (extracted.includes('-') && !raw.includes('--')) {
    const lastSeg = extracted.slice(extracted.lastIndexOf('-') + 1).trim();
    if (lastSeg) {
      exact = items.find(item => String(item.id) === lastSeg);
    }
  }
  return exact;
}

function truncateAtWord(raw: string, maxLen: number): string {
  const clean = stripWhitespace(raw);
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const out = lastSpace > maxLen * 0.55 ? sliced.slice(0, lastSpace) : sliced;
  return `${out.trim()}…`;
}

function parseFlexibleDateMs(primary?: any, fallback?: any): number {
  const candidates = [primary, fallback];
  for (const raw of candidates) {
    const str = String(raw || '').trim();
    if (!str) continue;
    const direct = Date.parse(str);
    if (Number.isFinite(direct)) return direct;

    // Handle DD.MM.YYYY or DD/MM/YYYY Uzbek/local dates
    const dmy = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (dmy) {
      const day = Number(dmy[1]);
      const month = Number(dmy[2]);
      const year = Number(dmy[3]);
      const ms = Date.UTC(year, month - 1, day, 5, 0, 0);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return 0;
}

function toIsoDate(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return new Date().toISOString();
  return new Date(ms).toISOString();
}

function toRfc822Date(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return new Date().toUTCString();
  return new Date(ms).toUTCString();
}

function formatSafeLinkifiedParagraphs(rawText: string): string {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const blocks = normalized.split(/\n{2,}/).filter(Boolean);
  return blocks
    .map(block => {
      const escaped = escapeHtml(block).replace(/\n/g, '<br />');
      const withLinks = escaped.replace(
        /(https?:\/\/[^\s<>"'&]+)/gi,
        match => {
          try {
            const parsed = new URL(match);
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return match;
            return `<a href="${escapeHtml(parsed.toString())}" target="_blank" rel="noopener noreferrer nofollow" class="inline-link">${match}</a>`;
          } catch {
            return match;
          }
        }
      );
      return `<p>${withLinks}</p>`;
    })
    .join('\n');
}

function getSeoCollectionsData(feed: Record<string, any>) {
  const events: Record<string, any>[] = (Array.isArray(feed?.events) ? feed.events : []).filter(
    (e: any) => e && e.id && !e.isDeleted && String(e.title || '').trim()
  );
  const announcements: Record<string, any>[] = (Array.isArray(feed?.announcements) ? feed.announcements : []).filter(
    (a: any) => a && a.id && !a.isDeleted && a.isPublished !== false && String(a.title || '').trim()
  );
  const olympiads: Record<string, any>[] = (Array.isArray(feed?.olympiadTests) ? feed.olympiadTests : []).filter(
    (o: any) => o && o.id && !o.isDeleted && o.status !== 'Qoralama' && String(o.title || '').trim()
  );
  return { events, announcements, olympiads };
}

function buildSitemapXml(feed: Record<string, any>): string {
  const origin = getCanonicalOrigin();
  const { events, announcements, olympiads } = getSeoCollectionsData(feed);
  const nowIso = new Date().toISOString();

  const urls: string[] = [];

  urls.push(`  <url>
    <loc>${escapeXml(`${origin}/`)}</loc>
    <lastmod>${escapeXml(nowIso)}</lastmod>
    <changefreq>hourly</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>${escapeXml(`${origin}${DEFAULT_OG_IMAGE_PATH}`)}</image:loc>
      <image:title>${escapeXml('Iqtidorli Talabalar — TKTI Yangiyer filiali portali')}</image:title>
    </image:image>
  </url>`);

  for (const ann of announcements) {
    const slug = buildEntitySlug(ann.title, ann.id);
    const modMs = parseFlexibleDateMs(ann.updatedAt || ann.createdAt, ann.date);
    const imgUrl = safeAbsoluteUrl(ann.imageUrl, origin);
    urls.push(`  <url>
    <loc>${escapeXml(`${origin}/elon/${slug}`)}</loc>
    <lastmod>${escapeXml(modMs ? toIsoDate(modMs) : nowIso)}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>${
      imgUrl
        ? `
    <image:image>
      <image:loc>${escapeXml(imgUrl)}</image:loc>
      <image:title>${escapeXml(truncateAtWord(String(ann.title), 120))}</image:title>
    </image:image>`
        : ''
    }
  </url>`);
  }

  for (const ev of events) {
    const slug = buildEntitySlug(ev.title, ev.id);
    const modMs = parseFlexibleDateMs(ev.updatedAt || ev.createdAt, ev.date);
    const imgUrl = safeAbsoluteUrl(ev.bannerUrl, origin);
    urls.push(`  <url>
    <loc>${escapeXml(`${origin}/tadbir/${slug}`)}</loc>
    <lastmod>${escapeXml(modMs ? toIsoDate(modMs) : nowIso)}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>${
      imgUrl
        ? `
    <image:image>
      <image:loc>${escapeXml(imgUrl)}</image:loc>
      <image:title>${escapeXml(truncateAtWord(String(ev.title), 120))}</image:title>
    </image:image>`
        : ''
    }
  </url>`);
  }

  for (const ol of olympiads) {
    const slug = buildEntitySlug(ol.title, ol.id);
    const modMs = parseFlexibleDateMs(ol.updatedAt || ol.createdAt, ol.startTime);
    urls.push(`  <url>
    <loc>${escapeXml(`${origin}/olimpiada/${slug}`)}</loc>
    <lastmod>${escapeXml(modMs ? toIsoDate(modMs) : nowIso)}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.8</priority>
  </url>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join('\n')}
</urlset>`;
}

function buildNewsSitemapXml(feed: Record<string, any>): string {
  const origin = getCanonicalOrigin();
  const { events, announcements } = getSeoCollectionsData(feed);
  const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
  const entries: Array<{ loc: string; title: string; pubMs: number }> = [];

  for (const ann of announcements) {
    const pubMs = parseFlexibleDateMs(ann.createdAt, ann.date);
    if (pubMs >= cutoffMs) {
      entries.push({
        loc: `${origin}/elon/${buildEntitySlug(ann.title, ann.id)}`,
        title: stripWhitespace(ann.title),
        pubMs,
      });
    }
  }

  for (const ev of events) {
    const pubMs = parseFlexibleDateMs(ev.createdAt, ev.date);
    if (pubMs >= cutoffMs) {
      entries.push({
        loc: `${origin}/tadbir/${buildEntitySlug(ev.title, ev.id)}`,
        title: stripWhitespace(ev.title),
        pubMs,
      });
    }
  }

  entries.sort((a, b) => b.pubMs - a.pubMs);

  const itemsXml = entries
    .slice(0, 1000)
    .map(
      entry => `  <url>
    <loc>${escapeXml(entry.loc)}</loc>
    <news:news>
      <news:publication>
        <news:name>Iqtidorli Talabalar — TKTI Yangiyer filiali</news:name>
        <news:language>uz</news:language>
      </news:publication>
      <news:publication_date>${escapeXml(toIsoDate(entry.pubMs))}</news:publication_date>
      <news:title>${escapeXml(truncateAtWord(entry.title, 180))}</news:title>
    </news:news>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
${itemsXml}
</urlset>`;
}

function buildRssXml(feed: Record<string, any>): string {
  const origin = getCanonicalOrigin();
  const { events, announcements, olympiads } = getSeoCollectionsData(feed);
  const items: Array<{
    title: string;
    link: string;
    description: string;
    pubMs: number;
    category: string;
    imageUrl: string;
  }> = [];

  for (const ann of announcements) {
    const pubMs = parseFlexibleDateMs(ann.createdAt, ann.date) || Date.now();
    items.push({
      title: stripWhitespace(ann.title),
      link: `${origin}/elon/${buildEntitySlug(ann.title, ann.id)}`,
      description: truncateAtWord(String(ann.content || ann.title), 320),
      pubMs,
      category: `E'lon · ${stripWhitespace(ann.audience || 'Umumiy')}`,
      imageUrl: safeAbsoluteUrl(ann.imageUrl, origin),
    });
  }

  for (const ev of events) {
    const pubMs = parseFlexibleDateMs(ev.createdAt, ev.date) || Date.now();
    items.push({
      title: stripWhitespace(ev.title),
      link: `${origin}/tadbir/${buildEntitySlug(ev.title, ev.id)}`,
      description: truncateAtWord(String(ev.description || ev.title), 320),
      pubMs,
      category: stripWhitespace(ev.eventType || 'Tadbir'),
      imageUrl: safeAbsoluteUrl(ev.bannerUrl, origin),
    });
  }

  for (const ol of olympiads) {
    const pubMs = parseFlexibleDateMs(ol.createdAt, ol.startTime) || Date.now();
    items.push({
      title: stripWhitespace(ol.title),
      link: `${origin}/olimpiada/${buildEntitySlug(ol.title, ol.id)}`,
      description: truncateAtWord(
        String(ol.description || `${ol.subject || 'Fan'} bo‘yicha onlayn olimpiada`),
        320
      ),
      pubMs,
      category: 'Onlayn olimpiada',
      imageUrl: '',
    });
  }

  items.sort((a, b) => b.pubMs - a.pubMs);

  const itemsXml = items
    .slice(0, 50)
    .map(
      item => `    <item>
      <title>${escapeXml(item.title)}</title>
      <link>${escapeXml(item.link)}</link>
      <guid isPermaLink="true">${escapeXml(item.link)}</guid>
      <pubDate>${escapeXml(toRfc822Date(item.pubMs))}</pubDate>
      <category>${escapeXml(item.category)}</category>
      <description>${escapeXml(item.description)}</description>${
        item.imageUrl
          ? `
      <enclosure url="${escapeXml(item.imageUrl)}" type="image/jpeg" length="0" />`
          : ''
      }
    </item>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Iqtidorli Talabalar — TKTI Yangiyer filiali yangiliklari</title>
    <link>${escapeXml(`${origin}/`)}</link>
    <description>Toshkent kimyo-texnologiya instituti Yangiyer filiali iqtidorli talabalari portali: rasmiy e'lonlar, tadbirlar, tanlovlar va onlayn olimpiadalar.</description>
    <language>uz</language>
    <lastBuildDate>${escapeXml(toRfc822Date(Date.now()))}</lastBuildDate>
    <atom:link href="${escapeXml(`${origin}/rss.xml`)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>`;
}

function renderSeoLayoutHtml(opts: {
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: 'article' | 'website';
  imageUrl: string;
  imageAlt: string;
  noindex?: boolean;
  jsonLd?: Record<string, any> | null;
  bodyHtml: string;
}): string {
  const origin = getCanonicalOrigin();
  const robots = opts.noindex
    ? 'noindex, follow'
    : 'index, follow, max-image-preview:large, max-snippet:-1';
  const jsonLdScript = opts.jsonLd
    ? `<script type="application/ld+json">${safeJsonLd(opts.jsonLd)}</script>`
    : '';

  return `<!doctype html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}" />
  <meta name="robots" content="${escapeHtml(robots)}" />
  <meta name="theme-color" content="#ffffff" />
  <link rel="canonical" href="${escapeHtml(opts.canonicalUrl)}" />
  <link rel="alternate" type="application/rss+xml" title="Iqtidorli Talabalar — E'lonlar va tadbirlar" href="${escapeHtml(`${origin}/rss.xml`)}" />
  <link rel="icon" type="image/svg+xml" href="/icon-192.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />

  <meta property="og:site_name" content="Iqtidorli Talabalar – TKTI Yangiyer filiali" />
  <meta property="og:type" content="${escapeHtml(opts.ogType)}" />
  <meta property="og:title" content="${escapeHtml(opts.title)}" />
  <meta property="og:description" content="${escapeHtml(opts.description)}" />
  <meta property="og:url" content="${escapeHtml(opts.canonicalUrl)}" />
  <meta property="og:locale" content="uz_UZ" />
  <meta property="og:image" content="${escapeHtml(opts.imageUrl)}" />
  <meta property="og:image:alt" content="${escapeHtml(opts.imageAlt)}" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(opts.title)}" />
  <meta name="twitter:description" content="${escapeHtml(opts.description)}" />
  <meta name="twitter:image" content="${escapeHtml(opts.imageUrl)}" />

  ${jsonLdScript}

  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.65;
    }
    a { color: inherit; }
    .topbar {
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
      padding: 14px 20px;
    }
    .topbar-inner {
      max-width: 960px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      text-decoration: none;
      font-weight: 800;
      font-size: 15px;
      color: #1e3a8a;
    }
    .brand img {
      width: 34px;
      height: 34px;
      border-radius: 999px;
      object-fit: cover;
      border: 1px solid #e2e8f0;
    }
    .home-link {
      font-size: 13px;
      font-weight: 600;
      color: #1e3a8a;
      text-decoration: none;
      padding: 8px 14px;
      border-radius: 10px;
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      white-space: nowrap;
    }
    .wrap {
      max-width: 960px;
      margin: 28px auto 48px;
      padding: 0 20px;
    }
    .breadcrumb {
      font-size: 12px;
      color: #64748b;
      margin-bottom: 16px;
    }
    .breadcrumb a { color: #1e3a8a; text-decoration: none; font-weight: 600; }
    .card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      overflow: hidden;
    }
    .cover {
      width: 100%;
      max-height: 440px;
      object-fit: cover;
      display: block;
      background: #f1f5f9;
    }
    .content { padding: 28px 32px; }
    .kicker {
      font-size: 12px;
      font-weight: 700;
      color: #1e3a8a;
      margin: 0 0 10px;
    }
    h1 {
      margin: 0 0 16px;
      font-size: clamp(1.5rem, 3vw, 2.1rem);
      line-height: 1.2;
      color: #0f172a;
      letter-spacing: -0.02em;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 22px;
      padding: 14px 18px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      font-size: 13px;
      color: #334155;
      margin-bottom: 22px;
    }
    .meta strong { color: #0f172a; }
    .prose {
      font-size: 15px;
      color: #1e293b;
      max-width: 72ch;
    }
    .prose p { margin: 0 0 14px; }
    .inline-link { color: #1e3a8a; font-weight: 600; text-decoration: underline; }
    .actions {
      margin-top: 26px;
      padding-top: 20px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
    .btn-primary {
      display: inline-block;
      background: #1e3a8a;
      color: #ffffff;
      text-decoration: none;
      font-weight: 700;
      font-size: 14px;
      padding: 12px 22px;
      border-radius: 12px;
    }
    .btn-secondary {
      display: inline-block;
      background: #ffffff;
      color: #1e3a8a;
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      padding: 12px 20px;
      border-radius: 12px;
      border: 1px solid #cbd5e1;
    }
    .related {
      margin-top: 28px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 18px;
      padding: 20px 24px;
    }
    .related h2 {
      margin: 0 0 12px;
      font-size: 15px;
      color: #0f172a;
    }
    .related ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .related li {
      padding: 10px 0;
      border-top: 1px solid #f1f5f9;
      display: flex;
      justify-content: space-between;
      gap: 12px;
      font-size: 14px;
    }
    .related li:first-child { border-top: 0; }
    .related a { color: #1e3a8a; text-decoration: none; font-weight: 600; }
    .related a:hover { text-decoration: underline; }
    .related span { color: #64748b; font-size: 12px; white-space: nowrap; }
    .site-footer {
      max-width: 960px;
      margin: 0 auto 40px;
      padding: 0 20px;
      font-size: 12px;
      color: #64748b;
      text-align: center;
    }
    @media (max-width: 640px) {
      .content { padding: 20px; }
      .related li { flex-direction: column; gap: 4px; }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/">
        <img src="${escapeHtml(SITE_LOGO_PATH)}" alt="TKTI Yangiyer filiali" />
        <span>Iqtidorli Talabalar</span>
      </a>
      <a class="home-link" href="/">Bosh sahifa</a>
    </div>
  </header>

  <main class="wrap">
    ${opts.bodyHtml}
  </main>

  <footer class="site-footer">
    Toshkent kimyo-texnologiya instituti Yangiyer filiali · Iqtidorli talabalar ilmiy va innovatsion platformasi
  </footer>
</body>
</html>`;
}

function buildSeoPageHtml(
  feed: Record<string, any>,
  rawType: string,
  rawId: string
): { status: number; html: string } {
  const origin = getCanonicalOrigin();
  const type = String(rawType || '').trim().toLowerCase();
  const rawParam = String(rawId || '').trim().slice(0, 220);
  const extractedId = extractIdFromSlug(rawParam);
  const { events, announcements, olympiads } = getSeoCollectionsData(feed);
  const logoAbsUrl = `${origin}${SITE_LOGO_PATH}`;
  const defaultImg = `${origin}${BRANCH_FALLBACK_IMAGE_PATH}`;

  const relatedLinksHtml = (() => {
    const list: Array<{ href: string; title: string; date: string }> = [];
    for (const a of announcements.slice(0, 3)) {
      if ((type === 'announcement' || type === 'elon') && String(a.id) === extractedId) continue;
      list.push({
        href: `/elon/${buildEntitySlug(a.title, a.id)}`,
        title: stripWhitespace(a.title),
        date: stripWhitespace(a.date || ''),
      });
    }
    for (const e of events.slice(0, 3)) {
      if ((type === 'event' || type === 'tadbir') && String(e.id) === extractedId) continue;
      list.push({
        href: `/tadbir/${buildEntitySlug(e.title, e.id)}`,
        title: stripWhitespace(e.title),
        date: stripWhitespace(e.date || ''),
      });
    }
    if (list.length === 0) return '';
    return `<section class="related">
      <h2>So‘nggi e’lonlar va tadbirlar</h2>
      <ul>
        ${list
          .slice(0, 5)
          .map(
            item =>
              `<li><a href="${escapeHtml(item.href)}">${escapeHtml(item.title)}</a><span>${escapeHtml(item.date)}</span></li>`
          )
          .join('\n        ')}
      </ul>
    </section>`;
  })();

  if (type === 'announcement' || type === 'elon') {
    const ann = findItemBySlugOrId(announcements, rawParam);
    if (!ann) {
      return {
        status: 404,
        html: renderSeoLayoutHtml({
          title: "E'lon topilmadi — Iqtidorli Talabalar",
          description: "So‘ralgan e’lon topilmadi yoki o‘chirilgan.",
          canonicalUrl: `${origin}/`,
          ogType: 'website',
          imageUrl: defaultImg,
          imageAlt: 'TKTI Yangiyer filiali',
          noindex: true,
          bodyHtml: `<div class="card"><div class="content"><h1>E’lon topilmadi</h1><p class="prose">So‘ralgan e’lon mavjud emas yoki arxivga o‘tkazilgan.</p><div class="actions"><a class="btn-primary" href="/">Bosh sahifaga qaytish</a></div></div></div>${relatedLinksHtml}`,
        }),
      };
    }

    const titleText = stripWhitespace(ann.title);
    const fullTitle = `${truncateAtWord(titleText, 64)} — TKTI Yangiyer filiali`;
    const desc = truncateAtWord(String(ann.content || titleText), 158);
    const canonicalSlug = buildEntitySlug(ann.title, ann.id);
    const canonicalUrl = `${origin}/elon/${canonicalSlug}`;
    const imageUrl = safeAbsoluteUrl(ann.imageUrl, origin) || defaultImg;
    const pubMs = parseFlexibleDateMs(ann.createdAt, ann.date);
    const modMs = parseFlexibleDateMs(ann.updatedAt || ann.createdAt, ann.date) || pubMs;
    const portalUrl = `/#announcement/${encodeURIComponent(String(ann.id))}`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'NewsArticle',
          headline: truncateAtWord(titleText, 110),
          description: desc,
          image: [imageUrl],
          datePublished: pubMs ? toIsoDate(pubMs) : undefined,
          dateModified: modMs ? toIsoDate(modMs) : undefined,
          inLanguage: 'uz',
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonicalUrl },
          author: {
            '@type': 'Person',
            name: stripWhitespace(ann.createdByName || ann.createdBy || 'TKTI Yangiyer filiali ma’muriyati'),
          },
          publisher: {
            '@type': 'EducationalOrganization',
            name: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
            logo: { '@type': 'ImageObject', url: logoAbsUrl },
          },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Bosh sahifa', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: "E'lonlar", item: `${origin}/#elonlar` },
            { '@type': 'ListItem', position: 3, name: titleText, item: canonicalUrl },
          ],
        },
      ],
    };

    const bodyHtml = `<nav class="breadcrumb"><a href="/">Bosh sahifa</a> · <a href="/#elonlar">Universitet e’lonlari</a></nav>
    <article class="card">
      <img class="cover" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(titleText)}" referrerpolicy="no-referrer" />
      <div class="content">
        <p class="kicker">Rasmiy e’lon · ${escapeHtml(stripWhitespace(ann.audience || 'Barcha foydalanuvchilar'))}</p>
        <h1>${escapeHtml(titleText)}</h1>
        <div class="meta">
          <span><strong>Sana:</strong> ${escapeHtml(stripWhitespace(ann.date || '—'))}</span>
          <span><strong>Muallif:</strong> ${escapeHtml(stripWhitespace(ann.createdByName || ann.createdBy || 'Filial ma’muriyati'))}</span>
        </div>
        <div class="prose">${formatSafeLinkifiedParagraphs(String(ann.content || ''))}</div>
        <div class="actions">
          <a class="btn-primary" href="${escapeHtml(portalUrl)}">Portalda ochish</a>
          <a class="btn-secondary" href="/">Barcha yangiliklar</a>
        </div>
      </div>
    </article>
    ${relatedLinksHtml}`;

    return {
      status: 200,
      html: renderSeoLayoutHtml({
        title: fullTitle,
        description: desc,
        canonicalUrl,
        ogType: 'article',
        imageUrl,
        imageAlt: titleText,
        jsonLd,
        bodyHtml,
      }),
    };
  }

  if (type === 'event' || type === 'tadbir') {
    const ev = findItemBySlugOrId(events, rawParam);
    if (!ev) {
      return {
        status: 404,
        html: renderSeoLayoutHtml({
          title: 'Tadbir topilmadi — Iqtidorli Talabalar',
          description: 'So‘ralgan tadbir topilmadi yoki o‘chirilgan.',
          canonicalUrl: `${origin}/`,
          ogType: 'website',
          imageUrl: defaultImg,
          imageAlt: 'TKTI Yangiyer filiali',
          noindex: true,
          bodyHtml: `<div class="card"><div class="content"><h1>Tadbir topilmadi</h1><p class="prose">So‘ralgan tadbir yoki tanlov mavjud emas.</p><div class="actions"><a class="btn-primary" href="/">Bosh sahifaga qaytish</a></div></div></div>${relatedLinksHtml}`,
        }),
      };
    }

    const titleText = stripWhitespace(ev.title);
    const fullTitle = `${truncateAtWord(titleText, 64)} — TKTI Yangiyer filiali`;
    const desc = truncateAtWord(String(ev.description || titleText), 158);
    const canonicalSlug = buildEntitySlug(ev.title, ev.id);
    const canonicalUrl = `${origin}/tadbir/${canonicalSlug}`;
    const imageUrl = safeAbsoluteUrl(ev.bannerUrl, origin) || defaultImg;
    const startMs = parseFlexibleDateMs(ev.date, ev.createdAt);
    const portalUrl = `/#event/${encodeURIComponent(String(ev.id))}`;
    const docUrl = safeAbsoluteUrl(ev.documentUrl, origin);

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Event',
          name: titleText,
          description: desc,
          image: [imageUrl],
          startDate: startMs ? toIsoDate(startMs) : undefined,
          ...(ev.status !== 'Yakunlangan'
            ? { eventStatus: 'https://schema.org/EventScheduled' }
            : {}),
          eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
          location: {
            '@type': 'Place',
            name: stripWhitespace(ev.location || 'TKTI Yangiyer filiali'),
            address: {
              '@type': 'PostalAddress',
              addressLocality: 'Yangiyer',
              addressRegion: 'Sirdaryo viloyati',
              addressCountry: 'UZ',
            },
          },
          organizer: {
            '@type': 'EducationalOrganization',
            name: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
            url: `${origin}/`,
          },
          isAccessibleForFree: true,
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'UZS',
            availability: 'https://schema.org/InStock',
            url: canonicalUrl,
          },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Bosh sahifa', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: 'Tadbirlar', item: `${origin}/#tadbirlar` },
            { '@type': 'ListItem', position: 3, name: titleText, item: canonicalUrl },
          ],
        },
      ],
    };

    const bodyHtml = `<nav class="breadcrumb"><a href="/">Bosh sahifa</a> · <a href="/#tadbirlar">Tadbirlar va tanlovlar</a></nav>
    <article class="card">
      <img class="cover" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(titleText)}" referrerpolicy="no-referrer" />
      <div class="content">
        <p class="kicker">${escapeHtml(stripWhitespace(ev.eventType || 'Tadbir'))} · ${escapeHtml(stripWhitespace(ev.status || 'Rejalashtirilgan'))}</p>
        <h1>${escapeHtml(titleText)}</h1>
        <div class="meta">
          <span><strong>Sana:</strong> ${escapeHtml(stripWhitespace(ev.date || '—'))}</span>
          ${ev.time ? `<span><strong>Vaqt:</strong> ${escapeHtml(stripWhitespace(ev.time))}</span>` : ''}
          <span><strong>Manzil:</strong> ${escapeHtml(stripWhitespace(ev.location || 'TKTI Yangiyer filiali'))}</span>
          ${ev.deadline ? `<span><strong>Muddat:</strong> ${escapeHtml(stripWhitespace(ev.deadline))}</span>` : ''}
        </div>
        <div class="prose">${formatSafeLinkifiedParagraphs(String(ev.description || ''))}</div>
        <div class="actions">
          <a class="btn-primary" href="${escapeHtml(portalUrl)}">Ro‘yxatdan o‘tish / Portalda ochish</a>
          ${docUrl ? `<a class="btn-secondary" href="${escapeHtml(docUrl)}" target="_blank" rel="noopener noreferrer">Nizomni ko‘rish</a>` : ''}
        </div>
      </div>
    </article>
    ${relatedLinksHtml}`;

    return {
      status: 200,
      html: renderSeoLayoutHtml({
        title: fullTitle,
        description: desc,
        canonicalUrl,
        ogType: 'article',
        imageUrl,
        imageAlt: titleText,
        jsonLd,
        bodyHtml,
      }),
    };
  }

  if (type === 'olympiad' || type === 'olimpiada') {
    const ol = findItemBySlugOrId(olympiads, rawParam);
    if (!ol) {
      return {
        status: 404,
        html: renderSeoLayoutHtml({
          title: 'Olimpiada topilmadi — Iqtidorli Talabalar',
          description: 'So‘ralgan onlayn olimpiada topilmadi.',
          canonicalUrl: `${origin}/`,
          ogType: 'website',
          imageUrl: defaultImg,
          imageAlt: 'TKTI Yangiyer filiali',
          noindex: true,
          bodyHtml: `<div class="card"><div class="content"><h1>Olimpiada topilmadi</h1><p class="prose">So‘ralgan onlayn olimpiada mavjud emas.</p><div class="actions"><a class="btn-primary" href="/">Bosh sahifaga qaytish</a></div></div></div>${relatedLinksHtml}`,
        }),
      };
    }

    const titleText = stripWhitespace(ol.title);
    const fullTitle = `${truncateAtWord(titleText, 64)} — Onlayn olimpiada`;
    const desc = truncateAtWord(
      String(
        ol.description ||
          `${stripWhitespace(ol.subject || 'Fan')} fanidan onlayn olimpiada. ${Number(ol.questionCount || 0)} ta savol, ${Number(ol.durationMinutes || 0)} daqiqa.`
      ),
      158
    );
    const canonicalSlug = buildEntitySlug(ol.title, ol.id);
    const canonicalUrl = `${origin}/olimpiada/${canonicalSlug}`;
    const startMs = parseFlexibleDateMs(ol.startTime, ol.createdAt);
    const endMs = parseFlexibleDateMs(ol.endTime, '');
    const portalUrl = `/#olympiad/${encodeURIComponent(String(ol.id))}`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Event',
          name: titleText,
          description: desc,
          image: [defaultImg],
          startDate: startMs ? toIsoDate(startMs) : undefined,
          endDate: endMs ? toIsoDate(endMs) : undefined,
          eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
          location: {
            '@type': 'VirtualLocation',
            url: canonicalUrl,
          },
          organizer: {
            '@type': 'EducationalOrganization',
            name: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
            url: `${origin}/`,
          },
          isAccessibleForFree: true,
          offers: {
            '@type': 'Offer',
            price: '0',
            priceCurrency: 'UZS',
            availability: 'https://schema.org/InStock',
            url: canonicalUrl,
          },
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Bosh sahifa', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: 'Onlayn olimpiadalar', item: `${origin}/#olimpiadalar` },
            { '@type': 'ListItem', position: 3, name: titleText, item: canonicalUrl },
          ],
        },
      ],
    };

    const bodyHtml = `<nav class="breadcrumb"><a href="/">Bosh sahifa</a> · <a href="/#olimpiadalar">Onlayn olimpiadalar</a></nav>
    <article class="card">
      <div class="content">
        <p class="kicker">Onlayn fan olimpiadasi · ${escapeHtml(stripWhitespace(ol.subject || 'Fan'))}</p>
        <h1>${escapeHtml(titleText)}</h1>
        <div class="meta">
          <span><strong>Savollar soni:</strong> ${escapeHtml(String(ol.questionCount || 0))} ta</span>
          <span><strong>Ajratilgan vaqt:</strong> ${escapeHtml(String(ol.durationMinutes || 0))} daqiqa</span>
          <span><strong>Maksimal ball:</strong> ${escapeHtml(String(ol.totalPoints || 0))} ball</span>
        </div>
        <div class="prose">${formatSafeLinkifiedParagraphs(String(ol.description || ''))}</div>
        <div class="actions">
          <a class="btn-primary" href="${escapeHtml(portalUrl)}">Testda qatnashish / Portalda ochish</a>
          <a class="btn-secondary" href="/">Bosh sahifa</a>
        </div>
      </div>
    </article>
    ${relatedLinksHtml}`;

    return {
      status: 200,
      html: renderSeoLayoutHtml({
        title: fullTitle,
        description: desc,
        canonicalUrl,
        ogType: 'article',
        imageUrl: defaultImg,
        imageAlt: titleText,
        jsonLd,
        bodyHtml,
      }),
    };
  }

  return {
    status: 404,
    html: renderSeoLayoutHtml({
      title: 'Sahifa topilmadi — Iqtidorli Talabalar',
      description: 'So‘ralgan sahifa topilmadi.',
      canonicalUrl: `${origin}/`,
      ogType: 'website',
      imageUrl: defaultImg,
      imageAlt: 'TKTI Yangiyer filiali',
      noindex: true,
      bodyHtml: `<div class="card"><div class="content"><h1>Sahifa topilmadi</h1><p class="prose">Bosh sahifadan so‘nggi e’lonlar va tadbirlarni ko‘rishingiz mumkin.</p><div class="actions"><a class="btn-primary" href="/">Bosh sahifaga qaytish</a></div></div></div>${relatedLinksHtml}`,
    }),
  };
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  if (req.method === 'POST') {
    let body: any = req?.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }

    const claims = verifyBearerToken(req?.headers?.authorization);
    const isAdmin = claims?.role === 'admin' || claims?.role === 'superAdmin';
    const col = String(body?.collection || '').trim();

    if (col === 'siteFooter') {
      if (!claims) return sendJson(res, 401, { ok: false, error: 'Avtorizatsiya talab qilinadi' });
      if (!isAdmin) return sendJson(res, 403, { ok: false, error: 'Ruxsat yo‘q' });
      lastSiteFooterFetchedAtMs = 0;
      if (body?.siteFooter && typeof body.siteFooter === 'object') {
        siteFooterCache = body.siteFooter;
        siteFooterInitialized = true;
        lastSiteFooterFetchedAtMs = Date.now();
      }
      return sendJson(res, 200, { ok: true, invalidated: 'siteFooter' });
    }

    if (col === 'featuredStudents') {
      if (!claims) return sendJson(res, 401, { ok: false, error: 'Avtorizatsiya talab qilinadi' });
      if (!isAdmin) return sendJson(res, 403, { ok: false, error: 'Ruxsat yo‘q' });
      if (Array.isArray(body?.assignments)) {
        featuredStudentsCache = body.assignments;
        featuredInitialized = true;
        dirtyFeatured = false;
      } else {
        dirtyFeatured = true;
      }
      return sendJson(res, 200, { ok: true, invalidated: 'featuredStudents' });
    }

    if (col === 'olympiadAttempts' && body?.olympiadId && body?.attempt?.id) {
      if (!claims) return sendJson(res, 401, { ok: false, error: 'Avtorizatsiya talab qilinadi' });
      const targetStuId = String(body.attempt.studentId || '').trim();
      const targetUserId = String(body.attempt.userId || '').trim();
      const ownsAttempt =
        isAdmin ||
        (claims.stuId && targetStuId === claims.stuId) ||
        targetUserId === claims.uid ||
        targetStuId === claims.uid;
      if (!ownsAttempt) return sendJson(res, 403, { ok: false, error: 'Ruxsat yo‘q' });

      const oid = String(body.olympiadId);
      const cachedEntry = leaderboardCache.get(oid);
      if (cachedEntry) {
        const idx = cachedEntry.items.findIndex(item => item.id === body.attempt.id);
        const { answers: _a, reviewItems: _r, ...summary } = body.attempt;
        if (idx >= 0) {
          cachedEntry.items[idx] = summary;
        } else {
          cachedEntry.items.push(summary);
        }
      }
      return sendJson(res, 200, { ok: true, upsertedLeaderboard: oid });
    }

    const isKnownPublicCol =
      (PUBLIC_COLLECTIONS as readonly string[]).includes(col) ||
      (PUBLIC_CATALOG_COLLECTIONS as readonly string[]).includes(col);

    if (isKnownPublicCol) {
      const typedCol = col as AnyPublicCollection;
      if (!claims) {
        // Allow unauthenticated rate-limited invalidation ONLY for public poll votes (never accept client doc payloads).
        if (typedCol === 'polls' && !body?.doc) {
          const now = Date.now();
          if (now - lastPollsBustAtMs >= MIN_BUST_GAP_MS) {
            lastPollsBustAtMs = now;
            dirtyCollections.add('polls');
          }
          return sendJson(res, 200, { ok: true, invalidated: 'polls' });
        }
        return sendJson(res, 401, { ok: false, error: 'Avtorizatsiya talab qilinadi' });
      }

      // Only admins may upsert directly into the server cache; non-admin updates trigger an authoritative DB refresh.
      if (isAdmin && body?.doc && body.doc.id) {
        ensureSnapshotSeeded();
        let map = collectionStores.get(typedCol);
        if (!map) {
          map = new Map();
          collectionStores.set(typedCol, map);
        }
        map.set(String(body.doc.id), sanitizePublicDoc(typedCol, body.doc));
        initializedCollections.add(typedCol);
        return sendJson(res, 200, { ok: true, upserted: typedCol });
      }
      dirtyCollections.add(typedCol);
      return sendJson(res, 200, { ok: true, invalidated: typedCol });
    }

    if (!claims) return sendJson(res, 401, { ok: false, error: 'Avtorizatsiya talab qilinadi' });
    if (!isAdmin) return sendJson(res, 403, { ok: false, error: 'Ruxsat yo‘q' });

    const now = Date.now();
    if (now - lastBustAtMs >= MIN_BUST_GAP_MS) {
      lastBustAtMs = now;
      lastFeedFetchedAtMs = 0;
      lastCatalogFetchedAtMs = 0;
      lastSiteFooterFetchedAtMs = 0;
    }
    return sendJson(res, 200, { ok: true, invalidated: true });
  }

  if (req.method !== 'GET') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const urlStr = String(req?.url || '');
  let parsedReqUrl: URL | null = null;
  try {
    parsedReqUrl = new URL(urlStr, 'http://localhost');
  } catch {
    parsedReqUrl = null;
  }

  const refreshParam =
    req?.query?.refresh === '1' ||
    parsedReqUrl?.searchParams.get('refresh') === '1';
  const scopeParam = String(
    req?.query?.scope || parsedReqUrl?.searchParams.get('scope') || ''
  ).trim().toLowerCase();
  const scopeFooter = scopeParam === 'footer';
  const scopeLeaderboard = scopeParam === 'leaderboard';
  const olympiadIdParam = String(
    req?.query?.olympiadId || parsedReqUrl?.searchParams.get('olympiadId') || ''
  );

  // Dynamic SEO XML / RSS / SSR pages (reuses cached public feed, 0 extra Vercel functions)
  if (
    scopeParam === 'sitemap' ||
    scopeParam === 'news-sitemap' ||
    scopeParam === 'rss' ||
    scopeParam === 'seo-page'
  ) {
    try {
      const feed = await refreshPublicFeed(false);
      if (scopeParam === 'sitemap') {
        const xml = buildSitemapXml(feed);
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return typeof res.status === 'function' ? res.status(200).send(xml) : res.end(xml);
      }
      if (scopeParam === 'news-sitemap') {
        const xml = buildNewsSitemapXml(feed);
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return typeof res.status === 'function' ? res.status(200).send(xml) : res.end(xml);
      }
      if (scopeParam === 'rss') {
        const xml = buildRssXml(feed);
        res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600');
        return typeof res.status === 'function' ? res.status(200).send(xml) : res.end(xml);
      }

      const seoType = String(
        req?.query?.type || parsedReqUrl?.searchParams.get('type') || ''
      );
      const seoId = String(
        req?.query?.id || parsedReqUrl?.searchParams.get('id') || ''
      );
      const page = buildSeoPageHtml(feed, seoType, seoId);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Cache-Control',
        page.status === 200
          ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600'
          : 'no-store'
      );
      return typeof res.status === 'function'
        ? res.status(page.status).send(page.html)
        : ((res.statusCode = page.status), res.end(page.html));
    } catch {
      const fallbackMsg = 'Vaqtinchalik xatolik';
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return typeof res.status === 'function' ? res.status(503).send(fallbackMsg) : ((res.statusCode = 503), res.end(fallbackMsg));
    }
  }

  const now = Date.now();
  const allowManualRefresh = refreshParam && now - lastRefreshRequestedAtMs >= MIN_BUST_GAP_MS;
  if (allowManualRefresh) {
    lastRefreshRequestedAtMs = now;
  }

  if (scopeLeaderboard) {
    if (allowManualRefresh) {
      res.setHeader('Cache-Control', 'no-store');
    } else if (isNeonConfigured()) {
      res.setHeader('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=20');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=120');
    }
    try {
      const data = await refreshOlympiadLeaderboard(olympiadIdParam, allowManualRefresh);
      return sendJson(res, 200, data);
    } catch {
      return sendJson(res, 200, { ok: false, olympiadId: olympiadIdParam, attempts: [] });
    }
  }

  if (allowManualRefresh) {
    res.setHeader('Cache-Control', 'no-store');
  } else if (isNeonConfigured()) {
    res.setHeader('Cache-Control', 'public, max-age=5, s-maxage=10, stale-while-revalidate=20');
  } else if (scopeFooter) {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=1800');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=120, s-maxage=900, stale-while-revalidate=3600');
  }

  try {
    const data = scopeFooter
      ? await refreshFooterOnly(allowManualRefresh)
      : await refreshPublicFeed(allowManualRefresh);
    return sendJson(res, 200, data);
  } catch (err: any) {
    return sendJson(res, 200, buildSnapshotResponse({ fallback: true, error: err?.message || 'feed_error' }));
  }
}
