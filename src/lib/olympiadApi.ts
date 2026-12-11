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

export function extractErrorMessage(errVal: unknown, fallback: string): string {
  if (!errVal) return fallback;
  if (typeof errVal === 'string') return errVal.trim() || fallback;
  if (typeof errVal === 'object') {
    const obj = errVal as Record<string, any>;
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
  }
  return fallback;
}

const CLIENT_COMPAT_AES_SEED = 'TKTI_Yangiyer_Iqtidorli_Talabalar_Olympiad_AES_Key_2026';

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function getCompatAesKey(usage: KeyUsage[]): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) return null;
  const seedBytes = new TextEncoder().encode(CLIENT_COMPAT_AES_SEED);
  const hash = await window.crypto.subtle.digest('SHA-256', seedBytes);
  return window.crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, usage);
}

async function sealQuestionsCompat(questions: OlympiadQuestion[]): Promise<string> {
  const key = await getCompatAesKey(['encrypt']);
  if (!key) throw new Error('Brauzer shifrlash moduli mavjud emas.');
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(questions));
  const combined = new Uint8Array(
    await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, key, plaintext)
  );
  const ciphertext = combined.slice(0, combined.length - 16);
  const authTag = combined.slice(combined.length - 16);
  return `${bytesToBase64(iv)}.${bytesToBase64(authTag)}.${bytesToBase64(ciphertext)}`;
}

async function unsealQuestionsCompat(sealed?: string): Promise<OlympiadQuestion[] | null> {
  if (!sealed || typeof sealed !== 'string') return null;
  try {
    const parts = sealed.split('.');
    if (parts.length !== 3) return null;
    const key = await getCompatAesKey(['decrypt']);
    if (!key) return null;
    const iv = base64ToBytes(parts[0]);
    const authTag = base64ToBytes(parts[1]);
    const ciphertext = base64ToBytes(parts[2]);
    const combined = new Uint8Array(ciphertext.length + authTag.length);
    combined.set(ciphertext, 0);
    combined.set(authTag, ciphertext.length);
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(iv), tagLength: 128 },
      key,
      combined
    );
    const parsed = JSON.parse(new TextDecoder().decode(decrypted));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function shuffleLocal<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function postOlympiadJson<T = any>(
  url: string,
  payload: Record<string, any>
): Promise<{ resp: Response | null; data: T | null; isHtml: boolean; networkError: boolean }> {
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
      return { resp, data: null, isHtml: true, networkError: false };
    }
    try {
      const parsed = JSON.parse(raw) as T;
      return { resp, data: parsed, isHtml: false, networkError: false };
    } catch {
      return { resp, data: null, isHtml: false, networkError: false };
    }
  };

  try {
    const first = await exec();
    if (first.isHtml) {
      try {
        await fetch('/api/health', { credentials: 'same-origin' });
        return await exec();
      } catch {
        return first;
      }
    }
    return first;
  } catch {
    return { resp: null, data: null, isHtml: false, networkError: true };
  }
}

function isRouteUnavailable(attempt: { resp: Response | null; isHtml: boolean; networkError: boolean }): boolean {
  if (attempt.networkError || attempt.isHtml || !attempt.resp) return true;
  return attempt.resp.status === 404 || attempt.resp.status === 405 || attempt.resp.status >= 500;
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
  const attempt = await postOlympiadJson<SaveBankResponse>('/api/olympiad/questions/save', {
    olympiadId,
    title,
    questions,
  });

  if (attempt.resp?.ok && attempt.data?.ok) {
    return attempt.data;
  }

  // Fallback for static hosting without backend route
  if (isRouteUnavailable(attempt)) {
    const encryptedBank = await sealQuestionsCompat(questions);
    const totalPoints = questions.reduce((s, q) => s + (Number(q.points) || 1), 0);
    return {
      ok: true,
      questionCount: questions.length,
      totalPoints,
      encryptedBank,
    };
  }

  const msg = extractErrorMessage(
    attempt.data?.error,
    `Savollar bankini saqlashda xatolik yuz berdi (kod: ${attempt.resp?.status || 'tarmoq'}).`
  );
  throw new Error(msg);
}

