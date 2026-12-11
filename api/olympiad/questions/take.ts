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

function getAesKeys(): Buffer[] {
  const seeds = [
    process.env.OLYMPIAD_SECRET,
    DEFAULT_AES_SEED,
    process.env.GOOGLE_DRIVE_SECRET,
  ]
    .map(s => String(s || '').trim())
    .filter(Boolean);
  return Array.from(new Set(seeds)).map(seed => crypto.createHash('sha256').update(seed).digest());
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

function unsealQuestionBank(sealed: string): ServerOlympiadQuestion[] | null {
  try {
    const parts = String(sealed || '').split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');

    for (const key of getAesKeys()) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(decrypted);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Try next key candidate
      }
    }
    return null;
  } catch {
    return null;
  }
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
      normalized.push({
        id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 80) : `q_${i + 1}`,
        questionType: 'short_answer',
        text,
        ...(typeof q.formula === 'string' && q.formula.trim() ? { formula: q.formula.trim().slice(0, 1000) } : {}),
        ...(typeof q.imageUrl === 'string' && q.imageUrl.trim() ? { imageUrl: q.imageUrl.trim().slice(0, 2000) } : {}),
        options: [],
        correctIndex: 0,
        acceptedAnswers,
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

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function resolveOlympiadQuestions(
  questionsDriveFileId?: string,
  encryptedBank?: string
): Promise<ServerOlympiadQuestion[] | null> {
  if (encryptedBank && typeof encryptedBank === 'string') {
    const unsealed = unsealQuestionBank(encryptedBank);
    if (unsealed && unsealed.length > 0) return unsealed;
  }

  const driveScriptUrl = (process.env.GOOGLE_DRIVE_SCRIPT_URL || '').trim();
  const driveSecret = (process.env.GOOGLE_DRIVE_SECRET || '').trim();

  if (questionsDriveFileId && /^[a-zA-Z0-9_-]{5,120}$/.test(questionsDriveFileId) && driveScriptUrl) {
    try {
      const url = new URL(driveScriptUrl);
      url.searchParams.set('fileId', questionsDriveFileId);
      if (driveSecret) url.searchParams.set('secret', driveSecret);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      const scriptResp = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const rawText = await scriptResp.text();
      const parsed = JSON.parse(rawText);
      if (parsed?.ok && parsed?.base64) {
        const jsonStr = Buffer.from(String(parsed.base64), 'base64').toString('utf8');
        const bankJson = JSON.parse(jsonStr);
        const list = Array.isArray(bankJson?.questions)
          ? bankJson.questions
          : Array.isArray(bankJson)
          ? bankJson
          : [];
        const normalized = normalizeQuestionsPayload(list);
        if (normalized.length > 0) return normalized;
      }
    } catch {
      // Ignore Drive read failure
    }
  }

  return null;
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { questionsDriveFileId, encryptedBank, shuffleQuestions, shuffleOptions } = parseBody(req);
    const questions = await resolveOlympiadQuestions(questionsDriveFileId, encryptedBank);
    if (!questions) {
      const hasSealedInput = typeof encryptedBank === 'string' && encryptedBank.includes('.');
      return res.status(404).json({
        ok: false,
        error: hasSealedInput
          ? 'Savollar bankini ochib bo‘lmadi. Administrator testni «Tahrirlash -> Saqlash» orqali qayta saqlashi kerak.'
          : 'Ushbu olimpiada uchun test savollari topilmadi.',
      });
    }

    let prepared = questions.map(q => {
      const qType: 'choice' | 'short_answer' = q.questionType === 'short_answer' ? 'short_answer' : 'choice';
      if (qType === 'short_answer') {
        return {
          id: q.id,
          questionType: 'short_answer' as const,
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
          ...(q.answerPlaceholder ? { answerPlaceholder: q.answerPlaceholder } : {}),
          points: q.points,
          options: [],
        };
      }
      const mappedOpts = (Array.isArray(q.options) ? q.options : []).map((text, idx) => ({ origIndex: idx, text }));
      return {
        id: q.id,
        questionType: 'choice' as const,
        text: q.text,
        ...(q.formula ? { formula: q.formula } : {}),
        ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
        points: q.points,
        options: shuffleOptions ? shuffleArray(mappedOpts) : mappedOpts,
      };
    });

    if (shuffleQuestions) {
      prepared = shuffleArray(prepared);
    }

    const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);
    return res.json({
      ok: true,
      questions: prepared,
      questionCount: questions.length,
      totalPoints,
    });
  } catch {
    return res.status(500).json({ ok: false, error: 'Savollarni tayyorlashda server xatoligi yuz berdi.' });
  }
}
