import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { offlineStore } from './offlineStore';
import type {
  OlympiadQuestion,
  OlympiadPublicQuestion,
  OlympiadReviewItem,
  OlympiadTest,
  StudentProfile,
} from '../types';
import { canonicalizeDirection } from '../constants/directions';

export interface SaveBankResponse {
  ok: boolean;
  questionCount: number;
  totalPoints: number;
  driveFileId?: string;
  driveUrl?: string;
  encryptedBank: string;
  error?: string;
}

export interface TakeQuestionsResponse {
  ok: boolean;
  questions: OlympiadPublicQuestion[];
  questionCount: number;
  totalPoints: number;
  error?: string;
}

export interface GradeResponse {
  ok: boolean;
  score: number;
  totalPoints: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  reviewItems?: OlympiadReviewItem[];
  error?: string;
}

async function postOlympiadJson<T = any>(url: string, payload: Record<string, any>): Promise<{ resp: Response; data: T | null; isHtml: boolean }> {
  const exec = async () => {
    const resp = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const raw = await resp.text();
    const looksLikeHtml = ct.includes('text/html') || raw.trimStart().startsWith('<');
    if (looksLikeHtml) {
      return { resp, data: null, isHtml: true };
    }
    try {
      const parsed = JSON.parse(raw) as T;
      return { resp, data: parsed, isHtml: false };
    } catch {
      return { resp, data: null, isHtml: false };
    }
  };

  const first = await exec();
  if (first.isHtml) {
    // Warm up session/proxy cookie check once and retry
    try {
      await fetch('/api/health', { credentials: 'same-origin' });
      return await exec();
    } catch {
      return first;
    }
  }
  return first;
}

async function resolveFreshOlympiadBankMeta(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>,
  forceRefresh: boolean = false
): Promise<Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>> {
  if (!forceRefresh && (olympiad.encryptedBank || olympiad.questionsDriveFileId)) {
    return olympiad;
  }
  try {
    const snap = await getDoc(doc(db, 'olympiadTests', olympiad.id));
    if (snap.exists()) {
      const fresh = { id: snap.id, ...snap.data() } as OlympiadTest;
      offlineStore.saveItem('olympiadTests', fresh);
      return fresh;
    }
  } catch {
    // Offline fallback to local object
  }
  return olympiad;
}

export async function saveOlympiadQuestionBank(
  olympiadId: string,
  title: string,
  questions: OlympiadQuestion[]
): Promise<SaveBankResponse> {
  const { resp, data, isHtml } = await postOlympiadJson<SaveBankResponse>('/api/olympiad/questions/save', {
    olympiadId,
    title,
    questions,
  });
  if (!resp.ok || !data?.ok) {
    throw new Error(
      data?.error ||
        (isHtml
          ? 'Server bilan ulanishda vaqtinchalik uzilish yuz berdi. Sahifani yangilab qayta urinib ko‘ring.'
          : `Savollar bankini saqlashda xatolik yuz berdi (kod: ${resp.status}).`)
    );
  }
  return data;
}

export async function fetchOlympiadQuestionsForAdmin(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>
): Promise<OlympiadQuestion[]> {
  const meta = await resolveFreshOlympiadBankMeta(olympiad, !olympiad.encryptedBank && !olympiad.questionsDriveFileId);
  const { resp, data, isHtml } = await postOlympiadJson<{ ok: boolean; questions?: OlympiadQuestion[]; error?: string }>(
    '/api/olympiad/questions/admin',
    {
      olympiadId: meta.id,
      questionsDriveFileId: meta.questionsDriveFileId,
      encryptedBank: meta.encryptedBank,
    }
  );
  if (!resp.ok || !data?.ok || !Array.isArray(data.questions)) {
    throw new Error(
      data?.error ||
        (isHtml
          ? 'Server javob bermadi. Sahifani yangilab qayta urinib ko‘ring.'
          : `Savollar bankini yuklab bo‘lmadi (kod: ${resp.status}).`)
    );
  }
  return data.questions;
}