export async function fetchOlympiadQuestionsForAdmin(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>
): Promise<OlympiadQuestion[]> {
  let meta = await resolveFreshOlympiadBankMeta(olympiad, !olympiad.encryptedBank && !olympiad.questionsDriveFileId);
  let attempt = await postOlympiadJson<{ ok: boolean; questions?: OlympiadQuestion[]; error?: any }>(
    '/api/olympiad/questions/admin',
    {
      olympiadId: meta.id,
      questionsDriveFileId: meta.questionsDriveFileId,
      encryptedBank: meta.encryptedBank,
    }
  );

  if (attempt.resp?.ok && attempt.data?.ok && Array.isArray(attempt.data.questions)) {
    return attempt.data.questions;
  }

  // Refresh from Firestore in case local cache had stale bank metadata
  const refreshed = await resolveFreshOlympiadBankMeta(olympiad, true);
  if (refreshed.encryptedBank !== meta.encryptedBank || refreshed.questionsDriveFileId !== meta.questionsDriveFileId) {
    meta = refreshed;
    attempt = await postOlympiadJson<{ ok: boolean; questions?: OlympiadQuestion[]; error?: any }>(
      '/api/olympiad/questions/admin',
      {
        olympiadId: meta.id,
        questionsDriveFileId: meta.questionsDriveFileId,
        encryptedBank: meta.encryptedBank,
      }
    );
    if (attempt.resp?.ok && attempt.data?.ok && Array.isArray(attempt.data.questions)) {
      return attempt.data.questions;
    }
  }

  if (isRouteUnavailable(attempt)) {
    const localUnsealed = await unsealQuestionsCompat(meta.encryptedBank);
    if (localUnsealed && localUnsealed.length > 0) {
      return localUnsealed;
    }
  }

  const msg = extractErrorMessage(
    attempt.data?.error,
    `Savollar bankini yuklab bo‘lmadi (kod: ${attempt.resp?.status || 'tarmoq'}).`
  );
  throw new Error(msg);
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

  if (attempt.resp?.ok && attempt.data?.ok && Array.isArray(attempt.data.questions)) {
    return attempt.data;
  }

  // Pull freshest doc from Firestore in case local cache had stale bank metadata
  if (!meta.encryptedBank || attempt.resp?.status === 404) {
    const refreshed = await resolveFreshOlympiadBankMeta(olympiad, true);
    if (refreshed.encryptedBank !== meta.encryptedBank || refreshed.questionsDriveFileId !== meta.questionsDriveFileId) {
      meta = refreshed;
      attempt = await postOlympiadJson<TakeQuestionsResponse>('/api/olympiad/questions/take', {
        olympiadId: meta.id,
        questionsDriveFileId: meta.questionsDriveFileId,
        encryptedBank: meta.encryptedBank,
        shuffleQuestions: olympiad.shuffleQuestions,
        shuffleOptions: olympiad.shuffleOptions,
      });
      if (attempt.resp?.ok && attempt.data?.ok && Array.isArray(attempt.data.questions)) {
        return attempt.data;
      }
    }
  }

  // Fallback for static deployments if backend API endpoint is absent
  if (isRouteUnavailable(attempt)) {
    const localUnsealed = await unsealQuestionsCompat(meta.encryptedBank);
    if (localUnsealed && localUnsealed.length > 0) {
      let prepared: OlympiadPublicQuestion[] = localUnsealed.map(q => {
        if (q.questionType === 'short_answer') {
          return {
            id: q.id,
            questionType: 'short_answer',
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
          questionType: 'choice',
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          ...(q.imageUrl ? { imageUrl: q.imageUrl } : {}),
          points: q.points,
          options: olympiad.shuffleOptions ? shuffleLocal(mappedOpts) : mappedOpts,
        };
      });
      if (olympiad.shuffleQuestions) {
        prepared = shuffleLocal(prepared);
      }
      const totalPoints = localUnsealed.reduce((sum, q) => sum + (Number(q.points) || 1), 0);
      return {
        ok: true,
        questions: prepared,
        questionCount: localUnsealed.length,
        totalPoints,
      };
    }
  }

  const msg = extractErrorMessage(
    attempt.data?.error,
    `Olimpiada savollarini yuklashda xatolik yuz berdi (kod: ${attempt.resp?.status || 'tarmoq'}).`
  );
  throw new Error(msg);
}

function matchShortAnswerCompat(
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

export async function gradeOlympiadSubmission(
  olympiad: Pick<OlympiadTest, 'id' | 'questionsDriveFileId' | 'encryptedBank'>,
  answers: Record<string, number | string>,
  includeReview: boolean
): Promise<GradeResponse> {
  let meta = await resolveFreshOlympiadBankMeta(olympiad, !olympiad.encryptedBank && !olympiad.questionsDriveFileId);
  let attempt = await postOlympiadJson<GradeResponse>('/api/olympiad/grade', {
    olympiadId: meta.id,
    questionsDriveFileId: meta.questionsDriveFileId,
    encryptedBank: meta.encryptedBank,
    answers,
    includeReview,
  });

  if (attempt.resp?.ok && attempt.data?.ok) {
    return attempt.data;
  }

  const refreshed = await resolveFreshOlympiadBankMeta(olympiad, true);
  if (refreshed.encryptedBank !== meta.encryptedBank || refreshed.questionsDriveFileId !== meta.questionsDriveFileId) {
    meta = refreshed;
    attempt = await postOlympiadJson<GradeResponse>('/api/olympiad/grade', {
      olympiadId: meta.id,
      questionsDriveFileId: meta.questionsDriveFileId,
      encryptedBank: meta.encryptedBank,
      answers,
      includeReview,
    });
    if (attempt.resp?.ok && attempt.data?.ok) {
      return attempt.data;
    }
  }

  if (isRouteUnavailable(attempt)) {
    const localUnsealed = await unsealQuestionsCompat(meta.encryptedBank);
    if (localUnsealed && localUnsealed.length > 0) {
      let score = 0;
      let totalPoints = 0;
      let correctCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;

      const reviewItems: OlympiadReviewItem[] = localUnsealed.map(q => {
        const pts = Number(q.points) || 1;
        totalPoints += pts;
        const rawSel = answers[q.id];

        if (q.questionType === 'short_answer') {
          const selectedText = rawSel !== undefined && rawSel !== null ? String(rawSel).trim() : '';
          const accepted = Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : [];
          let isCorrect = false;
          if (!selectedText) {
            unansweredCount += 1;
          } else if (matchShortAnswerCompat(selectedText, accepted, q.numericTolerance, q.caseSensitive)) {
            isCorrect = true;
            correctCount += 1;
            score += pts;
          } else {
            wrongCount += 1;
          }
          return {
            questionId: q.id,
            questionType: 'short_answer',
            text: q.text,
            ...(q.formula ? { formula: q.formula } : {}),
            options: [],
            selectedIndex: null,
            correctIndex: 0,
            selectedText: selectedText || null,
            acceptedAnswers: accepted,
            isCorrect,
            pointsEarned: isCorrect ? pts : 0,
            maxPoints: pts,
            ...(q.explanation ? { explanation: q.explanation } : {}),
          };
        }

        const selectedIndex =
          rawSel !== undefined && rawSel !== null && rawSel !== '' && Number.isInteger(Number(rawSel))
            ? Number(rawSel)
            : null;

        let isCorrect = false;
        if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= q.options.length) {
          unansweredCount += 1;
        } else if (selectedIndex === q.correctIndex) {
          isCorrect = true;
          correctCount += 1;
          score += pts;
        } else {
          wrongCount += 1;
        }

        return {
          questionId: q.id,
          questionType: 'choice',
          text: q.text,
          ...(q.formula ? { formula: q.formula } : {}),
          options: q.options,
          selectedIndex,
          correctIndex: q.correctIndex,
          isCorrect,
          pointsEarned: isCorrect ? pts : 0,
          maxPoints: pts,
          ...(q.explanation ? { explanation: q.explanation } : {}),
        };
      });

      const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 1000) / 10 : 0;
      return {
        ok: true,
        score,
        totalPoints,
        percentage,
        correctCount,
        wrongCount,
        unansweredCount,
        ...(includeReview ? { reviewItems } : {}),
      };
    }
  }

  const msg = extractErrorMessage(
    attempt.data?.error,
    `Natijani tekshirishda xatolik yuz berdi (kod: ${attempt.resp?.status || 'tarmoq'}).`
  );
  throw new Error(msg);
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
  if (olympiad.stage === 2 || Array.isArray(olympiad.qualifiedStudentIds)) {
    const qualified = Array.isArray(olympiad.qualifiedStudentIds) ? olympiad.qualifiedStudentIds : [];
    const hasRestrictedList = qualified.length > 0 || (olympiad.stage === 2 && Boolean(olympiad.parentOlympiadId));
    if (hasRestrictedList) {
      const isQualified = qualified.includes(student.id) || (Boolean(student.userId) && qualified.includes(student.userId));
      if (!isQualified) {
        return {
          eligible: false,
          reason: `Ushbu 2-bosqich (Final) olimpiadasiga faqat ${
            olympiad.parentOlympiadTitle ? `«${olympiad.parentOlympiadTitle}»dan ` : '1-bosqichdan '
          }saralangan finalistlar qatnasha oladi.`,
        };
      }
    }
  }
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
