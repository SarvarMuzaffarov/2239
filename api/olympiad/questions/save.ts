import crypto from 'crypto';

interface ServerOlympiadQuestion {
  id: string;
  questionType?: 'choice' | 'short_answer';
  text: string;
  formula?: string;
  imageUrl?: string;
  options: string[];
  correctIndex: number;
  acceptedAnswers?: string[];
  numericTolerance?: number;
  caseSensitive?: boolean;
  answerPlaceholder?: string;
  points: number;
  explanation?: string;
}

const DEFAULT_AES_SEED = 'TKTI_Yangiyer_Iqtidorli_Talabalar_Olympiad_AES_Key_2026';

function getPrimaryAesKey(): Buffer {
  const seed = String(process.env.OLYMPIAD_SECRET || DEFAULT_AES_SEED).trim() || DEFAULT_AES_SEED;
  return crypto.createHash('sha256').update(seed).digest();
}

function setCorsHeaders(res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );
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

function normalizeQuestionsPayload(raw: any[]): ServerOlympiadQuestion[] {
  if (!Array.isArray(raw)) return [];
  const normalized: ServerOlympiadQuestion[] = [];
  for (let i = 0; i < raw.length && i < 500; i++) {
    const q = raw[i];
    if (!q || typeof q !== 'object') continue;
    const text = String(q.text || '').trim();
    if (!text) continue;

    const qType: 'choice' | 'short_answer' = q.questionType === 'short_answer' ? 'short_answer' : 'choice';
    const rawPoints = Number(q.points);
    const points = Number.isFinite(rawPoints) && rawPoints > 0 ? Math.min(100, rawPoints) : 1;

    if (qType === 'short_answer') {
      const acceptedAnswers = Array.isArray(q.acceptedAnswers)
        ? q.acceptedAnswers.map((a: any) => String(a ?? '').trim()).filter(Boolean).slice(0, 20)
        : [];
      if (acceptedAnswers.length === 0) continue;
      const rawTol = Number(q.numericTolerance);
      const numericTolerance = Number.isFinite(rawTol) && rawTol > 0 ? Math.min(1000, rawTol) : undefined;
      normalized.push({
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 80) : `q_${i + 1}`,
        questionType: 'short_answer',
        text,
        ...(typeof q.formula === 'string' && q.formula.trim() ? { formula: q.formula.trim().slice(0, 1000) } : {}),
        ...(typeof q.imageUrl === 'string' && q.imageUrl.trim() ? { imageUrl: q.imageUrl.trim().slice(0, 2000) } : {}),
        options: [],
        correctIndex: 0,
        acceptedAnswers,
        ...(numericTolerance !== undefined ? { numericTolerance } : {}),
        ...(q.caseSensitive ? { caseSensitive: true } : {}),
        ...(typeof q.answerPlaceholder === 'string' && q.answerPlaceholder.trim()
          ? { answerPlaceholder: q.answerPlaceholder.trim().slice(0, 160) }
          : {}),
        points,
        ...(typeof q.explanation === 'string' && q.explanation.trim()
          ? { explanation: q.explanation.trim().slice(0, 2000) }
          : {}),
      });
      continue;
    }

    const options = Array.isArray(q.options)
      ? q.options.map((o: any) => String(o ?? '').trim()).filter(Boolean).slice(0, 6)
      : [];
    if (options.length < 2) continue;
    const rawCorrect = Number.isInteger(Number(q.correctIndex)) ? Number(q.correctIndex) : 0;
    const correctIndex = Math.max(0, Math.min(options.length - 1, rawCorrect));
    normalized.push({
      id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 80) : `q_${i + 1}`,
      questionType: 'choice',
      text,
      ...(typeof q.formula === 'string' && q.formula.trim() ? { formula: q.formula.trim().slice(0, 1000) } : {}),
      ...(typeof q.imageUrl === 'string' && q.imageUrl.trim() ? { imageUrl: q.imageUrl.trim().slice(0, 2000) } : {}),
      options,
      correctIndex,
      points,
      ...(typeof q.explanation === 'string' && q.explanation.trim()
        ? { explanation: q.explanation.trim().slice(0, 2000) }
        : {}),
    });
  }
  return normalized;
}

function sealQuestionBank(questions: ServerOlympiadQuestion[]): string {
  const key = getPrimaryAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(questions), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { olympiadId, title, questions } = parseBody(req);
    const cleanId = String(olympiadId || '').trim();
    if (!cleanId || !/^[a-zA-Z0-9_-]{3,160}$/.test(cleanId)) {
      return res.status(400).json({ ok: false, error: 'Noto‘g‘ri olimpiada identifikatori.' });
    }

    const normalized = normalizeQuestionsPayload(questions);
    if (normalized.length === 0) {
      return res.status(400).json({ ok: false, error: 'Kamida 1 ta to‘liq savol va javob kiriting.' });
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
  } catch {
    return res.status(500).json({ ok: false, error: 'Savollarni saqlashda server xatoligi yuz berdi.' });
  }
}
