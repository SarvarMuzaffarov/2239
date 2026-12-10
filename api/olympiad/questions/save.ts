import {
  setCorsHeaders,
  normalizeQuestionsPayload,
  sealQuestionBank,
} from '../_lib';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { olympiadId, title, questions } = req.body || {};
    const cleanId = String(olympiadId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9_-]{3,128}$/.test(cleanId)) {
      return res.status(400).json({ ok: false, error: 'Noto‘g‘ri olimpiada identifikatori.' });
    }

    const normalized = normalizeQuestionsPayload(questions);
    if (normalized.length === 0) {
      return res.status(400).json({ ok: false, error: 'Kamida 1 ta to‘liq savol va 2 ta javob varianti kiriting.' });
    }

    const totalPoints = normalized.reduce((sum, q) => sum + q.points, 0);
    const encryptedBank = sealQuestionBank(normalized);

    let driveFileId: string | undefined;
    let driveUrl: string | undefined;

    const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
    const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

    if (driveScriptUrl) {
      try {
        const jsonPayload = JSON.stringify({
          olympiadId: cleanId,
          title: String(title || 'Olimpiada'),
          updatedAt: new Date().toISOString(),
          questions: normalized,
        });
        const base64 = Buffer.from(jsonPayload, 'utf8').toString('base64');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        const scriptResp = await fetch(driveScriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          redirect: 'follow',
          signal: controller.signal,
          body: JSON.stringify({
            action: 'upload',
            secret: driveSecret,
            fileName: `olympiad_${cleanId}.json`,
            mimeType: 'application/json',
            category: 'olympiads',
            base64,
          }),
        });
        clearTimeout(timeout);
        const rawText = await scriptResp.text();
        const parsed = JSON.parse(rawText);
        if (parsed?.ok && parsed?.fileId) {
          driveFileId = String(parsed.fileId);
          driveUrl = `/api/drive/file/${encodeURIComponent(driveFileId)}`;
        }
      } catch {
        // Non-fatal: encryptedBank is returned
      }
    }

    return res.json({
      ok: true,
      questionCount: normalized.length,
      totalPoints,
      driveFileId,
      driveUrl,
      encryptedBank,
    });
  } catch (err: any) {
    return res.status(500).json({ ok: false, error: 'Savollarni saqlashda server xatoligi yuz berdi.' });
  }
}
