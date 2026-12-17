import 'dotenv/config';
import { neon } from '@neondatabase/serverless';

const DATABASE_URL = String(
  process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL || ''
).trim();
const DRIVE_SCRIPT_URL = String(process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
const DRIVE_SECRET = String(process.env.GOOGLE_DRIVE_SECRET || '').trim();

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string; byteLength: number } | null {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx <= 0) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const isBase64 = header.includes(';base64');
  const mimeType = header.split(';')[0] || 'application/octet-stream';
  const buf = isBase64 ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8');
  return {
    mimeType,
    base64: buf.toString('base64'),
    byteLength: buf.byteLength,
  };
}

async function uploadToGoogleDriveWithRetry(
  opts: {
    fileName: string;
    mimeType: string;
    category: string;
    base64: string;
  },
  maxAttempts = 3
): Promise<{ fileId: string; fileUrl: string; storagePath: string }> {
  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const resp = await fetch(DRIVE_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        signal: controller.signal,
        body: JSON.stringify({
          action: 'upload',
          secret: DRIVE_SECRET,
          fileName: opts.fileName,
          mimeType: opts.mimeType,
          category: opts.category,
          base64: opts.base64,
        }),
      });
      const raw = await resp.text();
      const parsed = JSON.parse(raw);
      if (!parsed?.ok || !parsed?.fileId) {
        throw new Error(parsed?.error || 'Google Drive upload failed');
      }
      const fileId = String(parsed.fileId);
      return {
        fileId,
        fileUrl: `/api/drive/file/${encodeURIComponent(fileId)}`,
        storagePath: `gdrive://${opts.category}/${fileId}`,
      };
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, 800 * attempt));
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastErr || new Error('Google Drive upload failed after retries');
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const cur = idx++;
      if (cur >= items.length) break;
      await worker(items[cur]);
    }
  });
  await Promise.all(runners);
}

