import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {
  ensureNeonSchema,
  getNeonSql,
  isNeonConfigured,
  upsertNeonDocsBatch,
} from '../src/server/neonDb.ts';
import { INITIAL_CLUBS_DATA } from '../src/data/initialClubsData.ts';

dotenv.config();

const DEFAULT_SITE_FOOTER = {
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
};

const ALL_FIRESTORE_COLLECTIONS = [
  'users',
  'students',
  'supervisors',
  'projects',
  'achievements',
  'certificates',
  'languageCertificates',
  'events',
  'eventRegistrations',
  'announcements',
  'clubs',
  'clubEnrollments',
  'olympiadTests',
  'olympiadAttempts',
  'scholarships',
  'scholarshipApplications',
  'polls',
  'auditLogs',
  'settings',
  'telegramLinks',
  'loginAttempts',
  'passwordResets',
  'profile_photos',
  'firebase_storage_files',
] as const;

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

async function fetchFirestoreCollection(
  baseUrl: string,
  keyParam: string,
  collectionPath: string
): Promise<{ status: 'ok' | 'quota' | 'error'; docs: Array<Record<string, any>>; detail?: string }> {
  const segments = collectionPath.split('/').filter(Boolean);
  const collectionId = segments[segments.length - 1];
  const parentPath =
    segments.length > 1 ? `/${segments.slice(0, -1).map(encodeURIComponent).join('/')}` : '';
  const queryUrl = `${baseUrl}${parentPath}:runQuery${keyParam ? `?${keyParam}` : ''}`;

  const docs: Array<Record<string, any>> = [];
  let lastDocName = '';
  const pageSize = 500;

  try {
    for (let page = 0; page < 20; page++) {
      const structuredQuery: Record<string, any> = {
        from: [{ collectionId }],
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: pageSize,
      };
      if (lastDocName) {
        structuredQuery.startAt = {
          values: [{ referenceValue: lastDocName }],
          before: false,
        };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const resp = await fetch(queryUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery }),
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (resp.status === 429) {
        return { status: 'quota', docs, detail: '429 RESOURCE_EXHAUSTED' };
      }
      if (!resp.ok) {
        const text = await resp.text().catch(() => '');
        return { status: 'error', docs, detail: `HTTP ${resp.status}: ${text.slice(0, 120)}` };
      }

      const rows: any[] = await resp.json();
      let pageCount = 0;
      let latest = '';
      for (const row of rows) {
        if (!row?.document?.fields) continue;
        pageCount++;
        latest = String(row.document.name || '');
        const parts = latest.split('/');
        const id = parts[parts.length - 1] || '';
        if (!id) continue;
        docs.push({ ...decodeFsFields(row.document.fields), id });
      }
      if (pageCount < pageSize || !latest) break;
      lastDocName = latest;
    }

    return { status: 'ok', docs };
  } catch (err: any) {
    return { status: 'error', docs, detail: err?.message || String(err) };
  }
}

