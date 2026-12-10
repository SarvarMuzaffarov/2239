import React, { useState } from 'react';
import {
  X,
  Trophy,
  Clock,
  Calendar,
  ShieldCheck,
  CheckCircle2,
  Share2,
  Copy,
  Check,
  Send,
  Play,
  FileText,
  GraduationCap,
  Lock,
  UserPlus,
  LogIn,
} from 'lucide-react';
import type { OlympiadTest, StudentProfile, UserAccount } from '../types';
import {
  getShareUrl,
  copyShareLink,
  buildOlympiadTelegramPost,
  shareOlympiadToTelegram,
} from '../lib/shareUtils';
import {
  getOlympiadPhase,
  formatOlympiadDateTime,
  isStudentEligibleForOlympiad,
} from '../lib/olympiadApi';
import { AutoLinkedText } from './AutoLinkedText';

interface Props {
  isOpen: boolean;
  olympiad: OlympiadTest | null;
  currentUser: UserAccount | null;
  studentProfile: StudentProfile | null;
  onClose: () => void;
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onOpenInDashboard: (olympiad: OlympiadTest) => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PublicOlympiadModal: React.FC<Props> = ({
  isOpen,
  olympiad,
  currentUser,
  studentProfile,
  onClose,
  onOpenLogin,
  onOpenRegister,
  onOpenInDashboard,
  onNotify,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPost, setCopiedPost] = useState(false);

  if (!isOpen || !olympiad) return null;

  const shareUrl = getShareUrl('olympiad', olympiad.id);
  const phase = getOlympiadPhase(olympiad);
  const isStudent = currentUser?.role === 'student';
  const eligibility = isStudent
    ? isStudentEligibleForOlympiad(olympiad, studentProfile)
    : { eligible: true };

  const handleCopyLink = async () => {
    const ok = await copyShareLink(shareUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify('success', 'Olimpiada havolasi nusxalandi!');
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify('error', 'Havolani nusxalashda xatolik yuz berdi.');
    }
  };

  const handleCopyTelegramPost = async () => {
    const postText = buildOlympiadTelegramPost(olympiad, shareUrl);
    const ok = await copyShareLink(postText);
    if (ok) {
      setCopiedPost(true);
      onNotify('success', 'Telegram kanali uchun tayyor post va havola nusxalandi!');
      setTimeout(() => setCopiedPost(false), 2500);
    } else {
      onNotify('error', 'Matnni nusxalashda xatolik yuz berdi.');
    }
  };

  const renderPhaseBadge = () => {
    if (phase === 'active') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Faol (Test ochiq)</span>
        </span>
      );
    }
    if (phase === 'upcoming') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 text-blue-900 border border-blue-200">
          <Clock className="w-3.5 h-3.5" />
          <span>Kutilmoqda</span>
        </span>
      );
    }
    if (phase === 'draft') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
          <Lock className="w-3.5 h-3.5" />
          <span>Qoralama</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
        <Trophy className="w-3.5 h-3.5" />
        <span>Yakunlangan</span>
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-200">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-xl bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden my-8">
        {/* Header */}
        <div className="p-6 border-b border-slate-100 flex items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-black bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                <Trophy className="w-3.5 h-3.5 text-amber-600" />
                <span>{olympiad.mode === 'practice' ? 'MASHQ TESTI' : 'ONLINE OLIMPIADA'}</span>
              </span>
              {renderPhaseBadge()}
              {olympiad.antiCheatEnabled && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-900" />
                  <span>Himoyalangan</span>
                </span>
              )}
            </div>

            <h3 className="text-xl font-bold text-slate-900 leading-snug">{olympiad.title}</h3>
            <p className="text-xs font-semibold text-blue-900">{olympiad.subject}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto">
          {/* Key Specs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-100 text-xs tabular-nums">
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">Savollar soni</span>
              <span className="font-bold text-slate-900">{olympiad.questionCount} ta</span>
            </div>
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">Ajratilgan vaqt</span>
              <span className="font-bold text-slate-900">{olympiad.durationMinutes} daqiqa</span>
            </div>
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">Maksimal ball</span>
              <span className="font-bold text-slate-900">{olympiad.totalPoints} ball</span>
            </div>
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">O‘tish ko‘rsatkichi</span>
              <span className="font-bold text-slate-900">{olympiad.passingScorePercent}%</span>
            </div>
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">Urinishlar limiti</span>
              <span className="font-bold text-slate-900">{olympiad.maxAttempts || 1} marta</span>
            </div>
            <div className="space-y-0.5">
              <span className="text-slate-400 block font-semibold">Rejim</span>
              <span className="font-bold text-slate-900">
                {olympiad.mode === 'practice' ? 'Mashq' : 'Rasmiy'}
              </span>
            </div>

            <div className="col-span-2 sm:col-span-3 pt-2 mt-1 border-t border-slate-200/70 grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="flex items-center gap-1.5 text-slate-700">
                <Calendar className="w-3.5 h-3.5 text-blue-900 shrink-0" />
                <span>
                  Boshlanish: <strong>{formatOlympiadDateTime(olympiad.startTime)}</strong>
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                <Clock className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>
                  Tugash: <strong>{formatOlympiadDateTime(olympiad.endTime)}</strong>
                </span>
              </div>
            </div>
          </div>

          {/* Description */}
          {olympiad.description && (
            <div className="space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Olimpiada haqida batafsil
              </h4>
              <div className="bg-slate-50/50 p-3.5 rounded-2xl border border-slate-100">
                <AutoLinkedText
                  text={olympiad.description}
                  className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line block"
                />
              </div>
            </div>
          )}

          {/* Eligibility Info */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 text-xs space-y-1.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-800">
              <GraduationCap className="w-4 h-4 text-blue-900" />
              <span>Ishtirok etish talablari</span>
            </div>
            <div className="text-slate-600 space-y-1">
              <div>
                Kurslar:{' '}
                <strong className="text-slate-800">
                  {olympiad.eligibleCourses && olympiad.eligibleCourses.length > 0
                    ? olympiad.eligibleCourses.map(c => `${c}-kurs`).join(', ')
                    : 'Barcha kurslar'}
                </strong>
              </div>
              <div>
                Yo‘nalishlar:{' '}
                <strong className="text-slate-800">
                  {olympiad.eligibleDirections && olympiad.eligibleDirections.length > 0
                    ? olympiad.eligibleDirections.join(', ')
                    : 'Barcha ta’lim yo‘nalishlari'}
                </strong>
              </div>
            </div>
            {isStudent && !eligibility.eligible && (
              <div className="mt-2 p-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium">
                {eligibility.reason}
              </div>
            )}
          </div>

          {/* Direct Link & Telegram Channel Share */}
          <div className="p-4 rounded-2xl bg-gradient-to-r from-sky-50/80 to-blue-50/70 border border-sky-200/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-950">
                <Share2 className="w-3.5 h-3.5 text-sky-700" />
                <span>Telegram kanallar va guruhlarda ulashish</span>
              </div>
              <span className="text-[11px] text-slate-500 font-medium">To‘g‘ridan-to‘g‘ri havola</span>
            </div>

            <div
              className="px-3 py-2 bg-white rounded-xl border border-slate-200 text-[11px] font-mono text-slate-700 truncate select-all"
              title={shareUrl}
            >
              {shareUrl}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyLink}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                  copiedLink
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5 text-slate-600" />}
                <span>{copiedLink ? 'Havola nusxalandi!' : 'Havolani nusxalash'}</span>
              </button>

              <button
                type="button"
                onClick={handleCopyTelegramPost}
                className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all cursor-pointer ${
                  copiedPost
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                    : 'bg-white hover:bg-slate-50 text-blue-900 border-blue-200'
                }`}
                title="Telegram kanalga joylash uchun tayyor e'lon matnini nusxalash"
              >
                {copiedPost ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <FileText className="w-3.5 h-3.5 text-blue-900" />}
                <span>{copiedPost ? 'Post nusxalandi!' : 'Telegram postini nusxalash'}</span>
              </button>

              <button
                type="button"
                onClick={() => shareOlympiadToTelegram(olympiad, shareUrl)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-600 text-white flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-[0.98]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Telegramda ulashish</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-4 py-2.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            Yopish
          </button>

          {currentUser ? (
            <button
              type="button"
              onClick={() => onOpenInDashboard(olympiad)}
              className="w-full sm:w-auto px-5 py-2.5 text-xs font-bold rounded-xl bg-blue-900 hover:bg-blue-800 text-white transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              <span>
                {isStudent && phase === 'active' && eligibility.eligible
                  ? 'Testni boshlash'
                  : 'Olimpiadani kabinetda ochish'}
              </span>
            </button>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={onOpenRegister}
                className="px-4 py-2.5 text-xs font-semibold rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Ro‘yxatdan o‘tish</span>
              </button>
              <button
                type="button"
                onClick={onOpenLogin}
                className="px-5 py-2.5 text-xs font-bold rounded-xl bg-blue-900 hover:bg-blue-800 text-white transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Kirish va testni boshlash</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
