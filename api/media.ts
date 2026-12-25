import { neon } from '@neondatabase/serverless';

const ALLOWED_MEDIA_COLLECTIONS = new Set([
  'students',
  'supervisors',
  'languageCertificates',
  'certificates',
  'projects',
  'achievements',
  'profile_photos',
  'events',
  'announcements',
]);

let cachedSql: any = null;
function getNeonDatabaseUrl(): string {
  return String(
    process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL_UNPOOLED ||
      ''
  ).trim();
}
function getSql() {
  if (cachedSql) return cachedSql;
  const url = getNeonDatabaseUrl();
  if (!url) throw new Error('DATABASE_URL is not configured');
  cachedSql = neon(url);
  return cachedSql;
}

function parseDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } | null {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx <= 0) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const isBase64 = header.includes(';base64');
  const mimeType = header.split(';')[0] || 'application/octet-stream';
  try {
    const buffer = isBase64
      ? Buffer.from(body, 'base64')
      : Buffer.from(decodeURIComponent(body), 'utf8');
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function isSafeRedirectUrl(raw: string): boolean {
  if (raw.startsWith('/api/drive/file/')) return !raw.includes('..') && !raw.includes('\\');
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req: any, res: any) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!getNeonDatabaseUrl()) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  let col = String(req?.query?.col || '').trim();
  let id = String(req?.query?.id || '').trim();
  let kind = String(req?.query?.kind || '').trim();

  if ((!col || !id) && req?.url) {
    try {
      const parsed = new URL(String(req.url), 'http://localhost');
      if (!col) col = parsed.searchParams.get('col') || '';
      if (!id) id = parsed.searchParams.get('id') || '';
      if (!kind) kind = parsed.searchParams.get('kind') || '';
    } catch {
      // ignore URL parse error
    }
  }

  if (!ALLOWED_MEDIA_COLLECTIONS.has(col) || !id || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid media query' });
  }

  try {
    const sql = getSql();
    const rows = await sql`
      SELECT id, data FROM portal_docs
      WHERE collection = ${col} AND id = ${id}
      LIMIT 1
    `;

    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: 'Media not found' });
    }

    const doc = rows[0].data || {};
    let candidate = '';
    if (kind === 'avatar') {
      candidate = String(doc.avatarUrl || doc.photoURL || doc.photoUrl || '');
      if (!candidate || candidate.startsWith('/api/media?')) {
        const altIds = Array.from(new Set([String(doc.userId || ''), id].filter(Boolean)));
        if (altIds.length > 0) {
          const ppRows = await sql`
            SELECT data FROM portal_docs
            WHERE collection = 'profile_photos' AND id = ANY(${altIds}::text[])
            LIMIT 1
          `;
          if (ppRows?.length > 0) {
            const pp = ppRows[0].data || {};
            candidate = String(pp.dataUrl || pp.photoUrl || '');
          }
        }
      }
    } else {
      candidate = String(doc.fileDataUrl || doc.fileUrl || doc.photoUrl || '');
    }

    if (!candidate) {
      return res.status(404).json({ error: 'Empty media payload' });
    }

    if (candidate.startsWith('/api/drive/file/') || candidate.startsWith('https://') || candidate.startsWith('http://')) {
      if (!isSafeRedirectUrl(candidate)) {
        return res.status(400).json({ error: 'Invalid media redirect URL' });
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.setHeader('Location', candidate);
      return res.status(302).end();
    }

    const decoded = parseDataUrl(candidate);
    if (!decoded) {
      return res.status(404).json({ error: 'Unsupported media format' });
    }

    const ext =
      decoded.mimeType.includes('pdf')
        ? 'pdf'
        : decoded.mimeType.includes('png')
        ? 'png'
        : decoded.mimeType.includes('webp')
        ? 'webp'
        : 'jpg';
    const rawName = String(doc.fileName || `${col}_${id}.${ext}`).replace(/[\r\n"]/g, '_');

    res.setHeader('Content-Type', decoded.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(rawName)}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).send(decoded.buffer);
  } catch (err: any) {
    console.error('/api/media error:', err?.message || err);
    return res.status(500).json({ error: 'Media fetch failed' });
  }
}
