import crypto from 'crypto';

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function setCorsHeaders(req: any, res: any, methods = 'GET,POST,OPTIONS') {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function getSessionSecret(): string {
  const explicit = String(process.env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const dbUrl = String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.GOOGLE_DRIVE_SECRET ||
      'iqtidor-fallback-dev-secret'
  ).trim();
  return crypto.createHmac('sha256', dbUrl).update('iqtidor-session-key-v1').digest('hex');
}

function verifyBearerToken(authHeader: string | undefined): { uid: string; role: string } | null {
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
    return { uid: parsed.uid, role: parsed.role };
  } catch {
    return null;
  }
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

function resolveRoute(req: any): { op: string; fileId: string } {
  let op = String(req?.query?.op || '').trim().toLowerCase();
  let fileId = String(req?.query?.fileId || '').trim();

  if (req?.url) {
    try {
      const parsed = new URL(String(req.url), 'http://localhost');
      if (!op) op = String(parsed.searchParams.get('op') || '').trim().toLowerCase();
      if (!fileId) fileId = String(parsed.searchParams.get('fileId') || '').trim();

      const pathname = parsed.pathname.replace(/\/+$/, '');
      if (pathname.startsWith('/api/drive/file/')) {
        op = 'file';
        if (!fileId) {
          fileId = decodeURIComponent(pathname.slice('/api/drive/file/'.length).split('/')[0] || '').trim();
        }
      } else if (pathname === '/api/drive/status') {
        op = 'status';
      } else if (pathname === '/api/drive/upload') {
        op = 'upload';
      } else if (pathname === '/api/drive/delete') {
        op = 'delete';
      }
    } catch {
      // ignore URL parse error
    }
  }

  return { op, fileId };
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  const { op, fileId } = resolveRoute(req);
  const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
  const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

  if (op === 'status' || (!op && req.method === 'GET' && !fileId)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      ok: true,
      configured: Boolean(driveScriptUrl),
    });
  }

  if (op === 'file' || (req.method === 'GET' && fileId)) {
    if (!/^[a-zA-Z0-9_-]{5,120}$/.test(fileId)) {
      return res.status(400).json({ error: 'Noto‘g‘ri fayl identifikatori.' });
    }
    if (!driveScriptUrl) {
      return res.status(503).json({ error: 'Google Drive server ulanmagan.' });
    }

    try {
      const url = new URL(driveScriptUrl);
      url.searchParams.set('fileId', fileId);
      if (driveSecret) url.searchParams.set('secret', driveSecret);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);
      const scriptResp = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timeout);

      const rawText = await scriptResp.text();
      const parsed = JSON.parse(rawText);
      if (!parsed || !parsed.ok || !parsed.base64) {
        return res.status(404).json({ error: parsed?.error || 'Fayl Google Drive xotirasidan topilmadi.' });
      }

      const buffer = Buffer.from(String(parsed.base64), 'base64');
      const mimeType = String(parsed.mimeType || 'application/pdf');
      const fileName = String(parsed.fileName || `${fileId}.pdf`);

      const reqUrl = req?.url ? new URL(String(req.url), 'http://localhost') : null;
      const chunkParam = req?.query?.chunk ?? reqUrl?.searchParams.get('chunk');
      const chunkBytesParam = req?.query?.chunkBytes ?? reqUrl?.searchParams.get('chunkBytes');

      if (chunkParam !== undefined && chunkParam !== null && String(chunkParam) !== '') {
        const chunkIndex = Math.max(0, Math.floor(Number(chunkParam) || 0));
        const chunkSize = Math.max(256 * 1024, Math.min(3_800_000, Math.floor(Number(chunkBytesParam) || 3_500_000)));
        const start = chunkIndex * chunkSize;
        const end = Math.min(buffer.byteLength, start + chunkSize);
        const slice = start < buffer.byteLength ? buffer.subarray(start, end) : Buffer.alloc(0);

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-File-Content-Type', mimeType);
        res.setHeader('X-Total-Bytes', String(buffer.byteLength));
        res.setHeader('X-File-Name', encodeURIComponent(fileName));
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
        return res.status(200).send(slice);
      }

      if (process.env.VERCEL && buffer.byteLength > 4_200_000) {
        return res.status(413).json({
          ok: false,
          chunkedRequired: true,
          totalBytes: buffer.byteLength,
          mimeType,
          fileName,
        });
      }

      res.setHeader('Content-Type', mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(fileName)}"`);
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
      return res.status(200).send(buffer);
    } catch {
      return res.status(502).json({ error: 'Google Drive xotirasidan faylni yuklab bo‘lmadi.' });
    }
  }

  if (op === 'upload') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const session = verifyBearerToken(req.headers?.authorization);
    if (!session) {
      return res.status(401).json({ ok: false, code: 'unauthorized', error: 'Fayl yuklash uchun tizimga kiring.' });
    }

    if (!driveScriptUrl) {
      return res.status(200).json({
        ok: false,
        configured: false,
        fallback: true,
        message: 'GOOGLE_DRIVE_SCRIPT_URL sozlanmagan.',
      });
    }

    const { fileName, mimeType, base64, category } = parseBody(req);
    if (!base64 || typeof base64 !== 'string') {
      return res.status(400).json({ ok: false, error: 'Fayl ma’lumotlari topilmadi.' });
    }

    if (base64.length > 6 * 1024 * 1024) {
      return res.status(413).json({ ok: false, fallback: true, error: 'Fayl juda katta.' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 45000);

      const scriptResp = await fetch(driveScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        signal: controller.signal,
        body: JSON.stringify({
          action: 'upload',
          secret: driveSecret,
          fileName: String(fileName || 'hujjat.pdf').slice(0, 200),
          mimeType: String(mimeType || 'application/pdf').slice(0, 120),
          category: String(category || 'other').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 50) || 'other',
          base64,
        }),
      });
      clearTimeout(timeout);

      const rawText = await scriptResp.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return res.status(200).json({ ok: false, configured: true, fallback: true });
      }

      if (!parsed || !parsed.ok || !parsed.fileId) {
        return res.status(200).json({ ok: false, configured: true, fallback: true, error: parsed?.error });
      }

      const uploadedFileId = String(parsed.fileId);
      return res.status(200).json({
        ok: true,
        configured: true,
        fileId: uploadedFileId,
        fileUrl: `/api/drive/file/${encodeURIComponent(uploadedFileId)}`,
        storagePath: `gdrive://${String(category || 'other')}/${uploadedFileId}`,
        fileName: parsed.fileName || fileName,
        size: parsed.size,
      });
    } catch {
      return res.status(200).json({ ok: false, configured: true, fallback: true });
    }
  }

  if (op === 'delete') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const session = verifyBearerToken(req.headers?.authorization);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Ruxsat yo‘q.' });
    }

    if (!driveScriptUrl) {
      return res.status(200).json({ ok: false, skipped: true });
    }

    const targetFileId = String(parseBody(req)?.fileId || '').trim();
    if (!/^[a-zA-Z0-9_-]{5,120}$/.test(targetFileId)) {
      return res.status(400).json({ ok: false });
    }

    try {
      await fetch(driveScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: JSON.stringify({
          action: 'delete',
          secret: driveSecret,
          fileId: targetFileId,
        }),
      });
      return res.status(200).json({ ok: true });
    } catch {
      return res.status(200).json({ ok: false });
    }
  }

  return res.status(404).json({ ok: false, error: 'Drive amali topilmadi.' });
}
