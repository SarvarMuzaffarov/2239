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

function setCorsHeaders(res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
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

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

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

    const col = String(body?.collection || '').trim();
    if (col === 'siteFooter') {
      lastSiteFooterFetchedAtMs = 0;
      if (body?.siteFooter && typeof body.siteFooter === 'object') {
        siteFooterCache = body.siteFooter;
        siteFooterInitialized = true;
        lastSiteFooterFetchedAtMs = Date.now();
      }
      return sendJson(res, 200, { ok: true, invalidated: 'siteFooter' });
    }

    if (col === 'featuredStudents') {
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
      if (body?.doc && body.doc.id) {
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
  const refreshParam = req?.query?.refresh === '1' || urlStr.includes('refresh=1');
  const scopeParam = String(req?.query?.scope || '');
  const scopeFooter = scopeParam === 'footer' || urlStr.includes('scope=footer');
  const scopeLeaderboard = scopeParam === 'leaderboard' || urlStr.includes('scope=leaderboard');
  let olympiadIdParam = String(req?.query?.olympiadId || '');
  if (!olympiadIdParam && urlStr.includes('olympiadId=')) {
    try {
      const parsedUrl = new URL(urlStr, 'http://localhost');
      olympiadIdParam = parsedUrl.searchParams.get('olympiadId') || '';
    } catch {
      // ignore URL parse error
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
