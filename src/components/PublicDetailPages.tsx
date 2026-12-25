import React, { useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  MapPin,
  Users,
  CheckCircle2,
  FileText,
  FileDown,
  UserCheck,
  Copy,
  Check,
  Download,
  Ticket,
  User,
  Award,
  Building2,
  GraduationCap,
  Send,
  X,
  Maximize2,
} from 'lucide-react';
import type { Announcement, EventItem, ScholarshipProgram, StudentProfile, UserAccount } from '../types';
import { registerStudentForEvent, unregisterStudentFromEvent } from '../services/firestoreService';
import { buildEntitySlug, copyShareLink, getShareUrl } from '../lib/shareUtils';
import { AutoLinkedText } from './AutoLinkedText';
import { downloadEventTicketPdf } from '../lib/eventTicketGenerator';
import { isSafeImageUrl } from '../lib/storage';

const BRANCH_FACADE_IMG = '/assets/aistudio/image_22fe2b54.png';

function isSafeExternalLink(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/api/') || trimmed.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

interface EventPageProps {
  event: EventItem;
  relatedEvents: EventItem[];
  currentUser: UserAccount | null;
  studentProfile: StudentProfile | null;
  onBack: () => void;
  onOpenEvent: (event: EventItem) => void;
  onOpenLogin: () => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PublicEventPage: React.FC<EventPageProps> = ({
  event,
  relatedEvents,
  currentUser,
  studentProfile,
  onBack,
  onOpenEvent,
  onOpenLogin,
  onNotify,
}) => {
  const [isRegistering, setIsRegistering] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isDownloadingTicket, setIsDownloadingTicket] = useState(false);
  const [failedBannerUrl, setFailedBannerUrl] = useState<string | null>(null);
  const [isBannerZoomed, setIsBannerZoomed] = useState(false);

  const validBannerUrl =
    event.bannerUrl && isSafeImageUrl(event.bannerUrl) && failedBannerUrl !== event.bannerUrl
      ? event.bannerUrl
      : '';

  const isOlimpiada =
    event.eventType === 'Olimpiada' || (event.title || '').toLowerCase().includes('olimpiada');
  const shareUrl = getShareUrl('event', event.id, event.title);

  const isStudent = currentUser?.role === 'student';
  const isRegistered = Boolean(
    studentProfile?.id && event.participantIds?.includes(studentProfile.id)
  );

  const quota = event.participantsLimit || 0;
  const participantCount = event.participantIds?.length || 0;
  const isQuotaFull = quota > 0 && participantCount >= quota;
  const remainingSeats = quota > 0 ? Math.max(0, quota - participantCount) : null;

  const isOngoing = event.status === 'Davom etmoqda';
  const isUpcoming = event.status === 'Rejalashtirilgan';
  const statusColor = isOngoing
    ? 'text-emerald-700'
    : isUpcoming
    ? 'text-blue-900'
    : 'text-slate-500';

  const safeDocUrl = event.documentUrl && isSafeExternalLink(event.documentUrl) ? event.documentUrl : '';

  const otherEvents = relatedEvents
    .filter(item => item.id !== event.id && !item.isDeleted)
    .slice(0, 5);

  const handleCopyLink = async () => {
    const success = await copyShareLink(shareUrl);
    if (success) {
      setCopiedLink(true);
      onNotify('success', 'Tadbir sahifasi havolasi nusxalandi!');
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify('error', 'Havolani nusxalashda xatolik yuz berdi.');
    }
  };

  const handleDownloadTicket = async () => {
    if (!studentProfile) return;
    setIsDownloadingTicket(true);
    try {
      await downloadEventTicketPdf({ event, student: studentProfile });
      onNotify('success', 'Ishtirokchi chiptasi (PDF) muvaffaqiyatli yuklab olindi!');
    } catch {
      onNotify('error', 'Chiptani yuklab olishda xatolik yuz berdi.');
    } finally {
      setIsDownloadingTicket(false);
    }
  };

  const handleToggleRegistration = async () => {
    if (!currentUser) {
      onOpenLogin();
      return;
    }
    if (!isStudent || !studentProfile) {
      onNotify('error', 'Faqat talabalar tadbirlarga ro‘yxatdan o‘tishi mumkin.');
      return;
    }
    if (!isRegistered && isQuotaFull) {
      onNotify('error', 'Ushbu tadbir uchun ajratilgan ishtirokchilar kvotasi to‘lgan.');
      return;
    }
    setIsRegistering(true);
    try {
      if (isRegistered) {
        await unregisterStudentFromEvent(event.id, studentProfile.id);
        onNotify('info', 'Tadbirga ro‘yxatdan o‘tish bekor qilindi.');
      } else {
        await registerStudentForEvent(event.id, studentProfile.id, studentProfile);
        onNotify(
          'success',
          isOlimpiada
            ? 'Olimpiadaga muvaffaqiyatli ro‘yxatdan o‘tdingiz! Ishtirokchi chiptangizni yuklab olishingiz mumkin.'
            : 'Tadbirga muvaffaqiyatli ro‘yxatdan o‘tdingiz!'
        );
      }
    } catch (err: any) {
      onNotify('error', err?.message || 'Xatolik yuz berdi.');
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Top navigation & breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifaga qaytish</span>
        </button>

        <nav aria-label="Yo‘l ko‘rsatkich" className="text-xs text-slate-500 flex items-center gap-1.5">
          <a
            href="/"
            onClick={e => {
              e.preventDefault();
              onBack();
            }}
            className="text-blue-900 hover:underline font-semibold"
          >
            Bosh sahifa
          </a>
          <span aria-hidden="true">/</span>
          <span>Tadbirlar</span>
        </nav>
      </div>

      {/* Main 2-column content layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <article className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 overflow-hidden min-w-0">
          {validBannerUrl && (
            <button
              type="button"
              onClick={() => setIsBannerZoomed(true)}
              className="group relative w-full bg-slate-50 border-b border-slate-200 flex items-center justify-center p-2 sm:p-3 cursor-zoom-in"
              title="Rasmni katta ko‘rinishda ochish"
            >
              <img
                src={validBannerUrl}
                alt={event.title}
                referrerPolicy="no-referrer"
                onError={() => setFailedBannerUrl(event.bannerUrl || null)}
                className="w-full h-auto max-h-[680px] object-contain mx-auto rounded-xl block"
              />
              <span className="absolute bottom-4 right-4 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 border border-slate-200 text-slate-700 text-[11px] font-semibold shadow-sm opacity-90 group-hover:opacity-100 transition-opacity">
                <Maximize2 className="w-3.5 h-3.5 text-blue-900" />
                <span>Kattalashtirish</span>
              </span>
            </button>
          )}

          <div className="p-6 sm:p-8 space-y-6">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                <span className="text-slate-600">
                  {isOlimpiada ? 'Fan olimpiadasi' : event.eventType || 'Tadbir'}
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className={`font-bold ${statusColor}`}>{event.status}</span>
                {isRegistered && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Siz ro‘yxatdan o‘tgansiz</span>
                    </span>
                  </>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 leading-tight tracking-tight">
                {event.title}
              </h1>
            </div>

            {/* Registered Student Ticket Banner */}
            {isRegistered && studentProfile && (
              <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                    <Ticket className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Ishtirokchi chiptangiz tayyor</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Tadbirga kirish uchun shaxsiy QR-kodli ishtirokchi chiptangizni yuklab oling.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadTicket}
                  disabled={isDownloadingTicket}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs rounded-xl transition-colors shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{isDownloadingTicket ? 'Yuklanmoqda...' : 'Chiptani yuklab olish (PDF)'}</span>
                </button>
              </div>
            )}

            {/* Event Description */}
            <div className="space-y-3 border-t border-slate-100 pt-5">
              <h2 className="text-sm font-bold text-slate-900">Batafsil ma’lumot</h2>
              <div className="max-w-prose">
                <AutoLinkedText
                  text={event.description}
                  className="text-sm sm:text-base text-slate-700 leading-relaxed whitespace-pre-line block"
                />
              </div>
            </div>

            {/* Official Regulations Document */}
            {safeDocUrl && (
              <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-white border border-blue-100 text-blue-900 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">
                      Tadbir nizomi va talablari
                    </p>
                    <p className="text-xs text-slate-500">Rasmiy tasdiqlangan hujjat</p>
                  </div>
                </div>

                <a
                  href={safeDocUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white font-semibold rounded-xl text-xs shrink-0 transition-colors"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Nizomni ko‘rish</span>
                </a>
              </div>
            )}

            {/* Compact Copy Link Action */}
            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={handleCopyLink}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  copiedLink
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-600" />
                )}
                <span>{copiedLink ? 'Nusxalandi' : 'Havolani nusxalash'}</span>
              </button>
            </div>
          </div>
        </article>

        {/* Right sticky sidebar: Key facts, registration, and related events */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-5 min-w-0">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <h2 className="text-sm font-bold text-slate-900">Tadbir ma’lumotlari</h2>

            <dl className="space-y-3.5 text-xs">
              <div className="flex items-start gap-3">
                <Calendar className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">Sana</dt>
                  <dd className="text-slate-900 font-bold font-mono tabular-nums mt-0.5">
                    {event.date || 'Belgilanmagan'}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Clock className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">Boshlanish vaqti</dt>
                  <dd className="text-slate-900 font-bold mt-0.5">
                    {event.time || 'Belgilanmagan'}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">O‘tkazilish manzili</dt>
                  <dd className="text-slate-900 font-bold mt-0.5">
                    {event.location || 'TKTI Yangiyer filiali binosi'}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <Users className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">Ro‘yxatdan o‘tganlar</dt>
                  <dd className="text-slate-900 font-bold tabular-nums mt-0.5">
                    {participantCount} {quota > 0 ? `/ ${quota}` : ''} nafar
                    {quota > 0 && (
                      <span
                        className={`block text-[11px] font-medium mt-0.5 ${
                          isQuotaFull ? 'text-rose-600 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {isQuotaFull ? 'Kvota to‘lgan' : `${remainingSeats} ta bo‘sh o‘rin`}
                      </span>
                    )}
                  </dd>
                </div>
              </div>
            </dl>

            {event.deadline && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200/80 text-xs">
                <p className="text-rose-600 font-medium">Oxirgi muddat</p>
                <p className="text-rose-900 font-bold mt-0.5 font-mono tabular-nums">
                  {event.deadline}
                </p>
              </div>
            )}

            <div className="pt-2 border-t border-slate-100">
              {currentUser ? (
                isStudent ? (
                  <button
                    type="button"
                    disabled={isRegistering || (!isRegistered && isQuotaFull)}
                    onClick={handleToggleRegistration}
                    className={`w-full py-3 px-4 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${
                      isRegistered
                        ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
                        : isQuotaFull
                        ? 'bg-slate-200 text-slate-500'
                        : 'bg-blue-900 hover:bg-blue-800 text-white'
                    }`}
                  >
                    {isRegistering ? (
                      <span>Yuklanmoqda...</span>
                    ) : isRegistered ? (
                      <span>Ro‘yxatdan o‘tishni bekor qilish</span>
                    ) : isQuotaFull ? (
                      <span>Kvota to‘lgan</span>
                    ) : (
                      <>
                        <UserCheck className="w-4 h-4" />
                        <span>
                          {isOlimpiada ? 'Olimpiadaga ro‘yxatdan o‘tish' : 'Tadbirga ro‘yxatdan o‘tish'}
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <p className="text-xs text-slate-500 text-center">
                    Tadbirlarga faqat talabalar hisobidan ro‘yxatdan o‘tiladi.
                  </p>
                )
              ) : (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="w-full py-3 px-4 text-xs font-bold rounded-xl bg-blue-900 hover:bg-blue-800 text-white transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  <span>Ro‘yxatdan o‘tish uchun kiring</span>
                </button>
              )}
            </div>
          </div>

          {otherEvents.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900">Boshqa tadbirlar</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {otherEvents.map(item => {
                  const href = `/tadbir/${buildEntitySlug(item.title, item.id)}`;
                  return (
                    <a
                      key={item.id}
                      href={href}
                      onClick={e => {
                        e.preventDefault();
                        onOpenEvent(item);
                      }}
                      className="block px-5 py-3.5 hover:bg-slate-50 transition-colors"
                    >
                      <p className="text-xs font-bold text-slate-900 hover:text-blue-900 leading-snug line-clamp-2">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                        {item.date}
                        {item.location ? ` · ${item.location}` : ''}
                      </p>
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>

      {isBannerZoomed && validBannerUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsBannerZoomed(false)}
          role="dialog"
          aria-modal="true"
          aria-label={event.title}
        >
          <button
            type="button"
            onClick={() => setIsBannerZoomed(false)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white hover:bg-slate-100 text-slate-800 flex items-center justify-center shadow-lg cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={validBannerUrl}
            alt={event.title}
            referrerPolicy="no-referrer"
            onClick={e => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-2xl bg-white shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};

interface AnnouncementPageProps {
  announcement: Announcement;
  relatedAnnouncements: Announcement[];
  onBack: () => void;
  onOpenAnnouncement: (announcement: Announcement) => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PublicAnnouncementPage: React.FC<AnnouncementPageProps> = ({
  announcement,
  relatedAnnouncements,
  onBack,
  onOpenAnnouncement,
  onNotify,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const [isImageZoomed, setIsImageZoomed] = useState(false);

  const validImageUrl =
    announcement.imageUrl &&
    isSafeImageUrl(announcement.imageUrl) &&
    failedImageUrl !== announcement.imageUrl
      ? announcement.imageUrl
      : '';

  const shareUrl = getShareUrl('announcement', announcement.id, announcement.title);
  const otherAnnouncements = relatedAnnouncements
    .filter(item => item.id !== announcement.id && !item.isDeleted && item.isPublished !== false)
    .slice(0, 5);

  const handleCopyLink = async () => {
    const success = await copyShareLink(shareUrl);
    if (success) {
      setCopiedLink(true);
      onNotify?.('success', "E'lon sahifasi havolasi nusxalandi!");
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify?.('error', 'Havolani nusxalashda xatolik yuz berdi.');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Top navigation & breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifaga qaytish</span>
        </button>

        <nav aria-label="Yo‘l ko‘rsatkich" className="text-xs text-slate-500 flex items-center gap-1.5">
          <a
            href="/"
            onClick={e => {
              e.preventDefault();
              onBack();
            }}
            className="text-blue-900 hover:underline font-semibold"
          >
            Bosh sahifa
          </a>
          <span aria-hidden="true">/</span>
          <span>Universitet e’lonlari</span>
        </nav>
      </div>

      {/* Main 2-column content layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <article className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 overflow-hidden min-w-0">
          {validImageUrl && (
            <button
              type="button"
              onClick={() => setIsImageZoomed(true)}
              className="group relative w-full bg-slate-50 border-b border-slate-200 flex items-center justify-center p-2 sm:p-3 cursor-zoom-in"
              title="Rasmni katta ko‘rinishda ochish"
            >
              <img
                src={validImageUrl}
                alt={announcement.title}
                referrerPolicy="no-referrer"
                onError={() => setFailedImageUrl(announcement.imageUrl || null)}
                className="w-full h-auto max-h-[680px] object-contain mx-auto rounded-xl block"
              />
              <span className="absolute bottom-4 right-4 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 border border-slate-200 text-slate-700 text-[11px] font-semibold shadow-sm opacity-90 group-hover:opacity-100 transition-opacity">
                <Maximize2 className="w-3.5 h-3.5 text-blue-900" />
                <span>Kattalashtirish</span>
              </span>
            </button>
          )}

          <div className="p-6 sm:p-8 space-y-6">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-500">
                <span className="text-blue-900 font-bold">
                  {announcement.audience || 'Umumiy e’lon'}
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span>{announcement.date}</span>
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1">
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  <span>{announcement.createdByName || "Filial ma'muriyati"}</span>
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 leading-tight tracking-tight">
                {announcement.title}
              </h1>
            </div>

            <div className="border-t border-slate-100 pt-5 max-w-prose">
              <AutoLinkedText
                text={announcement.content}
                className="text-sm sm:text-base text-slate-700 leading-relaxed whitespace-pre-line block"
              />
            </div>

            {/* Compact Copy Link Action */}
            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={handleCopyLink}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  copiedLink
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-600" />
                )}
                <span>{copiedLink ? 'Nusxalandi' : 'Havolani nusxalash'}</span>
              </button>
            </div>
          </div>
        </article>

        {/* Right sticky sidebar: Recent announcements */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-5 min-w-0">
          {otherAnnouncements.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900">So‘nggi e’lonlar</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {otherAnnouncements.map(item => {
                  const href = `/elon/${buildEntitySlug(item.title, item.id)}`;
                  const thumbSrc =
                    item.imageUrl && isSafeImageUrl(item.imageUrl)
                      ? item.imageUrl
                      : BRANCH_FACADE_IMG;

                  return (
                    <a
                      key={item.id}
                      href={href}
                      onClick={e => {
                        e.preventDefault();
                        onOpenAnnouncement(item);
                      }}
                      className="flex items-start gap-3 px-4 py-3.5 hover:bg-slate-50 transition-colors"
                    >
                      <div className="w-14 h-14 rounded-xl bg-slate-50 overflow-hidden border border-slate-200/70 shrink-0 flex items-center justify-center">
                        <img
                          src={thumbSrc}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          onError={e => {
                            const img = e.currentTarget;
                            if (!img.src.endsWith(BRANCH_FACADE_IMG)) img.src = BRANCH_FACADE_IMG;
                          }}
                          className={`w-full h-full block ${
                            thumbSrc === BRANCH_FACADE_IMG
                              ? 'object-cover object-[center_30%]'
                              : 'object-contain p-0.5'
                          }`}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 hover:text-blue-900 leading-snug line-clamp-2">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                          {item.date}
                        </p>
                      </div>
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>

      {isImageZoomed && validImageUrl && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsImageZoomed(false)}
          role="dialog"
          aria-modal="true"
          aria-label={announcement.title}
        >
          <button
            type="button"
            onClick={() => setIsImageZoomed(false)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white hover:bg-slate-100 text-slate-800 flex items-center justify-center shadow-lg cursor-pointer"
            aria-label="Yopish"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={validImageUrl}
            alt={announcement.title}
            referrerPolicy="no-referrer"
            onClick={e => e.stopPropagation()}
            className="max-w-full max-h-[90vh] object-contain rounded-2xl bg-white shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};

interface ScholarshipPageProps {
  scholarship: ScholarshipProgram;
  relatedScholarships: ScholarshipProgram[];
  currentUser: UserAccount | null;
  onBack: () => void;
  onOpenScholarship: (scholarship: ScholarshipProgram) => void;
  onApply: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PublicScholarshipPage: React.FC<ScholarshipPageProps> = ({
  scholarship,
  relatedScholarships,
  currentUser,
  onBack,
  onOpenScholarship,
  onApply,
  onNotify,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);

  const shareUrl = getShareUrl('scholarship', scholarship.id, scholarship.title);
  const isOpen = scholarship.status === 'Faol';
  const statusLabel = isOpen
    ? 'Qabul ochiq'
    : scholarship.status === 'Qoralama'
    ? 'Qoralama'
    : 'Yakunlangan';
  const statusColor = isOpen
    ? 'text-emerald-700'
    : scholarship.status === 'Qoralama'
    ? 'text-blue-900'
    : 'text-slate-500';

  const minEligibleCourse = scholarship.eligibleCourses?.length
    ? Math.min(...scholarship.eligibleCourses)
    : 1;
  const courseText =
    scholarship.eligibleCourses && scholarship.eligibleCourses.length > 0 && minEligibleCourse > 1
      ? `${minEligibleCourse}-kurs va undan yuqori`
      : 'Barcha kurslar';

  const otherScholarships = relatedScholarships
    .filter(item => item.id !== scholarship.id && !item.isDeleted && item.status === 'Faol')
    .slice(0, 5);

  const handleCopyLink = async () => {
    const success = await copyShareLink(shareUrl);
    if (success) {
      setCopiedLink(true);
      onNotify?.('success', 'Stipendiya sahifasi havolasi nusxalandi!');
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify?.('error', 'Havolani nusxalashda xatolik yuz berdi.');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Top Back Navigation & Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 hover:text-blue-900 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Orqaga — Stipendiyalar</span>
        </button>

        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0"
        >
          <button
            type="button"
            onClick={onBack}
            className="hover:text-blue-900 transition-colors cursor-pointer whitespace-nowrap"
          >
            Bosh sahifa
          </button>
          <span aria-hidden="true">/</span>
          <span className="whitespace-nowrap">Stipendiyalar</span>
          <span aria-hidden="true">/</span>
          <span className="font-semibold text-slate-700 truncate max-w-[220px] sm:max-w-[340px]">
            {scholarship.title}
          </span>
        </nav>
      </div>

      {/* Main Content + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <article className="lg:col-span-8 bg-white rounded-3xl border border-slate-200 overflow-hidden">
          <div className="h-2 bg-linear-to-r from-blue-900 via-sky-600 to-amber-500" />
          <div className="p-6 sm:p-8 space-y-6">
            {/* Status & Category */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className={`font-bold ${statusColor}`}>{statusLabel}</span>
              <span className="text-slate-300" aria-hidden="true">•</span>
              <span className="font-semibold text-amber-800">{scholarship.category}</span>
              {scholarship.deadline && (
                <>
                  <span className="text-slate-300" aria-hidden="true">•</span>
                  <span className="inline-flex items-center gap-1 text-slate-600 font-mono tabular-nums">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <span>Muddat: {scholarship.deadline}</span>
                  </span>
                </>
              )}
            </div>

            {/* Title & Organizer */}
            <div className="space-y-2">
              <h1 className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight tracking-tight">
                {scholarship.title}
              </h1>
              <p className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-slate-600">
                <Building2 className="w-4 h-4 text-blue-900 shrink-0" />
                <span>{scholarship.organization || 'TKTI Yangiyer filiali'}</span>
              </p>
            </div>

            {/* Highlight Metrics Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-2xl bg-emerald-50/60 border border-emerald-200/80 p-4 space-y-1">
                <p className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5" />
                  <span>Imtiyoz / rag‘bat</span>
                </p>
                <p className="text-sm font-bold text-slate-900 leading-snug">
                  {scholarship.amountOrBenefit || 'Belgilangan tartibda'}
                </p>
              </div>

              <div className="rounded-2xl bg-blue-50/60 border border-blue-200/80 p-4 space-y-1">
                <p className="text-[11px] font-semibold text-blue-900 flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5" />
                  <span>Qatnashish talabi</span>
                </p>
                <p className="text-sm font-bold text-slate-900 leading-snug">{courseText}</p>
              </div>

              <div className="rounded-2xl bg-amber-50/60 border border-amber-200/80 p-4 space-y-1">
                <p className="text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Oxirgi muddat</span>
                </p>
                <p className="text-sm font-bold text-slate-900 font-mono tabular-nums leading-snug">
                  {scholarship.deadline || 'Belgilanmagan'}
                </p>
              </div>
            </div>

            {/* Full Description */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <h2 className="text-sm font-bold text-slate-900">Dastur haqida batafsil</h2>
              <div className="text-sm sm:text-[15px] text-slate-700 leading-relaxed whitespace-pre-line">
                <AutoLinkedText text={scholarship.description} />
              </div>
            </div>

            {/* Required Documents */}
            {scholarship.requirements && (
              <div className="rounded-2xl bg-slate-50 border border-slate-200/90 p-5 space-y-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-900" />
                  <span>Talab etiladigan hujjatlar</span>
                </h2>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                  <AutoLinkedText text={scholarship.requirements} />
                </p>
              </div>
            )}

            {/* Eligible Directions */}
            {scholarship.eligibleDirections && scholarship.eligibleDirections.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <h2 className="text-sm font-bold text-slate-900">Mos ta’lim yo‘nalishlari</h2>
                <div className="flex flex-wrap gap-2">
                  {scholarship.eligibleDirections.map(dir => (
                    <span
                      key={dir}
                      className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl"
                    >
                      {dir}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Actions: Apply + Compact Copy Link */}
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleCopyLink}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  copiedLink
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {copiedLink ? (
                  <Check className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Copy className="w-4 h-4 text-slate-500" />
                )}
                <span>{copiedLink ? 'Nusxalandi' : 'Havolani nusxalash'}</span>
              </button>

              {isOpen && (
                <button
                  type="button"
                  onClick={onApply}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {currentUser ? 'Arizalar bo‘limiga o‘tish' : 'Kirish va ariza topshirish'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </article>

        {/* Sticky Sidebar */}
        <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 pb-3 border-b border-slate-100">
              Dastur ma’lumotlari
            </h2>
            <dl className="space-y-3 text-xs">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-slate-500">Holati</dt>
                <dd className={`font-bold text-right ${statusColor}`}>{statusLabel}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-slate-500">Toifa</dt>
                <dd className="font-semibold text-slate-900 text-right">{scholarship.category}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-slate-500">Tashkilotchi</dt>
                <dd className="font-semibold text-slate-900 text-right">
                  {scholarship.organization || 'TKTI Yangiyer filiali'}
                </dd>
              </div>
              {scholarship.deadline && (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-slate-500">Ariza muddati</dt>
                  <dd className="font-mono font-bold text-slate-900 tabular-nums text-right">
                    {scholarship.deadline}
                  </dd>
                </div>
              )}
              {scholarship.maxQuota ? (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-slate-500">Kvota</dt>
                  <dd className="font-bold text-slate-900 tabular-nums text-right">
                    {scholarship.maxQuota} ta o‘rin
                  </dd>
                </div>
              ) : null}
              <div className="flex items-start justify-between gap-3">
                <dt className="text-slate-500">Kurs talabi</dt>
                <dd className="font-semibold text-slate-900 text-right">{courseText}</dd>
              </div>
            </dl>
            <p className="text-[11px] text-slate-500 pt-3 border-t border-slate-100 leading-relaxed">
              Ariza Google Drive orqali PDF formatda yuboriladi va shaxsiy portfoliongiz bilan birga komissiya tomonidan ko‘rib chiqiladi.
            </p>
          </div>

          {otherScholarships.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900">Boshqa stipendiyalar va grantlar</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {otherScholarships.map(item => {
                  const href = `/stipendiya/${buildEntitySlug(item.title, item.id)}`;
                  return (
                    <a
                      key={item.id}
                      href={href}
                      onClick={e => {
                        e.preventDefault();
                        onOpenScholarship(item);
                      }}
                      className="block px-5 py-3.5 hover:bg-slate-50 transition-colors"
                    >
                      <p className="text-[11px] font-semibold text-amber-800">{item.category}</p>
                      <p className="text-xs font-bold text-slate-900 hover:text-blue-900 leading-snug line-clamp-2 mt-0.5">
                        {item.title}
                      </p>
                      {item.deadline && (
                        <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                          Muddat: {item.deadline}
                        </p>
                      )}
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
