import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Clock,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Flag,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Send,
  Loader2,
  Trophy,
  AlertTriangle,
  Award,
  BookOpen,
} from 'lucide-react';
import {
  fetchOlympiadQuestionsForStudent,
  gradeOlympiadSubmission,
  getOlympiadPhase,
  extractErrorMessage,
} from '../../lib/olympiadApi';
import { submitOlympiadAttempt } from '../../services/firestoreService';
import { ScientificFormula } from '../ScientificFormula';
import type {
  OlympiadAnswerValue,
  OlympiadAttempt,
  OlympiadPublicQuestion,
  OlympiadReviewItem,
  OlympiadTest,
  StudentProfile,
  UserAccount,
} from '../../types';

interface OlympiadExamModalProps {
  isOpen: boolean;
  olympiad: OlympiadTest | null;
  currentUser: UserAccount;
  studentProfile: StudentProfile | null;
  existingAttempts: OlympiadAttempt[];
  initialReviewAttempt?: OlympiadAttempt | null;
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onAttemptSubmitted?: (attempt: OlympiadAttempt) => void;
}

interface ExamDraft {
  olympiadId: string;
  studentId: string;
  attemptNumber: number;
  startedAtMs: number;
  questions: OlympiadPublicQuestion[];
  answers: Record<string, OlympiadAnswerValue>;
  flaggedIds: string[];
  tabSwitchCount: number;
  fullscreenExitCount: number;
  cheatingReasons: string[];
}