async function main() {
  if (!isNeonConfigured()) {
    console.error('DATABASE_URL is not configured in .env');
    process.exit(1);
  }

  console.log('1. Initializing Neon PostgreSQL schema...');
  await ensureNeonSchema();
  const sql = getNeonSql();
  console.log('   Schema ready (portal_docs + 9 indexes).');

  // Step 2: Seed from local snapshot + initial clubs + default footer
  console.log('2. Seeding baseline snapshot & club registry into Neon...');
  const snapshotPath = path.resolve(process.cwd(), 'src/data/realFirestoreSnapshot.json');
  const snapshotRaw = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));

  const seedCollections = [
    'users',
    'students',
    'supervisors',
    'projects',
    'achievements',
    'certificates',
    'languageCertificates',
    'events',
    'announcements',
    'auditLogs',
  ];

  for (const col of seedCollections) {
    const items = Array.isArray(snapshotRaw?.[col]) ? snapshotRaw[col] : [];
    if (items.length > 0) {
      const count = await upsertNeonDocsBatch(col, items);
      console.log(`   [snapshot] ${col}: ${count} docs`);
    }
  }

  // Clubs: seed INITIAL_CLUBS_DATA first, then overlay any clubs in snapshot
  const snapClubs = Array.isArray(snapshotRaw?.clubs) ? snapshotRaw.clubs : [];
  await upsertNeonDocsBatch('clubs', INITIAL_CLUBS_DATA as any[]);
  if (snapClubs.length > 0) {
    await upsertNeonDocsBatch('clubs', snapClubs);
  }
  console.log(`   [seed] clubs: ${INITIAL_CLUBS_DATA.length} base (+ ${snapClubs.length} snapshot)`);

  // Footer settings baseline
  const footerDoc =
    snapshotRaw?.siteFooter && typeof snapshotRaw.siteFooter === 'object'
      ? { ...DEFAULT_SITE_FOOTER, ...snapshotRaw.siteFooter, id: 'siteFooter' }
      : DEFAULT_SITE_FOOTER;
  await upsertNeonDocsBatch('settings', [footerDoc]);
  console.log('   [seed] settings/siteFooter');

  // Step 3: Pull live updates from Firestore REST API (if quota permits)
  console.log('3. Checking live Firestore for newer records...');
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const fsCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fsCfg.projectId
  )}/databases/${encodeURIComponent(fsCfg.firestoreDatabaseId)}/documents`;
  const keyParam = fsCfg.apiKey ? `key=${encodeURIComponent(fsCfg.apiKey)}` : '';

  const quotaHitCols: string[] = [];
  const errorCols: string[] = [];
  const storageFileDocs: Array<Record<string, any>> = [];

  for (const col of ALL_FIRESTORE_COLLECTIONS) {
    if (quotaHitCols.length > 0) {
      quotaHitCols.push(col);
      continue;
    }
    const res = await fetchFirestoreCollection(baseUrl, keyParam, col);
    if (res.status === 'quota') {
      quotaHitCols.push(col);
      console.warn(`   [firestore] ${col}: 429 quota exceeded — skipping remaining live Firestore pulls.`);
      continue;
    }
    if (res.status === 'error') {
      errorCols.push(`${col} (${res.detail})`);
      console.warn(`   [firestore] ${col}: error — ${res.detail}`);
      continue;
    }
    if (res.docs.length > 0) {
      const written = await upsertNeonDocsBatch(col, res.docs);
      console.log(`   [firestore -> neon] ${col}: synced ${written} live docs`);
      if (col === 'firebase_storage_files') {
        storageFileDocs.push(...res.docs);
      }
    } else {
      console.log(`   [firestore] ${col}: 0 live docs`);
    }
  }

  // Pull storage file chunks if any live firebase_storage_files docs exist
  for (const sf of storageFileDocs) {
    if (!sf?.id) continue;
    const chunkPath = `firebase_storage_files/${sf.id}/chunks`;
    const chunkRes = await fetchFirestoreCollection(baseUrl, keyParam, chunkPath);
    if (chunkRes.status === 'ok' && chunkRes.docs.length > 0) {
      await upsertNeonDocsBatch(chunkPath, chunkRes.docs);
      console.log(`   [firestore -> neon] ${chunkPath}: ${chunkRes.docs.length} chunks`);
    } else if (chunkRes.status === 'quota') {
      quotaHitCols.push(chunkPath);
      break;
    }
  }

  // Summary from Neon
  console.log('\n4. Final Neon `portal_docs` row counts:');
  const counts = await sql`
    SELECT collection, COUNT(*)::int AS total
    FROM portal_docs
    GROUP BY collection
    ORDER BY total DESC, collection ASC
  `;
  let grandTotal = 0;
  for (const row of counts as Array<{ collection: string; total: number }>) {
    grandTotal += Number(row.total);
    console.log(`   - ${row.collection}: ${row.total}`);
  }
  console.log(`   TOTAL DOCUMENTS IN NEON: ${grandTotal}`);

  if (quotaHitCols.length > 0) {
    console.log(
      `\n⚠️ Note: Firestore daily quota (429) prevented live delta pull for ${quotaHitCols.length} collection(s). Baseline snapshot & clubs are safely stored in Neon; re-run "npx tsx scripts/migrate-to-neon.ts" once Firestore quota resets to overlay any post-snapshot changes.`
    );
  }
  if (errorCols.length > 0) {
    console.log(`\n⚠️ Note: Errors on ${errorCols.join(', ')}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Migration failed:', err);
    process.exit(1);
  });
