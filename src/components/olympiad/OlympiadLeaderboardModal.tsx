import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Trophy,
  Download,
  Award,
  Search,
  Loader2,
  ShieldAlert,
  CheckCircle2,
  Ban,
  RotateCcw,
  Medal,
  ArrowRight,
  FileDown,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { sanitizeTicketText } from '../../lib/eventTicketGenerator';
import {
  getOlympiadLeaderboard,
  createOfficialCertificatesBatch,
  updateOlympiadAttemptAdmin,
  updateOlympiadAttemptsCertificateBatch,
  promoteOlympiadFinalists,
} from '../../services/firestoreService';
import { extractErrorMessage } from '../../lib/olympiadApi';
import {
  exportOlympiadLeaderboardToExcel,
  formatDurationSecondsUz,
} from '../../lib/excelExport';
import { canonicalizeDirection } from '../../constants/directions';
import { hasPermission } from '../../lib/permissions';
import type {
  CertificateItem,
  OlympiadAttempt,
  OlympiadTest,
  UserAccount,
} from '../../types';

interface OlympiadLeaderboardModalProps {
  isOpen: boolean;
  olympiad: OlympiadTest | null;
  allOlympiads?: OlympiadTest[];
  currentUser: UserAccount;
  certificates: CertificateItem[];
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onOpenStudentProfile?: (studentId: string) => void;
  onCreateStage2?: (sourceOlympiad: OlympiadTest, qualifiedStudentIds: string[]) => void;
}

