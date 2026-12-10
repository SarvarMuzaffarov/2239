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

export async function saveOlympiadQuestionBank(
  olympiadId: string,
  title: string,
  questions: OlympiadQuestion[]
): Promise<SaveBankResponse> {
  const resp = await fetch('/api/olympiad/questions/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ olympiadId, title, questions }),
  });
  const data = await resp.json().catch(() => ({ ok: false, error: 'Server javobi noto‘g‘ri.' }));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Savollar bankini saqlashda xatolik yuz berdi.');
  }
  return data;
}

export async function fetchOlympiadQuestionsForAdmin(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>
): Promise<OlympiadQuestion[]> {
  const resp = await fetch('/api/olympiad/questions/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      olympiadId: olympiad.id,
      questionsDriveFileId: olympiad.questionsDriveFileId,
      encryptedBank: olympiad.encryptedBank,
    }),
  });
  const data = await resp.json().catch(() => ({ ok: false }));
  if (!resp.ok || !data.ok || !Array.isArray(data.questions)) {
    throw new Error(data.error || 'Savollar bankini yuklab bo‘lmadi.');
  }
  return data.questions;
}

export async function fetchOlympiadQuestionsForStudent(
  olympiad: Pick<
    OlympiadTest,
    'id' | 'questionsDriveFileId' | 'encryptedBank' | 'shuffleQuestions' | 'shuffleOptions'
  >
): Promise<TakeQuestionsResponse> {
  const resp = await fetch('/api/olympiad/questions/take', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      olympiadId: olympiad.id,
      questionsDriveFileId: olympiad.questionsDriveFileId,
      encryptedBank: olympiad.encryptedBank,
      shuffleQuestions: olympiad.shuffleQuestions,
      shuffleOptions: olympiad.shuffleOptions,
    }),
  });
  const data = await resp.json().catch(() => ({ ok: false }));
  if (!resp.ok || !data.ok || !Array.isArray(data.questions)) {
    throw new Error(data.error || 'Olimpiada savollarini yuklashda xatolik yuz berdi.');
  }
  return data;
}

export async function gradeOlympiadSubmission(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>,
  answers: Record<string, number>,
  includeReview: boolean
): Promise<GradeResponse> {
  const resp = await fetch('/api/olympiad/grade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      olympiadId: olympiad.id,
      questionsDriveFileId: olympiad.questionsDriveFileId,
      encryptedBank: olympiad.encryptedBank,
      answers,
      includeReview,
    }),
  });
  const data = await resp.json().catch(() => ({ ok: false }));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Natijani tekshirishda xatolik yuz berdi.');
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
