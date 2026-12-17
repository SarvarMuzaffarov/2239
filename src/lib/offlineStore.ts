import realSnapshot from '../data/realFirestoreSnapshot.json';
import { idbGetCollection, idbSaveCollection } from './indexedDbStorage';
import type {
  UserAccount,
  SupervisorProfile,
  StudentProfile,
  LanguageCertificate,
  ProjectOrStartup,
  Achievement,
  CertificateItem,
  EventItem,
  Announcement,
  AuditLog,
  ClubItem,
  ClubEnrollment,
  TopStudentAssignment,
  OlympiadTest,
  OlympiadAttempt,
  ScholarshipProgram,
  ScholarshipApplication,
  PollItem,
} from '../types';
import { INITIAL_CLUBS_DATA } from '../data/initialClubsData';
import { normalizePhone } from './crypto';

interface StoreData {
  users: UserAccount[];
  supervisors: SupervisorProfile[];
  students: StudentProfile[];
  languageCertificates: LanguageCertificate[];
  projects: ProjectOrStartup[];
  achievements: Achievement[];
  certificates: CertificateItem[];
  events: EventItem[];
  announcements: Announcement[];
  auditLogs: AuditLog[];
  clubs: ClubItem[];
  clubEnrollments: ClubEnrollment[];
  olympiadTests: OlympiadTest[];
  olympiadAttempts: OlympiadAttempt[];
  scholarships: ScholarshipProgram[];
  scholarshipApplications: ScholarshipApplication[];
  polls: PollItem[];
}

type CollectionKey = keyof StoreData;
type Listener<T = any> = (items: T[]) => void;

/**
 * Ensures all certificates in the registry have 100% unique sequential serial numbers.
 * Resolves any duplicates, missing numbers, or legacy mismatches between DIP and CERT.
 */
export function sanitizeCertificates(certs: CertificateItem[]): { items: CertificateItem[]; hasChanges: boolean } {
  if (!Array.isArray(certs) || certs.length === 0) return { items: certs, hasChanges: false };

  const used = new Set<string>();
  let diplomMax = 1000;
  let certMax = 1000;

  // First pass: detect maximum numbers in active usage
  for (const c of certs) {
    if (!c || !c.certificateNumber) continue;
    const num = c.certificateNumber.trim().toUpperCase();
    const dipMatch = num.match(/^DIP-2026-(\d+)$/);
    if (dipMatch) {
      const v = parseInt(dipMatch[1], 10);
      if (v > diplomMax && v < 90000) diplomMax = v;
    }
    const certMatch = num.match(/^CERT-2026-(\d+)$/);
    if (certMatch) {
      const v = parseInt(certMatch[1], 10);
      if (v > certMax && v < 5000) certMax = v;
    }
  }

  let hasChanges = false;
  const result: CertificateItem[] = [];

  for (const c of certs) {
    if (!c) continue;
    const rawNum = (c.certificateNumber || '').trim().toUpperCase();
    const isDip = c.documentType === 'diplom' || (c.title || '').toLowerCase().includes('diplom');

    let needsRepair = false;
    if (!rawNum) needsRepair = true;
    else if (used.has(rawNum)) needsRepair = true;
    else if (isDip && rawNum.startsWith('CERT-2026-')) needsRepair = true;
    else if (rawNum === 'CERT-2026-5127') needsRepair = true;

    if (needsRepair) {
      hasChanges = true;
      let newNum = '';
      if (isDip) {
        diplomMax++;
        while (used.has(`DIP-2026-${diplomMax}`)) diplomMax++;
        newNum = `DIP-2026-${diplomMax}`;
      } else {
        certMax++;
        while (used.has(`CERT-2026-${certMax}`)) certMax++;
        newNum = `CERT-2026-${certMax}`;
      }
      used.add(newNum);
      result.push({
        ...c,
        certificateNumber: newNum,
        documentType: isDip ? 'diplom' : (c.documentType || 'sertifikat'),
      });
    } else {
      used.add(rawNum);
      result.push(c);
    }
  }

  return { items: result, hasChanges };
}

class OfflineStore {
  private data: StoreData;
  private listeners: Map<CollectionKey, Set<Listener>> = new Map();
  private isHydratedFromIdb = false;
  private liveUpdatedCols = new Set<CollectionKey>();

  private permanentlyDeletedIds = new Set<string>();

