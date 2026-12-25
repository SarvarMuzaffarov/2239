import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  deleteField,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getCountFromServer,
  onSnapshot,
  serverTimestamp,
  runTransaction,
  db,
  getNeonAuthToken,
  type Unsubscribe,
  type QueryDocumentSnapshot,
  type DocumentData,
} from '../lib/neonClient';
import type {
  StudentProfile,
  SupervisorProfile,
  AdminProfile,
  ProjectOrStartup,
  Achievement,
  CertificateItem,
  LanguageCertificate,
  EventItem,
  EventRegistration,
  Announcement,
  AuditLog,
  UserAccount,
  UserRole,
  TopStudentAssignment,
  ClubItem,
  ClubEnrollment,
  OlympiadTest,
  OlympiadAttempt,
  ScholarshipProgram,
  ScholarshipApplication,
  PollItem,
  SiteFooterSettings,
} from '../types';
import { INITIAL_CLUBS_DATA } from '../data/initialClubsData';
import {
  generateSalt,
  hashPassword,
  normalizePhone,
  isValidUzbekPhone,
  formatUzbekPhone,
  validatePasswordStrength,
} from '../lib/crypto';
import { isValidDirection, canonicalizeDirection, getDirectionFilterVariants } from '../constants/directions';
import { matchesStudentSearch } from '../lib/searchUtils';
import { offlineStore } from '../lib/offlineStore';
import { generateNextCertificateNumber } from '../lib/certificateNumberHelper';
import { enqueueSyncOp, dequeueSyncOp } from '../lib/syncOutbox';

export interface SubscriptionScope {
  role?: UserRole;
  userId?: string;
  studentId?: string;
  supervisorId?: string;
}

const DELTA_SYNC_PREFIX = 'iqtidor_delta_v3_';
const COOLDOWN_SYNC_PREFIX = 'iqtidor_cool_v3_';
const DELTA_OVERLAP_MS = 5 * 60 * 1000; // 5 minute safety overlap
const MAX_DELTA_AGE_MS = 24 * 60 * 60 * 1000; // Periodic full resync every 24h
const DEFAULT_SYNC_COOLDOWN_MS = 15 * 1000; // 15s cooldown on Neon
const CATALOG_SYNC_COOLDOWN_MS = 30 * 1000; // 30s cooldown for low-churn catalogs on Neon
const PUBLIC_FEED_CLIENT_TTL_MS = 15 * 1000; // 15s client-side dedupe for /api/public-feed
const LEADERBOARD_COOLDOWN_MS = 15 * 1000; // 15s cooldown per olympiad leaderboard

const inFlightCollectionSyncs = new Map<string, Promise<void>>();
const lastLeaderboardFetchById = new Map<string, number>();
let inFlightPublicFeedPromise: Promise<any> | null = null;
let lastPublicFeedFetchMs = 0;
let publicFeedBustTimer: ReturnType<typeof setTimeout> | null = null;

const PUBLIC_FEED_COLLECTIONS = new Set([
  'events',
  'announcements',
  'clubs',
  'olympiadTests',
  'polls',
  'scholarships',
  'featuredStudents',
  'siteFooter',
  'students',
  'supervisors',
  'projects',
  'achievements',
  'certificates',
  'languageCertificates',
]);

let lastQuotaLimitedState = false;
const quotaStatusListeners = new Set<(limited: boolean) => void>();

function notifyQuotaState(limited: boolean): void {
  if (lastQuotaLimitedState === limited) return;
  lastQuotaLimitedState = limited;
  for (const cb of quotaStatusListeners) {
    try {
      cb(limited);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeSyncQuotaStatus(cb: (limited: boolean) => void): () => void {
  quotaStatusListeners.add(cb);
  try {
    cb(lastQuotaLimitedState);
  } catch {
    // ignore
  }
  return () => {
    quotaStatusListeners.delete(cb);
  };
}

export function clearAllSyncCooldowns(): void {
  if (typeof window === 'undefined') return;
  try {
    lastPublicFeedFetchMs = 0;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(COOLDOWN_SYNC_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function getDeltaLastSync(collectionName: string, scopeKey: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${DELTA_SYNC_PREFIX}${collectionName}_${scopeKey}`);
    if (!raw) {
      return null;
    }
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms) || Date.now() - ms > MAX_DELTA_AGE_MS) {
      return null;
    }
    return new Date(Math.max(0, ms - DELTA_OVERLAP_MS)).toISOString();
  } catch {
    return null;
  }
}

function markDeltaSynced(collectionName: string, scopeKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${DELTA_SYNC_PREFIX}${collectionName}_${scopeKey}`, new Date().toISOString());
  } catch {
    // Ignore storage quota errors
  }
}

function isWithinCooldown(collectionName: string, scopeKey: string, cooldownMs: number): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = localStorage.getItem(`${COOLDOWN_SYNC_PREFIX}${collectionName}_${scopeKey}`);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 && Date.now() - ts < cooldownMs;
  } catch {
    return false;
  }
}

function markCooldownSynced(collectionName: string, scopeKey: string, markDelta = true): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${COOLDOWN_SYNC_PREFIX}${collectionName}_${scopeKey}`, String(Date.now()));
    if (markDelta) {
      markDeltaSynced(collectionName, scopeKey);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearCollectionCooldown(collectionName: string): void {
  if (typeof window === 'undefined') return;
  try {
    const prefix = `${COOLDOWN_SYNC_PREFIX}${collectionName}_`;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

export function notifyCollectionMutated(collectionName: string, extraBody?: Record<string, any>): void {
  clearCollectionCooldown(collectionName);
  if (typeof window !== 'undefined' && PUBLIC_FEED_COLLECTIONS.has(collectionName)) {
    if (collectionName !== 'siteFooter') {
      lastPublicFeedFetchMs = 0;
    }
    if (publicFeedBustTimer) clearTimeout(publicFeedBustTimer);
    publicFeedBustTimer = setTimeout(() => {
      publicFeedBustTimer = null;
      const token = getNeonAuthToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch('/api/public-feed', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'bust', collection: collectionName, ...(extraBody || {}) }),
      }).catch(() => {});
    }, 300);
  }
}

function buildUnfilteredDeltaQuery(collectionName: string, scopeKey: string) {
  const colRef = collection(db, collectionName);
  // Fixed: always respect lastSyncOverlap even if collection currently has 0 docs
  const lastSyncOverlap = getDeltaLastSync(collectionName, scopeKey);
  if (lastSyncOverlap) {
    return query(colRef, where('updatedAt', '>=', lastSyncOverlap));
  }
  return colRef;
}

/**
 * Cooldown-gated one-time getDocs delta sync backed by 0ms offlineStore subscriptions.
 * Eliminates persistent collection-level onSnapshot listeners while preserving instant UI updates.
 */
function subscribeDeltaCooldown<T>(opts: {
  collectionName: Parameters<typeof offlineStore.subscribe>[0];
  scopeKey: string;
  cooldownMs: number;
  sortAndFilter: (list: any[]) => T[];
  onUpdate: (items: T[]) => void;
  buildQuery?: () => any;
  markDelta?: boolean;
  onEmptyAfterSync?: () => void;
}): Unsubscribe {
  let cancelled = false;
  const unsubLocal = offlineStore.subscribe(opts.collectionName, list => {
    if (!cancelled) {
      opts.onUpdate(opts.sortAndFilter(list));
    }
  });

  if (isWithinCooldown(opts.collectionName, opts.scopeKey, opts.cooldownMs)) {
    return () => {
      cancelled = true;
      unsubLocal();
    };
  }

  const syncKey = `${opts.collectionName}:${opts.scopeKey}`;
  if (!inFlightCollectionSyncs.has(syncKey)) {
    const syncPromise = (async () => {
      try {
        // Wait briefly if /api/public-feed is currently hydrating so we don't duplicate reads on boot/login
        if (PUBLIC_FEED_COLLECTIONS.has(opts.collectionName) && inFlightPublicFeedPromise) {
          await inFlightPublicFeedPromise.catch(() => {});
          if (cancelled || isWithinCooldown(opts.collectionName, opts.scopeKey, opts.cooldownMs)) {
            return;
          }
        }
        const isFullUnfilteredSync = !opts.buildQuery && !getDeltaLastSync(opts.collectionName, opts.scopeKey);
        const fsQuery = opts.buildQuery
          ? opts.buildQuery()
          : buildUnfilteredDeltaQuery(opts.collectionName, opts.scopeKey);
        const snapshot: any = await withFirestoreTimeout(getDocs(fsQuery), 10000);
        if (!snapshot.empty) {
          const list: any[] = [];
          snapshot.forEach((docSnap: any) => {
            list.push({ id: docSnap.id, ...docSnap.data() });
          });
          offlineStore.syncFromFirestore(opts.collectionName, list, isFullUnfilteredSync);
        } else if (opts.onEmptyAfterSync) {
          opts.onEmptyAfterSync();
        }
        if (!snapshot.metadata?.fromCache) {
          markCooldownSynced(opts.collectionName, opts.scopeKey, opts.markDelta !== false);
          notifyQuotaState(false);
        }
      } catch (err) {
        handleSubscriptionError(opts.collectionName, err);
      } finally {
        inFlightCollectionSyncs.delete(syncKey);
      }
    })();
    inFlightCollectionSyncs.set(syncKey, syncPromise);
  }

  return () => {
    cancelled = true;
    unsubLocal();
  };
}

export interface PublicFeedSyncResult {
  ok: boolean;
  quotaLimited?: boolean;
  fallback?: boolean;
  featuredStudents?: TopStudentAssignment[];
  siteFooter?: SiteFooterSettings | null;
  siteFooterInitialized?: boolean;
}

/**
 * Fetches all public collections (events, announcements, clubs, olympiadTests, polls, scholarships, featuredStudents)
 * from cached /api/public-feed (0 Firestore reads per visitor) and hydrates offlineStore + cooldown markers.
 */
export async function syncPublicFeedFromServer(forceRefresh = false): Promise<PublicFeedSyncResult> {
  const now = Date.now();
  if (!forceRefresh && lastPublicFeedFetchMs > 0 && now - lastPublicFeedFetchMs < PUBLIC_FEED_CLIENT_TTL_MS) {
    return { ok: true, siteFooterInitialized: isWithinCooldown('siteFooter', 'all', CATALOG_SYNC_COOLDOWN_MS) };
  }
  if (inFlightPublicFeedPromise) {
    return inFlightPublicFeedPromise;
  }

  inFlightPublicFeedPromise = (async () => {
    try {
      const url = forceRefresh ? '/api/public-feed?refresh=1' : '/api/public-feed';
      const resp = await fetch(url, { method: 'GET' });
      if (!resp.ok) {
        return { ok: false, fallback: true };
      }
      const data: any = await resp.json();
      if (!data?.ok) {
        return { ok: false, fallback: true };
      }

      const primaryCols: Array<Parameters<typeof offlineStore.syncFromFirestore>[0]> = [
        'events',
        'announcements',
        'clubs',
        'olympiadTests',
        'polls',
        'scholarships',
      ];

      const catalogCols: Array<Parameters<typeof offlineStore.syncFromFirestore>[0]> = [
        'students',
        'supervisors',
        'projects',
        'achievements',
        'certificates',
        'languageCertificates',
      ];

      const initializedSet = new Set<string>(
        Array.isArray(data.initializedCollections) ? data.initializedCollections : []
      );
      const replaceAuthoritative = !data.fallback;

      for (const col of primaryCols) {
        const items = Array.isArray(data[col]) ? data[col] : [];
        if (items.length > 0 || (replaceAuthoritative && initializedSet.has(col))) {
          offlineStore.syncFromFirestore(col, items, replaceAuthoritative);
        }
        if (items.length > 0 || initializedSet.has(col)) {
          markCooldownSynced(col, 'all', true);
        }
      }

      for (const col of catalogCols) {
        const items = Array.isArray(data[col]) ? data[col] : [];
        if (initializedSet.has(col) && (items.length > 0 || replaceAuthoritative)) {
          offlineStore.syncFromFirestore(col, items, replaceAuthoritative);
          // Mark cooldowns for unstripped/student-safe public catalog slices so login doesn't re-query unnecessarily
          if (col === 'supervisors') {
            markCooldownSynced('supervisors', 'all', true);
            markCooldownSynced('supervisors', 'student', true);
            markCooldownSynced('supervisors', 'supervisor', true);
          } else if (col === 'projects' || col === 'achievements' || col === 'certificates') {
            markCooldownSynced(col, 'all', true);
          }
        }
      }

      if (Array.isArray(data.featuredStudents) && (data.featuredStudents.length > 0 || data.featuredInitialized)) {
        offlineStore.applyFeaturedStudents(data.featuredStudents);
        markCooldownSynced('featuredStudents', 'all', false);
      }

      let syncedFooter: SiteFooterSettings | undefined;
      if (data.siteFooterInitialized) {
        if (data.siteFooter && typeof data.siteFooter === 'object') {
          syncedFooter = saveCachedSiteFooterSettings(data.siteFooter as Partial<SiteFooterSettings>);
        }
        markCooldownSynced('siteFooter', 'all', false);
      }

      if (data.quotaLimited && data.fallback) {
        notifyQuotaState(true);
      } else if (!data.quotaLimited && initializedSet.size > 0) {
        notifyQuotaState(false);
      }

      if (!data.fallback) {
        lastPublicFeedFetchMs = Date.now();
      }

      return {
        ok: true,
        quotaLimited: Boolean(data.quotaLimited),
        fallback: Boolean(data.fallback),
        featuredStudents: Array.isArray(data.featuredStudents) ? data.featuredStudents : undefined,
        siteFooter: syncedFooter,
        siteFooterInitialized: Boolean(data.siteFooterInitialized),
      };
    } catch {
      return { ok: false, fallback: true };
    } finally {
      inFlightPublicFeedPromise = null;
    }
  })();

  return inFlightPublicFeedPromise;
}

async function persistSetWithOutbox(
  collectionName: string,
  docId: string,
  payload: Record<string, any>,
  merge: boolean = true,
  timeoutMs: number = 6000
): Promise<void> {
  const localDoc = PUBLIC_FEED_COLLECTIONS.has(collectionName)
    ? offlineStore.getById(collectionName as any, docId)
    : undefined;
  notifyCollectionMutated(
    collectionName,
    localDoc && (localDoc as any).id ? { doc: localDoc } : undefined
  );
  const ref = doc(db, collectionName, docId);
  try {
    await withFirestoreTimeout(
      setDoc(ref, payload, { merge }),
      timeoutMs,
      `Ma’lumotni (${collectionName}) saqlashda vaqt tugadi.`
    );
    dequeueSyncOp(collectionName, docId).catch(() => {});
  } catch (err) {
    enqueueSyncOp({
      collectionName,
      docId,
      op: 'set',
      data: payload,
      merge,
    }).catch(() => {});
    if (!isQuotaOrOfflineError(err) && !(err instanceof Error && err.message.includes('vaqt tugadi'))) {
      console.warn(`Firestore write fallback queued in outbox (${collectionName}/${docId}):`, err);
    }
  }
}

// Helper for timeout protection on async calls
async function withFirestoreTimeout<T>(
  promise: Promise<T>,
  ms: number = 10000,
  errMsg: string = 'Ma’lumotlarni Firestore’ga saqlashda vaqt tugadi. Qayta urinib ko‘ring.'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errMsg)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Safely removes undefined fields from an object to ensure updateDoc / setDoc never throws
 * "Unsupported field value: undefined"
 */
export function removeUndefinedFields<T extends Record<string, any>>(obj: T): Partial<T> {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    return obj;
  }
  const cleaned: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && typeof (value as any).toMillis !== 'function') {
        cleaned[key] = removeUndefinedFields(value);
      } else {
        cleaned[key] = value;
      }
    }
  }
  return cleaned;
}

// Helper for audit logging
export async function logAuditAction(
  actor: { id: string; fullName: string; role: UserRole },
  action: string,
  entityType: string,
  entityId: string,
  details: string
) {
  try {
    const logRef = doc(collection(db, 'auditLogs'));
    const log: AuditLog = {
      id: logRef.id,
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action,
      entityType,
      entityId,
      details,
      timestamp: new Date().toISOString(),
    };
    offlineStore.saveItem('auditLogs', log);
    await setDoc(logRef, log).catch(() => {});
  } catch (err) {
    console.error('Audit log creation failed:', err);
  }
}

export function isQuotaOrOfflineError(error: unknown): boolean {
  if (!error) return false;
  const code = (error as any)?.code;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'unavailable' ||
    code === 'resource-exhausted' ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('resource-exhausted') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('Free daily read units') ||
    msg.includes('quota') ||
    msg.includes('Quota')
  );
}

function handleSubscriptionError(context: string, error: unknown) {
  if (isQuotaOrOfflineError(error)) {
    notifyQuotaState(true);
    console.warn(`[Firestore Real-time] ${context} kvota limiti yoki oflayn rejimda. Ma'lumotlar lokal xotiradan (offlineStore) ko‘rsatilmoqda.`);
  } else {
    console.warn(`[Firestore Real-time] ${context}:`, error);
  }
}

