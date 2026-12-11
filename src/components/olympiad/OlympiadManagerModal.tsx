import React, { useState, useEffect } from 'react';
import * as XLSX from 'xlsx';
import {
  X,
  Plus,
  Trash2,
  Upload,
  Download,
  CheckCircle2,
  Loader2,
  SlidersHorizontal,
  ListChecks,
  ShieldCheck,
  Sparkles,
  FileSpreadsheet,
  AlertCircle,
  Save,
  Share2,
  Copy,
  Check,
  Send,
  FileText,
} from 'lucide-react';
import { OFFICIAL_DIRECTIONS } from '../../constants/directions';
import { downloadOlympiadQuestionsTemplateExcel } from '../../lib/excelExport';
import {
  getShareUrl,
  copyShareLink,
  buildOlympiadTelegramPost,
  shareOlympiadToTelegram,
} from '../../lib/shareUtils';
import {
  saveOlympiadQuestionBank,
  fetchOlympiadQuestionsForAdmin,
  extractErrorMessage,
} from '../../lib/olympiadApi';
import {
  createOlympiadTest,
  updateOlympiadTest,
} from '../../services/firestoreService';
import { ScientificFormula, FORMULA_SNIPPETS } from '../ScientificFormula';
import type {
  EventItem,
  OlympiadQuestion,
  OlympiadQuestionType,
  OlympiadTest,
  UserAccount,
} from '../../types';

