export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');

  if (req.method === 'OPTIONS') {
    return typeof res.status === 'function' ? res.status(200).end() : res.end();
  }

  let fileId = String(req?.query?.fileId || '').trim();
  if (!fileId && req?.url) {
    try {
      const parsed = new URL(String(req.url), 'http://localhost');
      const parts = parsed.pathname.split('/').filter(Boolean);
      fileId = decodeURIComponent(parts[parts.length - 1] || '');
    } catch {
      // ignore URL parse error
    }
  }

  if (!/^[a-zA-Z0-9_-]{5,120}$/.test(fileId)) {
    return res.status(400).json({ error: 'Noto‘g‘ri fayl identifikatori.' });
  }

  const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
  const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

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

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(fileName)}"`);
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).send(buffer);
  } catch {
    return res.status(502).json({ error: 'Google Drive xotirasidan faylni yuklab bo‘lmadi.' });
  }
}