// ----------------- STUDENTS -----------------
export function subscribeStudents(
  onUpdate: (students: StudentProfile[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(s => !s.isDeleted);
    active.sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
    return active;
  };

  if (scope?.role === 'student' && !scope.userId) {
    return offlineStore.subscribe('students', list => onUpdate(sortAndFilter(list)));
  }
  if (scope?.role === 'supervisor' && !scope.supervisorId) {
    return offlineStore.subscribe('students', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope?.role === 'student'
      ? `u_${scope.userId}`
      : scope?.role === 'supervisor'
      ? `sup_${scope.supervisorId}`
      : 'all';

  return subscribeDeltaCooldown<StudentProfile>({
    collectionName: 'students',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scopeKey === 'all',
    buildQuery: () => {
      if (scope?.role === 'student' && scope.userId) {
        return query(collection(db, 'students'), where('userId', '==', scope.userId));
      }
      if (scope?.role === 'supervisor' && scope.supervisorId) {
        return query(collection(db, 'students'), where('supervisorId', '==', scope.supervisorId));
      }
      return buildUnfilteredDeltaQuery('students', 'all');
    },
  });
}

export async function updateStudentProfile(
  studentId: string,
  updates: Partial<StudentProfile>,
  actor?: { id: string; fullName: string; role: UserRole }
) {
  const safeUpdates = { ...updates };
  if (safeUpdates.facultyOrField !== undefined) {
    if (!isValidDirection(safeUpdates.facultyOrField)) {
      throw new Error("Noto'g'ri ta'lim yo'nalishi. Faqat rasmiy 18 ta yo'nalishdan birini tanlang.");
    }
    safeUpdates.facultyOrField = canonicalizeDirection(safeUpdates.facultyOrField);
  }

  const cleanedUpdates = removeUndefinedFields({
    ...safeUpdates,
    updatedAt: new Date().toISOString(),
  });

  offlineStore.saveItem('students', { id: studentId, ...cleanedUpdates });

  await persistSetWithOutbox('students', studentId, cleanedUpdates, true, 8000);

  if (actor) {
    await logAuditAction(
      actor,
      "Talaba profilini yangilash",
      'students',
      studentId,
      `Talaba profili tahrirlandi: ${updates.fullName || studentId}`
    );
  }
}

export async function assignStudentSupervisor(
  studentId: string,
  supervisorId: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  const nowIso = new Date().toISOString();
  const payload = {
    supervisorId,
    customSupervisorName: '',
    updatedAt: nowIso,
  };
  offlineStore.saveItem('students', {
    id: studentId,
    ...payload,
  });

  await persistSetWithOutbox('students', studentId, payload, true, 8000);

  await logAuditAction(
    actor,
    "Ilmiy rahbar biriktirish",
    'students',
    studentId,
    `Talabaga yangi ilmiy rahbar biriktirildi (Supervisor ID: ${supervisorId})`
  );
}

export async function deleteStudent(
  studentId: string,
  userId: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await softDeleteDocument('students', studentId, 'Talaba', actor);
  if (userId) {
    await softDeleteDocument('users', userId, 'Talaba hisobi', actor);
  }
}

// ----------------- SUPERVISORS -----------------
export function subscribeSupervisors(
  onUpdate: (supervisors: SupervisorProfile[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const scopeKey = scope?.role || 'all';
  return subscribeDeltaCooldown<SupervisorProfile>({
    collectionName: 'supervisors',
    scopeKey,
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(s => !s.isDeleted);
      active.sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export async function createSupervisorDoc(
  data: Omit<SupervisorProfile, 'id' | 'createdAt'>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<string> {
  const ref = doc(collection(db, 'supervisors'));
  const nowIso = new Date().toISOString();
  const supervisor: SupervisorProfile = removeUndefinedFields({
    ...data,
    id: ref.id,
    isActive: data.isActive ?? true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as SupervisorProfile;

  offlineStore.saveItem('supervisors', supervisor);
  await persistSetWithOutbox('supervisors', ref.id, supervisor, false, 6000);

  await logAuditAction(
    actor,
    "Ilmiy rahbar qo'shish",
    'supervisors',
    ref.id,
    `Yangi ilmiy rahbar qo'shildi: ${data.fullName}`
  );
  return ref.id;
}

export async function updateSupervisorDoc(
  id: string,
  updates: Partial<SupervisorProfile>,
  actor: { id: string; fullName: string; role: UserRole }
) {
  const cleanedUpdates = removeUndefinedFields({
    ...updates,
    updatedAt: new Date().toISOString(),
  });

  offlineStore.saveItem('supervisors', { id, ...cleanedUpdates });
  await persistSetWithOutbox('supervisors', id, cleanedUpdates, true, 6000);

  await logAuditAction(
    actor,
    "Ilmiy rahbarni tahrirlash",
    'supervisors',
    id,
    `Ilmiy rahbar ma'lumotlari yangilandi: ${updates.fullName || id}`
  );
}

export async function deleteSupervisorDoc(
  id: string,
  actor: { id: string; fullName: string; role: UserRole },
  userId?: string
) {
  offlineStore.deleteItem('supervisors', id);
  await softDeleteDocument('supervisors', id, 'Ilmiy rahbar', actor);
  if (userId) {
    offlineStore.deleteItem('users', userId);
    await softDeleteDocument('users', userId, 'Ilmiy rahbar hisobi', actor);
  }
}

// ----------------- PROJECTS & STARTUPS -----------------
export function subscribeProjectsAndStartups(
  onUpdate: (items: ProjectOrStartup[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(p => !p.isDeleted);
    active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('projects', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope?.role === 'student'
      ? `stu_${scope.studentId}`
      : scope?.role === 'supervisor'
      ? 'sup'
      : 'all';

  return subscribeDeltaCooldown<ProjectOrStartup>({
    collectionName: 'projects',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scope?.role !== 'student',
    buildQuery: () => {
      if (scope?.role === 'student' && scope.studentId) {
        return query(collection(db, 'projects'), where('studentId', '==', scope.studentId));
      }
      return buildUnfilteredDeltaQuery('projects', scopeKey);
    },
  });
}

export async function createProjectOrStartup(
  data: Omit<ProjectOrStartup, 'id' | 'createdAt' | 'status'>
): Promise<string> {
  const ref = doc(collection(db, 'projects'));
  const nowIso = new Date().toISOString();
  const item: ProjectOrStartup = {
    ...data,
    id: ref.id,
    status: 'Kutilmoqda',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('projects', item);
  await persistSetWithOutbox('projects', ref.id, removeUndefinedFields(item), false, 5000);

  return ref.id;
}

export async function updateProjectStatus(
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  notesOrActor?: string | { id?: string; fullName?: string; role?: UserRole },
  actorOrActorName?: { id?: string; fullName?: string; role?: UserRole } | string,
  maybeActorName?: string
) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error("Loyiha identifikatori (ID) ko'rsatilmagan.");
  }

  let notes = '';
  let adminUid = '';
  let adminName = '';
  let adminRole: UserRole = 'admin';

  if (notesOrActor && typeof notesOrActor === 'object') {
    adminUid = notesOrActor.id || '';
    adminName = notesOrActor.fullName || '';
    adminRole = notesOrActor.role || 'admin';
    if (typeof actorOrActorName === 'string') notes = actorOrActorName;
  } else if (actorOrActorName && typeof actorOrActorName === 'object') {
    notes = typeof notesOrActor === 'string' ? notesOrActor : '';
    adminUid = actorOrActorName.id || '';
    adminName = actorOrActorName.fullName || '';
    adminRole = actorOrActorName.role || 'admin';
  } else if (typeof notesOrActor === 'string' && typeof actorOrActorName === 'string' && typeof maybeActorName === 'string') {
    notes = notesOrActor;
    adminUid = actorOrActorName;
    adminName = maybeActorName;
  } else if (typeof notesOrActor === 'string' && typeof actorOrActorName === 'string') {
    adminUid = notesOrActor;
    adminName = actorOrActorName;
  }

  if (!adminUid || !adminUid.trim()) {
    throw new Error(
      "Admin identifikatori (UID) aniqlanmadi. Noto‘g‘ri ma’lumot yozilmasligi uchun tasdiqlash to‘xtatildi. Iltimos, tizimga qayta kiring."
    );
  }

  const cleanAdminUid = adminUid.trim();
  const cleanAdminName = (adminName || 'Admin').trim();
  const cleanNotes = (notes || '').trim();
  const timestampIso = new Date().toISOString();

  const updatePayload = removeUndefinedFields({
    status,
    reviewNotes: cleanNotes,
    reviewedAt: timestampIso,
    reviewedBy: cleanAdminUid,
    reviewedByName: cleanAdminName,
    updatedAt: timestampIso,
  });

  const existing = offlineStore.getById('projects', id) || {};
  offlineStore.saveItem('projects', { ...existing, id, ...updatePayload });

  await persistSetWithOutbox('projects', id, updatePayload, true, 10000);

  await logAuditAction(
    { id: cleanAdminUid, fullName: cleanAdminName, role: adminRole },
    status === 'Tasdiqlangan' ? "Loyihani tasdiqlash" : "Loyihani rad etish",
    'projects',
    id,
    `Status o'zgartirildi: ${status}. Tasdiqlovchi UID: ${cleanAdminUid} (${cleanAdminName}). Izoh: ${cleanNotes || 'Izohsiz'}`
  );
}

export async function updateProjectOrStartup(
  id: string,
  updates: Partial<ProjectOrStartup>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (!id || !id.trim()) {
    throw new Error("Loyiha ID ko'rsatilmadi.");
  }
  const ref = doc(db, 'projects', id);
  const now = new Date().toISOString();
  const cleanedUpdates = removeUndefinedFields({
    ...updates,
    updatedAt: now,
  });

  // Sync with offlineStore immediately
  const existingProj = offlineStore.getById('projects', id) as ProjectOrStartup | undefined;
  if (existingProj) {
    offlineStore.saveItem('projects', {
      ...existingProj,
      ...cleanedUpdates,
    });
  }
  notifyCollectionMutated('projects');

  try {
    await withFirestoreTimeout(
      setDoc(ref, cleanedUpdates, { merge: true }),
      12000,
      "Loyiha ma'lumotlarini yangilashda vaqt tugadi. Qayta urinib ko'ring."
    );
  } catch (err: any) {
    console.warn('Firestore updateProjectOrStartup note (saved locally):', err);
    if (!err?.message?.includes('offline') && !err?.message?.includes('timeout')) {
      throw err;
    }
  }

  await logAuditAction(
    actor,
    "Loyihani tahrirlash",
    'projects',
    id,
    `Loyiha (${updates.title || id}) yangilandi. Amal bajargan: ${actor.fullName} (${actor.role})`
  );
}

export async function deleteProjectOrStartup(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await softDeleteDocument('projects', id, 'Loyiha/Startap', actor);
}

// ----------------- ACHIEVEMENTS -----------------
export function subscribeAchievements(
  onUpdate: (items: Achievement[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(a => !a.isDeleted);
    active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('achievements', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope?.role === 'student'
      ? `stu_${scope.studentId}`
      : scope?.role === 'supervisor'
      ? 'sup'
      : 'all';

  return subscribeDeltaCooldown<Achievement>({
    collectionName: 'achievements',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scope?.role !== 'student',
    buildQuery: () => {
      if (scope?.role === 'student' && scope.studentId) {
        return query(collection(db, 'achievements'), where('studentId', '==', scope.studentId));
      }
      return buildUnfilteredDeltaQuery('achievements', scopeKey);
    },
  });
}

export async function createAchievement(
  data: Omit<Achievement, 'id' | 'createdAt' | 'status'>
): Promise<string> {
  const ref = doc(collection(db, 'achievements'));
  const nowIso = new Date().toISOString();
  const item: Achievement = {
    ...data,
    id: ref.id,
    status: 'Kutilmoqda',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('achievements', item);
  await persistSetWithOutbox('achievements', ref.id, removeUndefinedFields(item), false, 5000);

  return ref.id;
}

export async function updateAchievementStatus(
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  notesOrActor?: string | { id?: string; fullName?: string; role?: UserRole },
  actorOrActorName?: { id?: string; fullName?: string; role?: UserRole } | string,
  maybeActorName?: string
) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error("Yutuq identifikatori (ID) ko'rsatilmagan.");
  }

  let notes = '';
  let adminUid = '';
  let adminName = '';
  let adminRole: UserRole = 'admin';

  // Case 1: notesOrActor is an object (actor: { id, fullName, role })
  if (notesOrActor && typeof notesOrActor === 'object') {
    adminUid = notesOrActor.id || '';
    adminName = notesOrActor.fullName || '';
    adminRole = notesOrActor.role || 'admin';
    if (typeof actorOrActorName === 'string') {
      notes = actorOrActorName;
    }
  }
  // Case 2: actorOrActorName is an object (actor: { id, fullName, role })
  else if (actorOrActorName && typeof actorOrActorName === 'object') {
    notes = typeof notesOrActor === 'string' ? notesOrActor : '';
    adminUid = actorOrActorName.id || '';
    adminName = actorOrActorName.fullName || '';
    adminRole = actorOrActorName.role || 'admin';
  }
  // Case 3: (id, status, notes, actorId, actorName)
  else if (typeof notesOrActor === 'string' && typeof actorOrActorName === 'string' && typeof maybeActorName === 'string') {
    notes = notesOrActor;
    adminUid = actorOrActorName;
    adminName = maybeActorName;
  }
  // Case 4: (id, status, actorId, actorName)
  else if (typeof notesOrActor === 'string' && typeof actorOrActorName === 'string') {
    adminUid = notesOrActor;
    adminName = actorOrActorName;
    notes = '';
  }

  if (!adminUid || !adminUid.trim()) {
    throw new Error(
      "Admin yoki Super Admin identifikatori (UID) aniqlanmadi. Noto‘g‘ri ma’lumot yozilmasligi uchun tasdiqlash to‘xtatildi. Iltimos, tizimga qayta kiring."
    );
  }

  const cleanAdminUid = adminUid.trim();
  const cleanAdminName = (adminName || 'Admin').trim();
  const cleanNotes = (notes || '').trim();
  const timestampIso = new Date().toISOString();

  const updatePayload = removeUndefinedFields({
    status,
    reviewNotes: cleanNotes,
    reviewedAt: timestampIso,
    reviewedBy: cleanAdminUid,
    reviewedByName: cleanAdminName,
    updatedAt: timestampIso,
  });

  const existing = offlineStore.getById('achievements', id) || {};
  offlineStore.saveItem('achievements', { ...existing, id, ...updatePayload });

  await persistSetWithOutbox('achievements', id, updatePayload, true, 10000);

  await logAuditAction(
    { id: cleanAdminUid, fullName: cleanAdminName, role: adminRole },
    status === 'Tasdiqlangan' ? "Yutuqni tasdiqlash" : "Yutuqni rad etish",
    'achievements',
    id,
    `Yutuq holati: ${status}. Tasdiqlovchi UID: ${cleanAdminUid} (${cleanAdminName}). Izoh: ${cleanNotes || 'Izohsiz'}`
  );
}

export async function deleteAchievement(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await softDeleteDocument('achievements', id, 'Yutuq', actor);
}

// ----------------- CERTIFICATES -----------------
export function subscribeCertificates(
  onUpdate: (items: CertificateItem[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(c => !c.isDeleted);
    active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('certificates', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope?.role === 'student'
      ? `stu_${scope.studentId}`
      : scope?.role === 'supervisor'
      ? 'sup'
      : 'all';

  return subscribeDeltaCooldown<CertificateItem>({
    collectionName: 'certificates',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scope?.role !== 'student',
    buildQuery: () => {
      if (scope?.role === 'student' && scope.studentId) {
        return query(collection(db, 'certificates'), where('studentId', '==', scope.studentId));
      }
      return buildUnfilteredDeltaQuery('certificates', scopeKey);
    },
  });
}

export async function createCertificateDoc(
  data: Omit<CertificateItem, 'id' | 'createdAt'>,
  actor?: { id: string; fullName: string; role: UserRole }
): Promise<string> {
  const ref = doc(collection(db, 'certificates'));
  const nowIso = new Date().toISOString();
  const cert: CertificateItem = {
    ...data,
    id: ref.id,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('certificates', cert);
  await persistSetWithOutbox('certificates', ref.id, removeUndefinedFields(cert), false, 5000);

  if (actor) {
    await logAuditAction(
      actor,
      "Sertifikat yaratish",
      'certificates',
      ref.id,
      `Sertifikat rasmiylashtirildi: ${data.certificateNumber} (${data.studentName})`
    );
  }
  return ref.id;
}

export async function updateCertificateStatus(
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  actorOrActorId: { id?: string; fullName?: string; role?: UserRole } | string,
  maybeActorName?: string
) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error("Sertifikat identifikatori (ID) ko'rsatilmagan.");
  }

  let adminUid = '';
  let adminName = '';
  let adminRole: UserRole = 'admin';

  if (actorOrActorId && typeof actorOrActorId === 'object') {
    adminUid = actorOrActorId.id || '';
    adminName = actorOrActorId.fullName || '';
    adminRole = actorOrActorId.role || 'admin';
  } else if (typeof actorOrActorId === 'string') {
    adminUid = actorOrActorId;
    adminName = maybeActorName || 'Admin';
  }

  if (!adminUid || !adminUid.trim()) {
    throw new Error(
      "Admin identifikatori (UID) aniqlanmadi. Noto‘g‘ri ma’lumot yozilmasligi uchun tasdiqlash to‘xtatildi. Iltimos, qayta kiring."
    );
  }

  const cleanAdminUid = adminUid.trim();
  const cleanAdminName = (adminName || 'Admin').trim();
  const timestampIso = new Date().toISOString();

  const updatePayload = removeUndefinedFields({
    status,
    reviewedAt: timestampIso,
    reviewedBy: cleanAdminUid,
    reviewedByName: cleanAdminName,
    updatedAt: timestampIso,
  });

  const existing = offlineStore.getById('certificates', id) || {};
  offlineStore.saveItem('certificates', {
    ...existing,
    id,
    ...updatePayload,
  });

  await persistSetWithOutbox('certificates', id, updatePayload, true, 8000);

  await logAuditAction(
    { id: cleanAdminUid, fullName: cleanAdminName, role: adminRole },
    status === 'Tasdiqlangan' ? "Sertifikatni tasdiqlash" : "Sertifikatni rad etish",
    'certificates',
    id,
    `Sertifikat statusi: ${status}. Tasdiqlovchi UID: ${cleanAdminUid} (${cleanAdminName})`
  );
}

export async function deleteCertificateDoc(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await softDeleteDocument('certificates', id, 'Sertifikat', actor);
}

export async function getCertificateByNumber(certInput: string): Promise<CertificateItem | null> {
  if (!certInput) return null;
  let cleanInput = certInput.trim();

  // If user pasted a full URL or path, extract the certificate ID
  if (cleanInput.includes('verify/')) {
    cleanInput = cleanInput.split('verify/').pop()?.split('?')[0]?.split('#')[0] || cleanInput;
  } else if (cleanInput.includes('verify=')) {
    cleanInput = cleanInput.split('verify=').pop()?.split('&')[0]?.split('#')[0] || cleanInput;
  }
  cleanInput = decodeURIComponent(cleanInput).trim();
  const upper = cleanInput.toUpperCase();

  // 1. Check local store first (instant verification, 0 quota burned, works offline)
  const localCerts = offlineStore.get('certificates');
  const foundLocal = localCerts.find(
    c => !c.isDeleted && (
      (c.certificateNumber && c.certificateNumber.trim().toUpperCase() === upper) ||
      (c.certificateNumber && c.certificateNumber.trim() === cleanInput) ||
      c.id === cleanInput
    )
  );
  if (foundLocal) {
    return foundLocal;
  }

  // 2. Query Firestore if not found in local store
  try {
    const qUpper = query(
      collection(db, 'certificates'),
      where('certificateNumber', '==', upper)
    );
    const snapUpper = await getDocs(qUpper);
    if (!snapUpper.empty) {
      const d = snapUpper.docs[0];
      return { id: d.id, ...d.data() } as CertificateItem;
    }
  } catch (err) {
    console.warn('Firestore certificate search error:', err);
  }

  // Try exact match if different
  if (cleanInput !== upper) {
    try {
      const qExact = query(
        collection(db, 'certificates'),
        where('certificateNumber', '==', cleanInput)
      );
      const snapExact = await getDocs(qExact);
      if (!snapExact.empty) {
        const d = snapExact.docs[0];
        return { id: d.id, ...d.data() } as CertificateItem;
      }
    } catch (_) {}
  }

  // Try matching directly by doc ID
  try {
    const directSnap = await getDoc(doc(db, 'certificates', cleanInput));
    if (directSnap.exists()) {
      return { id: directSnap.id, ...directSnap.data() } as CertificateItem;
    }
  } catch (_) {
    // Ignore invalid doc id syntax
  }

  return null;
}

// ----------------- LANGUAGE CERTIFICATES -----------------
export function subscribeLanguageCertificates(
  onUpdate: (items: LanguageCertificate[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(c => !c.isDeleted);
    active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('languageCertificates', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope?.role === 'student'
      ? `stu_${scope.studentId}`
      : scope?.role === 'supervisor'
      ? 'sup'
      : 'all';

  return subscribeDeltaCooldown<LanguageCertificate>({
    collectionName: 'languageCertificates',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scope?.role !== 'student',
    buildQuery: () => {
      if (scope?.role === 'student' && scope.studentId) {
        return query(collection(db, 'languageCertificates'), where('studentId', '==', scope.studentId));
      }
      return buildUnfilteredDeltaQuery('languageCertificates', scopeKey);
    },
  });
}

export async function createLanguageCertificate(
  data: Omit<LanguageCertificate, 'id' | 'createdAt'>,
  actor?: { id: string; fullName: string; role: UserRole }
): Promise<string> {
  const ref = doc(collection(db, 'languageCertificates'));
  const nowIso = new Date().toISOString();
  const cert: LanguageCertificate = {
    ...data,
    id: ref.id,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('languageCertificates', cert);
  await persistSetWithOutbox('languageCertificates', ref.id, removeUndefinedFields(cert), false, 5000);

  if (actor) {
    await logAuditAction(
      actor,
      "Til sertifikati qo'shish",
      'languageCertificates',
      ref.id,
      `Yangi til sertifikati: ${data.language} (${data.certificateType} - ${data.level}) - ${data.studentName}`
    );
  }
  return ref.id;
}

export async function updateLanguageCertificateStatus(
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  notes: string = '',
  adminUser: { id: string; fullName: string; role?: UserRole }
) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new Error("Sertifikat identifikatori (ID) ko'rsatilmagan.");
  }

  const cleanAdminUid = adminUser.id || 'admin-system';
  const cleanAdminName = adminUser.fullName || 'Administrator';
  const adminRole = adminUser.role || ('admin' as UserRole);
  const cleanId = id.trim();
  const nowIso = new Date().toISOString();

  const updatePayload: Record<string, any> = {
    status,
    reviewedAt: nowIso,
    reviewedBy: cleanAdminUid,
    reviewedByName: cleanAdminName,
    reviewNotes: notes || '',
    updatedAt: nowIso,
  };

  const existing = offlineStore.getById('languageCertificates', cleanId) || {};
  offlineStore.saveItem('languageCertificates', { ...existing, id: cleanId, ...updatePayload });

  await persistSetWithOutbox('languageCertificates', cleanId, updatePayload, true, 10000);

  await logAuditAction(
    { id: cleanAdminUid, fullName: cleanAdminName, role: adminRole },
    status === 'Tasdiqlangan' ? "Til sertifikatini tasdiqlash" : "Til sertifikatini rad etish",
    'languageCertificates',
    id,
    `Til sertifikati holati: ${status}. Tasdiqlovchi: ${cleanAdminName}. Izoh: ${notes || 'Izohsiz'}`
  );
}

export async function deleteLanguageCertificate(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await softDeleteDocument('languageCertificates', id, 'Til sertifikati', actor);
}

export async function restoreLanguageCertificate(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  await restoreDocument('languageCertificates', id, 'Til sertifikati', actor);
}

export async function updateLanguageCertificateFile(
  id: string,
  fileData: {
    fileUrl: string;
    fileName: string;
    fileSize: number;
    fileType: string;
    storagePath?: string;
    fileDataUrl?: string;
  },
  actor?: { id: string; fullName: string; role?: UserRole }
) {
  const ref = doc(db, 'languageCertificates', id);
  const cleanData: Record<string, any> = {
    fileUrl: fileData.fileUrl || '',
    fileName: fileData.fileName || 'Sertifikat.pdf',
    fileSize: Number(fileData.fileSize) || 0,
    fileType: fileData.fileType || 'application/pdf',
    updatedAt: new Date().toISOString(),
  };
  if (fileData.storagePath) cleanData.storagePath = fileData.storagePath;
  if (fileData.fileDataUrl) cleanData.fileDataUrl = fileData.fileDataUrl;

  await withFirestoreTimeout(
    updateDoc(ref, cleanData),
    12000,
    'Sertifikat faylini yangilashda vaqt tugadi. Qayta urinib ko‘ring.'
  );

  if (actor) {
    await logAuditAction(
      { id: actor.id, fullName: actor.fullName, role: actor.role || ('admin' as UserRole) },
      "Til sertifikatiga asl fayl biriktirish",
      'languageCertificates',
      id,
      `Asl skanerlangan PDF fayl biriktirildi: ${cleanData.fileName}`
    );
  }
}

export async function bulkUpdateLanguageCertificatesFile(
  certIds: string[],
  fileData: {
    fileUrl: string;
    fileName: string;
    fileSize: number;
    fileType: string;
    storagePath?: string;
    fileDataUrl?: string;
  },
  actor?: { id: string; fullName: string; role?: UserRole }
) {
  const cleanData: Record<string, any> = {
    fileUrl: fileData.fileUrl || '',
    fileName: fileData.fileName || 'Sertifikatlar_Asl_Hujjat.pdf',
    fileSize: Number(fileData.fileSize) || 0,
    fileType: fileData.fileType || 'application/pdf',
    updatedAt: new Date().toISOString(),
  };
  if (fileData.storagePath) cleanData.storagePath = fileData.storagePath;
  if (fileData.fileDataUrl) cleanData.fileDataUrl = fileData.fileDataUrl;

  for (const id of certIds) {
    const ref = doc(db, 'languageCertificates', id);
    await withFirestoreTimeout(
      updateDoc(ref, cleanData),
      12000,
      'Sertifikat fayllarini yangilashda vaqt tugadi. Qayta urinib ko‘ring.'
    );
  }

  if (actor) {
    await logAuditAction(
      { id: actor.id, fullName: actor.fullName, role: actor.role || ('admin' as UserRole) },
      "Ommaviy sertifikat PDF faylini biriktirish",
      'languageCertificates',
      'bulk',
      `Jami ${certIds.length} ta sertifikatga asl skanerlangan umumiy PDF fayl biriktirildi: ${cleanData.fileName}`
    );
  }
}

// ----------------- EVENTS -----------------
export function subscribeEvents(onUpdate: (items: EventItem[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<EventItem>({
    collectionName: 'events',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(e => !e.isDeleted);
      active.sort((a, b) => new Date(b.date || b.createdAt || 0).getTime() - new Date(a.date || a.createdAt || 0).getTime());
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export async function createEventDoc(
  data: Omit<EventItem, 'id' | 'createdAt' | 'participantIds'>,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
): Promise<string> {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  const ref = doc(collection(db, 'events'));
  const nowIso = new Date().toISOString();
  const ev: EventItem = {
    ...data,
    id: ref.id,
    participantIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    createdBy: actor.fullName,
  };

  const cleanEv = removeUndefinedFields(ev);

  offlineStore.saveItem('events', ev);
  await persistSetWithOutbox('events', ref.id, cleanEv, false, 6000);

  await logAuditAction(
    actor,
    "Tadbir yaratish",
    'events',
    ref.id,
    `Yangi tadbir e'lon qilindi: ${data.title}`
  );
  return ref.id;
}

export async function updateEventDoc(
  id: string,
  updates: Partial<EventItem> & Record<string, any>,
  actor: { id: string; fullName: string; role: UserRole }
) {
  const ref = doc(db, 'events', id);

  // 1. Prepare clean Firestore payload: remove undefined fields and handle deleteField
  const cleanUpdates: Record<string, any> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (value !== undefined) {
      cleanUpdates[key] = value;
    }
  }

  // Handle participantsLimit: if explicitly passed as null, empty string, or undefined, remove the field in Firestore
  if ('participantsLimit' in updates) {
    if (updates.participantsLimit === undefined || updates.participantsLimit === null || (updates.participantsLimit as any) === '') {
      cleanUpdates.participantsLimit = deleteField();
    } else {
      const num = typeof updates.participantsLimit === 'string' ? parseInt(updates.participantsLimit, 10) : Number(updates.participantsLimit);
      if (!isNaN(num) && num > 0) {
        cleanUpdates.participantsLimit = num;
      } else {
        cleanUpdates.participantsLimit = deleteField();
      }
    }
  }

  cleanUpdates.updatedAt = new Date().toISOString();

  // 2. Immediately update offlineStore so the UI reflects changes instantly (0ms lag)
  const existingEvent = offlineStore.getById('events', id) as EventItem | undefined;
  const updatedEvent: EventItem = {
    ...(existingEvent || ({} as EventItem)),
    id,
    title: updates.title !== undefined ? updates.title : (existingEvent?.title || ''),
    description: updates.description !== undefined ? updates.description : (existingEvent?.description || ''),
    date: updates.date !== undefined ? updates.date : (existingEvent?.date || ''),
    time: updates.time !== undefined ? updates.time : (existingEvent?.time || ''),
    location: updates.location !== undefined ? updates.location : (existingEvent?.location || ''),
    deadline: updates.deadline !== undefined ? updates.deadline : (existingEvent?.deadline || ''),
    status: (updates.status as any) || existingEvent?.status || 'Rejalashtirilgan',
    participantIds: existingEvent?.participantIds || [],
    createdAt: existingEvent?.createdAt || new Date().toISOString(),
    createdBy: existingEvent?.createdBy || actor.fullName,
    eventType: updates.eventType !== undefined ? updates.eventType : (existingEvent?.eventType || 'Tadbir'),
    documentUrl: updates.documentUrl !== undefined ? updates.documentUrl : existingEvent?.documentUrl,
    bannerUrl: updates.bannerUrl !== undefined ? updates.bannerUrl : existingEvent?.bannerUrl,
    updatedAt: cleanUpdates.updatedAt,
  };

  if ('participantsLimit' in updates) {
    const lim = typeof updates.participantsLimit === 'string' ? parseInt(updates.participantsLimit, 10) : Number(updates.participantsLimit);
    if (!isNaN(lim) && lim > 0) {
      updatedEvent.participantsLimit = lim;
    } else {
      delete updatedEvent.participantsLimit;
    }
  }

  offlineStore.saveItem('events', updatedEvent);
  notifyCollectionMutated('events');

  // 3. Persist to Firestore with timeout and setDoc with merge: true
  try {
    await withFirestoreTimeout(
      setDoc(ref, cleanUpdates, { merge: true }),
      12000,
      'Tadbirni yangilashda vaqt tugadi. Qayta urinib ko‘ring.'
    );
  } catch (err: any) {
    console.warn('Firestore updateEventDoc note (saved locally in offlineStore):', err);
    if (!err?.message?.includes('offline') && !err?.message?.includes('timeout')) {
      throw err;
    }
  }

  await logAuditAction(
    actor,
    "Tadbirni tahrirlash",
    'events',
    id,
    `Tadbir yangilandi: ${updates.title || existingEvent?.title || id}`
  );
}

export async function registerStudentForEvent(
  eventId: string,
  studentId: string,
  studentData?: Partial<StudentProfile>,
  supervisorName?: string,
  projectInfo?: { projectId?: string; projectTitle: string; projectDescription?: string; projectFileUrl?: string }
): Promise<boolean> {
  const regId = `${eventId}_${studentId}`;
  const regRef = doc(db, 'eventRegistrations', regId);

  // If studentData isn't fully provided, try to fetch from students doc
  let studentName = studentData?.fullName || '';
  let studentPhone = studentData?.phone || '';
  let studentCourse = studentData?.course || 1;
  let studentGroup = studentData?.group || '';
  let studentFaculty = studentData?.facultyOrField || '';
  let supId = studentData?.supervisorId || '';
  let supName = supervisorName || studentData?.customSupervisorName || '';

  if (!studentName && studentId) {
    try {
      const sSnap = await getDoc(doc(db, 'students', studentId));
      if (sSnap.exists()) {
        const s = sSnap.data() as StudentProfile;
        studentName = s.fullName || '';
        studentPhone = s.phone || '';
        studentCourse = s.course || 1;
        studentGroup = s.group || '';
        studentFaculty = s.facultyOrField || '';
        supId = s.supervisorId || '';
        supName = supName || s.customSupervisorName || '';
      }
    } catch (e) {
      console.warn('Could not fetch student doc during event registration:', e);
    }
  }

  // 1. Create or overwrite document in eventRegistrations collection
  const isCompetitionWithProject = Boolean(projectInfo?.projectId || projectInfo?.projectTitle);
  const initialStatus = isCompetitionWithProject ? 'Kutilmoqda' : 'Tasdiqlangan';

  const regDoc: EventRegistration = {
    id: regId,
    eventId,
    studentId,
    registeredAt: new Date().toISOString(),
    status: initialStatus,
    applicationStatus: initialStatus,
    studentName,
    studentPhone,
    studentCourse,
    studentGroup,
    studentFaculty,
    supervisorId: supId,
    supervisorName: supName,
    ...(isCompetitionWithProject && projectInfo
      ? {
          projectId: projectInfo.projectId || '',
          projectTitle: projectInfo.projectTitle || '',
          projectDescription: projectInfo.projectDescription || '',
        }
      : {}),
  };
  await setDoc(regRef, regDoc, { merge: true });

  // 2. Also keep event's participantIds array in sync for real-time counters
  const ref = doc(db, 'events', eventId);
  const snap = await getDoc(ref);
  if (snap.exists()) {
    const current = snap.data() as EventItem;
    const currentParticipants = current.participantIds || [];
    if (!currentParticipants.includes(studentId)) {
      await updateDoc(ref, {
        participantIds: [...currentParticipants, studentId],
      });
    }
  }
  return true;
}

export async function updateEventRegistrationStatus(
  regId: string,
  status: 'Tasdiqlangan' | 'Rad etilgan' | 'Kutilmoqda',
  rejectionReason: string,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
): Promise<void> {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  const ref = doc(db, 'eventRegistrations', regId);
  await updateDoc(ref, {
    status,
    applicationStatus: status,
    rejectionReason: rejectionReason || '',
    reviewNotes: rejectionReason || '',
    reviewedAt: new Date().toISOString(),
    reviewedBy: actor.fullName,
  });

  await logAuditAction(
    actor,
    "Tanlov arizasi ko'rib chiqildi",
    'eventRegistrations',
    regId,
    `Holat: ${status}. Izoh: ${rejectionReason || 'Izohsiz'}`
  );
}

export async function unregisterStudentFromEvent(
  eventId: string,
  studentId: string
): Promise<void> {
  // 1. Delete from eventRegistrations collection
  const regId = `${eventId}_${studentId}`;
  try {
    await deleteDoc(doc(db, 'eventRegistrations', regId));
  } catch (e) {
    console.warn('Error deleting event registration doc:', e);
  }

  // 2. Remove studentId from event's participantIds array
  const ref = doc(db, 'events', eventId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const current = snap.data() as EventItem;
  const updated = (current.participantIds || []).filter(id => id !== studentId);
  await updateDoc(ref, {
    participantIds: updated,
  });
}

/**
 * Real-time listener for registrations of a specific event
 */
export function subscribeEventRegistrations(
  eventId: string,
  onUpdate: (regs: EventRegistration[]) => void
): Unsubscribe {
  const colRef = collection(db, 'eventRegistrations');
  const q = query(colRef, where('eventId', '==', eventId));
  return onSnapshot(
    q,
    snapshot => {
      const list: EventRegistration[] = [];
      snapshot.forEach(d => {
        list.push({ id: d.id, ...d.data() } as EventRegistration);
      });
      // Sort newest first
      list.sort((a, b) => new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime());
      onUpdate(list);
    },
    error => {
      handleSubscriptionError(`eventRegistrations (${eventId})`, error);
    }
  );
}

/**
 * Fetch registrations for an event once, with auto-fallback to event.participantIds
 */
export async function getEventRegistrations(
  eventId: string,
  allStudents?: StudentProfile[]
): Promise<EventRegistration[]> {
  try {
    const q = query(collection(db, 'eventRegistrations'), where('eventId', '==', eventId));
    const snap = await getDocs(q);
    const regs: EventRegistration[] = [];
    snap.forEach(d => {
      regs.push({ id: d.id, ...d.data() } as EventRegistration);
    });

    if (regs.length > 0) {
      return regs;
    }

    // Fallback: check event doc's participantIds
    const eventSnap = await getDoc(doc(db, 'events', eventId));
    if (!eventSnap.exists()) return [];
    const eventData = eventSnap.data() as EventItem;
    const pIds = eventData.participantIds || [];
    if (pIds.length === 0) return [];

    const fallbackList: EventRegistration[] = [];
    for (const sid of pIds) {
      const foundStudent = allStudents?.find(s => s.id === sid);
      fallbackList.push({
        id: `${eventId}_${sid}`,
        eventId,
        studentId: sid,
        registeredAt: eventData.createdAt || new Date().toISOString(),
        status: 'Tasdiqlangan',
        studentName: foundStudent?.fullName,
        studentPhone: foundStudent?.phone,
        studentCourse: foundStudent?.course,
        studentGroup: foundStudent?.group,
        studentFaculty: foundStudent?.facultyOrField,
      });
    }
    return fallbackList;
  } catch (err) {
    console.error('Error fetching event registrations:', err);
    return [];
  }
}

export async function deleteEventDoc(
  id: string,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
) {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  await softDeleteDocument('events', id, 'Tadbir', actor);
}

// ----------------- ANNOUNCEMENTS -----------------
export function subscribeAnnouncements(onUpdate: (items: Announcement[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<Announcement>({
    collectionName: 'announcements',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(a => !a.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export async function createAnnouncementDoc(
  data: Omit<Announcement, 'id' | 'createdAt'>,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
): Promise<string> {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  const ref = doc(collection(db, 'announcements'));
  const nowIso = new Date().toISOString();
  const ann: Announcement = {
    ...data,
    id: ref.id,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('announcements', ann);
  await persistSetWithOutbox('announcements', ref.id, removeUndefinedFields(ann), false, 6000);

  await logAuditAction(
    actor,
    "E'lon yaratish",
    'announcements',
    ref.id,
    `Yangi e'lon joylandi: ${data.title}`
  );
  return ref.id;
}

export async function updateAnnouncementDoc(
  id: string,
  updates: Partial<Announcement>,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
): Promise<void> {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  const ref = doc(db, 'announcements', id);
  const cleanUpdates = removeUndefinedFields({
    ...updates,
    updatedAt: new Date().toISOString(),
  });

  // Sync with offlineStore immediately
  const existingAnn = offlineStore.getById('announcements', id) as Announcement | undefined;
  if (existingAnn) {
    offlineStore.saveItem('announcements', {
      ...existingAnn,
      ...cleanUpdates,
    });
  }
  notifyCollectionMutated('announcements');

  try {
    await withFirestoreTimeout(
      setDoc(ref, cleanUpdates, { merge: true }),
      12000,
      'E’lonni yangilashda vaqt tugadi. Qayta urinib ko‘ring.'
    );
  } catch (err: any) {
    console.warn('Firestore updateAnnouncementDoc note (saved locally):', err);
    if (!err?.message?.includes('offline') && !err?.message?.includes('timeout')) {
      throw err;
    }
  }
  await logAuditAction(
    actor,
    "E'lonni tahrirlash",
    'announcements',
    id,
    `E'lon yangilandi: ${updates.title || id}`
  );
}

export async function deleteAnnouncementDoc(
  id: string,
  actorOrId: { id: string; fullName: string; role?: UserRole } | string,
  actorName?: string
) {
  const actor = typeof actorOrId === 'string'
    ? { id: actorOrId, fullName: actorName || 'Admin', role: 'admin' as UserRole }
    : { id: actorOrId.id, fullName: actorOrId.fullName, role: actorOrId.role || ('admin' as UserRole) };

  await softDeleteDocument('announcements', id, "E'lon", actor);
}

export interface PaginatedStudentsOptions {
  pageSize?: number;
  startAfterDoc?: QueryDocumentSnapshot<DocumentData> | null;
  courseFilter?: string;
  supervisorFilter?: string;
  facultyFilter?: string;
  searchQuery?: string;
}

export interface PaginatedStudentsResult {
  students: StudentProfile[];
  totalCount: number;
  firstDoc: QueryDocumentSnapshot<DocumentData> | null;
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

/**
 * Server-side / query-level paginated fetch for students collection.
 * Uses limit(20) and startAfter cursor.
 * Uses getCountFromServer for total count aggregation without downloading all docs.
 */
export async function fetchStudentsPaginated(
  options: PaginatedStudentsOptions = {}
): Promise<PaginatedStudentsResult> {
  const pageSize = options.pageSize || 20;
  const constraints: any[] = [];

  if (options.courseFilter && options.courseFilter !== 'all') {
    constraints.push(where('course', '==', Number(options.courseFilter)));
  }
  if (options.supervisorFilter && options.supervisorFilter !== 'all') {
    constraints.push(where('supervisorId', '==', options.supervisorFilter));
  }
  if (options.facultyFilter && options.facultyFilter !== 'all') {
    const variants = getDirectionFilterVariants(options.facultyFilter);
    if (variants.length === 1) {
      constraints.push(where('facultyOrField', '==', variants[0]));
    } else if (variants.length > 1) {
      constraints.push(where('facultyOrField', 'in', variants.slice(0, 10)));
    }
  }

  // 1. Efficient total count aggregation (downloads 0 document contents)
  let totalCount = 0;
  try {
    const countQuery = query(collection(db, 'students'), ...constraints);
    const countSnap = await getCountFromServer(countQuery);
    totalCount = countSnap.data().count;
  } catch (err) {
    console.warn('Count aggregation notice, falling back:', err);
  }

  // 2. Build paginated query
  const hasSearch = Boolean(options.searchQuery && options.searchQuery.trim());
  const queryConstraints: any[] = [
    ...constraints,
    orderBy('fullName', 'asc'),
  ];

  if (!hasSearch) {
    if (options.startAfterDoc) {
      queryConstraints.push(startAfter(options.startAfterDoc));
    }
    queryConstraints.push(limit(pageSize));
  } else {
    // When searching, fetch wider candidates so we don't truncate before filtering
    queryConstraints.push(limit(1000));
  }

  const q = query(collection(db, 'students'), ...queryConstraints);
  const snap = await getDocs(q);

  let students: StudentProfile[] = snap.docs
    .map(d => ({ id: d.id, ...d.data() } as StudentProfile))
    .filter(s => !s.isDeleted);

  // If searchQuery provided, filter using smart Uzbek search matcher
  if (hasSearch) {
    const searchQ = options.searchQuery!.trim();
    students = students.filter(s => matchesStudentSearch(s, searchQ));
    totalCount = students.length;
    // Slice according to pageSize
    students = students.slice(0, pageSize);
  }

  const firstDoc = snap.docs.length > 0 ? snap.docs[0] : null;
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  const hasMore = hasSearch ? false : snap.docs.length === pageSize;

  return {
    students,
    totalCount: totalCount || snap.docs.length,
    firstDoc,
    lastDoc,
    hasMore,
  };
}

// ----------------- AUDIT LOGS -----------------
export function subscribeAuditLogs(onUpdate: (logs: AuditLog[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<AuditLog>({
    collectionName: 'auditLogs',
    scopeKey: 'admin',
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const sorted = [...list];
      sorted.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
      return sorted;
    },
    onUpdate,
    markDelta: true,
    buildQuery: () => {
      const lastSyncOverlap = getDeltaLastSync('auditLogs', 'admin');
      if (lastSyncOverlap) {
        return query(collection(db, 'auditLogs'), where('timestamp', '>=', lastSyncOverlap));
      }
      return query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(50));
    },
  });
}

// ----------------- USERS & ADMINS -----------------
export function subscribeUsers(onUpdate: (users: UserAccount[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<UserAccount>({
    collectionName: 'users',
    scopeKey: 'admin',
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter: list => [...list].sort((a, b) => (a.fullName || '').localeCompare(b.fullName || '')),
    onUpdate,
    markDelta: true,
  });
}

export async function toggleUserActiveStatus(
  userId: string,
  currentStatus: boolean,
  actor: { id: string; fullName: string; role: UserRole }
) {
  const newStatus = !currentStatus;
  const nowIso = new Date().toISOString();
  offlineStore.saveItem('users', { id: userId, isActive: newStatus, updatedAt: nowIso });
  notifyCollectionMutated('users');
  await updateDoc(doc(db, 'users', userId), {
    isActive: newStatus,
    updatedAt: nowIso,
  });
  await logAuditAction(
    actor,
    newStatus ? "Foydalanuvchini faollashtirish" : "Foydalanuvchini bloklash",
    'users',
    userId,
    `Foydalanuvchi holati ${newStatus ? 'Faol' : 'Bloklangan'} ga o'zgartirildi.`
  );
}

export async function updateUserRole(
  userId: string,
  newRole: UserRole,
  actor: { id: string; fullName: string; role: UserRole }
) {
  const nowIso = new Date().toISOString();
  offlineStore.saveItem('users', { id: userId, role: newRole, updatedAt: nowIso });
  notifyCollectionMutated('users');
  await updateDoc(doc(db, 'users', userId), {
    role: newRole,
    updatedAt: nowIso,
  });
  await logAuditAction(
    actor,
    "Foydalanuvchi rolini o'zgartirish",
    'users',
    userId,
    `Foydalanuvchi roli ${newRole} ga o'zgartirildi.`
  );
}

export async function deleteUserAccount(
  userId: string,
  actor: { id: string; fullName: string; role: UserRole }
) {
  offlineStore.deleteItem('users', userId, false);
  notifyCollectionMutated('users');
  await deleteDoc(doc(db, 'users', userId));
  await logAuditAction(
    actor,
    "Foydalanuvchini o'chirish",
    'users',
    userId,
    `Foydalanuvchi akkaunti butunlay o'chirildi.`
  );
}

// ----------------- GENERIC REAL-TIME LISTENER -----------------
export function subscribeToCollection<T>(
  collectionName: string,
  onUpdate: (items: T[]) => void
): Unsubscribe {
  const colRef = collection(db, collectionName);
  return onSnapshot(
    colRef,
    snapshot => {
      const list: T[] = [];
      snapshot.forEach(docSnap => {
        list.push({ id: docSnap.id, ...docSnap.data() } as unknown as T);
      });
      onUpdate(list);
    },
    error => {
      handleSubscriptionError(collectionName, error);
    }
  );
}

// ----------------- ALIASES AND COMPONENT WRAPPERS -----------------
export const updateProjectOrStartupStatus = async (
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  notes: string,
  actorId: string,
  actorName: string
) => {
  return updateProjectStatus(id, status, notes, { id: actorId, fullName: actorName, role: 'admin' });
};

export const updateAchievementDocStatus = async (
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  notes: string,
  actorId: string,
  actorName: string
) => {
  return updateAchievementStatus(id, status, notes, { id: actorId, fullName: actorName, role: 'admin' });
};

export const updateCertificateDocStatus = async (
  id: string,
  status: 'Tasdiqlangan' | 'Rad etilgan',
  actorId: string,
  actorName: string
) => {
  return updateCertificateStatus(id, status, { id: actorId, fullName: actorName, role: 'admin' });
};

export const assignSupervisorToStudent = async (
  studentId: string,
  supervisorId: string,
  actorId: string,
  actorName: string
) => {
  return assignStudentSupervisor(studentId, supervisorId, {
    id: actorId,
    fullName: actorName,
    role: 'admin',
  });
};

export const deleteStudentProfile = async (
  studentId: string,
  actorOrId: { id: string; fullName: string; role: UserRole } | string,
  actorName?: string,
  userId?: string
) => {
  let actor: { id: string; fullName: string; role: UserRole };
  if (typeof actorOrId === 'object' && actorOrId !== null) {
    actor = actorOrId;
  } else {
    const aid = typeof actorOrId === 'string' ? actorOrId : 'admin';
    actor = {
      id: aid,
      fullName: actorName || aid || 'Admin',
      role: 'admin',
    };
  }

  let resolvedUserId = userId || '';
  if (!resolvedUserId) {
    const local = offlineStore.getById('students', studentId);
    if (local?.userId) {
      resolvedUserId = local.userId;
    } else {
      try {
        const studentSnap = await getDoc(doc(db, 'students', studentId));
        if (studentSnap.exists()) {
          resolvedUserId = studentSnap.data()?.userId || '';
        }
      } catch (e) {
        if (!isQuotaOrOfflineError(e)) {
          console.warn('Could not fetch student doc for userId:', e);
        }
      }
    }
  }

  return deleteStudent(studentId, resolvedUserId, actor);
};

export const createSupervisorProfile = async (
  data: Omit<SupervisorProfile, 'id' | 'createdAt'>,
  password: string,
  actorId: string,
  actorName: string,
  actorRole: UserRole = 'admin'
) => {
  const cleanFullName = (data.fullName || '').trim();
  if (!cleanFullName) {
    throw new Error("Ilmiy rahbarning F.I.Sh. kiritilishi shart.");
  }

  const normalizedPhone = normalizePhone(data.phone || '');
  if (!isValidUzbekPhone(normalizedPhone)) {
    throw new Error(
      "Telefon raqami formati noto‘g‘ri. To‘liq O‘zbekiston raqamini kiriting (masalan: +998 (90) 123-45-67)."
    );
  }

  const cleanPassword = (password || '').trim();
  if (!cleanPassword) {
    throw new Error("Dastlabki parol kiritilishi shart.");
  }
  const pwdCheck = validatePasswordStrength(cleanPassword);
  if (!pwdCheck.isValid) {
    throw new Error(
      "Ilmiy rahbar paroli xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' ')
    );
  }

  // Check duplicate phone in local store first (0 reads), then Firestore
  const existingLocalUser = offlineStore.findUserByPhone(normalizedPhone);
  if (existingLocalUser && !existingLocalUser.isDeleted) {
    throw new Error(
      `Ushbu telefon raqam (${formatUzbekPhone(normalizedPhone)}) bilan ro‘yxatdan o‘tgan foydalanuvchi allaqachon mavjud.`
    );
  }

  try {
    const qPhone = query(collection(db, 'users'), where('phone', '==', normalizedPhone), limit(1));
    const snap = await withFirestoreTimeout(getDocs(qPhone), 8000);
    if (!snap.empty) {
      const existingDoc = snap.docs[0].data() as UserAccount;
      if (!existingDoc.isDeleted) {
        throw new Error(
          `Ushbu telefon raqam (${formatUzbekPhone(normalizedPhone)}) allaqachon bazada mavjud.`
        );
      }
    }
  } catch (err: any) {
    if (err?.message?.includes('mavjud')) throw err;
    if (!isQuotaOrOfflineError(err)) {
      console.warn('Firestore duplicate phone check warning (supervisors):', err);
    }
  }

  const nowIso = new Date().toISOString();
  const salt = generateSalt();
  const passwordHash = await hashPassword(cleanPassword, salt);

  const userRef = doc(collection(db, 'users'));
  const userAccount: UserAccount = removeUndefinedFields({
    id: userRef.id,
    phone: normalizedPhone,
    passwordHash,
    salt,
    role: 'supervisor' as UserRole,
    fullName: cleanFullName,
    email: (data.email || '').trim(),
    position: (data.position || '').trim(),
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as UserAccount;

  const supRef = doc(collection(db, 'supervisors'));
  const supervisor: SupervisorProfile = removeUndefinedFields({
    ...data,
    id: supRef.id,
    userId: userRef.id,
    fullName: cleanFullName,
    phone: normalizedPhone,
    email: (data.email || '').trim(),
    position: (data.position || '').trim(),
    academicDegree: (data.academicDegree || '').trim(),
    department: (data.department || '').trim(),
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as SupervisorProfile;

  // Save immediately to offlineStore so Admin/Public UI updates at 0ms
  offlineStore.saveItem('users', userAccount);
  offlineStore.saveItem('supervisors', supervisor);

  // Persist to Firestore with outbox fallback + cooldown/public-feed cache bust
  await persistSetWithOutbox('users', userRef.id, userAccount, false, 6000);
  await persistSetWithOutbox('supervisors', supRef.id, supervisor, false, 6000);

  await logAuditAction(
    { id: actorId, fullName: actorName, role: actorRole },
    "Ilmiy rahbar qo'shish",
    'supervisors',
    supRef.id,
    `Yangi ilmiy rahbar va tizim hisobi qo'shildi: ${cleanFullName}`
  );
  return supervisor;
};

export const updateSupervisorProfile = async (
  id: string,
  updates: Partial<SupervisorProfile>,
  actorId: string,
  actorName: string
) => {
  return updateSupervisorDoc(id, updates, { id: actorId, fullName: actorName, role: 'admin' });
};

export const deleteSupervisorProfile = async (
  id: string,
  actorOrId: { id: string; fullName: string; role: UserRole } | string,
  actorName?: string
) => {
  let actor: { id: string; fullName: string; role: UserRole };
  if (typeof actorOrId === 'object' && actorOrId !== null) {
    actor = actorOrId;
  } else {
    const aid = typeof actorOrId === 'string' ? actorOrId : 'admin';
    actor = {
      id: aid,
      fullName: actorName || aid || 'Admin',
      role: 'admin',
    };
  }

  let resolvedUserId = offlineStore.getById('supervisors', id)?.userId || '';
  if (!resolvedUserId) {
    try {
      const supSnap = await getDoc(doc(db, 'supervisors', id));
      if (supSnap.exists()) {
        resolvedUserId = supSnap.data()?.userId || '';
      }
    } catch (e) {
      console.warn('Could not fetch supervisor doc for userId:', e);
    }
  }

  return deleteSupervisorDoc(id, actor, resolvedUserId);
};

export async function createOfficialCertificate(
  data: {
    studentId: string;
    studentName: string;
    eventTitle: string;
    title: string;
    organizationName?: string;
    issueDate: string;
    certificateNumber?: string;
    documentType?: 'diplom' | 'sertifikat';
    subtitle?: string;
    presentedToText?: string;
    description?: string;
    competitionName?: string;
    nomination?: string;
    additionalNote?: string;
    confirmationText?: string;
    decisionNumber?: string;
    awardLevel?: string;
    signatoryDegree?: string;
    verificationUrl?: string;
    footerText?: string;
    additionalSignatureText?: string;
    signatoryName?: string;
    signatoryRole?: string;
    studentDirection?: string;
    designId?: string;
    backgroundPattern?: string;
  },
  actorId: string,
  actorName: string
): Promise<CertificateItem> {
  const existingCerts = (offlineStore.get('certificates') as CertificateItem[]) || [];
  const takenSet = new Set(existingCerts.map(c => c.certificateNumber?.trim().toUpperCase()));

  let certNumber = data.certificateNumber?.trim();
  if (!certNumber || takenSet.has(certNumber.toUpperCase())) {
    certNumber = generateNextCertificateNumber(data.documentType || 'diplom', existingCerts);
  }

  const ref = doc(collection(db, 'certificates'));
  const nowIso = new Date().toISOString();

  const cert: CertificateItem = {
    id: ref.id,
    certificateNumber: certNumber,
    title: data.title,
    eventTitle: data.eventTitle,
    studentId: data.studentId,
    studentName: data.studentName,
    organizationName: data.organizationName || 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
    issueDate: data.issueDate,
    status: 'Tasdiqlangan',
    isOfficialGenerated: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...(data.documentType ? { documentType: data.documentType } : {}),
    ...(data.subtitle ? { subtitle: data.subtitle } : {}),
    ...(data.presentedToText ? { presentedToText: data.presentedToText } : {}),
    ...(data.description ? { description: data.description } : {}),
    ...(data.competitionName ? { competitionName: data.competitionName } : {}),
    ...(data.nomination ? { nomination: data.nomination } : {}),
    ...(data.additionalNote ? { additionalNote: data.additionalNote } : {}),
    ...(data.confirmationText ? { confirmationText: data.confirmationText } : {}),
    ...(data.decisionNumber ? { decisionNumber: data.decisionNumber } : {}),
    ...(data.awardLevel ? { awardLevel: data.awardLevel } : {}),
    ...(data.signatoryDegree ? { signatoryDegree: data.signatoryDegree } : {}),
    ...(data.verificationUrl ? { verificationUrl: data.verificationUrl } : {}),
    ...(data.footerText ? { footerText: data.footerText } : {}),
    ...(data.additionalSignatureText ? { additionalSignatureText: data.additionalSignatureText } : {}),
    ...(data.signatoryName ? { signatoryName: data.signatoryName } : {}),
    ...(data.signatoryRole ? { signatoryRole: data.signatoryRole } : {}),
    ...(data.studentDirection ? { studentDirection: data.studentDirection } : {}),
    ...(data.designId ? { designId: data.designId } : {}),
    ...(data.backgroundPattern ? { backgroundPattern: data.backgroundPattern } : {}),
  };

  try {
    offlineStore.saveItem('certificates', cert);
  } catch (err) {
    console.warn('Error saving to offlineStore:', err);
  }

  await persistSetWithOutbox('certificates', ref.id, removeUndefinedFields(cert), false, 8000);

  await logAuditAction(
    { id: actorId, fullName: actorName, role: 'admin' },
    (data.documentType === 'diplom' ? "Rasmiy diplom rasmiylashtirildi" : "Rasmiy sertifikat rasmiylashtirildi"),
    'certificates',
    ref.id,
    `Rasmiy ${data.documentType === 'diplom' ? 'diplom' : 'sertifikat'} berildi: ${certNumber} (${data.studentName})`
  );

  return cert;
}

/**
 * Creates multiple official certificates or diplomas in Firestore using batch commits.
 */
export async function createOfficialCertificatesBatch(
  items: Array<{
    studentId: string;
    studentName: string;
    eventTitle: string;
    title: string;
    organizationName?: string;
    issueDate: string;
    certificateNumber?: string;
    documentType?: 'diplom' | 'sertifikat';
    subtitle?: string;
    presentedToText?: string;
    description?: string;
    competitionName?: string;
    nomination?: string;
    additionalNote?: string;
    confirmationText?: string;
    decisionNumber?: string;
    awardLevel?: string;
    signatoryDegree?: string;
    verificationUrl?: string;
    footerText?: string;
    additionalSignatureText?: string;
    signatoryName?: string;
    signatoryRole?: string;
    studentDirection?: string;
    designId?: string;
    backgroundPattern?: string;
  }>,
  actorId: string,
  actorName: string
): Promise<CertificateItem[]> {
  if (!items || items.length === 0) return [];

  const CHUNK_SIZE = 300;
  const result: CertificateItem[] = [];

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    const existingCerts = (offlineStore.get('certificates') as CertificateItem[]) || [];
    const takenSet = new Set(existingCerts.map(c => c.certificateNumber?.trim().toUpperCase()));
    result.forEach(r => takenSet.add(r.certificateNumber.trim().toUpperCase()));

    for (const data of chunk) {
      let certNumber = data.certificateNumber?.trim();
      if (!certNumber || takenSet.has(certNumber.toUpperCase())) {
        certNumber = generateNextCertificateNumber(data.documentType || 'diplom', [...existingCerts, ...result]);
      }
      takenSet.add(certNumber.toUpperCase());

      const ref = doc(collection(db, 'certificates'));

      const cert: CertificateItem = {
        id: ref.id,
        certificateNumber: certNumber,
        title: data.title,
        eventTitle: data.eventTitle,
        studentId: data.studentId,
        studentName: data.studentName,
        organizationName: data.organizationName || 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
        issueDate: data.issueDate,
        status: 'Tasdiqlangan',
        isOfficialGenerated: true,
        createdAt: new Date().toISOString(),
        ...(data.documentType ? { documentType: data.documentType } : {}),
        ...(data.subtitle ? { subtitle: data.subtitle } : {}),
        ...(data.presentedToText ? { presentedToText: data.presentedToText } : {}),
        ...(data.description ? { description: data.description } : {}),
        ...(data.competitionName ? { competitionName: data.competitionName } : {}),
        ...(data.nomination ? { nomination: data.nomination } : {}),
        ...(data.additionalNote ? { additionalNote: data.additionalNote } : {}),
        ...(data.confirmationText ? { confirmationText: data.confirmationText } : {}),
        ...(data.decisionNumber ? { decisionNumber: data.decisionNumber } : {}),
        ...(data.awardLevel ? { awardLevel: data.awardLevel } : {}),
        ...(data.signatoryDegree ? { signatoryDegree: data.signatoryDegree } : {}),
        ...(data.verificationUrl ? { verificationUrl: data.verificationUrl } : {}),
        ...(data.footerText ? { footerText: data.footerText } : {}),
        ...(data.additionalSignatureText ? { additionalSignatureText: data.additionalSignatureText } : {}),
        ...(data.signatoryName ? { signatoryName: data.signatoryName } : {}),
        ...(data.signatoryRole ? { signatoryRole: data.signatoryRole } : {}),
        ...(data.studentDirection ? { studentDirection: data.studentDirection } : {}),
        ...(data.designId ? { designId: data.designId } : {}),
        ...(data.backgroundPattern ? { backgroundPattern: data.backgroundPattern } : {}),
      };

      batch.set(ref, cert);
      result.push(cert);

      try {
        offlineStore.saveItem('certificates', cert);
      } catch (err) {
        console.warn('Error saving to offlineStore:', err);
      }
    }

    await withFirestoreTimeout(
      batch.commit(),
      25000,
      'Sertifikatlarni ommaviy saqlashda xatolik yuz berdi.'
    );
  }

  const sampleDocType = items[0]?.documentType === 'diplom' ? 'diplom' : 'sertifikat';
  await logAuditAction(
    { id: actorId, fullName: actorName, role: 'admin' },
    `Ommaviy ${sampleDocType}lar rasmiylashtirildi`,
    'certificates',
    'bulk_create',
    `Jami ${result.length} ta rasmiy ${sampleDocType} yaratildi.`
  );

  return result;
}

/**
 * Admin updates student full profile, password and photoURL/avatarUrl
 */
export async function updateStudentFullByAdmin(
  actor: { id: string; fullName: string; role: UserRole },
  studentId: string,
  data: {
    fullName: string;
    phone: string;
    course: number;
    group: string;
    facultyOrField: string;
    supervisorId: string;
    customSupervisorName?: string;
    avatarUrl?: string;
    photoURL?: string;
    newPassword?: string;
  }
): Promise<void> {
  if (actor.role !== 'admin' && actor.role !== 'superAdmin') {
    throw new Error("Faqat Admin yoki Super Admin talaba ma'lumotlarini tahrirlashi mumkin.");
  }

  const studentRef = doc(db, 'students', studentId);
  const localStudent = offlineStore.getById('students', studentId);
  let currentStudent: StudentProfile | null = localStudent || null;

  if (!currentStudent) {
    try {
      const studentSnap = await getDoc(studentRef);
      if (studentSnap.exists()) {
        currentStudent = studentSnap.data() as StudentProfile;
      }
    } catch (e) {
      if (!isQuotaOrOfflineError(e)) throw e;
    }
  }

  if (!currentStudent) {
    throw new Error("Talaba profili topilmadi.");
  }

  const normalizedPhone = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalizedPhone)) {
    throw new Error("Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67");
  }

  // If phone changed, verify uniqueness
  if (normalizedPhone !== currentStudent.phone) {
    const existingUserWithPhone = offlineStore.findUserByPhone(normalizedPhone);
    if (existingUserWithPhone && existingUserWithPhone.id !== currentStudent.userId) {
      throw new Error("Ushbu telefon raqam bilan tizimda boshqa foydalanuvchi mavjud.");
    }
  }

  if (!isValidDirection(data.facultyOrField)) {
    throw new Error("Noto'g'ri ta'lim yo'nalishi. Faqat rasmiy 18 ta yo'nalishdan birini tanlang.");
  }

  const studentUpdates: Partial<StudentProfile> = {
    fullName: data.fullName.trim(),
    phone: normalizedPhone,
    course: Number(data.course),
    group: data.group.trim().toUpperCase(),
    facultyOrField: canonicalizeDirection(data.facultyOrField),
    supervisorId: data.supervisorId || '',
    customSupervisorName: data.customSupervisorName?.trim() || '',
    updatedAt: new Date().toISOString(),
  };

  if (data.avatarUrl !== undefined) {
    studentUpdates.avatarUrl = data.avatarUrl;
    studentUpdates.photoURL = data.avatarUrl;
  }

  // 1. Save immediately to offlineStore and IndexedDB
  offlineStore.saveItem('students', {
    ...currentStudent,
    ...studentUpdates,
    id: studentId,
  });

  // 2. Persist to Firestore with quota error tolerance
  try {
    await withFirestoreTimeout(
      setDoc(studentRef, studentUpdates, { merge: true }),
      8000
    );
  } catch (err: any) {
    if (!isQuotaOrOfflineError(err)) {
      throw err;
    }
    console.warn('Firestore updateStudentProfile saved locally due to quota/offline:', err);
  }

  // Update corresponding user document if exists
  if (currentStudent.userId) {
    const userRef = doc(db, 'users', currentStudent.userId);
    const localUser = offlineStore.getById('users', currentStudent.userId);
    let userExists = Boolean(localUser);
    if (!userExists) {
      try {
        const uSnap = await getDoc(userRef);
        userExists = uSnap.exists();
      } catch (e) {
        if (!isQuotaOrOfflineError(e)) throw e;
      }
    }

    if (userExists) {
      const userUpdates: any = {
        fullName: data.fullName.trim(),
        phone: normalizedPhone,
        updatedAt: new Date().toISOString(),
      };

      if (data.avatarUrl !== undefined) {
        userUpdates.avatarUrl = data.avatarUrl;
        userUpdates.photoURL = data.avatarUrl;
      }

      // If new password provided, safely hash and update
      if (data.newPassword && data.newPassword.trim().length > 0) {
        if (data.newPassword.trim().length < 6) {
          throw new Error("Yangi parol kamida 6 ta belgidan iborat bo'lishi kerak.");
        }
        const salt = generateSalt();
        const passwordHash = await hashPassword(data.newPassword.trim(), salt);
        userUpdates.passwordHash = passwordHash;
        userUpdates.salt = salt;

        await logAuditAction(
          actor,
          "student password updated",
          'users',
          currentStudent.userId,
          `Admin (${actor.fullName}) tomonidan talaba (${data.fullName}) hisobining paroli yangilandi.`
        );
      }

      if (localUser) {
        offlineStore.saveItem('users', {
          ...localUser,
          ...userUpdates,
        });
      }

      try {
        await setDoc(userRef, userUpdates, { merge: true });
      } catch (err: any) {
        if (!isQuotaOrOfflineError(err)) {
          console.warn('User doc update error:', err);
        }
      }
    }
  }

  // Audit log: student profile updated
  await logAuditAction(
    actor,
    "student profile updated",
    'students',
    studentId,
    `Admin (${actor.fullName}) tomonidan talaba anketasi yangilandi: ${data.fullName}`
  );

  // Audit log: profile photo updated
  if (data.avatarUrl !== undefined && data.avatarUrl !== currentStudent.avatarUrl) {
    await logAuditAction(
      actor,
      "profile photo updated",
      'students',
      studentId,
      data.avatarUrl
        ? `Admin (${actor.fullName}) tomonidan talaba (${data.fullName}) profil rasmi yangilandi.`
        : `Admin (${actor.fullName}) tomonidan talaba (${data.fullName}) profil rasmi o'chirildi.`
    );
  }
}

/**
 * Admin updates supervisor full profile, password and photoURL/avatarUrl
 */
export async function updateSupervisorFullByAdmin(
  actor: { id: string; fullName: string; role: UserRole },
  supervisorId: string,
  data: {
    fullName: string;
    phone: string;
    email: string;
    position: string;
    academicDegree: string;
    department: string;
    avatarUrl?: string;
    photoURL?: string;
    newPassword?: string;
  }
): Promise<void> {
  if (actor.role !== 'admin' && actor.role !== 'superAdmin') {
    throw new Error("Faqat Admin yoki Super Admin ilmiy rahbar ma'lumotlarini tahrirlashi mumkin.");
  }

  const supRef = doc(db, 'supervisors', supervisorId);
  const supSnap = await getDoc(supRef);
  if (!supSnap.exists()) {
    throw new Error("Ilmiy rahbar topilmadi.");
  }
  const currentSup = supSnap.data() as SupervisorProfile;

  const normalizedPhone = normalizePhone(data.phone);

  const supUpdates: Partial<SupervisorProfile> = {
    fullName: data.fullName.trim(),
    phone: normalizedPhone,
    email: data.email.trim(),
    position: data.position.trim(),
    academicDegree: data.academicDegree.trim(),
    department: data.department.trim(),
    updatedAt: new Date().toISOString(),
  };

  if (data.avatarUrl !== undefined) {
    supUpdates.avatarUrl = data.avatarUrl;
    supUpdates.photoURL = data.avatarUrl;
  }

  let targetUserId = currentSup.userId;

  // Handle users collection account & password
  if (targetUserId) {
    const userRef = doc(db, 'users', targetUserId);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const userUpdates: any = {
        fullName: data.fullName.trim(),
        phone: normalizedPhone,
        updatedAt: new Date().toISOString(),
      };
      if (data.avatarUrl !== undefined) {
        userUpdates.avatarUrl = data.avatarUrl;
        userUpdates.photoURL = data.avatarUrl;
      }
      if (data.newPassword && data.newPassword.trim().length > 0) {
        if (data.newPassword.trim().length < 6) {
          throw new Error("Yangi parol kamida 6 ta belgidan iborat bo'lishi kerak.");
        }
        const salt = generateSalt();
        const passwordHash = await hashPassword(data.newPassword.trim(), salt);
        userUpdates.passwordHash = passwordHash;
        userUpdates.salt = salt;

        await logAuditAction(
          actor,
          "supervisor password updated",
          'users',
          targetUserId,
          `Admin (${actor.fullName}) tomonidan ilmiy rahbar (${data.fullName}) paroli yangilandi.`
        );
      }
      await setDoc(userRef, userUpdates, { merge: true });
    }
  } else if (data.newPassword && data.newPassword.trim().length > 0) {
    // Supervisor had no userId, but admin set a password -> create login account
    if (data.newPassword.trim().length < 6) {
      throw new Error("Yangi parol kamida 6 ta belgidan iborat bo'lishi kerak.");
    }

    // Check if user account with phone already exists
    const qPhone = query(collection(db, 'users'), where('phone', '==', normalizedPhone), limit(1));
    const snapPhone = await getDocs(qPhone);

    const salt = generateSalt();
    const passwordHash = await hashPassword(data.newPassword.trim(), salt);

    if (!snapPhone.empty) {
      const existingUser = snapPhone.docs[0];
      targetUserId = existingUser.id;
      await setDoc(
        existingUser.ref,
        {
          fullName: data.fullName.trim(),
          phone: normalizedPhone,
          passwordHash,
          salt,
          role: 'supervisor',
          isActive: true,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } else {
      const newUserRef = doc(collection(db, 'users'));
      targetUserId = newUserRef.id;
      const newUser: UserAccount = {
        id: targetUserId,
        fullName: data.fullName.trim(),
        phone: normalizedPhone,
        passwordHash,
        salt,
        role: 'supervisor',
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      if (data.avatarUrl) {
        newUser.avatarUrl = data.avatarUrl;
        newUser.photoURL = data.avatarUrl;
      }
      await setDoc(newUserRef, newUser);
    }

    supUpdates.userId = targetUserId;

    await logAuditAction(
      actor,
      "supervisor password updated",
      'users',
      targetUserId,
      `Admin (${actor.fullName}) tomonidan ilmiy rahbar (${data.fullName}) uchun yangi login hisobi va paroli sozlandi.`
    );
  }

  await setDoc(supRef, supUpdates, { merge: true });

  // Audit log: supervisor profile updated
  await logAuditAction(
    actor,
    "supervisor profile updated",
    'supervisors',
    supervisorId,
    `Admin (${actor.fullName}) tomonidan ilmiy rahbar ma'lumotlari yangilandi: ${data.fullName}`
  );

  // Audit log: profile photo updated
  if (data.avatarUrl !== undefined && data.avatarUrl !== currentSup.avatarUrl) {
    await logAuditAction(
      actor,
      "profile photo updated",
      'supervisors',
      supervisorId,
      data.avatarUrl
        ? `Admin (${actor.fullName}) tomonidan ilmiy rahbar (${data.fullName}) profil rasmi yangilandi.`
        : `Admin (${actor.fullName}) tomonidan ilmiy rahbar (${data.fullName}) profil rasmi o'chirildi.`
    );
  }
}

/**
 * Student updates own profile photo
 */
export async function updateStudentSelfProfilePhoto(
  studentId: string,
  userId: string,
  photoUrl: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const studentRef = doc(db, 'students', studentId);
  await setDoc(
    studentRef,
    {
      id: studentId,
      userId: userId || studentId,
      fullName: actor.fullName,
      avatarUrl: photoUrl,
      photoURL: photoUrl,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  if (userId) {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        avatarUrl: photoUrl,
        photoURL: photoUrl,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  await logAuditAction(
    actor,
    "profile photo updated",
    'students',
    studentId,
    photoUrl
      ? `Talaba (${actor.fullName}) o'z profil rasmini yangiladi.`
      : `Talaba (${actor.fullName}) o'z profil rasmini o'chirdi.`
  );
}

/**
 * Supervisor updates own profile photo
 */
export async function updateSupervisorSelfProfilePhoto(
  supervisorId: string,
  userId: string | undefined,
  photoUrl: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const supRef = doc(db, 'supervisors', supervisorId);
  await setDoc(
    supRef,
    {
      id: supervisorId,
      userId: userId || supervisorId,
      fullName: actor.fullName,
      avatarUrl: photoUrl,
      photoURL: photoUrl,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  if (userId) {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        avatarUrl: photoUrl,
        photoURL: photoUrl,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  await logAuditAction(
    actor,
    "profile photo updated",
    'supervisors',
    supervisorId,
    photoUrl
      ? `Ilmiy rahbar (${actor.fullName}) o'z profil rasmini yangiladi.`
      : `Ilmiy rahbar (${actor.fullName}) o'z profil rasmini o'chirdi.`
  );
}

/**
 * Revokes an issued certificate / diploma with reason. Status changes to 'Bekor qilingan'
 */
export async function revokeCertificate(
  id: string,
  reason: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'certificates', id);
  const revokedAt = new Date().toISOString();
  const updatePayload = {
    status: 'Bekor qilingan' as const,
    isRevoked: true,
    revokedAt,
    revokedBy: actor.fullName,
    revokedReason: reason.trim() || 'Ma’muriyat qarori bilan bekor qilindi',
    revokeReason: reason.trim() || 'Ma’muriyat qarori bilan bekor qilindi',
    updatedAt: revokedAt,
  };

  try {
    const existing = offlineStore.getById('certificates', id) || {};
    offlineStore.saveItem('certificates', {
      ...existing,
      id,
      ...updatePayload,
    });
  } catch (err) {
    console.warn('offlineStore save note:', err);
  }

  try {
    await withFirestoreTimeout(
      setDoc(ref, updatePayload, { merge: true }),
      8000,
      'Sertifikatni bekor qilishda xatolik yuz berdi.'
    );
  } catch (err) {
    console.warn('Firestore revokeCertificate note (saved to offline store):', err);
  }

  await logAuditAction(
    actor,
    "Sertifikat bekor qilindi (Revoked)",
    'certificates',
    id,
    `Sertifikat bekor qilindi. Sabab: ${reason || 'Ko‘rsatilmagan'}`
  );
}

/**
 * Full update of certificate or diploma details by admin
 */
export async function updateCertificateDetails(
  id: string,
  updates: Partial<CertificateItem>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'certificates', id);
  const now = new Date().toISOString();
  const cleanUpdates: any = {
    ...updates,
    updatedAt: now,
  };
  delete cleanUpdates.id;

  // 1. Immediately update offlineStore so all UI lists, verification views and previews reflect changes with 0ms latency
  try {
    const existing = offlineStore.getById('certificates', id) || {};
    const updatedCert: CertificateItem = {
      ...existing,
      id,
      ...cleanUpdates,
    };
    offlineStore.saveItem('certificates', updatedCert);
  } catch (storeErr) {
    console.warn('offlineStore save note:', storeErr);
  }

  // 2. Persist to Firestore with merge: true (handles existing and migrated certificates reliably)
  try {
    await withFirestoreTimeout(
      setDoc(ref, cleanUpdates, { merge: true }),
      8000,
      'Sertifikat ma’lumotlarini yangilashda xatolik yuz berdi.'
    );
  } catch (firestoreErr) {
    console.warn('Firestore update note (saved to offline store):', firestoreErr);
  }

  // 3. Log audit action
  await logAuditAction(
    actor,
    "Sertifikat tahrirlandi",
    'certificates',
    id,
    `Sertifikat ma’lumotlari yangilandi: ${updates.certificateNumber || id}`
  );
}

/**
 * Generic Soft-delete: Moves record to trash without deleting from production Firestore!
 */
export async function softDeleteDocument(
  collectionName: string,
  id: string,
  entityLabel: string,
  actor: { id: string; fullName: string; role: UserRole } | any
): Promise<void> {
  const ref = doc(db, collectionName, id);
  const now = new Date().toISOString();

  let actorName = 'Admin';
  if (typeof actor === 'string') {
    actorName = actor;
  } else if (actor && typeof actor === 'object') {
    actorName = actor.fullName || actor.name || actor.id || 'Admin';
  }

  offlineStore.deleteItem(collectionName as any, id, true);

  await persistSetWithOutbox(
    collectionName,
    id,
    {
      isDeleted: true,
      deletedAt: now,
      deletedBy: actorName,
      updatedAt: now,
    },
    true,
    5000
  );

  const actorObj =
    actor && typeof actor === 'object' && actor.id
      ? actor
      : { id: 'admin', fullName: actorName, role: 'admin' as UserRole };

  await logAuditAction(
    actorObj,
    `${entityLabel} o'chirildi (Soft delete)`,
    collectionName,
    id,
    `${entityLabel} chiqindilar qutisiga o'tkazildi.`
  );
}

/**
 * Generic Restore: Recovers soft-deleted record from trash
 */
export async function restoreDocument(
  collectionName: string,
  id: string,
  entityLabel: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  notifyCollectionMutated(collectionName);
  const ref = doc(db, collectionName, id);
  const now = new Date().toISOString();

  offlineStore.saveItem(collectionName as any, {
    id,
    isDeleted: false,
    deletedAt: null,
    deletedBy: null,
    updatedAt: now,
  });

  try {
    await withFirestoreTimeout(
      updateDoc(ref, {
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        updatedAt: now,
      }),
      4000,
      `${entityLabel}ni tiklashda xatolik yuz berdi.`
    );
  } catch (err) {
    console.warn(`Firestore restoreDocument note for ${collectionName}/${id}:`, err);
  }

  // If restoring a student or supervisor, also restore and reactivate the linked user account
  try {
    if (collectionName === 'students') {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const sData = snap.data();
        if (sData?.userId) {
          offlineStore.saveItem('users', {
            id: sData.userId,
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            isActive: true,
            updatedAt: now,
          });
          await updateDoc(doc(db, 'users', sData.userId), {
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            isActive: true,
            updatedAt: now,
          }).catch(() => {});
        }
      }
    } else if (collectionName === 'supervisors') {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const supData = snap.data();
        if (supData?.userId) {
          offlineStore.saveItem('users', {
            id: supData.userId,
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            isActive: true,
            updatedAt: now,
          });
          await updateDoc(doc(db, 'users', supData.userId), {
            isDeleted: false,
            deletedAt: null,
            deletedBy: null,
            isActive: true,
            updatedAt: now,
          }).catch(() => {});
        }
      }
    }
  } catch (linkErr) {
    console.warn('Restoring linked user account non-fatal warning:', linkErr);
  }

  await logAuditAction(
    actor,
    `${entityLabel} qayta tiklandi`,
    collectionName,
    id,
    `${entityLabel} chiqindilar qutisidan qayta tiklandi.`
  );
}

/**
 * Permanent delete: Super Admin or Admin
 */
export async function permanentDeleteDocument(
  collectionName: string,
  id: string,
  entityLabel: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Super Admin yoki Admin butunlay o'chira oladi!");
  }

  offlineStore.deleteItem(collectionName as any, id, false);

  const ref = doc(db, collectionName, id);

  // If student or supervisor, also delete linked user account from users collection
  try {
    if (collectionName === 'students' || collectionName === 'supervisors') {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data();
        if (data?.userId && data.userId !== actor.id) {
          offlineStore.deleteItem('users', data.userId, false);
          await deleteDoc(doc(db, 'users', data.userId)).catch(() => {});
        }
      }
    }
  } catch (linkErr) {
    console.warn('Non-fatal error deleting linked user document:', linkErr);
  }

  try {
    await withFirestoreTimeout(
      deleteDoc(ref),
      4000,
      `${entityLabel}ni butunlay o'chirishda xatolik yuz berdi.`
    );
  } catch (err) {
    console.warn('Firestore permanentDeleteDocument note:', err);
  }

  await logAuditAction(
    actor,
    `${entityLabel} butunlay o'chirildi (Permanent delete)`,
    collectionName,
    id,
    `${entityLabel} bazadan butunlay tozalandi.`
  );
}

/**
 * Permanently purges multiple or all soft-deleted documents from Firestore.
 * Handles students, supervisors, projects, certificates, achievements, events, announcements, users.
 * Uses writeBatch with chunking for high performance and atomicity.
 */
export async function emptyTrashPermanently(
  items: { collectionName: string; id: string; categoryLabel?: string; title?: string }[],
  actor: { id: string; fullName: string; role: UserRole },
  scopeDescription: string = "Chiqindilar qutisi butunlay bo'shatildi"
): Promise<{ deletedCount: number }> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Super Admin yoki Admin chiqindi qutisini bo'shata oladi!");
  }

  if (!items || items.length === 0) {
    return { deletedCount: 0 };
  }

  // Filter out actor's own user record to prevent accidental self-deletion
  const safeItems = items.filter(
    item => !(item.collectionName === 'users' && item.id === actor.id)
  );

  // If deleting all trash or if students/supervisors are in the batch, clean up linked & orphaned soft-deleted user docs
  const additionalUserDocIds = new Set<string>();
  const isFullPurge = scopeDescription.toLowerCase().includes('barcha') || scopeDescription.toLowerCase().includes('butunlay');

  if (isFullPurge) {
    try {
      const deletedUsersSnap = await getDocs(query(collection(db, 'users'), where('isDeleted', '==', true)));
      deletedUsersSnap.forEach(d => {
        if (d.id !== actor.id) {
          additionalUserDocIds.add(d.id);
        }
      });
    } catch (err) {
      console.warn('Non-fatal error querying soft-deleted users in emptyTrashPermanently:', err);
    }
  }

  for (const uid of additionalUserDocIds) {
    if (!safeItems.some(i => i.collectionName === 'users' && i.id === uid)) {
      safeItems.push({ collectionName: 'users', id: uid, categoryLabel: 'Hisob' });
    }
  }

  // Immediately remove from offlineStore so local UI and IndexedDB update instantly
  try {
    offlineStore.deleteItemsBatch(
      safeItems.map(i => ({ collectionName: i.collectionName as any, id: i.id })),
      false
    );
  } catch (storeErr) {
    console.warn('offlineStore deleteItemsBatch error:', storeErr);
  }

  let deletedCount = 0;
  const CHUNK_SIZE = 300; // Well below 500 limit for Firestore writeBatch

  for (let i = 0; i < safeItems.length; i += CHUNK_SIZE) {
    const chunk = safeItems.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const docRef = doc(db, item.collectionName, item.id);
      batch.delete(docRef);
    }

    try {
      await withFirestoreTimeout(
        batch.commit(),
        10000,
        "Chiqindilarni butunlay tozalashda xatolik yuz berdi."
      );
    } catch (batchErr) {
      console.warn("Firestore batch delete warning (offline or network):", batchErr);
    }
    deletedCount += chunk.length;
  }

  await logAuditAction(
    actor,
    "Chiqindilar qutisi butunlay bo'shatildi (Purge All Trash)",
    'trash',
    'bulk_purge',
    `${scopeDescription}. Jami ${deletedCount} ta yozuv Firestore bazasidan butunlay tozalandi.`
  );

  return { deletedCount };
}

/**
 * Recovers multiple soft-deleted documents from trash in batch.
 */
export async function restoreDocumentsBatch(
  items: { collectionName: string; id: string; categoryLabel?: string; title?: string }[],
  actor: { id: string; fullName: string; role: UserRole }
): Promise<{ restoredCount: number }> {
  if (!items || items.length === 0) return { restoredCount: 0 };
  const now = new Date().toISOString();
  let restoredCount = 0;
  const CHUNK_SIZE = 300;

  // Immediately update local offlineStore for instant UI refresh
  for (const item of items) {
    const existing = offlineStore.getById(item.collectionName as any, item.id);
    if (existing) {
      offlineStore.saveItem(item.collectionName as any, {
        ...existing,
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        updatedAt: now,
      });
    }
  }

  // Gather any linked user account IDs for students or supervisors to restore them together
  const linkedUserIdsToRestore = new Set<string>();
  for (const item of items) {
    if (item.collectionName === 'students' || item.collectionName === 'supervisors') {
      try {
        const snap = await getDoc(doc(db, item.collectionName, item.id));
        if (snap.exists()) {
          const data = snap.data();
          if (data?.userId) {
            linkedUserIdsToRestore.add(data.userId);
            const existingU = offlineStore.getById('users', data.userId);
            if (existingU) {
              offlineStore.saveItem('users', {
                ...existingU,
                isDeleted: false,
                deletedAt: null,
                deletedBy: null,
                isActive: true,
                updatedAt: now,
              });
            }
          }
        }
      } catch (err) {
        console.warn('Non-fatal error gathering linked user for batch restore:', err);
      }
    }
  }

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const docRef = doc(db, item.collectionName, item.id);
      batch.update(docRef, {
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        updatedAt: now,
      });
    }

    for (const uid of linkedUserIdsToRestore) {
      const userRef = doc(db, 'users', uid);
      batch.update(userRef, {
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        isActive: true,
        updatedAt: now,
      });
    }

    try {
      await withFirestoreTimeout(
        batch.commit(),
        10000,
        "Hujjatlarni ommaviy qayta tiklashda xatolik yuz berdi."
      );
    } catch (batchErr) {
      console.warn("Firestore batch restore warning (offline or network):", batchErr);
    }
    restoredCount += chunk.length;
  }

  await logAuditAction(
    actor,
    "Chiqindilar qutisidan ommaviy tiklandi",
    'trash',
    'bulk_restore',
    `Jami ${restoredCount} ta yozuv chiqindilar qutisidan qayta tiklandi.`
  );

  return { restoredCount };
}

/**
 * Full update of Student profile by Admin
 */
export async function updateStudentProfileFull(
  studentId: string,
  updates: Partial<StudentProfile>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'students', studentId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'Talaba ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  // If fullName or phone updated, synchronize users collection if userId exists
  if (updates.userId && (updates.fullName || updates.phone)) {
    try {
      const userRef = doc(db, 'users', updates.userId);
      const userUpdates: any = {};
      if (updates.fullName) userUpdates.fullName = updates.fullName;
      if (updates.phone) userUpdates.phone = updates.phone;
      await updateDoc(userRef, userUpdates);
    } catch {
      // Non-blocking if user doc missing
    }
  }

  await logAuditAction(
    actor,
    "Talaba profili tahrirlandi",
    'students',
    studentId,
    `Talaba ma’lumotlari yangilandi: ${updates.fullName || studentId}`
  );
}

/**
 * Full update of Supervisor profile by Admin
 */
export async function updateSupervisorProfileFull(
  supervisorId: string,
  updates: Partial<SupervisorProfile>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'supervisors', supervisorId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'Ilmiy rahbar ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    "Ilmiy rahbar profili tahrirlandi",
    'supervisors',
    supervisorId,
    `Ilmiy rahbar yangilandi: ${updates.fullName || supervisorId}`
  );
}

/**
 * Toggle supervisor active/block status
 */
export async function toggleSupervisorStatus(
  supervisorId: string,
  isActive: boolean,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'supervisors', supervisorId);
  await withFirestoreTimeout(
    updateDoc(ref, {
      isActive,
      updatedAt: new Date().toISOString(),
    }),
    12000,
    'Holatni o‘zgartirishda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    isActive ? "Ilmiy rahbar faollashtirildi" : "Ilmiy rahbar faolsizlantirildi",
    'supervisors',
    supervisorId,
    `Ilmiy rahbar holati: ${isActive ? 'Faol' : 'Nofaol'}`
  );
}

/**
 * Full update of Project / Startup details
 */
export async function updateProjectDetails(
  projectId: string,
  updates: Partial<ProjectOrStartup>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'projects', projectId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'Loyiha ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    "Loyiha tahrirlandi",
    'projects',
    projectId,
    `Loyiha ma’lumotlari yangilandi: ${updates.title || projectId}`
  );
}

/**
 * Full update of Achievement details
 */
export async function updateAchievementDetails(
  achievementId: string,
  updates: Partial<Achievement>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'achievements', achievementId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'Yutuq ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    "Yutuq tahrirlandi",
    'achievements',
    achievementId,
    `Yutuq ma’lumotlari yangilandi: ${updates.title || achievementId}`
  );
}

/**
 * Full update of Event details
 */
export async function updateEventDetails(
  eventId: string,
  updates: Partial<EventItem>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'events', eventId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'Tadbir ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    "Tadbir tahrirlandi",
    'events',
    eventId,
    `Tadbir ma’lumotlari yangilandi: ${updates.title || eventId}`
  );
}

/**
 * Update competition application review status
 */
export async function updateCompetitionApplicationStatus(
  registrationId: string,
  status: 'Tasdiqlangan' | 'Rad etilgan' | 'Kutilmoqda',
  notes: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'eventRegistrations', registrationId);
  const now = new Date().toISOString();
  await withFirestoreTimeout(
    updateDoc(ref, {
      applicationStatus: status,
      status: status === 'Tasdiqlangan' ? 'Tasdiqlangan' : status === 'Rad etilgan' ? 'Bekor qilingan' : 'Kutilmoqda',
      reviewNotes: notes.trim(),
      reviewedAt: now,
      reviewedBy: actor.id,
    }),
    12000,
    'Ariza holatini yangilashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    `Tanlov arizasi: ${status}`,
    'eventRegistrations',
    registrationId,
    `Ariza holati ${status} qilindi. Izoh: ${notes || 'Mavjud emas'}`
  );
}

/**
 * Full update of Announcement details
 */
export async function updateAnnouncementDetails(
  announcementId: string,
  updates: Partial<Announcement>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'announcements', announcementId);
  const cleanUpdates: any = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  delete cleanUpdates.id;

  await withFirestoreTimeout(
    updateDoc(ref, cleanUpdates),
    12000,
    'E’lon ma’lumotlarini saqlashda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    "E’lon tahrirlandi",
    'announcements',
    announcementId,
    `E’lon yangilandi: ${updates.title || announcementId}`
  );
}

/**
 * Toggle Announcement publish status
 */
export async function toggleAnnouncementPublish(
  announcementId: string,
  isPublished: boolean,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const ref = doc(db, 'announcements', announcementId);
  await withFirestoreTimeout(
    updateDoc(ref, {
      isPublished,
      updatedAt: new Date().toISOString(),
    }),
    12000,
    'E’lon holatini o‘zgartirishda xatolik yuz berdi.'
  );

  await logAuditAction(
    actor,
    isPublished ? "E’lon chop etildi" : "E’lon qoralamaga o‘tkazildi",
    'announcements',
    announcementId,
    `E’lon holati: ${isPublished ? 'Chop etilgan' : 'Qoralama'}`
  );
}

/**
 * Saves the Admin-designated Top 3 Active Students for the home page.
 * Updates the student records with isTopStudent, topStudentRank, and topStudentReason,
 * and clears any previously designated students who are no longer in the top 3.
 */
export async function saveTopActiveStudents(
  assignments: TopStudentAssignment[],
  allStudents: StudentProfile[],
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const timestamp = new Date().toISOString();

  // 1. Find all students who are currently marked as top students
  const currentlyTopStudents = allStudents.filter(s => s.isTopStudent);
  const assignedIds = new Set(assignments.map(a => a.studentId));

  // 2. Clear students who are no longer in the top list
  for (const prev of currentlyTopStudents) {
    if (!assignedIds.has(prev.id)) {
      // Update local offline store immediately
      offlineStore.saveItem('students', {
        ...prev,
        isTopStudent: false,
        topStudentRank: 0,
        topStudentReason: '',
        updatedAt: timestamp,
      });

      try {
        const sRef = doc(db, 'students', prev.id);
        await withFirestoreTimeout(
          setDoc(
            sRef,
            {
              isTopStudent: false,
              topStudentRank: 0,
              topStudentReason: '',
              updatedAt: timestamp,
            },
            { merge: true }
          ),
          8000
        );
      } catch (err: any) {
        // If document does not exist in Firestore or was deleted, ignore so it doesn't block the save flow
        console.warn(`Could not clear top status on Firestore student ${prev.id}:`, err?.message || err);
      }
    }
  }

  // 3. Update designated students
  for (const assign of assignments) {
    if (!assign.studentId) continue;
    const targetStudent = allStudents.find(s => s.id === assign.studentId);

    // Update local store immediately so UI updates with zero latency
    if (targetStudent) {
      offlineStore.saveItem('students', {
        ...targetStudent,
        isTopStudent: true,
        topStudentRank: assign.rank,
        topStudentReason: assign.reason?.trim() || '',
        topStudentAssignedAt: timestamp,
        topStudentAssignedBy: actor.fullName,
        updatedAt: timestamp,
      });
    }

    try {
      const sRef = doc(db, 'students', assign.studentId);
      await withFirestoreTimeout(
        setDoc(
          sRef,
          {
            ...(targetStudent ? removeUndefinedFields(targetStudent) : {}),
            isTopStudent: true,
            topStudentRank: assign.rank,
            topStudentReason: assign.reason?.trim() || '',
            topStudentAssignedAt: timestamp,
            topStudentAssignedBy: actor.fullName,
            updatedAt: timestamp,
          },
          { merge: true }
        ),
        8000
      );
    } catch (err: any) {
      console.warn(`Could not update top student in Firestore ${assign.studentId}:`, err?.message || err);
    }
  }

  // 4. Also store in settings/featuredStudents for system records
  try {
    const settingsRef = doc(db, 'settings', 'featuredStudents');
    await withFirestoreTimeout(
      setDoc(
        settingsRef,
        {
          id: 'featuredStudents',
          assignments,
          updatedAt: timestamp,
          updatedBy: actor.fullName,
          updatedById: actor.id,
        },
        { merge: true }
      ),
      8000
    );
    offlineStore.applyFeaturedStudents(assignments);
    notifyCollectionMutated('featuredStudents', { assignments });
  } catch (err: any) {
    console.warn('Could not save featuredStudents setting document:', err?.message || err);
  }

  // 5. Log audit action
  try {
    const summary = assignments
      .map(a => {
        const student = allStudents.find(s => s.id === a.studentId);
        return `${a.rank}-o‘rin: ${student?.fullName || a.studentId}`;
      })
      .join(', ');

    await logAuditAction(
      actor,
      "Eng faol talabalarni belgilash",
      'students',
      'featured',
      `Bosh sahifa uchun eng faol 3 ta talaba belgilandi: ${summary || 'Tozalandi'}`
    );
  } catch (err: any) {
    console.warn('Could not log audit action for top students:', err?.message || err);
  }
}

/**
 * Cooldown-gated fetcher for settings/featuredStudents (also hydrated via /api/public-feed)
 */
export function subscribeFeaturedStudents(
  onUpdate: (assignments: TopStudentAssignment[]) => void
): Unsubscribe {
  if (isWithinCooldown('featuredStudents', 'all', CATALOG_SYNC_COOLDOWN_MS)) {
    return () => {};
  }

  let cancelled = false;
  const syncKey = 'featuredStudents:all';
  if (!inFlightCollectionSyncs.has(syncKey)) {
    const syncPromise = (async () => {
      try {
        const settingsRef = doc(db, 'settings', 'featuredStudents');
        const snap = await withFirestoreTimeout(getDoc(settingsRef), 8000);
        if (!cancelled && snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data.assignments)) {
            offlineStore.applyFeaturedStudents(data.assignments);
            onUpdate(data.assignments);
          }
        }
        markCooldownSynced('featuredStudents', 'all', false);
      } catch (err) {
        handleSubscriptionError('featuredStudents', err);
      } finally {
        inFlightCollectionSyncs.delete(syncKey);
      }
    })();
    inFlightCollectionSyncs.set(syncKey, syncPromise);
  }

  return () => {
    cancelled = true;
  };
}

// ----------------- EXTRACURRICULAR CLUBS (TO'GARAKLAR) -----------------

export function subscribeClubs(
  onUpdate: (items: ClubItem[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  return subscribeDeltaCooldown<ClubItem>({
    collectionName: 'clubs',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(c => !c.isDeleted);
      active.sort((a, b) => (a.orderNumber || 999) - (b.orderNumber || 999));
      return active;
    },
    onUpdate,
    markDelta: true,
    onEmptyAfterSync: () => {
      if (scope?.role === 'admin' || scope?.role === 'superAdmin') {
        seedClubsToFirestoreIfEmpty().catch(err => {
          console.warn('Auto-seed clubs notice:', err);
        });
      }
    },
  });
}

export function subscribeClubEnrollments(
  onUpdate: (items: ClubEnrollment[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => list.filter(e => e.status !== 'Bekor qilingan');

  if (!scope?.userId) {
    return offlineStore.subscribe('clubEnrollments', list => onUpdate(sortAndFilter(list)));
  }
  if (scope.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('clubEnrollments', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey = scope.role === 'student' ? `stu_${scope.studentId}` : scope.role || 'auth';

  return subscribeDeltaCooldown<ClubEnrollment>({
    collectionName: 'clubEnrollments',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scope.role !== 'student',
    buildQuery: () => {
      if (scope.role === 'student' && scope.studentId) {
        return query(collection(db, 'clubEnrollments'), where('studentId', '==', scope.studentId));
      }
      return buildUnfilteredDeltaQuery('clubEnrollments', scopeKey);
    },
  });
}

export async function createClub(
  data: Omit<ClubItem, 'id' | 'createdAt' | 'enrolledStudentsCount'>,
  actor?: { id: string; fullName: string; role: UserRole }
): Promise<string> {
  const ref = doc(collection(db, 'clubs'));
  const nowIso = new Date().toISOString();
  const item: ClubItem = {
    ...data,
    id: ref.id,
    enrolledStudentsCount: 0,
    enrolledStudentIds: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const cleaned = removeUndefinedFields(item);
  offlineStore.saveItem('clubs', cleaned);
  await persistSetWithOutbox('clubs', ref.id, cleaned, false, 5000);

  if (actor) {
    await logAuditAction(
      actor,
      "Yangi to'garak yaratish",
      'clubs',
      ref.id,
      `Yangi to'garak qo'shildi: ${item.name} (${item.scheduleDescription})`
    );
  }

  return ref.id;
}

export async function updateClub(
  id: string,
  updates: Partial<ClubItem>,
  actor?: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const existing = offlineStore.getById('clubs', id) as ClubItem | undefined;

  const cleanedUpdates = removeUndefinedFields({
    ...updates,
    updatedAt: new Date().toISOString(),
  });

  if (existing) {
    offlineStore.saveItem('clubs', {
      ...existing,
      ...cleanedUpdates,
    });
  }

  await persistSetWithOutbox('clubs', id, cleanedUpdates, true, 5000);

  if (actor) {
    await logAuditAction(
      actor,
      "To'garakni tahrirlash",
      'clubs',
      id,
      `To'garak (${updates.name || existing?.name || id}) tahrirlandi.`
    );
  }
}

export async function deleteClub(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  await softDeleteDocument('clubs', id, "To'garak", actor);
}

export async function enrollInClub(
  clubId: string,
  student: {
    id: string;
    fullName: string;
    phone?: string;
    group?: string;
    facultyOrField?: string;
    course?: number;
  }
): Promise<string> {
  const existingClub = (offlineStore.getById('clubs', clubId) as ClubItem | undefined) ||
    INITIAL_CLUBS_DATA.find(c => c.id === clubId);

  const clubName = existingClub?.name || "To'garak";
  const ref = doc(collection(db, 'clubEnrollments'));
  const nowIso = new Date().toISOString();

  const enrollment: ClubEnrollment = {
    id: ref.id,
    clubId,
    clubName,
    studentId: student.id,
    studentName: student.fullName,
    studentPhone: student.phone || '',
    studentGroup: student.group || '',
    studentFaculty: student.facultyOrField || '',
    studentCourse: student.course,
    enrolledAt: nowIso,
    updatedAt: nowIso,
    status: 'Faol',
  } as ClubEnrollment;

  const cleanedEnrollment = removeUndefinedFields(enrollment);
  offlineStore.saveItem('clubEnrollments', cleanedEnrollment);

  // Update club attendee count & IDs
  if (existingClub) {
    const currentIds = Array.isArray(existingClub.enrolledStudentIds) ? existingClub.enrolledStudentIds : [];
    if (!currentIds.includes(student.id)) {
      const updatedIds = [...currentIds, student.id];
      const updatedClub = {
        ...existingClub,
        enrolledStudentIds: updatedIds,
        enrolledStudentsCount: updatedIds.length,
        updatedAt: nowIso,
      };
      offlineStore.saveItem('clubs', updatedClub);

      await persistSetWithOutbox(
        'clubs',
        clubId,
        {
          enrolledStudentIds: updatedIds,
          enrolledStudentsCount: updatedIds.length,
          updatedAt: nowIso,
        },
        true,
        5000
      );
    }
  }

  await persistSetWithOutbox('clubEnrollments', ref.id, cleanedEnrollment, false, 5000);

  return ref.id;
}

export async function unenrollFromClub(clubId: string, studentId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  // 1. Remove or cancel from clubEnrollments
  const allEnrollments = offlineStore.get('clubEnrollments');
  const target = allEnrollments.find(e => e.clubId === clubId && e.studentId === studentId);
  if (target) {
    const updated = { ...target, status: 'Bekor qilingan' as const, updatedAt: nowIso };
    offlineStore.saveItem('clubEnrollments', updated);
    await persistSetWithOutbox(
      'clubEnrollments',
      target.id,
      { status: 'Bekor qilingan', updatedAt: nowIso },
      true,
      5000
    );
  }

  // 2. Remove from club's attendee array
  const existingClub = offlineStore.getById('clubs', clubId) as ClubItem | undefined;
  if (existingClub) {
    const currentIds = (existingClub.enrolledStudentIds || []).filter(id => id !== studentId);
    const updatedClub = {
      ...existingClub,
      enrolledStudentIds: currentIds,
      enrolledStudentsCount: currentIds.length,
      updatedAt: nowIso,
    };
    offlineStore.saveItem('clubs', updatedClub);

    await persistSetWithOutbox(
      'clubs',
      clubId,
      {
        enrolledStudentIds: currentIds,
        enrolledStudentsCount: currentIds.length,
        updatedAt: nowIso,
      },
      true,
      5000
    );
  }
}

export async function seedClubsToFirestoreIfEmpty(): Promise<void> {
  try {
    const colRef = collection(db, 'clubs');
    const snap = await getDocs(colRef);
    const existingDocIds = new Set(snap.docs.map(d => d.id));

    // Batch write any missing initial clubs (e.g. clubs #37..#43)
    const missingClubs = INITIAL_CLUBS_DATA.filter(c => !existingDocIds.has(c.id));
    if (missingClubs.length === 0) return;

    const nowIso = new Date().toISOString();
    const batch = writeBatch(db);
    for (const club of missingClubs) {
      const docRef = doc(db, 'clubs', club.id);
      batch.set(docRef, removeUndefinedFields({ ...club, updatedAt: club.updatedAt || nowIso }), { merge: true });
    }
    await batch.commit();
    console.log(`${missingClubs.length} ta yangi rasmiy to'garak Firestore'ga muvaffaqiyatli saqlandi.`);
  } catch (err) {
    console.warn('seedClubsToFirestoreIfEmpty note:', err);
  }
}

// ============================================================================
// ONLINE OLYMPIADS & TESTING MODULE (QUOTA-OPTIMIZED & OUTBOX-BACKED)
// ============================================================================

export function subscribeOlympiadTests(onUpdate: (tests: OlympiadTest[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<OlympiadTest>({
    collectionName: 'olympiadTests',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(t => !t.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export function subscribeOlympiadAttempts(
  onUpdate: (attempts: OlympiadAttempt[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    const active = list.filter(a => !a.isDeleted);
    active.sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student' && !scope.studentId) {
    return offlineStore.subscribe('olympiadAttempts', list => onUpdate(sortAndFilter(list)));
  }
  if (scope?.role === 'supervisor' && !scope.supervisorId) {
    return offlineStore.subscribe('olympiadAttempts', list => onUpdate(sortAndFilter(list)));
  }
  if (scope?.role !== 'student' && scope?.role !== 'supervisor' && scope?.role !== 'admin' && scope?.role !== 'superAdmin') {
    return offlineStore.subscribe('olympiadAttempts', list => onUpdate(sortAndFilter(list)));
  }

  const scopeKey =
    scope.role === 'student'
      ? `stu_${scope.studentId}`
      : scope.role === 'supervisor'
      ? `sup_${scope.supervisorId}`
      : 'all';

  return subscribeDeltaCooldown<OlympiadAttempt>({
    collectionName: 'olympiadAttempts',
    scopeKey,
    cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
    sortAndFilter,
    onUpdate,
    markDelta: scopeKey === 'all',
    buildQuery: () => {
      if (scope.role === 'student' && scope.studentId) {
        return query(collection(db, 'olympiadAttempts'), where('studentId', '==', scope.studentId));
      }
      if (scope.role === 'supervisor' && scope.supervisorId) {
        return query(collection(db, 'olympiadAttempts'), where('supervisorId', '==', scope.supervisorId));
      }
      return buildUnfilteredDeltaQuery('olympiadAttempts', 'all');
    },
  });
}

export async function getOlympiadLeaderboard(olympiadId: string): Promise<OlympiadAttempt[]> {
  const sortLeaderboard = (items: OlympiadAttempt[]) => {
    const bestByStudent = new Map<string, OlympiadAttempt>();
    for (const a of items) {
      if (a.isDeleted || a.olympiadId !== olympiadId) continue;
      const existing = bestByStudent.get(a.studentId);
      if (!existing) {
        bestByStudent.set(a.studentId, a);
      } else if (existing.status === 'Bekor qilingan' && a.status !== 'Bekor qilingan') {
        bestByStudent.set(a.studentId, a);
      } else if (
        a.status !== 'Bekor qilingan' &&
        (a.score > existing.score || (a.score === existing.score && a.timeSpentSeconds < existing.timeSpentSeconds))
      ) {
        bestByStudent.set(a.studentId, a);
      }
    }

    return Array.from(bestByStudent.values()).sort((a, b) => {
      if (a.status === 'Bekor qilingan' && b.status !== 'Bekor qilingan') return 1;
      if (b.status === 'Bekor qilingan' && a.status !== 'Bekor qilingan') return -1;
      if (b.score !== a.score) return b.score - a.score;
      if (b.percentage !== a.percentage) return b.percentage - a.percentage;
      if (a.flaggedForCheating !== b.flaggedForCheating) return a.flaggedForCheating ? 1 : -1;
      return a.timeSpentSeconds - b.timeSpentSeconds;
    });
  };

  const now = Date.now();
  const lastFetchedMs = lastLeaderboardFetchById.get(olympiadId) || 0;
  if (now - lastFetchedMs < LEADERBOARD_COOLDOWN_MS) {
    const cachedLocal = offlineStore.get('olympiadAttempts').filter(a => a.olympiadId === olympiadId && !a.isDeleted);
    if (cachedLocal.length > 0) {
      return sortLeaderboard(cachedLocal);
    }
  }

  // 1. Try 60s edge/RAM-cached leaderboard API so 200 students don't trigger 40,000+ Firestore reads
  if (typeof window !== 'undefined') {
    try {
      const resp = await fetch(
        `/api/public-feed?scope=leaderboard&olympiadId=${encodeURIComponent(olympiadId)}`,
        { method: 'GET' }
      );
      if (resp.ok) {
        const data: any = await resp.json();
        if (data?.ok && Array.isArray(data.attempts)) {
          if (data.attempts.length > 0) {
            offlineStore.syncFromFirestore('olympiadAttempts', data.attempts);
          }
          lastLeaderboardFetchById.set(olympiadId, Date.now());
          if (data.quotaLimited) {
            notifyQuotaState(true);
          } else {
            notifyQuotaState(false);
          }
          const merged = offlineStore
            .get('olympiadAttempts')
            .filter(a => a.olympiadId === olympiadId && !a.isDeleted);
          return sortLeaderboard(merged.length > 0 ? merged : (data.attempts as OlympiadAttempt[]));
        }
      }
    } catch {
      // Fall through to direct Firestore read only if endpoint unreachable
    }
  }

  try {
    const q = query(
      collection(db, 'olympiadAttempts'),
      where('olympiadId', '==', olympiadId),
      limit(250)
    );
    const snap = await withFirestoreTimeout(getDocs(q), 6000);
    const fetched: OlympiadAttempt[] = [];
    snap.forEach(d => {
      fetched.push({ id: d.id, ...d.data() } as OlympiadAttempt);
    });
    if (fetched.length > 0) {
      offlineStore.syncFromFirestore('olympiadAttempts', fetched);
    }
    lastLeaderboardFetchById.set(olympiadId, Date.now());
    const merged = offlineStore.get('olympiadAttempts').filter(a => a.olympiadId === olympiadId && !a.isDeleted);
    return sortLeaderboard(merged);
  } catch (err) {
    if (!isQuotaOrOfflineError(err)) {
      console.warn('getOlympiadLeaderboard notice (serving local cache):', err);
    }
    const local = offlineStore.get('olympiadAttempts').filter(a => a.olympiadId === olympiadId && !a.isDeleted);
    return sortLeaderboard(local);
  }
}

export async function createOlympiadTest(
  data: Omit<OlympiadTest, 'id' | 'createdAt' | 'updatedAt'>,
  actor: { id: string; fullName: string; role: UserRole },
  explicitId?: string
): Promise<OlympiadTest> {
  const ref = explicitId ? doc(db, 'olympiadTests', explicitId) : doc(collection(db, 'olympiadTests'));
  const nowIso = new Date().toISOString();
  const payload: OlympiadTest = {
    ...data,
    id: ref.id,
    createdBy: actor.id,
    createdByName: actor.fullName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const cleanPayload = removeUndefinedFields(payload) as OlympiadTest;
  offlineStore.saveItem('olympiadTests', cleanPayload);
  await persistSetWithOutbox('olympiadTests', ref.id, cleanPayload, false, 8000);

  await logAuditAction(
    actor,
    'Olimpiada testi yaratildi',
    'olympiads',
    ref.id,
    `Yangi online olimpiada: ${payload.title} (${payload.questionCount} savol)`
  );

  return cleanPayload;
}

export async function updateOlympiadTest(
  olympiadId: string,
  updates: Partial<OlympiadTest>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const existing = offlineStore.getById('olympiadTests', olympiadId) as OlympiadTest | undefined;
  const nowIso = new Date().toISOString();
  const merged: OlympiadTest = {
    ...(existing || ({ id: olympiadId } as OlympiadTest)),
    ...updates,
    id: olympiadId,
    updatedAt: nowIso,
  };
  const cleanUpdates = removeUndefinedFields(updates);
  cleanUpdates.updatedAt = nowIso;

  offlineStore.saveItem('olympiadTests', removeUndefinedFields(merged) as OlympiadTest);
  await persistSetWithOutbox('olympiadTests', olympiadId, cleanUpdates, true, 8000);

  await logAuditAction(
    actor,
    'Olimpiada testi yangilandi',
    'olympiads',
    olympiadId,
    `Olimpiada yangilandi: ${merged.title}`
  );
}

export async function deleteOlympiadTest(
  olympiadId: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('olympiadTests', olympiadId) as OlympiadTest | undefined;
  if (existing) {
    offlineStore.saveItem('olympiadTests', {
      ...existing,
      isDeleted: true,
      deletedAt: nowIso,
      deletedBy: actor.id,
      updatedAt: nowIso,
    });
  }
  await persistSetWithOutbox(
    'olympiadTests',
    olympiadId,
    {
      isDeleted: true,
      deletedAt: nowIso,
      deletedBy: actor.id,
      updatedAt: nowIso,
    },
    true,
    6000
  );
  await logAuditAction(
    actor,
    'Olimpiada testi o‘chirildi',
    'olympiads',
    olympiadId,
    `Olimpiada chiqindilar qutisiga ko‘chirildi: ${existing?.title || olympiadId}`
  );
}

export async function submitOlympiadAttempt(
  attemptData: Omit<OlympiadAttempt, 'id' | 'updatedAt'>
): Promise<OlympiadAttempt> {
  const safeId = `${attemptData.olympiadId}_${attemptData.studentId}_att${attemptData.attemptNumber}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  const nowIso = new Date().toISOString();
  const payload: OlympiadAttempt = {
    ...attemptData,
    id: safeId,
    updatedAt: nowIso,
  };
  const cleanPayload = removeUndefinedFields(payload) as OlympiadAttempt;
  offlineStore.saveItem('olympiadAttempts', cleanPayload);
  await persistSetWithOutbox('olympiadAttempts', safeId, cleanPayload, true, 8000);
  if (typeof window !== 'undefined' && cleanPayload.olympiadId) {
    const token = getNeonAuthToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    fetch('/api/public-feed', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'upsert',
        collection: 'olympiadAttempts',
        olympiadId: cleanPayload.olympiadId,
        attempt: cleanPayload,
      }),
    }).catch(() => {});
  }
  return cleanPayload;
}

export async function updateOlympiadAttemptAdmin(
  attemptId: string,
  updates: Partial<OlympiadAttempt>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('olympiadAttempts', attemptId) as OlympiadAttempt | undefined;
  if (existing) {
    offlineStore.saveItem('olympiadAttempts', { ...existing, ...updates, updatedAt: nowIso });
  }
  const cleanUpdates = removeUndefinedFields({ ...updates, updatedAt: nowIso });
  await persistSetWithOutbox('olympiadAttempts', attemptId, cleanUpdates, true, 6000);

  await logAuditAction(
    actor,
    'Olimpiada natijasi tahrirlandi',
    'olympiads',
    attemptId,
    `Natija holati/taqdirlash yangilandi: ${existing?.studentName || attemptId}`
  );
}

export async function updateOlympiadAttemptsCertificateBatch(
  entries: Array<{
    attemptId: string;
    certificateId: string;
    certificateNumber: string;
    awardedRank?: number;
  }>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (!entries || entries.length === 0) return;
  const nowIso = new Date().toISOString();
  const CHUNK_SIZE = 350;

  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    const chunk = entries.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const existing = offlineStore.getById('olympiadAttempts', item.attemptId) as OlympiadAttempt | undefined;
      const patch = removeUndefinedFields({
        certificateId: item.certificateId,
        certificateNumber: item.certificateNumber,
        ...(item.awardedRank ? { awardedRank: item.awardedRank } : {}),
        updatedAt: nowIso,
      });
      if (existing) {
        offlineStore.saveItem('olympiadAttempts', { ...existing, ...patch });
      }
      batch.set(doc(db, 'olympiadAttempts', item.attemptId), patch, { merge: true });
    }
    await withFirestoreTimeout(
      batch.commit(),
      15000,
      'Olimpiada g‘oliblari hujjatlarini bog‘lashda xatolik yuz berdi.'
    );
  }

  await logAuditAction(
    actor,
    'Olimpiada diplom va sertifikatlari biriktirildi',
    'olympiads',
    entries[0].attemptId,
    `${entries.length} ta ishtirokchi natijasiga rasmiy hujjat biriktirildi`
  );
}

export async function promoteOlympiadFinalists(
  sourceOlympiad: Pick<OlympiadTest, 'id' | 'title'>,
  targetOlympiadId: string,
  qualifiedStudentIds: string[],
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const uniqueIds = Array.from(new Set(qualifiedStudentIds.filter(Boolean)));
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('olympiadTests', targetOlympiadId) as OlympiadTest | undefined;
  const patch = removeUndefinedFields({
    stage: 2 as const,
    parentOlympiadId: sourceOlympiad.id,
    parentOlympiadTitle: sourceOlympiad.title,
    qualifiedStudentIds: uniqueIds,
    updatedAt: nowIso,
  });
  if (existing) {
    offlineStore.saveItem('olympiadTests', { ...existing, ...patch });
  }
  await persistSetWithOutbox('olympiadTests', targetOlympiadId, patch, true, 8000);
  await logAuditAction(
    actor,
    '2-bosqich finalistlari belgilandi',
    'olympiads',
    targetOlympiadId,
    `«${sourceOlympiad.title}» natijalaridan ${uniqueIds.length} nafar talaba final bosqichiga o‘tkazildi.`
  );
}

// ============================================================================
// EVENT QR CHECK-IN (QUOTA-EFFICIENT SINGLE-WRITE ATTENDANCE)
// ============================================================================

export async function checkInStudentForEvent(
  eventId: string,
  studentId: string,
  actor: { id: string; fullName: string; role: UserRole },
  undo: boolean = false
): Promise<{ checkedIn: boolean; studentName: string; alreadyCheckedIn?: boolean }> {
  const nowIso = new Date().toISOString();
  const cleanEventId = String(eventId || '').trim();
  const cleanStudentId = String(studentId || '').trim();
  if (!cleanEventId || !cleanStudentId) {
    throw new Error('Tadbir yoki talaba identifikatori noto‘g‘ri.');
  }

  const localStudent = (offlineStore.get('students') as StudentProfile[]).find(
    s => s.id === cleanStudentId || s.userId === cleanStudentId
  );
  const resolvedStudentId = localStudent?.id || cleanStudentId;
  let studentName = localStudent?.fullName || '';

  if (!studentName) {
    try {
      const stSnap = await getDoc(doc(db, 'students', resolvedStudentId));
      if (stSnap.exists()) {
        const stData = stSnap.data() as StudentProfile;
        studentName = stData.fullName || '';
      }
    } catch {
      // Offline cache fallback
    }
  }
  if (!studentName) {
    const localUser = (offlineStore.get('users') as UserAccount[]).find(u => u.id === resolvedStudentId);
    studentName = localUser?.fullName || 'Talaba';
  }

  const eventRef = doc(db, 'events', cleanEventId);
  let alreadyCheckedIn = false;

  const localEv = offlineStore.getById('events', cleanEventId) as EventItem | undefined;
  let nextCheckedInIds = Array.isArray(localEv?.checkedInIds) ? [...localEv.checkedInIds] : [];
  let nextCheckedInMap: Record<string, string> = { ...(localEv?.checkedInMap || {}) };
  let nextParticipantIds = Array.isArray(localEv?.participantIds) ? [...localEv.participantIds] : [];

  try {
    const evSnap = await withFirestoreTimeout(getDoc(eventRef), 5000);
    if (evSnap.exists()) {
      const evData = evSnap.data() as EventItem;
      nextCheckedInIds = Array.isArray(evData.checkedInIds) ? [...evData.checkedInIds] : [];
      nextCheckedInMap = { ...(evData.checkedInMap || {}) };
      nextParticipantIds = Array.isArray(evData.participantIds) ? [...evData.participantIds] : [];
    }
  } catch {
    // Use local state on transient network error
  }

  if (undo) {
    nextCheckedInIds = nextCheckedInIds.filter(id => id !== resolvedStudentId);
    delete nextCheckedInMap[resolvedStudentId];
  } else {
    alreadyCheckedIn = nextCheckedInIds.includes(resolvedStudentId);
    if (!alreadyCheckedIn) {
      nextCheckedInIds.push(resolvedStudentId);
    }
    if (!nextCheckedInMap[resolvedStudentId]) {
      nextCheckedInMap[resolvedStudentId] = nowIso;
    }
    if (!nextParticipantIds.includes(resolvedStudentId)) {
      nextParticipantIds.push(resolvedStudentId);
    }
  }

  const eventPatch = removeUndefinedFields({
    checkedInIds: nextCheckedInIds,
    checkedInMap: nextCheckedInMap,
    participantIds: nextParticipantIds,
    updatedAt: nowIso,
  });

  if (localEv) {
    offlineStore.saveItem('events', { ...localEv, ...eventPatch });
  }
  await persistSetWithOutbox('events', cleanEventId, eventPatch, true, 6000);

  const regId = `${cleanEventId}_${resolvedStudentId}`;
  const regPayload = removeUndefinedFields({
    id: regId,
    eventId: cleanEventId,
    studentId: resolvedStudentId,
    studentName,
    ...(localStudent?.phone ? { studentPhone: localStudent.phone } : {}),
    ...(localStudent?.course ? { studentCourse: localStudent.course } : {}),
    ...(localStudent?.group ? { studentGroup: localStudent.group } : {}),
    ...(localStudent?.facultyOrField ? { studentFaculty: localStudent.facultyOrField } : {}),
    status: 'Tasdiqlangan' as const,
    checkedIn: !undo,
    ...(undo ? { checkedInAt: '', checkedInBy: '' } : { checkedInAt: nowIso, checkedInBy: actor.fullName }),
    registeredAt: nowIso,
  });
  await persistSetWithOutbox('eventRegistrations', regId, regPayload, true, 5000);

  await logAuditAction(
    actor,
    undo ? 'Tadbir davomati bekor qilindi' : 'Tadbir QR davomati tasdiqlandi',
    'events',
    cleanEventId,
    `${studentName} (${resolvedStudentId})`
  );

  return { checkedIn: !undo, studentName, alreadyCheckedIn };
}

// ============================================================================
// SCHOLARSHIPS & GRANTS MODULE (GOOGLE DRIVE PDF + ROLE-SCOPED APPLICATIONS)
// ============================================================================

export function subscribeScholarships(onUpdate: (items: ScholarshipProgram[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<ScholarshipProgram>({
    collectionName: 'scholarships',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(s => !s.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export async function createScholarship(
  data: Omit<ScholarshipProgram, 'id' | 'createdAt' | 'updatedAt'>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<ScholarshipProgram> {
  const ref = doc(collection(db, 'scholarships'));
  const nowIso = new Date().toISOString();
  const payload = removeUndefinedFields({
    ...data,
    id: ref.id,
    createdBy: actor.id,
    createdByName: actor.fullName,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as ScholarshipProgram;

  offlineStore.saveItem('scholarships', payload);
  notifyCollectionMutated('scholarships');
  await persistSetWithOutbox('scholarships', ref.id, payload, false, 6000);
  await logAuditAction(actor, 'Stipendiya/grant dasturi yaratildi', 'scholarships', ref.id, payload.title);
  return payload;
}

export async function updateScholarship(
  id: string,
  updates: Partial<ScholarshipProgram>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('scholarships', id) as ScholarshipProgram | undefined;
  const patch = removeUndefinedFields({ ...updates, updatedAt: nowIso });
  if (existing) {
    offlineStore.saveItem('scholarships', { ...existing, ...patch });
  }
  notifyCollectionMutated('scholarships');
  await persistSetWithOutbox('scholarships', id, patch, true, 6000);
  await logAuditAction(actor, 'Stipendiya/grant dasturi yangilandi', 'scholarships', id, updates.title || existing?.title || id);
}

export async function deleteScholarship(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  await softDeleteDocument('scholarships', id, 'Stipendiya dasturi', actor);
}

export function subscribeScholarshipApplications(
  onUpdate: (items: ScholarshipApplication[]) => void,
  scope?: SubscriptionScope
): Unsubscribe {
  const sortAndFilter = (list: any[]) => {
    let active = list.filter(a => !a.isDeleted);
    if (scope?.role === 'student') {
      const targetIds = new Set([scope.studentId, scope.userId].filter(Boolean));
      active = active.filter(a => targetIds.has(a.studentId) || (a.studentUserId && targetIds.has(a.studentUserId)));
    } else if (scope?.role !== 'admin' && scope?.role !== 'superAdmin') {
      active = [];
    }
    active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return active;
  };

  if (scope?.role === 'student') {
    const targetStudentId = scope.studentId || scope.userId;
    if (!targetStudentId) {
      return offlineStore.subscribe('scholarshipApplications', list => onUpdate(sortAndFilter(list)));
    }
    return subscribeDeltaCooldown<ScholarshipApplication>({
      collectionName: 'scholarshipApplications',
      scopeKey: `stu_${targetStudentId}`,
      cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
      sortAndFilter,
      onUpdate,
      markDelta: false,
      buildQuery: () => query(collection(db, 'scholarshipApplications'), where('studentId', '==', targetStudentId)),
    });
  }

  if (scope?.role === 'admin' || scope?.role === 'superAdmin') {
    return subscribeDeltaCooldown<ScholarshipApplication>({
      collectionName: 'scholarshipApplications',
      scopeKey: 'all',
      cooldownMs: DEFAULT_SYNC_COOLDOWN_MS,
      sortAndFilter,
      onUpdate,
      markDelta: true,
    });
  }

  return offlineStore.subscribe('scholarshipApplications', list => onUpdate(sortAndFilter(list)));
}

export async function submitScholarshipApplication(
  data: Omit<ScholarshipApplication, 'id' | 'createdAt' | 'updatedAt' | 'status'>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<ScholarshipApplication> {
  const safeId = `${data.scholarshipId}_${data.studentId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
  const nowIso = new Date().toISOString();
  const payload = removeUndefinedFields({
    ...data,
    id: safeId,
    status: 'Kutilmoqda' as const,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as ScholarshipApplication;

  offlineStore.saveItem('scholarshipApplications', payload);
  await persistSetWithOutbox('scholarshipApplications', safeId, payload, true, 8000);
  await logAuditAction(actor, 'Stipendiya/grant arizasi yuborildi', 'scholarshipApplications', safeId, payload.scholarshipTitle);
  return payload;
}

export async function reviewScholarshipApplication(
  appId: string,
  status: ScholarshipApplication['status'],
  commissionScore: number | undefined,
  reviewNotes: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('scholarshipApplications', appId) as ScholarshipApplication | undefined;
  const patch = removeUndefinedFields({
    status,
    ...(commissionScore !== undefined && Number.isFinite(commissionScore) ? { commissionScore } : {}),
    reviewNotes: reviewNotes.trim(),
    reviewedBy: actor.id,
    reviewedByName: actor.fullName,
    reviewedAt: nowIso,
    updatedAt: nowIso,
  });
  if (existing) {
    offlineStore.saveItem('scholarshipApplications', { ...existing, ...patch });
  }
  await persistSetWithOutbox('scholarshipApplications', appId, patch, true, 6000);
  await logAuditAction(
    actor,
    'Stipendiya arizasi baholandi',
    'scholarshipApplications',
    appId,
    `${existing?.studentName || appId} -> ${status}${commissionScore !== undefined ? ` (${commissionScore} ball)` : ''}`
  );
}

// ============================================================================
// POLLS & VOTING MODULE (QUOTA-SAFE SINGLE-DOC ATOMIC VOTES)
// ============================================================================

export function subscribePolls(onUpdate: (items: PollItem[]) => void): Unsubscribe {
  return subscribeDeltaCooldown<PollItem>({
    collectionName: 'polls',
    scopeKey: 'all',
    cooldownMs: CATALOG_SYNC_COOLDOWN_MS,
    sortAndFilter: list => {
      const active = list.filter(p => !p.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      return active;
    },
    onUpdate,
    markDelta: true,
  });
}

export async function createPoll(
  data: Omit<PollItem, 'id' | 'createdAt' | 'updatedAt' | 'totalVotes' | 'voterVotes'>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<PollItem> {
  const ref = doc(collection(db, 'polls'));
  const nowIso = new Date().toISOString();
  const payload = removeUndefinedFields({
    ...data,
    id: ref.id,
    totalVotes: 0,
    voterVotes: {},
    createdBy: actor.id,
    createdByName: actor.fullName,
    createdAt: nowIso,
    updatedAt: nowIso,
  }) as PollItem;

  offlineStore.saveItem('polls', payload);
  notifyCollectionMutated('polls');
  await persistSetWithOutbox('polls', ref.id, payload, false, 6000);
  await logAuditAction(actor, 'Yangi so‘rovnoma yaratildi', 'polls', ref.id, payload.title);
  return payload;
}

export async function updatePoll(
  id: string,
  updates: Partial<PollItem>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  const nowIso = new Date().toISOString();
  const existing = offlineStore.getById('polls', id) as PollItem | undefined;
  const patch = removeUndefinedFields({ ...updates, updatedAt: nowIso });
  if (existing) {
    offlineStore.saveItem('polls', { ...existing, ...patch });
  }
  notifyCollectionMutated('polls');
  await persistSetWithOutbox('polls', id, patch, true, 6000);
  await logAuditAction(actor, 'So‘rovnoma yangilandi', 'polls', id, updates.title || existing?.title || id);
}

export async function deletePoll(
  id: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  await softDeleteDocument('polls', id, 'So‘rovnoma', actor);
}

export async function castPollVote(
  pollId: string,
  voterKey: string,
  selectedOptionIds: string[]
): Promise<PollItem> {
  const uniqueOptIds = Array.from(new Set(selectedOptionIds.filter(Boolean)));
  if (!voterKey || uniqueOptIds.length === 0) {
    throw new Error('Kamida bitta javob variantini tanlang.');
  }

  const nowIso = new Date().toISOString();
  const pollRef = doc(db, 'polls', pollId);

  const applyLocalVote = (base: PollItem): PollItem => {
    const existingMap = { ...(base.voterVotes || {}) };
    if (Array.isArray(existingMap[voterKey]) && existingMap[voterKey].length > 0) {
      throw new Error('Siz ushbu so‘rovnomada allaqachon ovoz bergansiz.');
    }
    if (base.status !== 'Faol') {
      throw new Error('Ushbu so‘rovnoma yakunlangan.');
    }
    if (base.closesAt && Date.parse(base.closesAt) < Date.now()) {
      throw new Error('Ovoz berish muddati yakunlangan.');
    }
    const chosen = base.allowMultiple ? uniqueOptIds : [uniqueOptIds[0]];
    const chosenSet = new Set(chosen);
    const nextOptions = (base.options || []).map(opt =>
      chosenSet.has(opt.id) ? { ...opt, votes: (Number(opt.votes) || 0) + 1 } : opt
    );
    return {
      ...base,
      options: nextOptions,
      totalVotes: (Number(base.totalVotes) || 0) + 1,
      voterVotes: { ...existingMap, [voterKey]: chosen },
      updatedAt: nowIso,
    };
  };

  try {
    const updatedPoll = await withFirestoreTimeout(
      runTransaction(db, async tx => {
        const snap = await tx.get(pollRef);
        if (!snap.exists()) {
          throw new Error('So‘rovnoma topilmadi.');
        }
        const current = { id: snap.id, ...snap.data() } as PollItem;
        const next = applyLocalVote(current);
        tx.set(pollRef, removeUndefinedFields(next), { merge: true });
        return next;
      }),
      8000,
      'Ovozni saqlashda vaqt tugadi.'
    );
    offlineStore.saveItem('polls', updatedPoll);
    notifyCollectionMutated('polls');
    return updatedPoll;
  } catch (err: any) {
    if (isQuotaOrOfflineError(err)) {
      const local = offlineStore.getById('polls', pollId) as PollItem | undefined;
      if (local) {
        const next = applyLocalVote(local);
        offlineStore.saveItem('polls', next);
        notifyCollectionMutated('polls');
        await persistSetWithOutbox('polls', pollId, removeUndefinedFields(next), true, 5000);
        return next;
      }
    }
    throw err;
  }
}

// ----------------- SITE FOOTER & AUTHOR SETTINGS -----------------

const SITE_FOOTER_STORAGE_KEY = 'iqtidor_site_footer_v1';
const siteFooterListeners = new Set<(settings: SiteFooterSettings) => void>();

export const DEFAULT_SITE_FOOTER_SETTINGS: SiteFooterSettings = {
  id: 'siteFooter',
  organizationName: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali',
  departmentName: 'Iqtidorli talabalarning ilmiy-tadqiqot faoliyatini tashkil etish bo‘limi',
  platformDescription:
    'Talabalarning ilmiy-innovatsion loyihalari, startap tashabbuslari, online olimpiadalari va elektron portfoliolarini birlashtiruvchi yagona raqamli platforma.',
  authorName: 'Muzaffarov Sarvar',
  authorTitle: 'Iqtidorli talabalarning ilmiy tadqiqot faoliyatini tashkil etish bo‘limi boshlig‘i',
  authorBio: 'TKTI Yangiyer filiali iqtidorli talabalari uchun\nraqamli ekotizim loyihasi muallifi.',
  authorPhotoUrl: '',
  showAuthorCard: true,
  phone: '+998996782239',
  telegramUrl: 'https://t.me/Muzaffarov_Sarvar',
  email: 'sarvarmuzaffaroov@gmail.com',
  websiteUrl: 'https://ticty.uz',
  address: 'Sirdaryo viloyati, Yangiyer shahri',
  workHours: 'Dushanba – Shanba, 09:00 – 18:00',
  copyrightText: `© ${new Date().getFullYear()} TKTI Yangiyer filiali. Barcha huquqlar himoyalangan.`,
};

export function normalizeSiteFooterSettings(raw?: Partial<SiteFooterSettings> | null): SiteFooterSettings {
  const src = raw || {};
  return {
    ...DEFAULT_SITE_FOOTER_SETTINGS,
    ...src,
    id: 'siteFooter',
    organizationName:
      typeof src.organizationName === 'string' && src.organizationName.trim()
        ? src.organizationName.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.organizationName,
    departmentName:
      typeof src.departmentName === 'string'
        ? src.departmentName.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.departmentName,
    platformDescription:
      typeof src.platformDescription === 'string'
        ? src.platformDescription.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.platformDescription,
    authorName:
      typeof src.authorName === 'string'
        ? src.authorName.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.authorName,
    authorTitle:
      typeof src.authorTitle === 'string'
        ? src.authorTitle.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.authorTitle,
    authorBio:
      typeof src.authorBio === 'string'
        ? src.authorBio.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.authorBio || ''),
    authorPhotoUrl:
      typeof src.authorPhotoUrl === 'string'
        ? src.authorPhotoUrl.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.authorPhotoUrl || ''),
    showAuthorCard: src.showAuthorCard !== false,
    phone:
      typeof src.phone === 'string'
        ? src.phone.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.phone || ''),
    telegramUrl:
      typeof src.telegramUrl === 'string'
        ? src.telegramUrl.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.telegramUrl || ''),
    email:
      typeof src.email === 'string'
        ? src.email.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.email || ''),
    websiteUrl:
      typeof src.websiteUrl === 'string'
        ? src.websiteUrl.trim()
        : (DEFAULT_SITE_FOOTER_SETTINGS.websiteUrl || ''),
    address:
      typeof src.address === 'string'
        ? src.address.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.address,
    workHours:
      typeof src.workHours === 'string'
        ? src.workHours.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.workHours,
    copyrightText:
      typeof src.copyrightText === 'string' && src.copyrightText.trim()
        ? src.copyrightText.trim()
        : DEFAULT_SITE_FOOTER_SETTINGS.copyrightText,
  };
}

export function getCachedSiteFooterSettings(): SiteFooterSettings {
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(SITE_FOOTER_STORAGE_KEY);
      if (raw) {
        return normalizeSiteFooterSettings(JSON.parse(raw));
      }
    }
  } catch {
    // ignore storage read error
  }
  return DEFAULT_SITE_FOOTER_SETTINGS;
}

export function saveCachedSiteFooterSettings(partial: Partial<SiteFooterSettings>): SiteFooterSettings {
  const normalized = normalizeSiteFooterSettings(partial);
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(SITE_FOOTER_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // ignore storage write error
  }
  for (const listener of siteFooterListeners) {
    try {
      listener(normalized);
    } catch {
      // ignore listener errors
    }
  }
  return normalized;
}

export function subscribeLocalSiteFooter(cb: (settings: SiteFooterSettings) => void): () => void {
  siteFooterListeners.add(cb);
  return () => {
    siteFooterListeners.delete(cb);
  };
}

export interface SiteFooterFetchResult {
  settings: SiteFooterSettings | null;
  synced: boolean;
  quotaLimited?: boolean;
  isEmpty?: boolean;
}

export async function fetchSiteFooterFromCloud(
  forceRefresh = false
): Promise<SiteFooterFetchResult> {
  if (forceRefresh) {
    clearCollectionCooldown('siteFooter');
  }

  // 1. Try ultra-lightweight edge-cached /api/public-feed?scope=footer (1 doc read max)
  if (typeof window !== 'undefined') {
    try {
      const url = forceRefresh
        ? '/api/public-feed?scope=footer&refresh=1'
        : '/api/public-feed?scope=footer';
      const resp = await fetch(url, { method: 'GET' });
      if (resp.ok) {
        const data: any = await resp.json();
        if (data?.ok && data?.siteFooterInitialized) {
          if (data.siteFooter && typeof data.siteFooter === 'object') {
            const normalized = saveCachedSiteFooterSettings(
              data.siteFooter as Partial<SiteFooterSettings>
            );
            markCooldownSynced('siteFooter', 'all', false);
            return { settings: normalized, synced: true };
          }
          markCooldownSynced('siteFooter', 'all', false);
          return { settings: DEFAULT_SITE_FOOTER_SETTINGS, synced: true, isEmpty: true };
        }
        if (data?.quotaLimited) {
          notifyQuotaState(true);
          return { settings: null, synced: false, quotaLimited: true };
        }
      }
    } catch {
      // Fall through to direct Firestore single-doc read
    }
  }

  // 2. Direct Firestore single-doc read fallback
  try {
    const ref = doc(db, 'settings', 'siteFooter');
    const snap = await withFirestoreTimeout(getDoc(ref), 8000);
    if (snap.exists()) {
      const normalized = saveCachedSiteFooterSettings(
        snap.data() as Partial<SiteFooterSettings>
      );
      markCooldownSynced('siteFooter', 'all', false);
      notifyQuotaState(false);
      return { settings: normalized, synced: true };
    }
    markCooldownSynced('siteFooter', 'all', false);
    return { settings: DEFAULT_SITE_FOOTER_SETTINGS, synced: true, isEmpty: true };
  } catch (err) {
    handleSubscriptionError('siteFooter', err);
    return {
      settings: null,
      synced: false,
      quotaLimited: isQuotaOrOfflineError(err),
    };
  }
}

export function subscribeSiteFooterSettings(
  onUpdate: (settings: SiteFooterSettings) => void
): Unsubscribe {
  const unsubLocal = subscribeLocalSiteFooter(onUpdate);
  if (isWithinCooldown('siteFooter', 'all', CATALOG_SYNC_COOLDOWN_MS)) {
    return unsubLocal;
  }

  let cancelled = false;
  const syncKey = 'siteFooter:all';
  if (!inFlightCollectionSyncs.has(syncKey)) {
    const syncPromise = (async () => {
      try {
        if (inFlightPublicFeedPromise) {
          await inFlightPublicFeedPromise.catch(() => {});
          if (cancelled || isWithinCooldown('siteFooter', 'all', CATALOG_SYNC_COOLDOWN_MS)) {
            return;
          }
        }
        const res = await fetchSiteFooterFromCloud(false);
        if (!cancelled && res.synced && res.settings && !res.isEmpty) {
          onUpdate(res.settings);
        }
      } finally {
        inFlightCollectionSyncs.delete(syncKey);
      }
    })();
    inFlightCollectionSyncs.set(syncKey, syncPromise);
  }

  return () => {
    cancelled = true;
    unsubLocal();
  };
}

export interface SiteFooterSaveResult {
  settings: SiteFooterSettings;
  syncedToCloud: boolean;
  queuedInOutbox?: boolean;
}

export async function saveSiteFooterSettingsDetailed(
  settings: Partial<SiteFooterSettings>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<SiteFooterSaveResult> {
  if (actor.role !== 'superAdmin') {
    throw new Error('Sayt va muallif ma’lumotlarini faqat Super Admin o‘zgartira oladi.');
  }

  const timestamp = new Date().toISOString();
  const normalized = normalizeSiteFooterSettings({
    ...settings,
    updatedAt: timestamp,
    updatedBy: actor.fullName,
    updatedById: actor.id,
  });

  const payload = removeUndefinedFields({
    ...normalized,
    id: 'siteFooter',
    updatedAt: timestamp,
    updatedBy: actor.fullName,
    updatedById: actor.id,
  });

  // Always update local cache immediately so UI reflects the edit right away
  saveCachedSiteFooterSettings(normalized);

  const ref = doc(db, 'settings', 'siteFooter');
  let syncedToCloud = false;
  let queuedInOutbox = false;

  try {
    await withFirestoreTimeout(
      setDoc(ref, payload),
      10000,
      'Sayt sozlamalarini Firestore’ga saqlashda vaqt tugadi.'
    );
    syncedToCloud = true;
    dequeueSyncOp('settings', 'siteFooter').catch(() => {});
    notifyCollectionMutated('siteFooter', { siteFooter: normalized });
  } catch (err: any) {
    const isTransient =
      isQuotaOrOfflineError(err) ||
      (err instanceof Error && err.message.includes('vaqt tugadi'));
    if (isTransient) {
      queuedInOutbox = true;
      await enqueueSyncOp({
        collectionName: 'settings',
        docId: 'siteFooter',
        op: 'set',
        data: payload,
        merge: false,
      }).catch(() => {});
      notifyCollectionMutated('siteFooter', { siteFooter: normalized });
    } else {
      throw err;
    }
  }

  if (syncedToCloud) {
    try {
      await logAuditAction(
        actor,
        'Sayt va muallif ma’lumotlarini yangilash',
        'settings',
        'siteFooter',
        `Bosh sahifa pastki qismi va muallif ma’lumotlari yangilandi (${normalized.authorName || normalized.organizationName}).`
      );
    } catch (err: any) {
      console.warn('Could not log audit action for siteFooter:', err?.message || err);
    }
  }

  return {
    settings: normalized,
    syncedToCloud,
    queuedInOutbox,
  };
}

export async function saveSiteFooterSettings(
  settings: Partial<SiteFooterSettings>,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<SiteFooterSettings> {
  const res = await saveSiteFooterSettingsDetailed(settings, actor);
  return res.settings;
}