async function main() {
  if (!DATABASE_URL) {
    console.error('DATABASE_URL sozlanmagan (.env faylini tekshiring).');
    process.exit(1);
  }

  if (!DRIVE_SCRIPT_URL) {
    console.log('GOOGLE_DRIVE_SCRIPT_URL hali kiritilmagan.');
    console.log('Google Drive ga fayllarni kochirish uchun avval Apps Script Web App ni deploy qiling va URL ni .env / Vercel ga qoshing.');
    process.exit(0);
  }

  const sql = neon(DATABASE_URL);
  let migratedFiles = 0;
  let failedFiles = 0;
  let freedBytes = 0;

  // 1. Migrate chunked PDFs from firebase_storage_files
  const fileHeaders = (await sql`
    SELECT id, data FROM portal_docs
    WHERE collection = 'firebase_storage_files'
  `) as Array<{ id: string; data: Record<string, any> }>;

  await runPool(fileHeaders, 2, async header => {
    const fileId = header.id;
    const meta = header.data || {};
    try {
      const chunkRows = (await sql`
        SELECT id, data FROM portal_docs
        WHERE collection = ${`firebase_storage_files/${fileId}/chunks`}
      `) as Array<{ id: string; data: Record<string, any> }>;
      if (chunkRows.length === 0) return;

      const ordered = [...chunkRows].sort(
        (a, b) => Number(a.data?.chunkIndex ?? a.id) - Number(b.data?.chunkIndex ?? b.id)
      );
      const buffers = ordered
        .map(c => String(c.data?.data || ''))
        .filter(Boolean)
        .map(b64 => Buffer.from(b64, 'base64'));
      if (buffers.length === 0) return;

      const fullBuffer = Buffer.concat(buffers);
      const category = String(meta.category || 'certificates');
      const fileName = String(meta.fileName || `${fileId}.pdf`);
      const mimeType = String(meta.fileType || 'application/pdf');

      const uploaded = await uploadToGoogleDriveWithRetry({
        fileName: `${fileId}_${fileName}`,
        mimeType,
        category,
        base64: fullBuffer.toString('base64'),
      });

      const oldUrl = `firebase-storage://${fileId}`;
      const refCols = ['certificates', 'projects', 'achievements', 'languageCertificates', 'scholarships'];
      for (const col of refCols) {
        const refs = (await sql`
          SELECT id, data FROM portal_docs
          WHERE collection = ${col} AND data->>'fileUrl' = ${oldUrl}
        `) as Array<{ id: string; data: Record<string, any> }>;
        for (const r of refs) {
          const nextData = {
            ...(r.data || {}),
            fileUrl: uploaded.fileUrl,
            storagePath: uploaded.storagePath,
            updatedAt: new Date().toISOString(),
          };
          await sql`
            UPDATE portal_docs SET data = ${JSON.stringify(nextData)}::jsonb, updated_at = ${nextData.updatedAt}
            WHERE collection = ${col} AND id = ${r.id}
          `;
        }
      }

      await sql`DELETE FROM portal_docs WHERE collection = ${`firebase_storage_files/${fileId}/chunks`}`;
      await sql`DELETE FROM portal_docs WHERE collection = 'firebase_storage_files' AND id = ${fileId}`;
      migratedFiles++;
      freedBytes += fullBuffer.byteLength;
      console.log(`[chunk -> Drive] ${fileName} (${Math.round(fullBuffer.byteLength / 1024)} KB)`);
    } catch (err: any) {
      failedFiles++;
      console.error(`[chunk ERROR] ${fileId}:`, err?.message || err);
    }
  });

  // 2. Migrate inline data: files across content collections
  const fileCols = ['languageCertificates', 'certificates', 'projects', 'achievements', 'events', 'announcements'];
  for (const col of fileCols) {
    const rows = (await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${col}
        AND (
          COALESCE(data->>'fileDataUrl', '') LIKE 'data:%'
          OR COALESCE(data->>'fileUrl', '') LIKE 'data:%'
        )
    `) as Array<{ id: string; data: Record<string, any> }>;

    await runPool(rows, 2, async r => {
      try {
        const doc = r.data || {};
        const candidate =
          typeof doc.fileDataUrl === 'string' && doc.fileDataUrl.startsWith('data:')
            ? doc.fileDataUrl
            : String(doc.fileUrl || '');
        const parsed = parseDataUrl(candidate);
        if (!parsed) return;

        const ext = parsed.mimeType.includes('pdf') ? 'pdf' : parsed.mimeType.includes('png') ? 'png' : 'jpg';
        const fileName = String(doc.fileName || `${col}_${r.id}.${ext}`);
        const uploaded = await uploadToGoogleDriveWithRetry({
          fileName: `${r.id}_${fileName}`,
          mimeType: parsed.mimeType,
          category: col,
          base64: parsed.base64,
        });

        const nextData: Record<string, any> = {
          ...doc,
          fileUrl: uploaded.fileUrl,
          storagePath: uploaded.storagePath,
          hasFile: true,
          updatedAt: new Date().toISOString(),
        };
        delete nextData.fileDataUrl;

        await sql`
          UPDATE portal_docs SET data = ${JSON.stringify(nextData)}::jsonb, updated_at = ${nextData.updatedAt}
          WHERE collection = ${col} AND id = ${r.id}
        `;
        migratedFiles++;
        freedBytes += parsed.byteLength;
        console.log(`[${col} -> Drive] ${r.id} (${Math.round(parsed.byteLength / 1024)} KB)`);
      } catch (err: any) {
        failedFiles++;
        console.error(`[${col} ERROR] ${r.id}:`, err?.message || err);
      }
    });
  }

  // 3. Migrate inline avatar images
  const avatarCols = ['students', 'supervisors', 'users', 'profile_photos'];
  for (const col of avatarCols) {
    const rows = (await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${col}
        AND (
          COALESCE(data->>'avatarUrl', '') LIKE 'data:%'
          OR COALESCE(data->>'photoURL', '') LIKE 'data:%'
          OR COALESCE(data->>'photoUrl', '') LIKE 'data:%'
          OR COALESCE(data->>'dataUrl', '') LIKE 'data:%'
        )
    `) as Array<{ id: string; data: Record<string, any> }>;

    await runPool(rows, 3, async r => {
      try {
        const doc = r.data || {};
        const candidate =
          (typeof doc.avatarUrl === 'string' && doc.avatarUrl.startsWith('data:') && doc.avatarUrl) ||
          (typeof doc.photoURL === 'string' && doc.photoURL.startsWith('data:') && doc.photoURL) ||
          (typeof doc.photoUrl === 'string' && doc.photoUrl.startsWith('data:') && doc.photoUrl) ||
          (typeof doc.dataUrl === 'string' && doc.dataUrl.startsWith('data:') && doc.dataUrl) ||
          '';
        const parsed = parseDataUrl(candidate);
        if (!parsed) return;

        const ext = parsed.mimeType.includes('png') ? 'png' : 'jpg';
        const uploaded = await uploadToGoogleDriveWithRetry({
          fileName: `profile_${col}_${r.id}.${ext}`,
          mimeType: parsed.mimeType,
          category: 'profilePhotos',
          base64: parsed.base64,
        });

        const nextData: Record<string, any> = {
          ...doc,
          updatedAt: new Date().toISOString(),
        };
        if (typeof doc.avatarUrl === 'string' && doc.avatarUrl.startsWith('data:')) nextData.avatarUrl = uploaded.fileUrl;
        if (typeof doc.photoURL === 'string' && doc.photoURL.startsWith('data:')) nextData.photoURL = uploaded.fileUrl;
        if (typeof doc.photoUrl === 'string' && doc.photoUrl.startsWith('data:')) nextData.photoUrl = uploaded.fileUrl;
        if (col === 'profile_photos') {
          nextData.photoUrl = uploaded.fileUrl;
          delete nextData.dataUrl;
        }

        await sql`
          UPDATE portal_docs SET data = ${JSON.stringify(nextData)}::jsonb, updated_at = ${nextData.updatedAt}
          WHERE collection = ${col} AND id = ${r.id}
        `;
        migratedFiles++;
        freedBytes += parsed.byteLength;
        console.log(`[avatar ${col} -> Drive] ${r.id} (${Math.round(parsed.byteLength / 1024)} KB)`);
      } catch (err: any) {
        failedFiles++;
        console.error(`[avatar ${col} ERROR] ${r.id}:`, err?.message || err);
      }
    });
  }

  console.log(
    `Yakunlandi! Jami ${migratedFiles} ta fayl Google Drive ga kochirildi (${(freedBytes / (1024 * 1024)).toFixed(2)} MB bazadan boshatildi). Xatolar: ${failedFiles}`
  );
  if (failedFiles > 0) process.exit(1);
}

main().catch(err => {
  console.error('Migration failed:', err?.message || err);
  process.exit(1);
});