function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const OlympiadExamModal: React.FC<OlympiadExamModalProps> = ({
  isOpen,
  olympiad,
  currentUser,
  studentProfile,
  existingAttempts,
  initialReviewAttempt = null,
  onClose,
  onNotify,
  onAttemptSubmitted,
}) => {
  const studentId = studentProfile?.id || currentUser.id;
  const draftKey = olympiad ? `olympiad_draft_v1_${olympiad.id}_${studentId}` : '';

  const [stage, setStage] = useState<'briefing' | 'running' | 'submitted'>('briefing');
  const [isLoadingQuestions, setIsLoadingQuestions] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [questions, setQuestions] = useState<OlympiadPublicQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, OlympiadAnswerValue>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [startedAtMs, setStartedAtMs] = useState<number>(Date.now());
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  // Anti-cheat tracking
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [fullscreenExitCount, setFullscreenExitCount] = useState(0);
  const [cheatingReasons, setCheatingReasons] = useState<string[]>([]);
  const [antiCheatWarning, setAntiCheatWarning] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Submitted result
  const [submittedAttempt, setSubmittedAttempt] = useState<OlympiadAttempt | null>(null);
  const [reviewItems, setReviewItems] = useState<OlympiadReviewItem[]>([]);
  const [isLoadingReview, setIsLoadingReview] = useState(false);

  const modalContainerRef = useRef<HTMLDivElement>(null);
  const lastSwitchEventRef = useRef<number>(0);
  const submittingLockRef = useRef<boolean>(false);

  // Refs synced to latest values so auto-submit/timer/anti-cheat never reads stale closures
  const answersRef = useRef<Record<string, OlympiadAnswerValue>>({});
  const tabSwitchCountRef = useRef<number>(0);
  const fullscreenExitCountRef = useRef<number>(0);
  const cheatingReasonsRef = useRef<string[]>([]);
  const startedAtMsRef = useRef<number>(Date.now());

  answersRef.current = answers;
  tabSwitchCountRef.current = tabSwitchCount;
  fullscreenExitCountRef.current = fullscreenExitCount;
  cheatingReasonsRef.current = cheatingReasons;
  startedAtMsRef.current = startedAtMs;

  const myUsedAttemptsCount = existingAttempts.filter(
    a => a.olympiadId === olympiad?.id && (a.studentId === studentId || a.studentId === currentUser.id)
  ).length;
  const nextAttemptNumber = myUsedAttemptsCount + 1;
  const isAttemptsExhausted = Boolean(olympiad) && !initialReviewAttempt && myUsedAttemptsCount >= (olympiad?.maxAttempts || 1);

  // Initialize state when modal opens
  useEffect(() => {
    if (!isOpen || !olympiad) return;
    submittingLockRef.current = false;
    setAntiCheatWarning(null);
    setLoadError(null);
    setCurrentIdx(0);

    if (initialReviewAttempt) {
      setSubmittedAttempt(initialReviewAttempt);
      setStage('submitted');
      const isOlympiadEnded = olympiad.status === 'Yakunlangan' || getOlympiadPhase(olympiad) === 'ended';
      const canSeeReview =
        olympiad.mode === 'practice' ||
        (olympiad.showCorrectAnswersAfterEnd && isOlympiadEnded);
      if (canSeeReview) {
        setIsLoadingReview(true);
        gradeOlympiadSubmission(olympiad, initialReviewAttempt.answers || {}, true)
          .then(res => {
            setReviewItems(res.reviewItems || []);
          })
          .catch(() => {})
          .finally(() => setIsLoadingReview(false));
      } else {
        setReviewItems([]);
      }
      return;
    }

    // Check for saved local draft so accidental reload resumes seamlessly
    try {
      const rawDraft = localStorage.getItem(draftKey);
      if (rawDraft) {
        const parsed: ExamDraft = JSON.parse(rawDraft);
        if (parsed && parsed.olympiadId === olympiad.id && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
          const totalSec = olympiad.durationMinutes * 60;
          const elapsed = Math.floor((Date.now() - parsed.startedAtMs) / 1000);
          setQuestions(parsed.questions);
          setAnswers(parsed.answers || {});
          setFlaggedIds(parsed.flaggedIds || []);
          setStartedAtMs(parsed.startedAtMs);
          setTabSwitchCount(parsed.tabSwitchCount || 0);
          setFullscreenExitCount(parsed.fullscreenExitCount || 0);
          setCheatingReasons(parsed.cheatingReasons || []);
          setRemainingSeconds(Math.max(0, totalSec - elapsed));
          setStage('running');
          return;
        }
      }
    } catch {}

    setStage('briefing');
    setQuestions([]);
    setAnswers({});
    setFlaggedIds([]);
    setTabSwitchCount(0);
    setFullscreenExitCount(0);
    setCheatingReasons([]);
    setSubmittedAttempt(null);
    setReviewItems([]);
  }, [isOpen, olympiad?.id, initialReviewAttempt]);

  // Persist exam draft to localStorage while running (0 Firestore writes)
  useEffect(() => {
    if (stage !== 'running' || !olympiad || questions.length === 0) return;
    try {
      const draft: ExamDraft = {
        olympiadId: olympiad.id,
        studentId,
        attemptNumber: nextAttemptNumber,
        startedAtMs,
        questions,
        answers,
        flaggedIds,
        tabSwitchCount,
        fullscreenExitCount,
        cheatingReasons,
      };
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {}
  }, [stage, olympiad?.id, studentId, startedAtMs, questions, answers, flaggedIds, tabSwitchCount, fullscreenExitCount, cheatingReasons, draftKey, nextAttemptNumber]);

  const performSubmit = useCallback(
    async (forcedByCheating: boolean = false, forcedReason?: string) => {
      if (!olympiad || submittingLockRef.current) return;
      submittingLockRef.current = true;
      setIsSubmitting(true);

      const latestAnswers = answersRef.current;
      const latestTabCount = forcedByCheating
        ? Math.max(tabSwitchCountRef.current, (olympiad.maxTabSwitches || 3) + 1)
        : tabSwitchCountRef.current;
      const latestFsExits = fullscreenExitCountRef.current;
      const latestStartedMs = startedAtMsRef.current;
      const baseReasons = cheatingReasonsRef.current;
      const finalReasons = forcedReason ? [...baseReasons, forcedReason] : [...baseReasons];

      const elapsedSec = Math.max(
        1,
        Math.min(olympiad.durationMinutes * 60, Math.round((Date.now() - latestStartedMs) / 1000))
      );

      try {
        const isOlympiadEnded = olympiad.status === 'Yakunlangan' || getOlympiadPhase(olympiad) === 'ended';
        const includeReview =
          olympiad.mode === 'practice' ||
          (olympiad.showCorrectAnswersAfterEnd && isOlympiadEnded);

        const graded = await gradeOlympiadSubmission(olympiad, latestAnswers, includeReview);

        const isFlagged =
          forcedByCheating ||
          (olympiad.antiCheatEnabled && latestTabCount >= (olympiad.maxTabSwitches || 3));

        const attemptRecord = await submitOlympiadAttempt({
          olympiadId: olympiad.id,
          olympiadTitle: olympiad.title,
          studentId,
          studentName: studentProfile?.fullName || currentUser.fullName,
          studentPhone: studentProfile?.phone || currentUser.phone,
          studentGroup: studentProfile?.group || '',
          studentFaculty: studentProfile?.facultyOrField || '',
          studentCourse: studentProfile?.course,
          supervisorId: studentProfile?.supervisorId || '',
          attemptNumber: nextAttemptNumber,
          startedAt: new Date(latestStartedMs).toISOString(),
          submittedAt: new Date().toISOString(),
          timeSpentSeconds: elapsedSec,
          score: graded.score,
          totalPoints: graded.totalPoints,
          percentage: graded.percentage,
          correctCount: graded.correctCount,
          wrongCount: graded.wrongCount,
          unansweredCount: graded.unansweredCount,
          tabSwitchCount: latestTabCount,
          fullscreenExitCount: latestFsExits,
          flaggedForCheating: isFlagged,
          ...(finalReasons.length > 0 ? { cheatingReasons: finalReasons } : {}),
          status: 'Yakunlangan',
          answers: latestAnswers,
        });

        try {
          localStorage.removeItem(draftKey);
        } catch {}

        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }

        setSubmittedAttempt(attemptRecord);
        setReviewItems(graded.reviewItems || []);
        setStage('submitted');
        onAttemptSubmitted?.(attemptRecord);

        if (forcedByCheating) {
          onNotify('error', 'Oynani ko‘p marta almashtirganingiz sababli test nazorat tizimi tomonidan yakunlandi.');
        } else {
          onNotify('success', 'Test muvaffaqiyatli yakunlandi va natijangiz saqlandi!');
        }
      } catch (err: any) {
        submittingLockRef.current = false;
        onNotify('error', extractErrorMessage(err, 'Testni topshirishda xatolik yuz berdi. Qayta urinib ko‘ring.'));
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      olympiad,
      studentId,
      studentProfile,
      currentUser,
      nextAttemptNumber,
      draftKey,
      onAttemptSubmitted,
      onNotify,
    ]
  );

  // Countdown Timer
  useEffect(() => {
    if (stage !== 'running' || !olympiad) return;
    const totalDurationSec = olympiad.durationMinutes * 60;

    const tick = () => {
      const elapsed = Math.floor((Date.now() - startedAtMs) / 1000);
      const rem = Math.max(0, totalDurationSec - elapsed);
      setRemainingSeconds(rem);
      if (rem <= 0 && !submittingLockRef.current) {
        performSubmit(false);
      }
    };

    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [stage, olympiad, startedAtMs, performSubmit]);

  // Anti-Cheat Listeners (Tab switch, blur, fullscreen exit, copy block)
  useEffect(() => {
    if (stage !== 'running' || !olympiad?.antiCheatEnabled) return;

    const recordViolation = (reasonLabel: string) => {
      if (submittingLockRef.current) return;
      const now = Date.now();
      // 2.5s grace period right after test starts so fullscreen prompt transitions do not count as blur
      if (now - startedAtMsRef.current < 2500) return;
      if (now - lastSwitchEventRef.current < 1500) return;
      lastSwitchEventRef.current = now;

      const stamp = new Date().toLocaleTimeString('uz-UZ');
      const reasonLine = `${reasonLabel} (${stamp})`;
      cheatingReasonsRef.current = [...cheatingReasonsRef.current, reasonLine];
      setCheatingReasons(cheatingReasonsRef.current);

      const next = tabSwitchCountRef.current + 1;
      tabSwitchCountRef.current = next;
      setTabSwitchCount(next);

      const limit = olympiad.maxTabSwitches || 3;
      if (next > limit) {
        setTimeout(() => {
          performSubmit(true, `Limitdan oshildi (${next}/${limit} marta oyna tark etildi)`);
        }, 100);
      } else {
        setAntiCheatWarning(
          `Ogohlantirish (${next}/${limit}): Test oynasidan chiqish qoidabuzarlik sifatida qayd etildi!`
        );
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        recordViolation('Boshqa ilova yoki vkladkaga o‘tildi');
      }
    };

    const onWindowBlur = () => {
      recordViolation('Test oynasi fokusini yo‘qotdi');
    };

    const onFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active && olympiad.requireFullscreen && !submittingLockRef.current) {
        fullscreenExitCountRef.current += 1;
        setFullscreenExitCount(fullscreenExitCountRef.current);
        recordViolation('To‘liq ekran rejimidan chiqildi');
      }
    };

    const preventCopy = (e: Event) => {
      e.preventDefault();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('copy', preventCopy);
    document.addEventListener('cut', preventCopy);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('copy', preventCopy);
      document.removeEventListener('cut', preventCopy);
    };
  }, [stage, olympiad, performSubmit]);

  // Keyboard shortcuts during running exam (disabled when typing inside inputs)
  useEffect(() => {
    if (stage !== 'running' || questions.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        Boolean(target?.isContentEditable);
      if (isTyping) return;

      if (e.key === 'ArrowRight') {
        setCurrentIdx(i => Math.min(questions.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentIdx(i => Math.max(0, i - 1));
      } else if (['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        const q = questions[currentIdx];
        if (q?.questionType === 'short_answer') return;
        const optIdx = Number(e.key) - 1;
        if (q && q.options[optIdx]) {
          setAnswers(prev => ({ ...prev, [q.id]: q.options[optIdx].origIndex }));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, questions, currentIdx]);

  if (!isOpen || !olympiad) return null;

  const handleStartExam = async () => {
    if (isAttemptsExhausted) {
      const msg = `Ushbu olimpiada uchun ajratilgan barcha urinishlar (${olympiad.maxAttempts}) tugagan.`;
      setLoadError(msg);
      onNotify('error', msg);
      return;
    }

    setIsLoadingQuestions(true);
    setLoadError(null);
    try {
      const res = await fetchOlympiadQuestionsForStudent(olympiad);
      if (!res.questions || res.questions.length === 0) {
        const msg = 'Ushbu olimpiada uchun savollar topilmadi.';
        setLoadError(msg);
        onNotify('error', msg);
        return;
      }

      if (olympiad.requireFullscreen && modalContainerRef.current?.requestFullscreen) {
        modalContainerRef.current.requestFullscreen().catch(() => {});
      }

      const now = Date.now();
      startedAtMsRef.current = now;
      answersRef.current = {};
      tabSwitchCountRef.current = 0;
      fullscreenExitCountRef.current = 0;
      cheatingReasonsRef.current = [];

      setQuestions(res.questions);
      setAnswers({});
      setFlaggedIds([]);
      setTabSwitchCount(0);
      setFullscreenExitCount(0);
      setCheatingReasons([]);
      setStartedAtMs(now);
      setRemainingSeconds(olympiad.durationMinutes * 60);
      setCurrentIdx(0);
      setStage('running');
    } catch (err: any) {
      const msg = extractErrorMessage(err, 'Testni boshlashda xatolik yuz berdi.');
      setLoadError(msg);
      onNotify('error', msg);
    } finally {
      setIsLoadingQuestions(false);
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      modalContainerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const toggleFlag = (qId: string) => {
    setFlaggedIds(prev => (prev.includes(qId) ? prev.filter(x => x !== qId) : [...prev, qId]));
  };

  const currentQ = questions[currentIdx];
  const answeredCount = questions.filter(q => {
    const val = answers[q.id];
    return val !== undefined && val !== null && String(val).trim() !== '';
  }).length;
  const maxTabsAllowed = olympiad.maxTabSwitches || 3;

  return (
    <div
      ref={modalContainerRef}
      onContextMenu={e => {
        if (stage === 'running' && olympiad.antiCheatEnabled) e.preventDefault();
      }}
      className={`fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center ${
        stage === 'running' ? 'p-0 sm:p-3 select-none' : 'p-2 sm:p-4 overflow-y-auto'
      }`}
    >
      <div
        className={`relative w-full bg-white border border-slate-200 shadow-2xl flex flex-col overflow-hidden ${
          stage === 'running'
            ? 'h-full sm:h-[94vh] max-w-6xl sm:rounded-2xl'
            : 'max-w-3xl rounded-2xl max-h-[92vh]'
        }`}
      >
        {/* Top Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">{olympiad.title}</h3>
            <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 truncate">
              <span>{olympiad.subject}</span>
              <span aria-hidden="true">·</span>
              <span>{olympiad.mode === 'practice' ? 'Mashq testi' : 'Rasmiy olimpiada'}</span>
              {stage === 'running' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {answeredCount} / {questions.length} belgilangan
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {stage === 'running' && (
              <>
                {olympiad.antiCheatEnabled && (
                  <div
                    className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold tabular-nums ${
                      tabSwitchCount > 0
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Nazorat: {tabSwitchCount}/{maxTabsAllowed}</span>
                  </div>
                )}

                <div
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-sm font-bold font-mono tabular-nums ${
                    remainingSeconds <= 60
                      ? 'bg-rose-50 text-rose-700 border-rose-300'
                      : remainingSeconds <= 300
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-blue-50 text-blue-900 border-blue-200'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                  <span>{formatTimerClock(remainingSeconds)}</span>
                </div>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title="To‘liq ekran"
                  className="hidden sm:inline-flex p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg border border-slate-200 cursor-pointer"
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </>
            )}

            {stage !== 'running' && (
              <button
                type="button"
                onClick={onClose}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* STAGE 1: BRIEFING */}
        {stage === 'briefing' && (
          <div className="p-6 overflow-y-auto space-y-6">
            <div className="space-y-2">
              <p className="text-sm text-slate-600 leading-relaxed">{olympiad.description}</p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <span className="text-xs text-slate-500 block">Savollar soni</span>
                <span className="text-lg font-bold text-slate-900 tabular-nums mt-0.5 block">
                  {olympiad.questionCount} ta
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <span className="text-xs text-slate-500 block">Ajratilgan vaqt</span>
                <span className="text-lg font-bold text-slate-900 tabular-nums mt-0.5 block">
                  {olympiad.durationMinutes} daqiqa
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <span className="text-xs text-slate-500 block">Maksimal ball</span>
                <span className="text-lg font-bold text-slate-900 tabular-nums mt-0.5 block">
                  {olympiad.totalPoints} ball
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                <span className="text-xs text-slate-500 block">Urinish</span>
                <span className="text-lg font-bold text-slate-900 tabular-nums mt-0.5 block">
                  {nextAttemptNumber} / {olympiad.maxAttempts}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-blue-900" />
                <span>Olimpiada qoidalari va xavfsizlik talablari</span>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-5 leading-relaxed">
                <li>
                  Test boshlangach, taymer to‘xtamaydi. Vaqt tugaganda belgilangan javoblaringiz avtomatik tarzda saqlanadi.
                </li>
                <li>
                  Internet uzilib qolsa ham javoblaringiz qurilmangizda saqlanib turadi va sahifa yangilansa davom ettira olasiz.
                </li>
                {olympiad.antiCheatEnabled && (
                  <>
                    <li className="text-slate-800 font-medium">
                      Anti-Cheat faol: Boshqa brauzer oynasi yoki ilovaga o‘tish ({maxTabsAllowed} martadan ortiq), matnni nusxalash va o‘ng tugma cheklangan.
                    </li>
                    {olympiad.requireFullscreen && (
                      <li className="text-slate-800 font-medium">
                        Test to‘liq ekran (Fullscreen) rejimida o‘tkaziladi.
                      </li>
                    )}
                  </>
                )}
                <li>
                  O‘tish ko‘rsatkichi: kamida <strong className="text-slate-900">{olympiad.passingScorePercent}%</strong>.
                </li>
              </ul>
            </div>

            {loadError && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-1">
                  <p className="font-bold text-rose-900">Testni yuklab bo‘lmadi</p>
                  <p>{loadError}</p>
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                Orqaga qaytish
              </button>
              <button
                type="button"
                disabled={isLoadingQuestions || isAttemptsExhausted}
                onClick={handleStartExam}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-50 rounded-xl transition-colors shadow-xs cursor-pointer"
              >
                {isLoadingQuestions ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Savollar yuklanmoqda...</span>
                  </>
                ) : (
                  <>
                    <BookOpen className="w-4 h-4" />
                    <span>Testni hozir boshlash</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* STAGE 2: RUNNING EXAM (Two-zone workspace) */}
        {stage === 'running' && currentQ && (
          <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
            {/* Left / Center Question Stage */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50/40">
              {antiCheatWarning && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-800">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{antiCheatWarning}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAntiCheatWarning(null)}
                    className="text-rose-700 hover:underline font-bold shrink-0 cursor-pointer"
                  >
                    Tushundim
                  </button>
                </div>
              )}

              <div className="bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-bold text-blue-900 text-sm">
                      {currentIdx + 1}-savol
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{currentQ.points} ball</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleFlag(currentQ.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      flaggedIds.includes(currentQ.id)
                        ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>{flaggedIds.includes(currentQ.id) ? 'Belgilangan' : 'Keyinroq ko‘rish'}</span>
                  </button>
                </div>

                <h4 className="text-base sm:text-lg font-semibold text-slate-900 leading-relaxed">
                  {currentQ.text}
                </h4>

                {currentQ.formula && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-base text-slate-900 overflow-x-auto">
                    <ScientificFormula formula={currentQ.formula} />
                  </div>
                )}

                {currentQ.imageUrl && (
                  <div className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50 max-w-md">
                    <img
                      src={currentQ.imageUrl}
                      alt={`${currentIdx + 1}-savol rasmi`}
                      referrerPolicy="no-referrer"
                      className="w-full h-auto max-h-64 object-contain"
                    />
                  </div>
                )}

                {/* Answer Area: Short Answer Input OR Multiple Choice Options */}
                {currentQ.questionType === 'short_answer' ? (
                  <div className="pt-2 space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Javobingizni kiriting (son yoki qisqa matn):
                    </label>
                    <input
                      type="text"
                      value={typeof answers[currentQ.id] === 'string' ? (answers[currentQ.id] as string) : ''}
                      onChange={e => {
                        const val = e.target.value;
                        setAnswers(prev => {
                          if (!val) {
                            const next = { ...prev };
                            delete next[currentQ.id];
                            return next;
                          }
                          return { ...prev, [currentQ.id]: val };
                        });
                      }}
                      placeholder={currentQ.answerPlaceholder || 'Masalan: 44.8 yoki kimyoviy nomini yozing...'}
                      className="w-full px-4 py-3 text-base bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 font-medium text-slate-900"
                    />
                  </div>
                ) : (
                  <div className="space-y-2.5 pt-2">
                    {currentQ.options.map((opt, displayIdx) => {
                      const letter = String.fromCharCode(65 + displayIdx);
                      const isSelected = answers[currentQ.id] === opt.origIndex;
                      return (
                        <button
                          key={opt.origIndex}
                          type="button"
                          onClick={() =>
                            setAnswers(prev => ({ ...prev, [currentQ.id]: opt.origIndex }))
                          }
                          className={`w-full text-left p-3.5 sm:p-4 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50 border-blue-900 text-slate-900 shadow-2xs'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-blue-900 text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {letter}
                          </span>
                          <span className="text-sm leading-relaxed pt-0.5">{opt.text}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Navigation Controls */}
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx(i => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 text-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Oldingi savol</span>
                </button>

                {currentIdx < questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentIdx(i => Math.min(questions.length - 1, i + 1))}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    <span>Keyingi savol</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => performSubmit(false)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition-colors cursor-pointer"
                  >
                    {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    <span>Testni yakunlash va topshirish</span>
                  </button>
                )}
              </div>
            </div>

            {/* Right Question Navigator Deck */}
            <div className="w-full lg:w-72 border-t lg:border-t-0 lg:border-l border-slate-200 bg-white p-4 flex flex-col justify-between gap-4 shrink-0">
              <div className="space-y-3 overflow-y-auto max-h-48 lg:max-h-none">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                  <span>Savollar xaritasi</span>
                  <span className="tabular-nums text-slate-500">
                    {answeredCount}/{questions.length}
                  </span>
                </div>

                <div className="grid grid-cols-7 sm:grid-cols-10 lg:grid-cols-5 gap-1.5">
                  {questions.map((q, idx) => {
                    const isCurrent = idx === currentIdx;
                    const ansVal = answers[q.id];
                    const isAnswered = ansVal !== undefined && ansVal !== null && String(ansVal).trim() !== '';
                    const isFlagged = flaggedIds.includes(q.id);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setCurrentIdx(idx)}
                        className={`h-9 rounded-lg text-xs font-bold tabular-nums border transition-all cursor-pointer relative ${
                          isCurrent
                            ? 'ring-2 ring-blue-900 ring-offset-1 border-blue-900 bg-blue-900 text-white'
                            : isAnswered
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : isFlagged
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-100 border border-emerald-400 inline-block" />
                    Javob berilgan
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-100 border border-amber-400 inline-block" />
                    Belgilangan
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => performSubmit(false)}
                className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0"
              >
                {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Yakunlash ({answeredCount}/{questions.length})</span>
              </button>
            </div>
          </div>
        )}

        {/* STAGE 3: SUBMITTED RESULT & REVIEW */}
        {stage === 'submitted' && submittedAttempt && (
          <div className="p-6 overflow-y-auto space-y-6">
            {olympiad.showResultAfterSubmit || initialReviewAttempt ? (
              <>
                <div className="p-5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                        submittedAttempt.percentage >= olympiad.passingScorePercent
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <Trophy className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className="text-lg font-bold text-slate-900">
                        {submittedAttempt.flaggedForCheating
                          ? 'Natija qayd etildi (Nazorat belgisi bilan)'
                          : submittedAttempt.percentage >= olympiad.passingScorePercent
                          ? 'Tabriklaymiz! Muvaffaqiyatli natija'
                          : 'Test yakunlandi'}
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {submittedAttempt.studentName} · Sarflangan vaqt: {formatTimerClock(submittedAttempt.timeSpentSeconds)}
                      </p>
                    </div>
                  </div>

                  <div className="text-left sm:text-right">
                    <div className="text-2xl font-extrabold text-blue-900 tabular-nums">
                      {submittedAttempt.score} / {submittedAttempt.totalPoints} ball
                    </div>
                    <div className="text-xs font-semibold text-slate-600 tabular-nums">
                      Natija: {submittedAttempt.percentage}% (O‘tish bali: {olympiad.passingScorePercent}%)
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/50">
                    <span className="text-xs text-emerald-700 block">To‘g‘ri javoblar</span>
                    <span className="text-xl font-bold text-emerald-900 tabular-nums">
                      {submittedAttempt.correctCount} ta
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50/50">
                    <span className="text-xs text-rose-700 block">Xato javoblar</span>
                    <span className="text-xl font-bold text-rose-900 tabular-nums">
                      {submittedAttempt.wrongCount} ta
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                    <span className="text-xs text-slate-600 block">Javobsiz</span>
                    <span className="text-xl font-bold text-slate-900 tabular-nums">
                      {submittedAttempt.unansweredCount} ta
                    </span>
                  </div>
                </div>

                {submittedAttempt.certificateNumber && (
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50 flex items-center gap-3 text-xs text-emerald-900">
                    <Award className="w-5 h-5 shrink-0" />
                    <span>
                      Ushbu natija asosida sizga rasmiy hujjat berilgan: <strong>{submittedAttempt.certificateNumber}</strong> («Sertifikatlarim» bo‘limidan yuklab olishingiz mumkin).
                    </span>
                  </div>
                )}

                {isLoadingReview ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Savollar tahlili yuklanmoqda...</span>
                  </div>
                ) : reviewItems.length > 0 ? (
                  <div className="space-y-3">
                    <h5 className="text-sm font-bold text-slate-900">Savollar va javoblar tahlili</h5>
                    {reviewItems.map((item, idx) => (
                      <div
                        key={item.questionId}
                        className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900">
                            {idx + 1}. {item.text}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-bold shrink-0 tabular-nums ${
                              item.isCorrect ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {item.isCorrect ? (
                              <>
                                <CheckCircle2 className="w-4 h-4" />
                                <span>+{item.pointsEarned} ball</span>
                              </>
                            ) : (
                              <>
                                <XCircle className="w-4 h-4" />
                                <span>0 / {item.maxPoints} ball</span>
                              </>
                            )}
                          </span>
                        </div>

                        {item.formula && (
                          <div className="px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800">
                            <ScientificFormula formula={item.formula} />
                          </div>
                        )}

                        {item.questionType === 'short_answer' ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div
                              className={`px-3 py-2 rounded-lg border ${
                                item.isCorrect
                                  ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                                  : 'bg-rose-50 border-rose-300 text-rose-900'
                              }`}
                            >
                              Sizning javobingiz:{' '}
                              <strong>{item.selectedText?.trim() ? item.selectedText : 'Javob berilmagan'}</strong>
                            </div>
                            <div className="px-3 py-2 rounded-lg border bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold">
                              To‘g‘ri javob: {(item.acceptedAnswers || []).join(' / ')}
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {item.options.map((opt, optIdx) => {
                              const isSelected = item.selectedIndex === optIdx;
                              const isTrueAns = item.correctIndex === optIdx;
                              return (
                                <div
                                  key={optIdx}
                                  className={`px-3 py-2 rounded-lg border ${
                                    isTrueAns
                                      ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                                      : isSelected
                                      ? 'bg-rose-50 border-rose-300 text-rose-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {String.fromCharCode(65 + optIdx)}) {opt}
                                  {isTrueAns && ' ✓ (To‘g‘ri)'}
                                  {isSelected && !isTrueAns && ' ✕ (Sizning javobingiz)'}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {item.explanation && (
                          <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                            Izoh: {item.explanation}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  olympiad.mode === 'official' &&
                  olympiad.status !== 'Yakunlangan' &&
                  getOlympiadPhase(olympiad) !== 'ended' && (
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
                      To‘g‘ri javoblar tahlili olimpiada rasman yakunlanganidan so‘ng ochiladi.
                    </div>
                  )
                )}
              </>
            ) : (
              <div className="py-10 text-center space-y-3">
                <CheckCircle2 className="w-12 h-12 text-emerald-700 mx-auto" />
                <h4 className="text-lg font-bold text-slate-900">Javoblaringiz qabul qilindi!</h4>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  Natijalar va g‘oliblar ro‘yxati olimpiada komissiyasi tomonidan olimpiada yakunlanganidan so‘ng e’lon qilinadi.
                </p>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
              >
                Yopish
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
