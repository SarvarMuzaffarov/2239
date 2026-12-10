import {
  setCorsHeaders,
  resolveOlympiadQuestions,
} from '../_lib';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }

  try {
    const { olympiadId, questionsDriveFileId, encryptedBank } = req.body || {};
    const cleanId = String(olympiadId || '').trim();
    const questions = await resolveOlympiadQuestions(cleanId, questionsDriveFileId, encryptedBank);
    if (!questions) {
      return res.status(404).json({ ok: false, error: 'Savollar banki topilmadi.' });
    }
    return res.json({ ok: true, questions });
  } catch {
    return res.status(500).json({ ok: false, error: 'Savollarni serverdan yuklashda ichki xatolik.' });
  }
}
