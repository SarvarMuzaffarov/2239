import React, { useState, useMemo, useEffect } from 'react';
import {
  Trophy,
  Plus,
  Search,
  Clock,
  BookOpen,
  Play,
  BarChart3,
  Edit2,
  Trash2,
  ShieldCheck,
  CheckCircle2,
  Eye,
  Lock,
  Copy,
  Check,
  Send,
  Share2,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { OlympiadManagerModal } from './OlympiadManagerModal';
import { OlympiadExamModal } from './OlympiadExamModal';
import { OlympiadLeaderboardModal } from './OlympiadLeaderboardModal';
import {
  getOlympiadPhase,
  isStudentEligibleForOlympiad,
  formatOlympiadDateTime,
  extractErrorMessage,
} from '../../lib/olympiadApi';
import {
  getShareUrl,
  copyShareLink,
  buildOlympiadTelegramPost,
  shareOlympiadToTelegram,
} from '../../lib/shareUtils';
import {
  deleteOlympiadTest,
  updateOlympiadTest,
} from '../../services/firestoreService';
import { hasPermission } from '../../lib/permissions';
import type {
  CertificateItem,
  EventItem,
  OlympiadAttempt,
  OlympiadTest,
  StudentProfile,
  UserAccount,
} from '../../types';

interface OlympiadsSectionProps {
  currentUser: UserAccount;
  studentProfile?: StudentProfile | null;
  olympiads: OlympiadTest[];
  attempts: OlympiadAttempt[];
  events: EventItem[];
  certificates: CertificateItem[];
  focusedOlympiadId?: string | null;
  onClearFocusedOlympiad?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onConfirmModal?: (options: {
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => Promise<void>;
  }) => void;
  onOpenStudentProfile?: (studentId: string) => void;
}

export const OlympiadsSection: React.FC<OlympiadsSectionProps> = ({
  currentUser,
  studentProfile = null,
  olympiads = [],
  attempts = [],
  events = [],
  certificates = [],
  focusedOlympiadId = null,
  onClearFocusedOlympiad,
  onNotify,
  onConfirmModal,
  onOpenStudentProfile,
}) => {
  const isAdminRole = currentUser.role === 'admin' || currentUser.role === 'superAdmin';
  const canCreate = isAdminRole && hasPermission(currentUser, 'olympiads', 'create');
  const canEdit = isAdminRole && hasPermission(currentUser, 'olympiads', 'edit');
  const canDelete = isAdminRole && hasPermission(currentUser, 'olympiads', 'delete');
  const isStudent = currentUser.role === 'student';

  const studentId = studentProfile?.id || currentUser.id;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'upcoming' | 'ended' | 'practice'>('all');
  const [highlightedOlympiadId, setHighlightedOlympiadId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedPostId, setCopiedPostId] = useState<string | null>(null);

  // Modals state
  const [managerOpen, setManagerOpen] = useState(false);
  const [editingOlympiad, setEditingOlympiad] = useState<OlympiadTest | null>(null);
  const [prefillStage2, setPrefillStage2] = useState<{
    parentOlympiad: OlympiadTest;
    qualifiedStudentIds: string[];
  } | null>(null);

  const [examOlympiad, setExamOlympiad] = useState<OlympiadTest | null>(null);
  const [examReviewAttempt, setExamReviewAttempt] = useState<OlympiadAttempt | null>(null);

  const [leaderboardOlympiad, setLeaderboardOlympiad] = useState<OlympiadTest | null>(null);

  // Deep-link handler: auto-focus or auto-open target Olympiad when opened via #olympiad/{id}
  useEffect(() => {
    if (!focusedOlympiadId) return;
    const target = olympiads.find(
      o => o.id === focusedOlympiadId && !o.isDeleted && (isAdminRole || o.status !== 'Qoralama')
    );
    if (!target) {
      if (olympiads.length > 0) {
        onNotify('info', 'Havoladagi olimpiada topilmadi yoki hali faollashtirilmagan.');
        onClearFocusedOlympiad?.();
      }
      return;
    }

    setSearchQuery('');
    setStatusFilter('all');
    setHighlightedOlympiadId(target.id);

    setTimeout(() => {
      const cardEl = document.getElementById(`olympiad-card-${target.id}`);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);

    if (isStudent) {
      const phase = getOlympiadPhase(target);
      const myAtts = attempts.filter(
        a => a.olympiadId === target.id && (a.studentId === studentId || a.studentId === currentUser.id)
      );
      const bestAtt = [...myAtts].sort((a, b) => b.score - a.score)[0] || null;
      const canRetake = myAtts.length < (target.maxAttempts || 1);
      const eligibility = isStudentEligibleForOlympiad(target, studentProfile);

      if (phase === 'active' && eligibility.eligible && canRetake) {
        setExamReviewAttempt(null);
        setExamOlympiad(target);
      } else if (bestAtt && (!canRetake || phase === 'ended')) {
        setExamReviewAttempt(bestAtt);
        setExamOlympiad(target);
      } else if (!eligibility.eligible) {
        onNotify('info', eligibility.reason || 'Siz ushbu olimpiada mezonlariga mos emassiz.');
      } else if (phase === 'upcoming') {
        onNotify('info', `«${target.title}» tez orada boshlanadi (${formatOlympiadDateTime(target.startTime)}).`);
      } else if (phase === 'ended') {
        onNotify('info', `«${target.title}» olimpiadasi yakunlangan.`);
      }
    }

    onClearFocusedOlympiad?.();
    const timer = setTimeout(() => setHighlightedOlympiadId(null), 4000);
    return () => clearTimeout(timer);
  }, [focusedOlympiadId, olympiads, isAdminRole, isStudent, studentId, currentUser.id]);

  // Visible tests (students & supervisors do not see 'Qoralama' drafts)
  const visibleOlympiads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return olympiads
      .filter(o => !o.isDeleted)
      .filter(o => (isAdminRole ? true : o.status !== 'Qoralama'))
      .filter(o => {
        const phase = getOlympiadPhase(o);
        if (statusFilter === 'active' && phase !== 'active') return false;
        if (statusFilter === 'upcoming' && phase !== 'upcoming') return false;
        if (statusFilter === 'ended' && phase !== 'ended') return false;
        if (statusFilter === 'practice' && o.mode !== 'practice') return false;
        if (q) {
          return (
            (o.title || '').toLowerCase().includes(q) ||
            (o.subject || '').toLowerCase().includes(q) ||
            (o.description || '').toLowerCase().includes(q)
          );
        }
        return true;
      });
  }, [olympiads, isAdminRole, searchQuery, statusFilter]);

  const handleToggleQuickStatus = async (oly: OlympiadTest) => {
    const nextStatus = oly.status === 'Faol' ? 'Yakunlangan' : 'Faol';
    try {
      await updateOlympiadTest(
        oly.id,
        { status: nextStatus },
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );
      onNotify('success', `«${oly.title}» holati «${nextStatus}» ga o‘zgartirildi.`);
    } catch (err: any) {
      onNotify('error', extractErrorMessage(err, 'Holatni o‘zgartirishda xatolik.'));
    }
  };

  const handleDeleteOlympiad = (oly: OlympiadTest) => {
    const performDelete = async () => {
      try {
        await deleteOlympiadTest(oly.id, {
          id: currentUser.id,
          fullName: currentUser.fullName,
          role: currentUser.role,
        });
        onNotify('success', `«${oly.title}» o‘chirildi.`);
      } catch (err: any) {
        onNotify('error', extractErrorMessage(err, 'O‘chirishda xatolik.'));
      }
    };

    if (onConfirmModal) {
      onConfirmModal({
        title: 'Olimpiadani o‘chirish',
        message: `«${oly.title}» online olimpiadasi va uning test sozlamalarini o‘chirishni tasdiqlaysizmi?`,
        confirmText: 'O‘chirish',
        isDestructive: true,
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  };

  const renderPhaseLabel = (oly: OlympiadTest) => {
    const phase = getOlympiadPhase(oly);
    if (phase === 'active') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Faol (Test ochiq)</span>
        </span>
      );
    }
    if (phase === 'upcoming') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-blue-800">
          <Clock className="w-3.5 h-3.5" />
          <span>Kutilmoqda</span>
        </span>
      );
    }
    if (phase === 'draft') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800">
          <Lock className="w-3.5 h-3.5" />
          <span>Qoralama</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
        <Trophy className="w-3.5 h-3.5" />
        <span>Yakunlangan</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Online Olimpiadalar va Test Tizimi
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAdminRole
              ? 'Fan olimpiadalarini tuzish, Excel’dan savollar yuklash, reyting va diplomlarni avtomatik tarqatish.'
              : isStudent
              ? 'Universitet online olimpiadalarida qatnashing, bilimingizni sinang va elektron diplomga ega bo‘ling.'
              : 'Biriktirilgan talabalaringizning olimpiada natijalari va umumiy reytingini kuzatib boring.'}
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setEditingOlympiad(null);
              setManagerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl transition-colors shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Yangi Olimpiada / Test</span>
          </button>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Olimpiada nomi yoki fani bo‘yicha qidirish..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {[
            { id: 'all', label: 'Barchasi' },
            { id: 'active', label: 'Faol' },
            { id: 'upcoming', label: 'Kutilmoqda' },
            { id: 'ended', label: 'Yakunlangan' },
            { id: 'practice', label: 'Mashq testlari' },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id as any)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Olympiads Grid */}
      {visibleOlympiads.length === 0 ? (
        <EmptyState
          title="Online olimpiadalar topilmadi"
          description={
            searchQuery || statusFilter !== 'all'
              ? 'Qidiruv yoki filtr mezonlariga mos olimpiadalar mavjud emas.'
              : isAdminRole
              ? 'Hozircha online olimpiada testlari yaratilmagan. Birinchi olimpiadani yarating.'
              : 'Hozircha faol online olimpiadalar e’lon qilinmagan.'
          }
          action={
            canCreate
              ? {
                  label: 'Yangi olimpiada yaratish',
                  onClick: () => {
                    setEditingOlympiad(null);
                    setManagerOpen(true);
                  },
                }
              : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleOlympiads.map(oly => {
            const phase = getOlympiadPhase(oly);
            const myAttempts = attempts.filter(
              a => a.olympiadId === oly.id && (a.studentId === studentId || a.studentId === currentUser.id)
            );
            const bestAttempt = [...myAttempts].sort((a, b) => b.score - a.score)[0] || null;
            const attemptsUsed = myAttempts.length;
            const canRetake = attemptsUsed < (oly.maxAttempts || 1);
            const eligibility = isStudent
              ? isStudentEligibleForOlympiad(oly, studentProfile)
              : { eligible: true };

            const olyAllAttemptsCount = attempts.filter(a => a.olympiadId === oly.id).length;

            const isHighlighted = highlightedOlympiadId === oly.id;
            const shareUrl = getShareUrl('olympiad', oly.id);
            const isCopied = copiedId === oly.id;
            const isPostCopied = copiedPostId === oly.id;

            return (
              <div
                key={oly.id}
                id={`olympiad-card-${oly.id}`}
                className={`bg-white rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-all ${
                  isHighlighted
                    ? 'border-blue-900 ring-2 ring-blue-900/20 shadow-md'
                    : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="space-y-3">
                  {/* Quiet Metadata Header */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
                      {renderPhaseLabel(oly)}
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{oly.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span>{oly.mode === 'practice' ? 'Mashq rejimi' : 'Rasmiy'}</span>
                      <span aria-hidden="true">·</span>
                      <span className={oly.stage === 2 ? 'font-bold text-indigo-800' : 'text-slate-600'}>
                        {oly.stage === 2 ? '2-bosqich (Final)' : '1-bosqich'}
                      </span>
                    </div>

                    {oly.antiCheatEnabled && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500"
                        title="Anti-cheat himoyasi yoqilgan"
                      >
                        <ShieldCheck className="w-3.5 h-3.5 text-blue-900" />
                        <span>Himoyalangan</span>
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900 leading-snug">{oly.title}</h3>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2 leading-relaxed">
                      {oly.description}
                    </p>
                  </div>

                  {/* Specs Line */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums pt-1">
                    <span>
                      Savollar: <strong className="text-slate-900">{oly.questionCount} ta</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span>
                      Vaqt: <strong className="text-slate-900">{oly.durationMinutes} daq</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span>
                      Maks: <strong className="text-slate-900">{oly.totalPoints} ball</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span>
                      O‘tish: <strong className="text-slate-900">{oly.passingScorePercent}%</strong>
                    </span>
                  </div>

                  <div className="text-[11px] text-slate-500 space-y-0.5 tabular-nums pt-2 border-t border-slate-100">
                    <div>Boshlanish: {formatOlympiadDateTime(oly.startTime)}</div>
                    <div>Tugash: {formatOlympiadDateTime(oly.endTime)}</div>
                  </div>

                  {/* Student Attempt Summary / Eligibility Notice */}
                  {isStudent && bestAttempt && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600">
                        Sizning natijangiz ({attemptsUsed}/{oly.maxAttempts} urinish):
                      </span>
                      <span className="font-bold text-blue-900 tabular-nums">
                        {bestAttempt.score} / {bestAttempt.totalPoints} ball ({bestAttempt.percentage}%)
                      </span>
                    </div>
                  )}

                  {isStudent && !eligibility.eligible && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      {eligibility.reason}
                    </div>
                  )}

                  {isAdminRole && (
                    <div className="text-xs text-slate-500 tabular-nums">
                      Topshirilgan urinishlar: <strong className="text-slate-800">{olyAllAttemptsCount} ta</strong>
                    </div>
                  )}

                  {/* Direct Link & Telegram Share Row */}
                  {oly.status !== 'Qoralama' && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
                        <Share2 className="w-3 h-3 text-slate-400" />
                        <span>Telegramda ulashish:</span>
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await copyShareLink(shareUrl);
                            if (ok) {
                              setCopiedId(oly.id);
                              onNotify('success', `«${oly.title}» havolasi nusxalandi!`);
                              setTimeout(() => setCopiedId(null), 2500);
                            } else {
                              onNotify('error', 'Havolani nusxalashda xatolik.');
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 transition-colors cursor-pointer ${
                            isCopied
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                          title="To‘g‘ridan-to‘g‘ri test havolasini nusxalash"
                        >
                          {isCopied ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                          <span>{isCopied ? 'Nusxalandi' : 'Havola'}</span>
                        </button>

                        {isAdminRole && (
                          <button
                            type="button"
                            onClick={async () => {
                              const ok = await copyShareLink(buildOlympiadTelegramPost(oly, shareUrl));
                              if (ok) {
                                setCopiedPostId(oly.id);
                                onNotify('success', 'Telegram kanal uchun tayyor post va havola nusxalandi!');
                                setTimeout(() => setCopiedPostId(null), 2500);
                              } else {
                                onNotify('error', 'Postni nusxalashda xatolik.');
                              }
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 transition-colors cursor-pointer ${
                              isPostCopied
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : 'bg-blue-50/70 hover:bg-blue-100 text-blue-900 border-blue-200'
                            }`}
                            title="Telegram kanalga qo‘yish uchun tayyor e'lon matnini nusxalash"
                          >
                            {isPostCopied ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                            <span>{isPostCopied ? 'Post olindi' : 'Post matni'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => shareOlympiadToTelegram(oly, shareUrl)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 flex items-center gap-1 transition-colors cursor-pointer"
                          title="Telegram kanal yoki guruhga yuborish"
                        >
                          <Send className="w-3 h-3 text-sky-600" />
                          <span>Telegram</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Action Controls */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setLeaderboardOlympiad(oly)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      <span>{isAdminRole ? 'Reyting va Diplomlar' : 'Reyting'}</span>
                    </button>

                    {isStudent && bestAttempt && (
                      <button
                        type="button"
                        onClick={() => {
                          setExamReviewAttempt(bestAttempt);
                          setExamOlympiad(oly);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-blue-900 border border-blue-200 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Natijam</span>
                      </button>
                    )}
                  </div>

                  {/* Primary Action (Student Take Test / Admin Edit & Manage) */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isStudent && phase === 'active' && eligibility.eligible && canRetake && (
                      <button
                        type="button"
                        onClick={() => {
                          setExamReviewAttempt(null);
                          setExamOlympiad(oly);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold rounded-xl transition-colors shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{attemptsUsed > 0 ? 'Qayta topshirish' : 'Testni boshlash'}</span>
                      </button>
                    )}

                    {isStudent && phase === 'active' && eligibility.eligible && !canRetake && (
                      <span className="px-3 py-2 text-[11px] font-semibold text-slate-500 bg-slate-100 rounded-xl whitespace-nowrap">
                        Urinishlar tugagan ({attemptsUsed}/{oly.maxAttempts || 1})
                      </span>
                    )}

                    {isStudent && phase === 'upcoming' && (
                      <span className="px-3 py-2 text-[11px] font-semibold text-blue-800 bg-blue-50 rounded-xl whitespace-nowrap">
                        Tez orada boshlanadi
                      </span>
                    )}

                    {isStudent && phase === 'ended' && !bestAttempt && (
                      <span className="px-3 py-2 text-[11px] font-semibold text-slate-500 bg-slate-100 rounded-xl whitespace-nowrap">
                        Muddat yakunlangan
                      </span>
                    )}

                    {isAdminRole && (
                      <>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleQuickStatus(oly)}
                              className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {oly.status === 'Faol' ? 'Yakunlash' : 'Faollashtirish'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingOlympiad(oly);
                                setManagerOpen(true);
                              }}
                              className="p-2 text-slate-600 hover:text-blue-900 hover:bg-blue-50 rounded-xl border border-slate-200 transition-colors cursor-pointer"
                              title="Tahrirlash va savollar"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteOlympiad(oly)}
                            className="p-2 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl border border-slate-200 transition-colors cursor-pointer"
                            title="O‘chirish"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modals */}
      <OlympiadManagerModal
        isOpen={managerOpen}
        editingOlympiad={editingOlympiad}
        allOlympiads={olympiads}
        prefillStage2={prefillStage2}
        events={events}
        currentUser={currentUser}
        onClose={() => {
          setManagerOpen(false);
          setEditingOlympiad(null);
          setPrefillStage2(null);
        }}
        onNotify={onNotify}
      />

      <OlympiadExamModal
        isOpen={Boolean(examOlympiad)}
        olympiad={examOlympiad}
        currentUser={currentUser}
        studentProfile={studentProfile}
        existingAttempts={attempts}
        initialReviewAttempt={examReviewAttempt}
        onClose={() => {
          setExamOlympiad(null);
          setExamReviewAttempt(null);
        }}
        onNotify={onNotify}
      />

      <OlympiadLeaderboardModal
        isOpen={Boolean(leaderboardOlympiad)}
        olympiad={leaderboardOlympiad}
        allOlympiads={olympiads}
        currentUser={currentUser}
        certificates={certificates}
        onClose={() => setLeaderboardOlympiad(null)}
        onNotify={onNotify}
        onOpenStudentProfile={onOpenStudentProfile}
        onCreateStage2={(source, qualifiedStudentIds) => {
          setEditingOlympiad(null);
          setPrefillStage2({ parentOlympiad: source, qualifiedStudentIds });
          setManagerOpen(true);
        }}
      />
    </div>
  );
};