  constructor() {
    this.loadDeletedIds();
    const rawCerts = (realSnapshot.certificates as any[]) || [];
    const sanitizedCerts = sanitizeCertificates(rawCerts);

    // 1. Initialize data filtering out permanently deleted items
    this.data = {
      users: ((realSnapshot.users as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      supervisors: ((realSnapshot.supervisors as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      students: ((realSnapshot.students as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      languageCertificates: ((realSnapshot.languageCertificates as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      projects: ((realSnapshot.projects as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      achievements: ((realSnapshot.achievements as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      certificates: sanitizedCerts.items.filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      events: ((realSnapshot.events as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      announcements: ((realSnapshot.announcements as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      auditLogs: ((realSnapshot.auditLogs as any[]) || []).filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      clubs: INITIAL_CLUBS_DATA.filter(i => !this.permanentlyDeletedIds.has(i?.id)),
      clubEnrollments: [],
      olympiadTests: [],
      olympiadAttempts: [],
      scholarships: [],
      scholarshipApplications: [],
      polls: [],
    };

    // 2. Asynchronously hydrate from IndexedDB for any newer locally saved items
    this.hydrateFromIndexedDb().catch(err => {
      console.warn('IDB hydration notice:', err);
    });
  }

  private loadDeletedIds() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem('offlineStore_permanently_deleted');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          this.permanentlyDeletedIds = new Set(arr);
        }
      }
    } catch {}
  }

  private saveDeletedIds() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        'offlineStore_permanently_deleted',
        JSON.stringify(Array.from(this.permanentlyDeletedIds))
      );
    } catch {}
  }

  private async hydrateFromIndexedDb() {
    if (typeof window === 'undefined' || !window.indexedDB) return;

    const collections: CollectionKey[] = [
      'users',
      'supervisors',
      'students',
      'languageCertificates',
      'projects',
      'achievements',
      'certificates',
      'events',
      'announcements',
      'auditLogs',
      'clubs',
      'clubEnrollments',
      'olympiadTests',
      'olympiadAttempts',
      'scholarships',
      'scholarshipApplications',
      'polls',
    ];

    for (const col of collections) {
      try {
        const storedItems = await idbGetCollection<any>(col);
        if (storedItems && Array.isArray(storedItems) && storedItems.length > 0) {
          // If stored in IndexedDB, use storedItems as authoritative state (excluding permanently deleted items)
          let finalColItems = storedItems.filter(item => item && item.id && !this.permanentlyDeletedIds.has(item.id));

          // Guarantee zero duplicate certificate numbers even when restoring older IDB caches
          if (col === 'certificates') {
            const cleanRes = sanitizeCertificates(finalColItems);
            if (cleanRes.hasChanges) {
              finalColItems = cleanRes.items;
              idbSaveCollection('certificates', finalColItems).catch(() => {});
            }
          }

          // Merge and sync official clubs from INITIAL_CLUBS_DATA
          if (col === 'clubs') {
            const initMap = new Map(INITIAL_CLUBS_DATA.map(c => [c.id, c]));
            // Update existing initial clubs with latest official attributes (department, exact supervisor, etc.)
            finalColItems = finalColItems.map(item => {
              const official = initMap.get(item.id);
              if (official) {
                return {
                  ...official,
                  enrolledStudentsCount: item.enrolledStudentsCount || 0,
                  enrolledStudentIds: item.enrolledStudentIds || [],
                };
              }
              return item;
            });

            const existingIds = new Set(finalColItems.map(c => c.id));
            for (const initClub of INITIAL_CLUBS_DATA) {
              if (!existingIds.has(initClub.id) && !this.permanentlyDeletedIds.has(initClub.id)) {
                finalColItems.push(initClub);
              }
            }
            finalColItems.sort((a, b) => (a.orderNumber || 999) - (b.orderNumber || 999));
            idbSaveCollection('clubs', finalColItems).catch(() => {});
          }

          if (this.liveUpdatedCols.has(col)) {
            // Live server/Firestore data already arrived while awaiting IDB — merge without clobbering fresher docs
            const liveList = (this.data[col] as any[]) || [];
            const mergedMap = new Map<string, any>();
            for (const item of finalColItems) {
              if (item && item.id) mergedMap.set(item.id, item);
            }
            for (const liveItem of liveList) {
              if (liveItem && liveItem.id) {
                const prev = mergedMap.get(liveItem.id);
                mergedMap.set(liveItem.id, prev ? { ...prev, ...liveItem } : liveItem);
              }
            }
            this.data[col] = Array.from(mergedMap.values()) as any;
          } else {
            this.data[col] = finalColItems as any;
          }
          this.notify(col);
        } else if (!this.liveUpdatedCols.has(col)) {
          // If IDB is empty for this collection, seed it with the snapshot
          await idbSaveCollection(col, this.data[col] as any[]);
        }
      } catch (e) {
        console.warn(`Could not hydrate ${col} from IndexedDB:`, e);
      }
    }

    this.isHydratedFromIdb = true;
  }

  private persistCollection<K extends CollectionKey>(key: K) {
    if (typeof window === 'undefined') return;
    try {
      idbSaveCollection(key, this.data[key] as any[]).catch(() => {});
    } catch (e) {
      console.warn(`Persist to IndexedDB error for ${key}:`, e);
    }
  }

  public get<K extends CollectionKey>(key: K): StoreData[K] {
    return [...(this.data[key] as any)];
  }

  public getById<K extends CollectionKey>(key: K, id: string): any | undefined {
    return (this.data[key] as any[]).find(item => item && item.id === id);
  }

  public subscribe<K extends CollectionKey>(
    key: K,
    callback: (items: StoreData[K]) => void
  ): () => void {
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    const set = this.listeners.get(key)!;
    set.add(callback as Listener);

    // Call immediately with current state
    try {
      callback([...(this.data[key] as any)]);
    } catch (err) {
      console.error(`Error in initial subscriber for ${key}:`, err);
    }

    return () => {
      set.delete(callback as Listener);
    };
  }

  public notify<K extends CollectionKey>(key: K) {
    const set = this.listeners.get(key);
    if (!set) return;
    const current = [...(this.data[key] as any)];
    for (const cb of set) {
      try {
        cb(current);
      } catch (err) {
        console.error(`Error notifying listener for ${key}:`, err);
      }
    }
  }

  public saveItem<K extends CollectionKey>(key: K, item: any) {
    if (!item || !item.id) return;
    this.liveUpdatedCols.add(key);
    // If previously marked as permanently deleted, unmark it upon explicit save/restore
    if (this.permanentlyDeletedIds.has(item.id)) {
      this.permanentlyDeletedIds.delete(item.id);
      this.saveDeletedIds();
    }
    const list = this.data[key] as any[];
    const idx = list.findIndex(i => i && i.id === item.id);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...item };
    } else {
      list.unshift(item);
    }
    this.persistCollection(key);
    this.notify(key);
  }

  public deleteItem<K extends CollectionKey>(key: K, id: string, soft = true) {
    const list = this.data[key] as any[];
    const idx = list.findIndex(i => i && i.id === id);
    if (soft) {
      if (idx >= 0) {
        list[idx] = {
          ...list[idx],
          isDeleted: true,
          deletedAt: new Date().toISOString(),
        };
      }
    } else {
      // Permanent deletion
      this.permanentlyDeletedIds.add(id);
      this.saveDeletedIds();
      if (idx >= 0) {
        list.splice(idx, 1);
      }
    }
    this.persistCollection(key);
    this.notify(key);
  }

  public deleteItemsBatch(items: { collectionName: CollectionKey; id: string }[], soft = true) {
    if (!items || items.length === 0) return;
    const affectedCollections = new Set<CollectionKey>();
    const now = new Date().toISOString();

    for (const item of items) {
      const key = item.collectionName;
      if (!this.data[key]) continue;
      affectedCollections.add(key);
      const list = this.data[key] as any[];
      const idx = list.findIndex(i => i && i.id === item.id);

      if (soft) {
        if (idx >= 0) {
          list[idx] = {
            ...list[idx],
            isDeleted: true,
            deletedAt: now,
          };
        }
      } else {
        this.permanentlyDeletedIds.add(item.id);
        if (idx >= 0) {
          list.splice(idx, 1);
        }
      }
    }

    if (!soft) {
      this.saveDeletedIds();
    }

    for (const col of affectedCollections) {
      this.persistCollection(col);
      this.notify(col);
    }
  }

  public syncFromFirestore<K extends CollectionKey>(key: K, firestoreItems: any[], replaceAll = false) {
    if (!firestoreItems || !Array.isArray(firestoreItems)) return;
    this.liveUpdatedCols.add(key);
    const current = this.data[key] as any[];
    const map = new Map<string, any>();

    if (replaceAll) {
      const existingMap = new Map<string, any>();
      for (const item of current) {
        if (item && item.id) existingMap.set(item.id, item);
      }
      for (const item of firestoreItems) {
        if (item && item.id && !this.permanentlyDeletedIds.has(item.id)) {
          const local = existingMap.get(item.id);
          if (local?.isDeleted && !item.isDeleted && !item.restoredAt) {
            map.set(item.id, { ...local, ...item, isDeleted: true, deletedAt: local.deletedAt || new Date().toISOString() });
          } else {
            map.set(item.id, { ...(local || {}), ...item });
          }
        }
      }
    } else {
      // Current items first (skipping permanently deleted)
      for (const item of current) {
        if (item && item.id && !this.permanentlyDeletedIds.has(item.id)) {
          map.set(item.id, item);
        }
      }
      // Overlay fresh firestore items
      for (const item of firestoreItems) {
        if (item && item.id && !this.permanentlyDeletedIds.has(item.id)) {
          const local = map.get(item.id);
          // If locally marked soft deleted, preserve soft delete unless explicitly restored remotely
          if (local?.isDeleted && !item.isDeleted && !item.restoredAt) {
            map.set(item.id, { ...local, ...item, isDeleted: true, deletedAt: local.deletedAt || new Date().toISOString() });
          } else {
            map.set(item.id, { ...(local || {}), ...item });
          }
        }
      }
    }

    this.data[key] = Array.from(map.values()) as any;
    this.persistCollection(key);
    this.notify(key);
  }

  public applyFeaturedStudents(assignments: TopStudentAssignment[]) {
    if (!Array.isArray(assignments)) return;
    const assignedMap = new Map(assignments.map(a => [a.studentId, a]));
    const currentStudents = this.data.students;
    let changed = false;

    for (let i = 0; i < currentStudents.length; i++) {
      const s = currentStudents[i];
      if (!s) continue;
      const assign = assignedMap.get(s.id);
      if (assign) {
        if (!s.isTopStudent || s.topStudentRank !== assign.rank || s.topStudentReason !== assign.reason) {
          currentStudents[i] = {
            ...s,
            isTopStudent: true,
            topStudentRank: assign.rank,
            topStudentReason: assign.reason || '',
          };
          changed = true;
        }
      } else if (s.isTopStudent) {
        currentStudents[i] = {
          ...s,
          isTopStudent: false,
          topStudentRank: 0,
          topStudentReason: '',
        };
        changed = true;
      }
    }

    if (changed) {
      this.persistCollection('students');
      this.notify('students');
    }
  }

  // Authentication Helpers
  public findUserByPhone(phone: string): UserAccount | undefined {
    const norm = normalizePhone(phone);
    if (!norm) return undefined;
    return this.data.users.find(u => u && normalizePhone(u.phone) === norm && !u.isDeleted);
  }

  public hasSuperAdmin(): boolean {
    return this.data.users.some(
      u => u && (u.role === 'superAdmin' || u.role === 'admin') && u.isActive !== false && !u.isDeleted
    );
  }

  public repairAndDeduplicateCertificates(): { total: number; fixed: number } {
    const current = this.data.certificates;
    const { items, hasChanges } = sanitizeCertificates(current);
    let fixed = 0;
    for (let i = 0; i < current.length; i++) {
      if (current[i].certificateNumber !== items[i]?.certificateNumber) {
        fixed++;
      }
    }
    if (hasChanges || fixed > 0) {
      this.data.certificates = items;
      this.persistCollection('certificates');
      this.notify('certificates');
    }
    return { total: items.length, fixed };
  }

  public resetToSeed(): void {
    this.data = {
      users: (realSnapshot.users as any[]) || [],
      supervisors: (realSnapshot.supervisors as any[]) || [],
      students: (realSnapshot.students as any[]) || [],
      languageCertificates: (realSnapshot.languageCertificates as any[]) || [],
      projects: (realSnapshot.projects as any[]) || [],
      achievements: (realSnapshot.achievements as any[]) || [],
      certificates: (realSnapshot.certificates as any[]) || [],
      events: (realSnapshot.events as any[]) || [],
      announcements: (realSnapshot.announcements as any[]) || [],
      auditLogs: (realSnapshot.auditLogs as any[]) || [],
      clubs: INITIAL_CLUBS_DATA,
      clubEnrollments: [],
      olympiadTests: [],
      olympiadAttempts: [],
      scholarships: [],
      scholarshipApplications: [],
      polls: [],
    };
    for (const key of Object.keys(this.data) as CollectionKey[]) {
      this.persistCollection(key);
      this.notify(key);
    }
  }
}

export const offlineStore = new OfflineStore();
