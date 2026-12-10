import {
  setCorsHeaders,
  resolveOlympiadQuestions,
  shuffleArray,
} from '../_lib';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { olympiadId, questionsDriveFileId, encryptedBank, shuffleQuestions, shuffleOptions } = req.body || {};
    const cleanId = String(olympiadId || '').trim();
    const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
    if (!questions) {
      return res.status(404).json({ ok: false, error: 'Ushbu olimpiada uchun test savollari topilmadi.' });
    }

    let prepared = questions.map(q => {
      const mappedOpts = (Array.isArray(q.options) ? q.options : []).map((text, idx) => ({ origIndex: idx, text }));
      return {
        id: q.id,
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
