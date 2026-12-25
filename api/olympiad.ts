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

function getPrimaryAesKey(): Buffer {
  const seed = String(process.env.OLYMPIAD_SECRET || DEFAULT_AES_SEED).trim() || DEFAULT_AES_SEED;
  return crypto.createHash('sha256').update(seed).digest();
}

const ALLOWED_ORIGIN_RE =
  /^https:\/\/(?:www\.)?iqtidorlitalabalar\.uz$|^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel|run)\.app$|^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;

function setCorsHeaders(req: any, res: any) {
  const origin = String(req?.headers?.origin || '').trim();
  if (origin && ALLOWED_ORIGIN_RE.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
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

function sealQuestionBank(questions: ServerOlympiadQuestion[]): string {
  const key = getPrimaryAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(questions), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${authTag.toString('base64')}.${encrypted.toString('base64')}`;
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

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function matchShortAnswer(
  rawAnswer: string,
  acceptedAnswers: string[],
  numericTolerance?: number,
  caseSensitive?: boolean
): boolean {
  const cleanInput = rawAnswer.trim().replace(/\s+/g, ' ');
  if (!cleanInput) return false;
  const numInputStr = cleanInput.replace(/,/g, '.').replace(/\s+/g, '');
  const isNumInput = /^-?\d+(?:\.\d+)?$/.test(numInputStr);
  const numInput = isNumInput ? Number(numInputStr) : NaN;

  for (const candidateRaw of acceptedAnswers) {
    const candidate = String(candidateRaw || '').trim().replace(/\s+/g, ' ');
    if (!candidate) continue;
    const numCandStr = candidate.replace(/,/g, '.').replace(/\s+/g, '');
    const isNumCand = /^-?\d+(?:\.\d+)?$/.test(numCandStr);
    if (isNumInput && isNumCand && Number.isFinite(numInput)) {
      const numCand = Number(numCandStr);
      const tol = typeof numericTolerance === 'number' && numericTolerance > 0 ? numericTolerance : 1e-9;
      if (Math.abs(numInput - numCand) <= tol) {
        return true;
      }
    }
    if (caseSensitive) {
      if (cleanInput === candidate) return true;
    } else {
      if (cleanInput.toLowerCase() === candidate.toLowerCase()) return true;
    }
  }
  return false;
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

function resolveOp(req: any): string {
  let op = String(req?.query?.op || '').trim().toLowerCase();
  if (req?.url) {
    try {
      const parsed = new URL(String(req.url), 'http://localhost');
      if (!op) op = String(parsed.searchParams.get('op') || '').trim().toLowerCase();
      const pathname = parsed.pathname.replace(/\/+$/, '');
      if (pathname === '/api/olympiad/questions/save') return 'questions_save';
      if (pathname === '/api/olympiad/questions/admin') return 'questions_admin';
      if (pathname === '/api/olympiad/questions/take') return 'questions_take';
      if (pathname === '/api/olympiad/grade') return 'grade';
    } catch {
      // ignore URL parse error
    }
  }
  return op;
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  const op = resolveOp(req);
  const body = parseBody(req);

  if (op === 'questions_save') {
    try {
      const { olympiadId, title, questions } = body;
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

  if (op === 'questions_admin') {
    try {
      const { questionsDriveFileId, encryptedBank } = body;
      const questions = await resolveOlympiadQuestions(questionsDriveFileId, encryptedBank);
      if (!questions) {
        return res.status(404).json({ ok: false, error: 'Savollar banki topilmadi.' });
      }
      return res.json({ ok: true, questions });
    } catch {
      return res.status(500).json({ ok: false, error: 'Savollarni serverdan yuklashda ichki xatolik.' });
    }
  }

  if (op === 'questions_take') {
    try {
      const { questionsDriveFileId, encryptedBank, shuffleQuestions, shuffleOptions } = body;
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

  if (op === 'grade') {
    try {
      const { questionsDriveFileId, encryptedBank, answers, includeReview } = body;
      const questions = await resolveOlympiadQuestions(questionsDriveFileId, encryptedBank);
      if (!questions) {
        return res.status(404).json({ ok: false, error: 'Baholash uchun savollar banki topilmadi.' });
      }

      const safeAnswers: Record<string, number | string> =
        answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};

      let score = 0;
      let totalPoints = 0;
      let correctCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;

      const reviewItems = questions.map(q => {
        const qType: 'choice' | 'short_answer' = q.questionType === 'short_answer' ? 'short_answer' : 'choice';
        totalPoints += q.points;
        const rawSelected = safeAnswers[q.id];

        if (qType === 'short_answer') {
          const selectedText = rawSelected !== undefined && rawSelected !== null ? String(rawSelected).trim() : '';
          const accepted = Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [];
          let isCorrect = false;
          if (!selectedText) {
            unansweredCount += 1;
          } else if (matchShortAnswer(selectedText, accepted, q.numericTolerance, q.caseSensitive)) {
            isCorrect = true;
            correctCount += 1;
            score += q.points;
          } else {
            wrongCount += 1;
          }

          return {
            questionId: q.id,
            questionType: 'short_answer' as const,
            text: q.text,
            ...(q.formula ? { formula: q.formula } : {}),
            options: [],
            selectedIndex: null,
            correctIndex: 0,
            selectedText: selectedText || null,
            acceptedAnswers: accepted,
            isCorrect,
            pointsEarned: isCorrect ? q.points : 0,
            maxPoints: q.points,
            ...(q.explanation ? { explanation: q.explanation } : {}),
          };
        }

        const selectedIndex =
          rawSelected !== undefined && rawSelected !== null && rawSelected !== '' && Number.isInteger(Number(rawSelected))
            ? Number(rawSelected)
            : null;

        let isCorrect = false;
        if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= q.options.length) {
          unansweredCount += 1;
        } else if (selectedIndex === q.correctIndex) {
          isCorrect = true;
          correctCount += 1;
          score += q.points;
        } else {
          wrongCount += 1;
        }

        return {
          questionId: q.id,
          questionType: 'choice' as const,
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          options: q.options,
          selectedIndex,
          correctIndex: q.correctIndex,
          isCorrect,
          pointsEarned: isCorrect ? q.points : 0,
          maxPoints: q.points,
          ...(q.explanation ? { explanation: q.explanation } : {}),
        };
      });

      const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 1000) / 10 : 0;

      return res.json({
        ok: true,
        score,
        totalPoints,
        percentage,
        correctCount,
        wrongCount,
        unansweredCount,
        ...(includeReview ? { reviewItems } : {}),
      });
    } catch {
      return res.status(500).json({ ok: false, error: 'Natijani hisoblashda server xatoligi yuz berdi.' });
    }
  }

  return res.status(404).json({ ok: false, error: 'Olimpiada amali topilmadi.' });
}