interface OlympiadManagerModalProps {
  isOpen: boolean;
  editingOlympiad: OlympiadTest | null;
  allOlympiads?: OlympiadTest[];
  prefillStage2?: {
    parentOlympiad: OlympiadTest;
    qualifiedStudentIds: string[];
  } | null;
  events: EventItem[];
  currentUser: UserAccount;
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const SUBJECT_PRESETS = [
  'Kimyo muhandisligi',
  'Umumiy va noorganik kimyo',
  'Organik kimyo',
  'Matematika',
  'Fizika',
  'Informatika va Sun’iy intellekt',
  'Biologiya va Biotexnologiya',
  'Oziq-ovqat texnologiyasi',
  'Iqtisodiyot va Menejment',
  'Ingliz tili',
  'Boshqa fan',
];

function createEmptyQuestion(index: number): OlympiadQuestion {
  return {
    id: `q_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 6)}`,
    questionType: 'choice',
    text: '',
    formula: '',
    imageUrl: '',
    options: ['', '', '', ''],
    correctIndex: 0,
    acceptedAnswers: [],
    numericTolerance: 0,
    caseSensitive: false,
    answerPlaceholder: '',
    points: 2,
    explanation: '',
  };
}

function toDatetimeLocalValue(iso?: string, offsetHours: number = 0): string {
  const base = iso && Number.isFinite(Date.parse(iso)) ? new Date(iso) : new Date(Date.now() + offsetHours * 3600000);
  const tzOffset = base.getTimezoneOffset() * 60000;
  return new Date(base.getTime() - tzOffset).toISOString().slice(0, 16);
}

export const OlympiadManagerModal: React.FC<OlympiadManagerModalProps> = ({
  isOpen,
  editingOlympiad,
  allOlympiads = [],
  prefillStage2 = null,
  events,
  currentUser,
  onClose,
  onNotify,
}) => {
  const [stepTab, setStepTab] = useState<'settings' | 'questions'>('settings');

  // Settings state
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('Kimyo muhandisligi');
  const [customSubject, setCustomSubject] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<'official' | 'practice'>('official');
  const [status, setStatus] = useState<'Qoralama' | 'Faol' | 'Yakunlangan'>('Faol');
  const [eventId, setEventId] = useState('');
  const [olympiadStage, setOlympiadStage] = useState<1 | 2>(1);
  const [parentOlympiadId, setParentOlympiadId] = useState('');
  const [qualifiedStudentIds, setQualifiedStudentIds] = useState<string[]>([]);
  const [startTime, setStartTime] = useState(() => toDatetimeLocalValue(undefined, 0));
  const [endTime, setEndTime] = useState(() => toDatetimeLocalValue(undefined, 48));
  const [durationMinutes, setDurationMinutes] = useState<number>(45);
  const [maxAttempts, setMaxAttempts] = useState<number>(1);
  const [passingScorePercent, setPassingScorePercent] = useState<number>(60);
  const [shuffleQuestions, setShuffleQuestions] = useState<boolean>(true);
  const [shuffleOptions, setShuffleOptions] = useState<boolean>(true);
  const [showResultAfterSubmit, setShowResultAfterSubmit] = useState<boolean>(true);
  const [showCorrectAnswersAfterEnd, setShowCorrectAnswersAfterEnd] = useState<boolean>(false);
  const [antiCheatEnabled, setAntiCheatEnabled] = useState<boolean>(true);
  const [maxTabSwitches, setMaxTabSwitches] = useState<number>(3);
  const [requireFullscreen, setRequireFullscreen] = useState<boolean>(false);
  const [eligibleCourses, setEligibleCourses] = useState<number[]>([]);
  const [eligibleDirections, setEligibleDirections] = useState<string[]>([]);

  // Questions & share state
  const [draftOlympiadId, setDraftOlympiadId] = useState<string>(
    () => `oly_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  );
  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [copiedTelegramPost, setCopiedTelegramPost] = useState(false);
  const [questions, setQuestions] = useState<OlympiadQuestion[]>([createEmptyQuestion(1)]);
  const [isLoadingBank, setIsLoadingBank] = useState(false);
  const [bankLoadError, setBankLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadExistingBank = (oly: OlympiadTest) => {
    setIsLoadingBank(true);
    setBankLoadError(null);
    fetchOlympiadQuestionsForAdmin(oly)
      .then(qs => {
        setQuestions(qs.length > 0 ? qs : [createEmptyQuestion(1)]);
      })
      .catch((err: any) => {
        const msg = extractErrorMessage(
          err,
          'Oldingi savollar bankini yuklab bo‘lmadi. Qayta urinib ko‘ring yoki savollarni tekshiring.'
        );
        setBankLoadError(msg);
        setQuestions([createEmptyQuestion(1)]);
        onNotify('error', msg);
      })
      .finally(() => setIsLoadingBank(false));
  };

  useEffect(() => {
    if (!isOpen) return;
    setStepTab('settings');
    setBankLoadError(null);

    if (editingOlympiad) {
      setTitle(editingOlympiad.title || '');
      if (SUBJECT_PRESETS.includes(editingOlympiad.subject)) {
        setSubject(editingOlympiad.subject);
        setCustomSubject('');
      } else {
        setSubject('Boshqa fan');
        setCustomSubject(editingOlympiad.subject || '');
      }
      setDescription(editingOlympiad.description || '');
      setMode(editingOlympiad.mode || 'official');
      setStatus(editingOlympiad.status || 'Faol');
      setEventId(editingOlympiad.eventId || '');
      setOlympiadStage(editingOlympiad.stage === 2 ? 2 : 1);
      setParentOlympiadId(editingOlympiad.parentOlympiadId || '');
      setQualifiedStudentIds(editingOlympiad.qualifiedStudentIds || []);
      setStartTime(toDatetimeLocalValue(editingOlympiad.startTime, 0));
      setEndTime(toDatetimeLocalValue(editingOlympiad.endTime, 48));
      setDurationMinutes(editingOlympiad.durationMinutes || 45);
      setMaxAttempts(editingOlympiad.maxAttempts || 1);
      setPassingScorePercent(editingOlympiad.passingScorePercent ?? 60);
      setShuffleQuestions(editingOlympiad.shuffleQuestions ?? true);
      setShuffleOptions(editingOlympiad.shuffleOptions ?? true);
      setShowResultAfterSubmit(editingOlympiad.showResultAfterSubmit ?? true);
      setShowCorrectAnswersAfterEnd(editingOlympiad.showCorrectAnswersAfterEnd ?? false);
      setAntiCheatEnabled(editingOlympiad.antiCheatEnabled ?? true);
      setMaxTabSwitches(editingOlympiad.maxTabSwitches ?? 3);
      setRequireFullscreen(editingOlympiad.requireFullscreen ?? false);
      setEligibleCourses(editingOlympiad.eligibleCourses || []);
      setEligibleDirections(editingOlympiad.eligibleDirections || []);

      loadExistingBank(editingOlympiad);
    } else if (prefillStage2) {
      const parent = prefillStage2.parentOlympiad;
      setDraftOlympiadId(`oly_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      setTitle(`${parent.title} — 2-bosqich (Final)`);
      if (SUBJECT_PRESETS.includes(parent.subject)) {
        setSubject(parent.subject);
        setCustomSubject('');
      } else {
        setSubject('Boshqa fan');
        setCustomSubject(parent.subject || '');
      }
      setDescription(`«${parent.title}» 1-bosqich saralashidan muvaffaqiyatli o‘tgan finalchilar uchun yakuniy bosqich.`);
      setMode('official');
      setStatus('Faol');
      setEventId(parent.eventId || '');
      setOlympiadStage(2);
      setParentOlympiadId(parent.id);
      setQualifiedStudentIds(prefillStage2.qualifiedStudentIds || []);
      setStartTime(toDatetimeLocalValue(undefined, 1));
      setEndTime(toDatetimeLocalValue(undefined, 72));
      setDurationMinutes(parent.durationMinutes || 60);
      setMaxAttempts(1);
      setPassingScorePercent(parent.passingScorePercent ?? 60);
      setShuffleQuestions(true);
      setShuffleOptions(true);
      setShowResultAfterSubmit(true);
      setShowCorrectAnswersAfterEnd(false);
      setAntiCheatEnabled(true);
      setMaxTabSwitches(3);
      setRequireFullscreen(false);
      setEligibleCourses(parent.eligibleCourses || []);
      setEligibleDirections(parent.eligibleDirections || []);
      setQuestions([createEmptyQuestion(1)]);
      setIsLoadingBank(false);
    } else {
      setDraftOlympiadId(`oly_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      setTitle('');
      setSubject('Kimyo muhandisligi');
      setCustomSubject('');
      setDescription('');
      setMode('official');
      setStatus('Faol');
      setEventId('');
      setOlympiadStage(1);
      setParentOlympiadId('');
      setQualifiedStudentIds([]);
      setStartTime(toDatetimeLocalValue(undefined, 0));
      setEndTime(toDatetimeLocalValue(undefined, 72));
      setDurationMinutes(45);
      setMaxAttempts(1);
      setPassingScorePercent(60);
      setShuffleQuestions(true);
      setShuffleOptions(true);
      setShowResultAfterSubmit(true);
      setShowCorrectAnswersAfterEnd(false);
      setAntiCheatEnabled(true);
      setMaxTabSwitches(3);
      setRequireFullscreen(false);
      setEligibleCourses([]);
      setEligibleDirections([]);
      setQuestions([createEmptyQuestion(1)]);
      setIsLoadingBank(false);
    }
    setCopiedShareLink(false);
    setCopiedTelegramPost(false);
  }, [isOpen, editingOlympiad, prefillStage2]);

  if (!isOpen) return null;

  const totalPointsPreview = questions.reduce((sum, q) => sum + (Number(q.points) || 1), 0);
  const validQuestionsCount = questions.filter(q => {
    if (!q.text.trim()) return false;
    if (q.questionType === 'short_answer') {
      return (q.acceptedAnswers || []).some(a => a.trim().length > 0);
    }
    return q.options.filter(o => o.trim()).length >= 2;
  }).length;

  const handleToggleCourse = (c: number) => {
    setEligibleCourses(prev =>
      prev.includes(c) ? prev.filter(item => item !== c) : [...prev, c].sort()
    );
  };

  const handleToggleDirection = (dir: string) => {
    setEligibleDirections(prev =>
      prev.includes(dir) ? prev.filter(d => d !== dir) : [...prev, dir]
    );
  };

  const handleQuestionChange = (idx: number, patch: Partial<OlympiadQuestion>) => {
    setQuestions(prev => prev.map((q, i) => (i === idx ? { ...q, ...patch } : q)));
  };

  const handleOptionChange = (qIdx: number, optIdx: number, val: string) => {
    setQuestions(prev =>
      prev.map((q, i) => {
        if (i !== qIdx) return q;
        const nextOpts = [...q.options];
        nextOpts[optIdx] = val;
        return { ...q, options: nextOpts };
      })
    );
  };

  const handleRemoveQuestion = (idx: number) => {
    if (questions.length <= 1) {
      onNotify('info', 'Kamida 1 ta savol bo‘lishi kerak.');
      return;
    }
    setQuestions(prev => prev.filter((_, i) => i !== idx));
  };

  const handleAddSampleQuestions = () => {
    const samples: OlympiadQuestion[] = [
      {
        id: `sample_${Date.now()}_1`,
        text: 'Mendeleyev davriy jadvalida uglerodning tartib raqami nechaga teng?',
        formula: 'C (Uglerod) — IV guruh elementi',
        options: ['4', '6', '12', '14'],
        correctIndex: 1,
        points: 2,
        explanation: 'Uglerod atom yadrosida 6 ta proton bor, shuning uchun tartib raqami 6.',
      },
      {
        id: `sample_${Date.now()}_2`,
        text: 'Sun’iy intellekt modellarida "Overfitting" (ortiqcha moslashish) nimani anglatadi?',
        options: [
          'Model o‘quv ma’lumotlarini juda yaxshi eslab qolib, yangi test ma’lumotlarida xato qilishi',
          'Modelning umuman o‘qiy olmasligi',
          'Ma’lumotlar bazasining to‘lib qolishi',
          'Hisoblash tezligining oshishi',
        ],
        correctIndex: 0,
        points: 2,
        explanation: 'Overfitting holatida model trening to‘plamidagi shovqinni ham yodlab oladi.',
      },
      {
        id: `sample_${Date.now()}_3`,
        text: 'pH ko‘rsatkichi 7 ga teng bo‘lgan muhit qanday nomlanadi?',
        formula: 'pH = -log[H⁺] = 7 (25°C)',
        options: ['Kislotali', 'Ishqoriy', 'Neytral', 'Oksidlovchi'],
        correctIndex: 2,
        points: 2,
        explanation: '25°C da toza suv va neytral eritmalarning pH qiymati 7 ga teng.',
      },
    ];

    const hasOnlyEmptyFirst =
      questions.length === 1 && !questions[0].text.trim() && questions[0].options.every(o => !o.trim());
    setQuestions(hasOnlyEmptyFirst ? samples : [...questions, ...samples]);
    onNotify('success', '3 ta namuna savol qo‘shildi.');
  };

  const handleExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      if (!firstSheet) {
        onNotify('error', 'Excel faylida varaq topilmadi.');
        return;
      }
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(firstSheet, { defval: '' });
      const imported: OlympiadQuestion[] = [];

      rows.forEach((row, idx) => {
        const qText = String(row.Savol || row.savol || row.Question || row.question || '').trim();
        if (!qText) return;

        const rawType = String(row.Savol_turi || row['Savol turi'] || row.Type || row.type || '').trim().toLowerCase();
        const rawShortAns = String(row.Qisqa_javob || row['Qisqa javob'] || row.ShortAnswer || '').trim();
        const isShort = rawType.includes('short') || rawType.includes('qisqa') || (rawShortAns.length > 0 && !row.A && !row.B);

        const pts = Number(row.Ball ?? row.ball ?? row.Points ?? 2);
        const formula = String(row.Formula ?? row.formula ?? '').trim() || undefined;
        const explanation = String(row.Izoh ?? row.izoh ?? row.Explanation ?? '').trim() || undefined;

        if (isShort) {
          const accepted = rawShortAns
            .split(/[|;]+/)
            .map(s => s.trim())
            .filter(Boolean);
          if (accepted.length === 0) return;
          const tolVal = Number(row.Xatolik ?? row.Tolerance ?? 0);
          imported.push({
            id: `imp_${Date.now()}_${idx}`,
            questionType: 'short_answer',
            text: qText,
            formula,
            options: [],
            correctIndex: 0,
            acceptedAnswers: accepted,
            numericTolerance: Number.isFinite(tolVal) && tolVal > 0 ? tolVal : 0,
            caseSensitive: false,
            points: Number.isFinite(pts) && pts > 0 ? pts : 2,
            explanation,
          });
          return;
        }

        const opts = [
          String(row.A ?? row.a ?? row['Variant A'] ?? '').trim(),
          String(row.B ?? row.b ?? row['Variant B'] ?? '').trim(),
          String(row.C ?? row.c ?? row['Variant C'] ?? '').trim(),
          String(row.D ?? row.d ?? row['Variant D'] ?? '').trim(),
          String(row.E ?? row.e ?? row['Variant E'] ?? '').trim(),
          String(row.F ?? row.f ?? row['Variant F'] ?? '').trim(),
        ].filter(Boolean);

        if (opts.length < 2) return;

        const rawAns = String(
          row.Togri_javob ??
            row['To‘g‘ri javob'] ??
            row["To'g'ri javob"] ??
            row['Togri javob'] ??
            row.Javob ??
            row.Correct ??
            'A'
        )
          .trim()
          .toUpperCase();
        const letterMap: Record<string, number> = {
          A: 0, B: 1, C: 2, D: 3, E: 4, F: 5,
          '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5,
        };
        let correctIdx = letterMap[rawAns] ?? 0;
        if (correctIdx >= opts.length) correctIdx = 0;

        imported.push({
          id: `imp_${Date.now()}_${idx}`,
          questionType: 'choice',
          text: qText,
          formula,
          options: opts,
          correctIndex: correctIdx,
          points: Number.isFinite(pts) && pts > 0 ? pts : 2,
          explanation,
        });
      });

      if (imported.length === 0) {
        onNotify('error', 'Fayldan mos savollar topilmadi. Avval Excel shablonini yuklab ko‘ring.');
        return;
      }

      const hasOnlyEmptyFirst =
        questions.length === 1 && !questions[0].text.trim() && questions[0].options.every(o => !o.trim());
      setQuestions(hasOnlyEmptyFirst ? imported : [...questions, ...imported]);
      setBankLoadError(null);
      onNotify('success', `Excel’dan ${imported.length} ta savol muvaffaqiyatli yuklandi!`);
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Excel faylini o‘qishda xatolik.'));
    }
  };

  const handleSaveOlympiad = async () => {
    const cleanTitle = title.trim();
    const finalSubject = subject === 'Boshqa fan' ? customSubject.trim() : subject.trim();
    if (!cleanTitle) {
      setStepTab('settings');
      onNotify('error', 'Iltimos, olimpiada nomini kiriting.');
      return;
    }
    if (!finalSubject) {
      setStepTab('settings');
      onNotify('error', 'Iltimos, fan nomini kiriting.');
      return;
    }
    if (startTime && endTime && Date.parse(endTime) <= Date.parse(startTime)) {
      setStepTab('settings');
      onNotify('error', 'Tugash vaqti boshlanish vaqtidan keyin bo‘lishi kerak.');
      return;
    }
    if (bankLoadError) {
      setStepTab('questions');
      onNotify('error', 'Oldingi savollar yuklanmadi — avval «Qayta yuklash» bosing yoki xabarni yoping.');
      return;
    }

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      if (!q.text.trim()) continue;
      if (q.questionType === 'short_answer') {
        const hasAns = (q.acceptedAnswers || []).some(a => a.trim().length > 0);
        if (!hasAns) {
          setStepTab('questions');
          onNotify('error', `${i + 1}-savol (qisqa javob) uchun kamida 1 ta to‘g‘ri javob kiriting!`);
          return;
        }
      } else {
        const markedOpt = (q.options[q.correctIndex] || '').trim();
        if (!markedOpt) {
          setStepTab('questions');
          onNotify('error', `${i + 1}-savolda to‘g‘ri javob sifatida bo‘sh variant belgilangan!`);
          return;
        }
      }
    }

    const cleanedQuestions: OlympiadQuestion[] = questions
      .map((q, idx) => {
        if (q.questionType === 'short_answer') {
          const accepted = (q.acceptedAnswers || []).map(a => a.trim()).filter(Boolean);
          return {
            id: q.id || `q_${idx + 1}`,
            questionType: 'short_answer' as OlympiadQuestionType,
            text: q.text.trim(),
            ...(q.formula?.trim() ? { formula: q.formula.trim() } : {}),
            ...(q.imageUrl?.trim() ? { imageUrl: q.imageUrl.trim() } : {}),
            options: [],
            correctIndex: 0,
            acceptedAnswers: accepted,
            numericTolerance: Math.max(0, Number(q.numericTolerance) || 0),
            caseSensitive: Boolean(q.caseSensitive),
            ...(q.answerPlaceholder?.trim() ? { answerPlaceholder: q.answerPlaceholder.trim() } : {}),
            points: Number(q.points) > 0 ? Number(q.points) : 1,
            ...(q.explanation?.trim() ? { explanation: q.explanation.trim() } : {}),
          };
        }

        const nonEmptyWithIdx = q.options
          .map((o, oIdx) => ({ text: o.trim(), oIdx }))
          .filter(item => item.text.length > 0);
        const cleanOpts = nonEmptyWithIdx.map(item => item.text);
        const mappedCorrect = nonEmptyWithIdx.findIndex(item => item.oIdx === q.correctIndex);
        const safeCorrect =
          mappedCorrect >= 0 ? mappedCorrect : Math.max(0, Math.min(cleanOpts.length - 1, q.correctIndex));
        return {
          id: q.id || `q_${idx + 1}`,
          questionType: 'choice' as OlympiadQuestionType,
          text: q.text.trim(),
          ...(q.formula?.trim() ? { formula: q.formula.trim() } : {}),
          ...(q.imageUrl?.trim() ? { imageUrl: q.imageUrl.trim() } : {}),
          options: cleanOpts,
          correctIndex: safeCorrect,
          points: Number(q.points) > 0 ? Number(q.points) : 1,
          ...(q.explanation?.trim() ? { explanation: q.explanation.trim() } : {}),
        };
      })
      .filter(q =>
        q.text.length > 0 &&
        (q.questionType === 'short_answer' ? (q.acceptedAnswers?.length || 0) >= 1 : q.options.length >= 2)
      );

    if (cleanedQuestions.length === 0) {
      setStepTab('questions');
      onNotify('error', 'Kamida 1 ta to‘liq savol (variantli yoki qisqa javobli) kiriting.');
      return;
    }

    setIsSaving(true);
    try {
      const targetId = editingOlympiad?.id || draftOlympiadId;
      const bankResult = await saveOlympiadQuestionBank(targetId, cleanTitle, cleanedQuestions);

      const startIso = startTime ? new Date(startTime).toISOString() : new Date().toISOString();
      const endIso = endTime ? new Date(endTime).toISOString() : new Date(Date.now() + 7 * 86400000).toISOString();
      const parentObj = parentOlympiadId ? allOlympiads.find(o => o.id === parentOlympiadId) : undefined;

      const testPayload = {
        title: cleanTitle,
        subject: finalSubject,
        description: description.trim() || `${finalSubject} bo‘yicha online fan olimpiadasi.`,
        mode,
        status,
        stage: olympiadStage,
        ...(olympiadStage === 2 && parentOlympiadId ? { parentOlympiadId } : { parentOlympiadId: '' }),
        ...(olympiadStage === 2 && parentObj ? { parentOlympiadTitle: parentObj.title } : {}),
        ...(olympiadStage === 2 ? { qualifiedStudentIds } : { qualifiedStudentIds: [] }),
        ...(eventId ? { eventId } : {}),
        startTime: startIso,
        endTime: endIso,
        durationMinutes: Math.max(5, Math.min(360, Number(durationMinutes) || 45)),
        maxAttempts: mode === 'practice' ? Math.max(1, Number(maxAttempts) || 10) : Math.max(1, Number(maxAttempts) || 1),
        passingScorePercent: Math.max(10, Math.min(100, Number(passingScorePercent) || 60)),
        shuffleQuestions,
        shuffleOptions,
        showResultAfterSubmit,
        showCorrectAnswersAfterEnd: mode === 'practice' ? true : showCorrectAnswersAfterEnd,
        antiCheatEnabled: mode === 'practice' ? false : antiCheatEnabled,
        maxTabSwitches: Math.max(1, Math.min(20, Number(maxTabSwitches) || 3)),
        requireFullscreen: mode === 'practice' ? false : requireFullscreen,
        ...(eligibleCourses.length > 0 ? { eligibleCourses } : { eligibleCourses: [] }),
        ...(eligibleDirections.length > 0 ? { eligibleDirections } : { eligibleDirections: [] }),
        questionCount: bankResult.questionCount,
        totalPoints: bankResult.totalPoints,
        ...(bankResult.driveFileId ? { questionsDriveFileId: bankResult.driveFileId } : {}),
        ...(bankResult.driveUrl ? { questionsDriveUrl: bankResult.driveUrl } : {}),
        encryptedBank: bankResult.encryptedBank,
      };

      if (editingOlympiad) {
        await updateOlympiadTest(targetId, testPayload, {
          id: currentUser.id,
          fullName: currentUser.fullName,
          role: currentUser.role,
        });
        onNotify('success', `«${cleanTitle}» olimpiadasi va ${bankResult.questionCount} ta savol yangilandi!`);
      } else {
        await createOlympiadTest(
          {
            ...testPayload,
            createdBy: currentUser.id,
            createdByName: currentUser.fullName,
          },
          {
            id: currentUser.id,
            fullName: currentUser.fullName,
            role: currentUser.role,
          },
          targetId
        );
        onNotify('success', `«${cleanTitle}» olimpiadasi muvaffaqiyatli yaratildi (${bankResult.questionCount} ta savol)!`);
      }

      onClose();
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Olimpiadani saqlashda xatolik yuz berdi.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0" onClick={() => !isSaving && onClose()} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-5xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900 truncate">
              {editingOlympiad ? 'Olimpiada va testni tahrirlash' : 'Yangi Online Olimpiada / Test yaratish'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Savollar Google Drive va shifrlangan bankda xavfsiz saqlanadi · {validQuestionsCount} ta tayyor savol ({totalPointsPreview} ball)
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setStepTab('settings')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              stepTab === 'settings'
                ? 'bg-blue-900 text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>1. Olimpiada sozlamalari va qoidalari</span>
          </button>
          <button
            type="button"
            onClick={() => setStepTab('questions')}
            className={`px-4 py-2 text-xs font-semibold rounded-xl flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              stepTab === 'questions'
                ? 'bg-blue-900 text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <ListChecks className="w-4 h-4" />
            <span>2. Savollar banki ({questions.length} ta)</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {stepTab === 'settings' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left Column: Core Info & Schedule */}
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Olimpiada / Test nomi <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                    placeholder="Masalan: Kimyo muhandisligi bo‘yicha I bosqich olimpiadasi"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Fan / Yo‘nalish <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={subject}
                      onChange={e => setSubject(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    >
                      {SUBJECT_PRESETS.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Rejim</label>
                    <select
                      value={mode}
                      onChange={e => {
                        const nextMode = e.target.value as 'official' | 'practice';
                        setMode(nextMode);
                        if (nextMode === 'practice') {
                          setMaxAttempts(10);
                          setAntiCheatEnabled(false);
                          setShowCorrectAnswersAfterEnd(true);
                        } else {
                          setMaxAttempts(1);
                          setAntiCheatEnabled(true);
                        }
                      }}
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    >
                      <option value="official">Rasmiy Olimpiada (Anti-cheat bilan)</option>
                      <option value="practice">Mashq / Sinov testi</option>
                    </select>
                  </div>
                </div>

                {subject === 'Boshqa fan' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Fan nomini yozing <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={customSubject}
                      onChange={e => setCustomSubject(e.target.value)}
                      placeholder="Masalan: Materialshunoslik"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Qoidalar va tavsif
                  </label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={e => setDescription(e.target.value)}
                    placeholder="Ishtirokchilar uchun yo‘riqnoma, baholash mezonlari..."
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Boshlanish vaqti</label>
                    <input
                      type="datetime-local"
                      value={startTime}
                      onChange={e => setStartTime(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Tugash vaqti</label>
                    <input
                      type="datetime-local"
                      value={endTime}
                      onChange={e => setEndTime(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Vaqt (daqiqa)</label>
                    <input
                      type="number"
                      min={5}
                      max={360}
                      value={durationMinutes}
                      onChange={e => setDurationMinutes(Number(e.target.value) || 45)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Urinishlar</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={maxAttempts}
                      onChange={e => setMaxAttempts(Number(e.target.value) || 1)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">O‘tish bali (%)</label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={passingScorePercent}
                      onChange={e => setPassingScorePercent(Number(e.target.value) || 60)}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                </div>
              </div>

              {/* Right Column: Anti-cheat, Status & Eligibility */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Holati</label>
                    <select
                      value={status}
                      onChange={e => setStatus(e.target.value as any)}
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    >
                      <option value="Faol">Faol (Talabalarga ochiq)</option>
                      <option value="Qoralama">Qoralama (Yashirin)</option>
                      <option value="Yakunlangan">Yakunlangan</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Tadbirga bog‘lash (ixtiyoriy)
                    </label>
                    <select
                      value={eventId}
                      onChange={e => setEventId(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    >
                      <option value="">Mustaqil olimpiada</option>
                      {events
                        .filter(ev => !ev.isDeleted)
                        .map(ev => (
                          <option key={ev.id} value={ev.id}>
                            {ev.title} ({ev.date})
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                {/* 2-Stage Olympiad Settings */}
                <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        Olimpiada bosqichi
                      </label>
                      <select
                        value={olympiadStage}
                        onChange={e => setOlympiadStage(Number(e.target.value) === 2 ? 2 : 1)}
                        className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                      >
                        <option value={1}>1-bosqich (Saralash bosqichi)</option>
                        <option value={2}>2-bosqich (Final — faqat saralanganlar)</option>
                      </select>
                    </div>

                    {olympiadStage === 2 && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          1-bosqich manba olimpiadasi
                        </label>
                        <select
                          value={parentOlympiadId}
                          onChange={e => setParentOlympiadId(e.target.value)}
                          className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                        >
                          <option value="">Bog‘lanmagan (ixtiyoriy)</option>
                          {allOlympiads
                            .filter(o => !o.isDeleted && o.id !== editingOlympiad?.id && (o.stage || 1) === 1)
                            .map(o => (
                              <option key={o.id} value={o.id}>
                                {o.title}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {olympiadStage === 2 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1 border-t border-slate-200">
                      <span className="tabular-nums">
                        Finalga ruxsat olgan talabalar: <strong className="text-blue-900">{qualifiedStudentIds.length} nafar</strong>
                        {qualifiedStudentIds.length === 0 && ' (Reyting oynasidan Top talabalarni o‘tkazing)'}
                      </span>
                      {qualifiedStudentIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setQualifiedStudentIds([])}
                          className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                        >
                          Ro‘yxatni tozalash
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Security & Behavior Toggles */}
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <ShieldCheck className="w-4 h-4 text-blue-900" />
                    <span>Halollik nazorati (Anti-Cheat) va Test xatti-harakati</span>
                  </div>

                  <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer">
                    <span>Savollar tartibini aralashtirish</span>
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={e => setShuffleQuestions(e.target.checked)}
                      className="w-4 h-4 accent-blue-900"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer">
                    <span>Javob variantlarini (A, B, C, D) aralashtirish</span>
                    <input
                      type="checkbox"
                      checked={shuffleOptions}
                      onChange={e => setShuffleOptions(e.target.checked)}
                      className="w-4 h-4 accent-blue-900"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer">
                    <span>Oyna/Tab almashtirish va nusxalash nazorati (Anti-Cheat)</span>
                    <input
                      type="checkbox"
                      checked={antiCheatEnabled}
                      onChange={e => setAntiCheatEnabled(e.target.checked)}
                      className="w-4 h-4 accent-blue-900"
                    />
                  </label>

                  {antiCheatEnabled && (
                    <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-200">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Maks. oyna chiqishlar soni
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={maxTabSwitches}
                          onChange={e => setMaxTabSwitches(Number(e.target.value) || 3)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-4">
                        <input
                          type="checkbox"
                          checked={requireFullscreen}
                          onChange={e => setRequireFullscreen(e.target.checked)}
                          className="w-4 h-4 accent-blue-900"
                        />
                        <span>To‘liq ekran rejimi</span>
                      </label>
                    </div>
                  )}

                  <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer pt-1 border-t border-slate-200">
                    <span>Yakunlagandan so‘ng ballni darhol ko‘rsatish</span>
                    <input
                      type="checkbox"
                      checked={showResultAfterSubmit}
                      onChange={e => setShowResultAfterSubmit(e.target.checked)}
                      className="w-4 h-4 accent-blue-900"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 text-xs text-slate-700 cursor-pointer">
                    <span>To‘g‘ri javoblar tahlilini ko‘rsatish (Yakunlangach)</span>
                    <input
                      type="checkbox"
                      checked={showCorrectAnswersAfterEnd}
                      onChange={e => setShowCorrectAnswersAfterEnd(e.target.checked)}
                      className="w-4 h-4 accent-blue-900"
                    />
                  </label>
                </div>

                {/* Course Eligibility */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Kurslar bo‘yicha ruxsat (bo‘sh qolsa — barcha kurslar)
                    </span>
                    {eligibleCourses.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEligibleCourses([])}
                        className="text-[11px] font-semibold text-blue-800 hover:underline cursor-pointer"
                      >
                        Tozalash
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {[1, 2, 3, 4].map(c => {
                      const active = eligibleCourses.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => handleToggleCourse(c)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-900 text-white border-blue-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {c}-kurs
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Direction Eligibility */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Yo‘nalishlar (bo‘sh qolsa — barcha 18 yo‘nalish)
                    </span>
                    {eligibleDirections.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setEligibleDirections([])}
                        className="text-[11px] font-semibold text-blue-800 hover:underline cursor-pointer"
                      >
                        Barchasini ochish
                      </button>
                    )}
                  </div>
                  <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                    {OFFICIAL_DIRECTIONS.map(dir => {
                      const active = eligibleDirections.includes(dir);
                      return (
                        <label
                          key={dir}
                          className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer hover:text-slate-900"
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => handleToggleDirection(dir)}
                            className="w-3.5 h-3.5 accent-blue-900 shrink-0"
                          />
                          <span className="truncate">{dir}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Telegram Channel & Direct Link Box */}
                {(() => {
                  const previewId = editingOlympiad?.id || draftOlympiadId;
                  const shareUrl = getShareUrl('olympiad', previewId);
                  const previewOlympiad = {
                    id: previewId,
                    title: title.trim() || 'Online fan olimpiadasi',
                    subject: subject === 'Boshqa fan' ? customSubject.trim() || 'Fan olimpiadasi' : subject,
                    description: description.trim(),
                    mode,
                    startTime: startTime ? new Date(startTime).toISOString() : new Date().toISOString(),
                    endTime: endTime ? new Date(endTime).toISOString() : new Date(Date.now() + 7 * 86400000).toISOString(),
                    durationMinutes: Math.max(5, Number(durationMinutes) || 45),
                    questionCount: validQuestionsCount || questions.length,
                    totalPoints: totalPointsPreview,
                    passingScorePercent: Math.max(10, Math.min(100, Number(passingScorePercent) || 60)),
                    eligibleCourses,
                    eligibleDirections,
                  };

                  return (
                    <div className="p-4 rounded-xl border border-sky-200 bg-sky-50/60 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-sky-950">
                          <Share2 className="w-4 h-4 text-sky-700" />
                          <span>Telegram kanalga ulashish havolasi</span>
                        </div>
                        {status === 'Qoralama' && (
                          <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-md">
                            Talabalar kirishi uchun holatni «Faol» qiling
                          </span>
                        )}
                      </div>

                      <div
                        className="px-3 py-2 bg-white rounded-lg border border-slate-200 text-[11px] font-mono text-slate-600 truncate select-all"
                        title={shareUrl}
                      >
                        {shareUrl}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyShareLink(shareUrl);
                            if (ok) {
                              setCopiedShareLink(true);
                              onNotify('success', 'Olimpiada havolasi nusxalandi!');
                              setTimeout(() => setCopiedShareLink(false), 2500);
                            } else {
                              onNotify('error', 'Havolani nusxalashda xatolik.');
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                            copiedShareLink
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {copiedShareLink ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedShareLink ? 'Nusxalandi!' : 'Havolani nusxalash'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            const postText = buildOlympiadTelegramPost(previewOlympiad, shareUrl);
                            const ok = await copyShareLink(postText);
                            if (ok) {
                              setCopiedTelegramPost(true);
                              onNotify('success', 'Telegram kanali uchun tayyor post va havola nusxalandi!');
                              setTimeout(() => setCopiedTelegramPost(false), 2500);
                            } else {
                              onNotify('error', 'Postni nusxalashda xatolik.');
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                            copiedTelegramPost
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-white hover:bg-slate-50 text-blue-900 border-blue-200'
                          }`}
                        >
                          {copiedTelegramPost ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <FileText className="w-3.5 h-3.5" />}
                          <span>{copiedTelegramPost ? 'Post nusxalandi!' : 'Telegram postini nusxalash'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => shareOlympiadToTelegram(previewOlympiad, shareUrl)}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-600 text-white flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>Telegramda ulashish</span>
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          ) : (
            /* QUESTIONS TAB */
            <div className="space-y-4">
              {/* Bulk Tools Toolbar */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  Savollarni birma-bir kiriting yoki tayyor Excel (.xlsx) fayldan ommaviy yuklang.
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadOlympiadQuestionsTemplateExcel}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Excel shablon</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel’dan import</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleExcelImport}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={handleAddSampleQuestions}
                    className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-blue-900 border border-blue-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Namuna savollar</span>
                  </button>
                </div>
              </div>

              {bankLoadError && editingOlympiad && (
                <div className="p-4 rounded-xl border border-rose-200 bg-rose-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-900">
                  <div>
                    <p className="font-bold">Oldingi savollar bankini yuklab bo‘lmadi</p>
                    <p className="text-rose-800 mt-0.5">{bankLoadError}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadExistingBank(editingOlympiad)}
                      className="px-3 py-1.5 bg-white border border-rose-300 rounded-lg font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
                    >
                      Qayta yuklash
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankLoadError(null)}
                      className="px-3 py-1.5 bg-rose-800 text-white rounded-lg font-semibold hover:bg-rose-900 cursor-pointer"
                    >
                      Yangi savollar yozaman
                    </button>
                  </div>
                </div>
              )}

              {isLoadingBank ? (
                <div className="py-12 flex flex-col items-center justify-center text-slate-500">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-900 mb-2" />
                  <span className="text-xs font-medium">Savollar banki Google Drive’dan yuklanmoqda...</span>
                </div>
              ) : (
                <div className="space-y-4">
                  {questions.map((q, qIdx) => {
                    const isShortAnswer = q.questionType === 'short_answer';
                    return (
                    <div
                      key={q.id}
                      className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <span className="text-sm font-bold text-slate-900 tabular-nums">
                            {qIdx + 1}-savol
                          </span>
                          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                            <button
                              type="button"
                              onClick={() => handleQuestionChange(qIdx, { questionType: 'choice' })}
                              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                !isShortAnswer ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Test varianti (A-D)
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuestionChange(qIdx, { questionType: 'short_answer' })}
                              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                                isShortAnswer ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              Qisqa javob (Son/Matn)
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-slate-600">
                            <span>Ball:</span>
                            <input
                              type="number"
                              min={1}
                              max={100}
                              value={q.points}
                              onChange={e =>
                                handleQuestionChange(qIdx, { points: Math.max(1, Number(e.target.value) || 1) })
                              }
                              className="w-16 px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveQuestion(qIdx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>O‘chirish</span>
                        </button>
                      </div>

                      <div>
                        <textarea
                          rows={2}
                          value={q.text}
                          onChange={e => handleQuestionChange(qIdx, { text: e.target.value })}
                          placeholder={`${qIdx + 1}-savol matnini kiriting...`}
                          className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                        />
                      </div>

                      {/* Formula builder & image link */}
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input
                            type="text"
                            value={q.formula || ''}
                            onChange={e => handleQuestionChange(qIdx, { formula: e.target.value })}
                            placeholder="Formula (masalan: H_{2}SO_{4} + 2NaOH -> Na_{2}SO_{4})"
                            className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900"
                          />
                          <input
                            type="text"
                            value={q.imageUrl || ''}
                            onChange={e => handleQuestionChange(qIdx, { imageUrl: e.target.value })}
                            placeholder="Rasm havolasi (ixtiyoriy)"
                            className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900"
                          />
                        </div>

                        {/* Quick scientific formula snippet buttons + live preview */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-slate-400 mr-1">Belgilar:</span>
                          {FORMULA_SNIPPETS.map(snip => (
                            <button
                              key={snip.label}
                              type="button"
                              title={snip.title}
                              onClick={() =>
                                handleQuestionChange(qIdx, {
                                  formula: `${q.formula || ''}${q.formula ? ' ' : ''}${snip.snippet}`,
                                })
                              }
                              className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-900 border border-slate-200 rounded-md cursor-pointer"
                            >
                              {snip.label}
                            </button>
                          ))}
                        </div>

                        {q.formula?.trim() && (
                          <div className="px-3.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 flex items-center gap-2">
                            <span className="text-[11px] text-slate-400 shrink-0">Ko‘rinishi:</span>
                            <ScientificFormula formula={q.formula} />
                          </div>
                        )}
                      </div>

                      {isShortAnswer ? (
                        <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
                          <div>
                            <label className="block text-xs font-semibold text-slate-800 mb-1">
                              To‘g‘ri javob variantlari (bir nechta bo‘lsa <code className="px-1 bg-white rounded border border-slate-200">|</code> bilan ajrating) *
                            </label>
                            <input
                              type="text"
                              value={(q.acceptedAnswers || []).join(' | ')}
                              onChange={e =>
                                handleQuestionChange(qIdx, {
                                  acceptedAnswers: e.target.value
                                    .split('|')
                                    .map(part => part.trim()),
                                })
                              }
                              placeholder="Masalan: 44.8 | 44,8   yoki   suv | H2O"
                              className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900"
                            />
                            <p className="text-[11px] text-slate-500 mt-1">
                              Sonli javoblarda nuqta va vergul (44.8 va 44,8) hamda bo‘shliqlar avtomatik bir xil qabul qilinadi.
                            </p>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Sonli xatolik (±)
                              </label>
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={q.numericTolerance ?? 0}
                                onChange={e =>
                                  handleQuestionChange(qIdx, {
                                    numericTolerance: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Katak yozuvi (placeholder)
                              </label>
                              <input
                                type="text"
                                value={q.answerPlaceholder || ''}
                                onChange={e =>
                                  handleQuestionChange(qIdx, { answerPlaceholder: e.target.value })
                                }
                                placeholder="Masalan: Javobni litrda yozing..."
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-4">
                              <input
                                type="checkbox"
                                checked={Boolean(q.caseSensitive)}
                                onChange={e =>
                                  handleQuestionChange(qIdx, { caseSensitive: e.target.checked })
                                }
                                className="w-4 h-4 accent-blue-900"
                              />
                              <span>Katta/kichik harf farqlansin</span>
                            </label>
                          </div>
                        </div>
                      ) : (
                        /* 4 Answer Options */
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {q.options.map((opt, optIdx) => {
                            const letter = String.fromCharCode(65 + optIdx);
                            const isCorrect = q.correctIndex === optIdx;
                            return (
                              <div
                                key={optIdx}
                                className={`flex items-center gap-2 p-2 rounded-xl border transition-colors ${
                                  isCorrect
                                    ? 'border-emerald-500 bg-emerald-50/50'
                                    : 'border-slate-200 bg-slate-50/50'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name={`correct_${q.id}`}
                                  checked={isCorrect}
                                  onChange={() => handleQuestionChange(qIdx, { correctIndex: optIdx })}
                                  title="To‘g‘ri javob sifatida belgilash"
                                  className="w-4 h-4 accent-emerald-700 shrink-0 cursor-pointer"
                                />
                                <span className="text-xs font-bold text-slate-500 w-4 shrink-0">
                                  {letter})
                                </span>
                                <input
                                  type="text"
                                  value={opt}
                                  onChange={e => handleOptionChange(qIdx, optIdx, e.target.value)}
                                  placeholder={`${letter} varianti...`}
                                  className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-slate-900 focus:outline-none"
                                />
                                {isCorrect && (
                                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <input
                        type="text"
                        value={q.explanation || ''}
                        onChange={e => handleQuestionChange(qIdx, { explanation: e.target.value })}
                        placeholder="Qisqa tushuntirish / izoh (ixtiyoriy — yakuniy tahlilda ko‘rinadi)"
                        className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900"
                      />
                    </div>
                  );
                  })}

                  <button
                    type="button"
                    onClick={() => setQuestions(prev => [...prev, createEmptyQuestion(prev.length + 1)])}
                    className="w-full py-3 border border-dashed border-slate-300 hover:border-blue-900 hover:bg-blue-50/40 rounded-xl text-xs font-bold text-blue-900 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Yangi savol qo‘shish</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <AlertCircle className="w-4 h-4 text-slate-400 shrink-0" />
            <span>
              To‘g‘ri javoblar talabalarga yuborilmaydi; tekshiruv serverda bajariladi.
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Bekor qilish
            </button>

            {stepTab === 'settings' ? (
              <button
                type="button"
                onClick={() => setStepTab('questions')}
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Keyingi: Savollar banki →
              </button>
            ) : null}

            <button
              type="button"
              disabled={isSaving || isLoadingBank}
              onClick={handleSaveOlympiad}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl transition-colors shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saqlanmoqda...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Olimpiadani saqlash</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