export const OlympiadLeaderboardModal: React.FC<OlympiadLeaderboardModalProps> = ({
  isOpen,
  olympiad,
  allOlympiads = [],
  currentUser,
  onClose,
  onNotify,
  onOpenStudentProfile,
  onCreateStage2,
}) => {
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superAdmin';
  const canEdit = isAdmin && hasPermission(currentUser, 'olympiads', 'edit');
  const canApprove = isAdmin && hasPermission(currentUser, 'olympiads', 'approve');
  const canExport = !isAdmin || hasPermission(currentUser, 'olympiads', 'export') || hasPermission(currentUser, 'excel', 'export');

  const [attempts, setAttempts] = useState<OlympiadAttempt[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [isIssuingCerts, setIsIssuingCerts] = useState(false);
  const [alsoIssueParticipantCerts, setAlsoIssueParticipantCerts] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // 2-Stage Finalist promotion state
  const [stageRule, setStageRule] = useState<'top_n' | 'passing_score'>('top_n');
  const [topNCount, setTopNCount] = useState<number>(10);
  const [targetStage2Id, setTargetStage2Id] = useState<string>('');
  const [isPromoting, setIsPromoting] = useState(false);

  const loadRanking = async (olympiadId: string) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const list = await getOlympiadLeaderboard(olympiadId);
      setAttempts(list);
    } catch (err: any) {
      setAttempts([]);
      setLoadError(extractErrorMessage(err, 'Reyting ma’lumotlarini yuklab bo‘lmadi.'));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !olympiad?.id) return;
    setSearchQuery('');
    loadRanking(olympiad.id);
  }, [isOpen, olympiad?.id]);

  const filteredAttempts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return attempts;
    return attempts.filter(
      a =>
        (a.studentName || '').toLowerCase().includes(q) ||
        (a.studentGroup || '').toLowerCase().includes(q) ||
        (a.studentFaculty || '').toLowerCase().includes(q)
    );
  }, [attempts, searchQuery]);

  const validRanked = useMemo(
    () => attempts.filter(a => a.status !== 'Bekor qilingan'),
    [attempts]
  );

  // Deduplicate ranked students (keep highest/fastest attempt per student)
  const uniqueRankedStudents = useMemo(() => {
    const seen = new Set<string>();
    const list: OlympiadAttempt[] = [];
    for (const att of validRanked) {
      if (!seen.has(att.studentId)) {
        seen.add(att.studentId);
        list.push(att);
      }
    }
    return list;
  }, [validRanked]);

  const matchedFinalists = useMemo(() => {
    if (!olympiad) return [];
    if (stageRule === 'top_n') {
      return uniqueRankedStudents.slice(0, Math.max(1, Number(topNCount) || 10));
    }
    return uniqueRankedStudents.filter(a => a.percentage >= olympiad.passingScorePercent && a.score > 0);
  }, [uniqueRankedStudents, stageRule, topNCount, olympiad]);

  const stage2Targets = useMemo(() => {
    if (!olympiad) return [];
    return allOlympiads.filter(o => !o.isDeleted && o.id !== olympiad.id && o.stage === 2);
  }, [allOlympiads, olympiad]);

  if (!isOpen || !olympiad) return null;

  const handlePromoteToExistingStage2 = async () => {
    if (!canApprove || !targetStage2Id || matchedFinalists.length === 0) return;
    setIsPromoting(true);
    try {
      const ids = matchedFinalists.map(m => m.studentId);
      await promoteOlympiadFinalists(
        { id: olympiad.id, title: olympiad.title },
        targetStage2Id,
        ids,
        {
          id: currentUser.id,
          fullName: currentUser.fullName,
          role: currentUser.role,
        }
      );
      onNotify('success', `${ids.length} nafar finalchi 2-bosqichga muvaffaqiyatli o‘tkazildi!`);
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Finalchilarni o‘tkazishda xatolik.'));
    } finally {
      setIsPromoting(false);
    }
  };

  const handleDownloadFinalistPass = (att: OlympiadAttempt, rank: number) => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a5' });
    doc.setFillColor(29, 78, 216);
    doc.rect(0, 0, 210, 30, 'F');
    doc.setFillColor(14, 165, 233);
    doc.rect(0, 30, 70, 2, 'F');
    doc.setFillColor(16, 185, 129);
    doc.rect(70, 30, 70, 2, 'F');
    doc.setFillColor(245, 158, 11);
    doc.rect(140, 30, 70, 2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('FINAL BOSQICHI RUXSATNOMASI', 105, 14, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('TKTI Yangiyer filiali | Online Fan Olimpiadasi', 105, 22, { align: 'center' });

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(doc.splitTextToSize(sanitizeTicketText(att.studentName) || 'Talaba', 174), 18, 46);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text(doc.splitTextToSize(`Olimpiada: ${sanitizeTicketText(olympiad.title)}`, 174), 18, 58);
    doc.text(`Fan: ${sanitizeTicketText(olympiad.subject)}`, 18, 67);
    doc.text(`1-bosqich natijasi: ${att.score} / ${att.totalPoints} ball (${att.percentage}%) - ${rank}-o'rin`, 18, 74);
    doc.text(
      doc.splitTextToSize(
        `Guruh / Yo'nalish: ${sanitizeTicketText(att.studentGroup) || '-'} | ${sanitizeTicketText(att.studentFaculty) || '-'}`,
        174
      ),
      18,
      81
    );
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(16, 185, 129);
    doc.text('Holati: 2-bosqich (Final) ishtirokchisi', 18, 92);

    doc.setDrawColor(203, 213, 225);
    doc.line(18, 102, 192, 102);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Rasmiylashtirilgan sana: ${sanitizeTicketText(new Date().toLocaleDateString('en-GB'))}`, 18, 111);
    const cleanFile = (sanitizeTicketText(att.studentName) || 'talaba').replace(/[^a-zA-Z0-9_]/g, '_');
    doc.save(`Final_ruxsatnomasi_${cleanFile}.pdf`);
  };

  const handleExportExcel = async () => {
    if (attempts.length === 0) {
      onNotify('info', 'Eksport qilish uchun natijalar hali mavjud emas.');
      return;
    }
    setIsExporting(true);
    try {
      await exportOlympiadLeaderboardToExcel(olympiad.title, olympiad.subject, attempts);
      onNotify('success', 'Olimpiada reytingi Excel faylga yuklandi!');
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Excel eksportida xatolik.'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleIssueCertificates = async () => {
    if (!canApprove) return;
    const eligible = validRanked.filter(a => !a.certificateId);
    if (eligible.length === 0) {
      onNotify('info', 'Barcha munosib ishtirokchilarga sertifikat/diplom allaqachon berilgan.');
      return;
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const itemsToCreate: Array<{
      attempt: OlympiadAttempt;
      rank?: number;
      payload: Parameters<typeof createOfficialCertificatesBatch>[0][0];
    }> = [];

    validRanked.forEach((att, idx) => {
      if (att.certificateId || att.score <= 0) return;
      const rank = idx + 1;
      if (rank <= 3) {
        const roman = rank === 1 ? 'I' : rank === 2 ? 'II' : 'III';
        itemsToCreate.push({
          attempt: att,
          rank,
          payload: {
            studentId: att.studentId,
            studentName: att.studentName,
            eventTitle: olympiad.title,
            title: 'DIPLOM',
            documentType: 'diplom',
            subtitle: `${rank}-o‘rin (${roman} darajali diplom)`,
            awardLevel: `${rank}-o‘rin g‘olibi`,
            presentedToText: 'Ushbu diplom',
            competitionName: olympiad.title,
            nomination: `«${olympiad.subject}» fan olimpiadasi (${roman} darajali)`,
            description: `${olympiad.title} online fan olimpiadasida ${att.score}/${att.totalPoints} ball (${att.percentage}%) to‘plab, faxrli ${rank}-o‘rinni egallagani uchun taqdim etiladi.`,
            confirmationText:
              'Toshkent kimyo-texnologiya instituti Yangiyer filiali Ilmiy kengashi va Olimpiada komissiyasi qaroriga asosan.',
            issueDate: todayStr,
            studentDirection: att.studentFaculty ? canonicalizeDirection(att.studentFaculty) : '',
            designId: 'academic_gold',
          },
        });
      } else if (alsoIssueParticipantCerts && att.percentage >= olympiad.passingScorePercent) {
        itemsToCreate.push({
          attempt: att,
          payload: {
            studentId: att.studentId,
            studentName: att.studentName,
            eventTitle: olympiad.title,
            title: 'SERTIFIKAT',
            documentType: 'sertifikat',
            subtitle: 'Muvaffaqiyatli ishtirokchi',
            awardLevel: 'Ishtirokchi sertifikati',
            presentedToText: 'Ushbu sertifikat',
            competitionName: olympiad.title,
            nomination: `«${olympiad.subject}» fan olimpiadasi ishtirokchisi`,
            description: `${olympiad.title} online fan olimpiadasida muvaffaqiyatli ishtirok etib, ${att.score}/${att.totalPoints} ball (${att.percentage}%) natija ko‘rsatgani uchun taqdim etiladi.`,
            confirmationText:
              'Toshkent kimyo-texnologiya instituti Yangiyer filiali Olimpiada komissiyasi tomonidan tasdiqlandi.',
            issueDate: todayStr,
            studentDirection: att.studentFaculty ? canonicalizeDirection(att.studentFaculty) : '',
            designId: 'emerald_prestige',
          },
        });
      }
    });

    if (itemsToCreate.length === 0) {
      onNotify(
        'info',
        `Top 3 g‘oliblar allaqachon taqdirlangan yoki ${olympiad.passingScorePercent}% o‘tish balidan yuqori (0 balldan ko‘p) ishtirokchi yo‘q.`
      );
      return;
    }

    setIsIssuingCerts(true);
    try {
      const created = await createOfficialCertificatesBatch(
        itemsToCreate.map(x => x.payload),
        currentUser.id,
        currentUser.fullName
      );

      await updateOlympiadAttemptsCertificateBatch(
        created.map((cert, i) => ({
          attemptId: itemsToCreate[i].attempt.id,
          certificateId: cert.id,
          certificateNumber: cert.certificateNumber,
          ...(itemsToCreate[i].rank ? { awardedRank: itemsToCreate[i].rank } : {}),
        })),
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );

      onNotify('success', `${created.length} ta rasmiy QR-kodli diplom/sertifikat muvaffaqiyatli berildi!`);
      await loadRanking(olympiad.id);
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Sertifikatlarni chiqarishda xatolik.'));
    } finally {
      setIsIssuingCerts(false);
    }
  };

  const handleToggleAttemptStatus = async (attempt: OlympiadAttempt) => {
    if (!canApprove) return;
    const nextStatus = attempt.status === 'Bekor qilingan' ? 'Yakunlangan' : 'Bekor qilingan';
    setUpdatingId(attempt.id);
    try {
      await updateOlympiadAttemptAdmin(
        attempt.id,
        { status: nextStatus },
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );
      setAttempts(prev =>
        prev.map(a => (a.id === attempt.id ? { ...a, status: nextStatus } : a))
      );
      onNotify(
        'info',
        nextStatus === 'Bekor qilingan'
          ? `${attempt.studentName} natijasi bekor qilindi.`
          : `${attempt.studentName} natijasi qayta tiklandi.`
      );
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Holatni o‘zgartirishda xatolik.'));
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-5xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="min-w-0">
            <h3 className="text-lg font-bold text-slate-900 truncate">
              Olimpiada reytingi va natijalar: {olympiad.title}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {olympiad.subject} · Jami ishtirokchilar: {attempts.length} nafar · Maksimal ball: {olympiad.totalPoints}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Top 3 Podium Cards */}
          {!isLoading && validRanked.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {validRanked.slice(0, 3).map((att, idx) => {
                const rank = idx + 1;
                return (
                  <div
                    key={att.id}
                    className={`p-4 rounded-xl border flex flex-col justify-between gap-2 ${
                      rank === 1
                        ? 'bg-amber-50/70 border-amber-300'
                        : rank === 2
                        ? 'bg-slate-50 border-slate-300'
                        : 'bg-orange-50/50 border-orange-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                        <Medal
                          className={`w-4 h-4 ${
                            rank === 1
                              ? 'text-amber-600'
                              : rank === 2
                              ? 'text-slate-500'
                              : 'text-orange-600'
                          }`}
                        />
                        <span>{rank}-o‘rin</span>
                      </span>
                      <span className="text-sm font-extrabold text-blue-900 tabular-nums">
                        {att.score} / {att.totalPoints} ({att.percentage}%)
                      </span>
                    </div>
                    <div>
                      <div className="text-sm font-bold text-slate-900 truncate">{att.studentName}</div>
                      <div className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                        {att.studentGroup || '—'} · {formatDurationSecondsUz(att.timeSpentSeconds)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 2-Stage Finalist Selection Panel (Admin, Stage 1 Olympiads) */}
          {(canApprove || (canEdit && Boolean(onCreateStage2))) && !isLoading && validRanked.length > 0 && (olympiad.stage || 1) === 1 && (
            <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-blue-950">2-bosqich (Final) ga o‘tkazish</h4>
                  <p className="text-[11px] text-slate-600">
                    Saralangan <strong className="text-blue-900 tabular-nums">{matchedFinalists.length} nafar</strong> talabani final bosqichiga o‘tkazing.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={stageRule}
                    onChange={e => setStageRule(e.target.value as any)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none"
                  >
                    <option value="top_n">Top-N ishtirokchi</option>
                    <option value="passing_score">O‘tish bali (&gt;= {olympiad.passingScorePercent}%)</option>
                  </select>

                  {stageRule === 'top_n' && (
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={topNCount}
                      onChange={e => setTopNCount(Math.max(1, Number(e.target.value) || 5))}
                      className="w-16 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg tabular-nums"
                      title="Saralanadigan talabalar soni"
                    />
                  )}

                  {canApprove && stage2Targets.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={targetStage2Id}
                        onChange={e => setTargetStage2Id(e.target.value)}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg max-w-[200px]"
                      >
                        <option value="">2-bosqichni tanlang...</option>
                        {stage2Targets.map(t => (
                          <option key={t.id} value={t.id}>{t.title}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!targetStage2Id || isPromoting || matchedFinalists.length === 0}
                        onClick={handlePromoteToExistingStage2}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isPromoting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                        <span>O‘tkazish</span>
                      </button>
                    </div>
                  )}

                  {canEdit && onCreateStage2 && (
                    <button
                      type="button"
                      disabled={matchedFinalists.length === 0}
                      onClick={() => {
                        onClose();
                        onCreateStage2(olympiad, matchedFinalists.map(m => m.studentId));
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Yangi 2-bosqich yaratish</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Toolbar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Talaba ismi, guruhi yoki yo‘nalishi bo‘yicha qidirish..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canApprove && (
                <>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alsoIssueParticipantCerts}
                      onChange={e => setAlsoIssueParticipantCerts(e.target.checked)}
                      className="w-3.5 h-3.5 accent-blue-900"
                    />
                    <span>O‘tganlarga ham sertifikat</span>
                  </label>

                  <button
                    type="button"
                    disabled={isIssuingCerts || validRanked.length === 0}
                    onClick={handleIssueCertificates}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isIssuingCerts ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Award className="w-3.5 h-3.5" />
                    )}
                    <span>Diplom va Sertifikatlar berish</span>
                  </button>
                </>
              )}

              {canExport && (
                <button
                  type="button"
                  disabled={isExporting || attempts.length === 0}
                  onClick={handleExportExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>Excel eksport</span>
                </button>
              )}
            </div>
          </div>

          {/* Table */}
          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin text-blue-900 mb-2" />
              <span className="text-xs font-medium">Reyting jadvali yuklanmoqda...</span>
            </div>
          ) : loadError ? (
            <div className="py-10 text-center border border-rose-200 bg-rose-50/50 rounded-xl space-y-2 px-4">
              <p className="text-sm font-semibold text-rose-900">{loadError}</p>
              <button
                type="button"
                onClick={() => loadRanking(olympiad.id)}
                className="px-4 py-1.5 bg-white border border-rose-200 text-rose-800 text-xs font-semibold rounded-lg hover:bg-rose-100 cursor-pointer"
              >
                Qayta yuklash
              </button>
            </div>
          ) : filteredAttempts.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-slate-200 rounded-xl">
              <Trophy className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">Hozircha test natijalari mavjud emas</p>
              <p className="text-xs text-slate-500 mt-1">
                Talabalar test topshirgandan so‘ng reyting avtomatik shakllanadi.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-2.5 px-3">O‘rin</th>
                    <th className="py-2.5 px-3">Talaba</th>
                    <th className="py-2.5 px-3">Guruh / Yo‘nalish</th>
                    <th className="py-2.5 px-3 text-right">Ball</th>
                    <th className="py-2.5 px-3 text-right">Natija</th>
                    <th className="py-2.5 px-3 text-right">Sarflangan vaqt</th>
                    <th className="py-2.5 px-3">Nazorat</th>
                    <th className="py-2.5 px-3">Hujjat</th>
                    {canApprove && <th className="py-2.5 px-3 text-right">Amal</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredAttempts.map((att, idx) => {
                    const isCancelled = att.status === 'Bekor qilingan';
                    const rankNum = validRanked.findIndex(v => v.id === att.id) + 1;
                    return (
                      <tr
                        key={att.id}
                        className={`${isCancelled ? 'bg-rose-50/40 text-slate-400' : 'hover:bg-slate-50/70'}`}
                      >
                        <td className="py-2.5 px-3 font-bold tabular-nums text-slate-900">
                          {isCancelled ? '—' : rankNum > 0 ? rankNum : idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          {onOpenStudentProfile ? (
                            <button
                              type="button"
                              onClick={() => onOpenStudentProfile(att.studentId)}
                              className="font-semibold text-blue-900 hover:underline text-left cursor-pointer"
                            >
                              {att.studentName}
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-900">{att.studentName}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          <div>{att.studentGroup || '—'}</div>
                          <div className="text-[11px] text-slate-400 truncate max-w-[180px]">
                            {att.studentFaculty ? canonicalizeDirection(att.studentFaculty) : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums text-slate-900">
                          {att.score} / {att.totalPoints}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                          <span
                            className={
                              att.percentage >= olympiad.passingScorePercent
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                            }
                          >
                            {att.percentage}%
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                          {formatDurationSecondsUz(att.timeSpentSeconds)}
                        </td>
                        <td className="py-2.5 px-3">
                          {isCancelled ? (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                              <Ban className="w-3.5 h-3.5" />
                              <span>Bekor qilingan</span>
                            </span>
                          ) : att.flaggedForCheating ? (
                            <span
                              className="inline-flex items-center gap-1 text-amber-800 font-semibold"
                              title={(att.cheatingReasons || []).join(' | ')}
                            >
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span className="tabular-nums">Chiqish: {att.tabSwitchCount}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Toza</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                          <div className="flex items-center gap-2">
                            <span>{att.certificateNumber || '—'}</span>
                            {(isAdmin || att.studentId === currentUser.id) && !isCancelled && att.percentage >= olympiad.passingScorePercent && (
                              <button
                                type="button"
                                onClick={() => handleDownloadFinalistPass(att, rankNum > 0 ? rankNum : idx + 1)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-semibold bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-md cursor-pointer"
                                title="Final ruxsatnomasi (PDF)"
                              >
                                <FileDown className="w-3 h-3" />
                                <span>Ruxsatnoma</span>
                              </button>
                            )}
                          </div>
                        </td>
                        {canApprove && (
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              disabled={updatingId === att.id}
                              onClick={() => handleToggleAttemptStatus(att)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                                isCancelled
                                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                  : 'bg-white border-rose-200 text-rose-700 hover:bg-rose-50'
                              }`}
                            >
                              {isCancelled ? (
                                <>
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Tiklash</span>
                                </>
                              ) : (
                                <>
                                  <Ban className="w-3 h-3" />
                                  <span>Bekor qilish</span>
                                </>
                              )}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
          <span>Bir xil ball to‘plagan ishtirokchilar sarflangan vaqt bo‘yicha saralanadi.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold rounded-xl cursor-pointer"
          >
            Yopish
          </button>
        </div>
      </div>
    </div>
  );
};