export async function fetchOlympiadQuestionsForStudent(
  olympiad: Pick<
    OlympiadTest,
    'id' | 'questionsDriveFileId' | 'encryptedBank' | 'shuffleQuestions' | 'shuffleOptions'
  >
): Promise<TakeQuestionsResponse> {
  let meta = await resolveFreshOlympiadBankMeta(olympiad, !olympiad.encryptedBank && !olympiad.questionsDriveFileId);

  let attempt = await postOlympiadJson<TakeQuestionsResponse>('/api/olympiad/questions/take', {
    olympiadId: meta.id,
    questionsDriveFileId: meta.questionsDriveFileId,
    encryptedBank: meta.encryptedBank,
    shuffleQuestions: olympiad.shuffleQuestions,
    shuffleOptions: olympiad.shuffleOptions,
  });

  // If 404 or missing bank on cached object, pull freshest olympiad doc from Firestore and retry once
  if ((!attempt.resp.ok || !attempt.data?.ok) && attempt.resp.status === 404) {
    meta = await resolveFreshOlympiadBankMeta(olympiad, true);
    attempt = await postOlympiadJson<TakeQuestionsResponse>('/api/olympiad/questions/take', {
      olympiadId: meta.id,
      questionsDriveFileId: meta.questionsDriveFileId,
      encryptedBank: meta.encryptedBank,
      shuffleQuestions: olympiad.shuffleQuestions,
      shuffleOptions: olympiad.shuffleOptions,
    });
  }

  if (!attempt.resp.ok || !attempt.data?.ok || !Array.isArray(attempt.data.questions)) {
    throw new Error(
      attempt.data?.error ||
        (attempt.isHtml
          ? 'Serverga ulanishda muammo yuz berdi. Sahifani yangilab qayta urinib ko‘ring.'
          : `Olimpiada savollarini yuklashda xatolik yuz berdi (kod: ${attempt.resp.status}).`)
    );
  }
  return attempt.data;
}

export async function gradeOlympiadSubmission(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>,
  answers: Record<string, number>,
  includeReview: boolean
): Promise<GradeResponse> {
  const meta = await resolveFreshOlympiadBankMeta(olympiad, !olympiad.encryptedBank && !olympiad.questionsDriveFileId);
  const { resp, data, isHtml } = await postOlympiadJson<GradeResponse>('/api/olympiad/grade', {
    olympiadId: meta.id,
    questionsDriveFileId: meta.questionsDriveFileId,
    encryptedBank: meta.encryptedBank,
    answers,
    includeReview,
  });
  if (!resp.ok || !data?.ok) {
    throw new Error(
      data?.error ||
        (isHtml
          ? 'Natijani serverda tekshirishda ulanish uzildi. Qayta urinib ko‘ring.'
          : `Natijani tekshirishda xatolik yuz berdi (kod: ${resp.status}).`)
    );
  }
  return data;
}

export type OlympiadPhase = 'draft' | 'upcoming' | 'active' | 'ended';

export function getOlympiadPhase(olympiad: OlympiadTest, nowMs: number = Date.now()): OlympiadPhase {
  if (olympiad.status === 'Qoralama') return 'draft';
  if (olympiad.status === 'Yakunlangan') return 'ended';
  const startMs = olympiad.startTime ? Date.parse(olympiad.startTime) : NaN;
  const endMs = olympiad.endTime ? Date.parse(olympiad.endTime) : NaN;
  if (Number.isFinite(startMs) && nowMs < startMs) return 'upcoming';
  if (Number.isFinite(endMs) && nowMs > endMs) return 'ended';
  return 'active';
}

export function isStudentEligibleForOlympiad(
  olympiad: OlympiadTest,
  student: StudentProfile | null
): { eligible: boolean; reason?: string } {
  if (!student) return { eligible: true };
  if (Array.isArray(olympiad.eligibleCourses) && olympiad.eligibleCourses.length > 0) {
    if (!olympiad.eligibleCourses.includes(Number(student.course))) {
      return {
        eligible: false,
        reason: `Ushbu olimpiada faqat ${olympiad.eligibleCourses.join(', ')}-kurs talabalari uchun.`,
      };
    }
  }
  if (Array.isArray(olympiad.eligibleDirections) && olympiad.eligibleDirections.length > 0) {
    const studentDir = canonicalizeDirection(student.facultyOrField);
    const matches = olympiad.eligibleDirections.some(
      d => canonicalizeDirection(d) === studentDir || d === student.facultyOrField
    );
    if (!matches) {
      return {
        eligible: false,
        reason: 'Sizning ta’lim yo‘nalishingiz ushbu olimpiada ro‘yxatida belgilanmagan.',
      };
    }
  }
  return { eligible: true };
}

export function formatOlympiadDateTime(isoOrLocal: string): string {
  if (!isoOrLocal) return 'Belgilanmagan';
  const ms = Date.parse(isoOrLocal);
  if (!Number.isFinite(ms)) return isoOrLocal;
  return new Date(ms).toLocaleString('uz-UZ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
