import crypto from 'crypto';

function setCorsHeaders(res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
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

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const session = verifyBearerToken(req.headers?.authorization);
  if (!session) {
    return res.status(401).json({ ok: false, code: 'unauthorized', error: 'Fayl yuklash uchun tizimga kiring.' });
  }

  const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
  const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

  if (!driveScriptUrl) {
    return res.status(200).json({
      ok: false,
      configured: false,
      fallback: true,
      message: 'GOOGLE_DRIVE_SCRIPT_URL sozlanmagan.',
    });
  }

  let body: any = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }

  const { fileName, mimeType, base64, category } = body || {};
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

    const fileId = String(parsed.fileId);
    return res.status(200).json({
      ok: true,
      configured: true,
      fileId,
      fileUrl: `/api/drive/file/${encodeURIComponent(fileId)}`,
      storagePath: `gdrive://${String(category || 'other')}/${fileId}`,
      fileName: parsed.fileName || fileName,
      size: parsed.size,
    });
  } catch {
    return res.status(200).json({ ok: false, configured: true, fallback: true });
  }
}
