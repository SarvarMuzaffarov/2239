import {
  setCorsHeaders,
  resolveOlympiadQuestions,
} from './_lib';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { olympiadId, questionsDriveFileId, encryptedBank, answers, includeReview } = req.body || {};
    const cleanId = String(olympiadId || '').trim();
    const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
    if (!questions) {
      return res.status(404).json({ ok: false, error: 'Baholash uchun savollar banki topilmadi.' });
    }

    const safeAnswers: Record<string, number> =
      answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : {};

    let score = 0;
    let totalPoints = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    const reviewItems = questions.map(q => {
      totalPoints += q.points;
      const rawSelected = safeAnswers[q.id];
      const selectedIndex =
        rawSelected !== undefined && rawSelected !== null && Number.isInteger(Number(rawSelected))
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
