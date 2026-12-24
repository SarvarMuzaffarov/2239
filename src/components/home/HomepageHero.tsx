import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowRight,
  Calendar,
  Clock,
  ShieldCheck,
  Search,
  Trophy,
  Share2,
} from 'lucide-react';
import type { EventItem, OlympiadTest, UserAccount } from '../../types';
import { getOlympiadPhase, formatOlympiadDateTime } from '../../lib/olympiadApi';
import { parseDateTimestamp, getCountdownParts } from './dateHelpers';
import { CountUpNumber, useInViewOnce } from './HomeMotion';

const BRANCH_HERO_IMG = '/assets/aistudio/image_22fe2b54.png';

interface RealStats {
  studentsCount: number;
  supervisorsCount: number;
  projectsCount: number;
  startupsCount: number;
  achievementsCount: number;
  certificatesCount: number;
  eventsCount: number;
}

interface HomepageHeroProps {
  currentUser: UserAccount | null;
  stats: RealStats;
  olympiads: OlympiadTest[];
  events: EventItem[];
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onOpenOlympiadDetail?: (ol: OlympiadTest) => void;
  onOpenOnlineOlympiads?: () => void;
  onOpenEventDetail: (event: EventItem) => void;
  onGoToFeedTab: (tab: 'events' | 'olympiads' | 'announcements') => void;
  onChangePublicTab?: (tab: 'home' | 'loyihalar' | 'yonalishlar' | 'togaraklar') => void;
}

interface PlatformStatsAndVerifyProps {
  isLoading: boolean;
  stats: RealStats;
  onOpenVerifyModal: (certId?: string) => void;
  onShareStats: (e: React.MouseEvent) => void;
}

type FeaturedItem =
  | {
      kind: 'olympiad';
      id: string;
      title: string;
      subtitle: string;
      statusLabel: string;
      targetMs: number;
      targetCaption: string;
      raw: OlympiadTest;
    }
  | {
      kind: 'event';
      id: string;
      title: string;
      subtitle: string;
      statusLabel: string;
      targetMs: number;
      targetCaption: string;
      raw: EventItem;
    };

export const HomepageHero: React.FC<HomepageHeroProps> = ({
  currentUser,
  stats,
  olympiads,
  events,
  onOpenLogin,
  onOpenRegister,
  onOpenOlympiadDetail,
  onOpenOnlineOlympiads,
  onOpenEventDetail,
  onGoToFeedTab,
  onChangePublicTab,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const featured = useMemo<FeaturedItem | null>(() => {
    const now = Date.now();
    const candidates: Array<FeaturedItem & { priority: number }> = [];

    for (const ol of olympiads) {
      if (ol.isDeleted || ol.status === 'Qoralama') continue;
      const phase = getOlympiadPhase(ol);
      if (phase === 'active') {
        const endMs = Date.parse(ol.endTime);
        if (!Number.isNaN(endMs) && endMs > now) {
          candidates.push({
            kind: 'olympiad',
            id: ol.id,
            title: ol.title,
            subtitle: `${ol.subject} · ${ol.durationMinutes} daqiqa · ${ol.questionCount} savol`,
            statusLabel: 'Hozir davom etmoqda',
            targetMs: endMs,
            targetCaption: 'Yakunlanishigacha qoldi',
            raw: ol,
            priority: 0,
          });
        }
      } else if (phase === 'upcoming') {
        const startMs = Date.parse(ol.startTime);
        if (!Number.isNaN(startMs) && startMs > now) {
          candidates.push({
            kind: 'olympiad',
            id: ol.id,
            title: ol.title,
            subtitle: `${ol.subject} · ${formatOlympiadDateTime(ol.startTime)}`,
            statusLabel: 'Yaqinlashayotgan olimpiada',
            targetMs: startMs,
            targetCaption: 'Boshlanishigacha qoldi',
            raw: ol,
            priority: 1,
          });
        }
      }
    }

    for (const ev of events) {
      if (ev.isDeleted || ev.status === 'Yakunlangan') continue;
      const evMs = parseDateTimestamp(ev.deadline || ev.date, ev.time);
      if (evMs !== null && evMs > now) {
        candidates.push({
          kind: 'event',
          id: ev.id,
          title: ev.title,
          subtitle: `${ev.date}${ev.location ? ` · ${ev.location}` : ''}`,
          statusLabel:
            ev.eventType === 'Olimpiada' ? 'Fan olimpiadasi' : 'Yaqinlashayotgan tadbir',
          targetMs: evMs,
          targetCaption: ev.deadline ? 'Ariza muddatigacha' : 'Boshlanishigacha qoldi',
          raw: ev,
          priority: ev.status === 'Davom etmoqda' ? 2 : 3,
        });
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.priority - b.priority || a.targetMs - b.targetMs);
    return candidates[0];
  }, [olympiads, events]);

  useEffect(() => {
    if (!featured) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [featured]);

  const countdown = featured ? getCountdownParts(featured.targetMs, nowMs) : null;

  return (
    <section className="relative overflow-hidden rounded-3xl bg-slate-50 border border-slate-200/90 text-slate-900 shadow-xs">
        {/* Background real branch photo with subtle Ken Burns zoom */}
        {!heroImgFailed && (
          <img
            src={BRANCH_HERO_IMG}
            alt="Toshkent kimyo-texnologiya instituti Yangiyer filiali asosiy binosi"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-[center_35%] home-ken-burns"
          />
        )}
        {/* Bright frosted light scrim for crisp legibility and airy daytime feel */}
        <div
          className="absolute inset-0 bg-gradient-to-r from-white/95 via-white/88 to-sky-50/72"
          aria-hidden="true"
        />

        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch p-6 sm:p-10 lg:p-12 xl:p-14">
          {/* Left column: Value proposition & 2 primary CTAs */}
          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="space-y-4">
              <p className="home-enter text-xs sm:text-sm font-bold text-blue-900 tracking-wide">
                Toshkent kimyo-texnologiya instituti Yangiyer filiali
              </p>

              <h1
                className="home-enter home-enter-delay-1 font-extrabold text-slate-900 tracking-tight leading-[1.08] max-w-2xl"
                style={{
                  fontSize: 'clamp(1.9rem, 3.8vw, 3.25rem)',
                  textWrap: 'balance',
                }}
              >
                Iqtidorli talabalar ilmiy va innovatsion platformasi
              </h1>

              <p className="home-enter home-enter-delay-2 text-sm sm:text-base text-slate-700 max-w-xl leading-relaxed">
                Ilmiy loyihalar, startap tashabbuslari, onlayn fan olimpiadalari, to‘garaklar va elektron sertifikatlarni birlashtiruvchi yagona raqamli muhit.
              </p>
            </div>

            <div className="space-y-5 home-enter home-enter-delay-3">
              {/* Two focused primary CTAs */}
              <div className="flex flex-wrap items-center gap-3">
                {currentUser ? (
                  <button
                    type="button"
                    onClick={() => {
                      window.location.hash = '#dashboard';
                    }}
                    className="min-h-[46px] px-6 py-3 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-sm transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
                  >
                    <span>Mening kabinetim</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenLogin}
                    className="min-h-[46px] px-6 py-3 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-sm transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-xs"
                  >
                    <span>Platformaga kirish</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onGoToFeedTab('olympiads')}
                  className="min-h-[46px] px-5 py-3 rounded-xl bg-white/95 hover:bg-blue-50 text-blue-900 border border-blue-200 font-semibold text-sm transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 shadow-2xs"
                >
                  <Trophy className="w-4 h-4 text-amber-600" />
                  <span>Olimpiadada qatnashish</span>
                </button>
              </div>

              {/* Clean typographic secondary jump links */}
              <nav
                aria-label="Asosiy bo‘limlarga tezkor o‘tish"
                className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-semibold text-slate-600 pt-1"
              >
                <button
                  type="button"
                  onClick={() => onGoToFeedTab('events')}
                  className="hover:text-blue-900 transition-colors underline-offset-4 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Tadbirlar
                </button>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => onChangePublicTab?.('loyihalar')}
                  className="hover:text-blue-900 transition-colors underline-offset-4 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Startaplar va loyihalar
                </button>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => onChangePublicTab?.('togaraklar')}
                  className="hover:text-blue-900 transition-colors underline-offset-4 hover:underline cursor-pointer whitespace-nowrap"
                >
                  To‘garaklar
                </button>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <button
                  type="button"
                  onClick={() => onChangePublicTab?.('yonalishlar')}
                  className="hover:text-blue-900 transition-colors underline-offset-4 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Yo‘nalishlar
                </button>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <a
                  href="#stipendiyalar"
                  className="hover:text-blue-900 transition-colors underline-offset-4 hover:underline whitespace-nowrap"
                >
                  Stipendiyalar
                </a>
                {!currentUser && (
                  <>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={onOpenRegister}
                      className="text-blue-900 hover:text-blue-700 transition-colors underline-offset-4 hover:underline cursor-pointer whitespace-nowrap font-bold"
                    >
                      Ro‘yxatdan o‘tish
                    </button>
                  </>
                )}
              </nav>
            </div>
          </div>

          {/* Right column: Light Frosted Countdown Spotlight Card */}
          <div className="lg:col-span-5 flex flex-col justify-center home-enter home-enter-delay-4">
            {featured && countdown && !countdown.isExpired ? (
              <div className="rounded-2xl bg-white/92 backdrop-blur-md border border-slate-200/90 shadow-sm p-5 sm:p-6 space-y-5 h-full flex flex-col justify-between home-card-lift">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="font-bold text-blue-900">
                      {featured.statusLabel}
                    </span>
                    <span className="inline-flex items-center gap-1 text-slate-500 whitespace-nowrap shrink-0">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>{featured.targetCaption}</span>
                    </span>
                  </div>

                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug line-clamp-2">
                    {featured.title}
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {featured.subtitle}
                  </p>
                </div>

                {/* Live tabular countdown grid with subtle tick transition */}
                <div className="grid grid-cols-4 gap-2 text-center">
                  {[
                    { value: countdown.days, label: 'Kun' },
                    { value: countdown.hours, label: 'Soat' },
                    { value: countdown.minutes, label: 'Daq' },
                    { value: countdown.seconds, label: 'Son' },
                  ].map(unit => (
                    <div
                      key={unit.label}
                      className="rounded-xl bg-slate-50 border border-slate-200/90 py-3 px-1.5"
                    >
                      <div
                        key={`${unit.label}-${unit.value}`}
                        className="home-tick text-xl sm:text-2xl font-extrabold text-blue-900 font-mono tabular-nums leading-none"
                      >
                        {String(unit.value).padStart(2, '0')}
                      </div>
                      <div className="text-[11px] font-semibold text-slate-500 mt-1.5">
                        {unit.label}
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (featured.kind === 'olympiad') {
                      if (onOpenOlympiadDetail) onOpenOlympiadDetail(featured.raw);
                      else (onOpenOnlineOlympiads || onOpenLogin)();
                    } else {
                      onOpenEventDetail(featured.raw);
                    }
                  }}
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <span>
                    {featured.kind === 'olympiad'
                      ? 'Olimpiada tafsilotlari'
                      : 'Tadbir tafsilotlari'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-white/92 backdrop-blur-md border border-slate-200/90 shadow-sm p-5 sm:p-6 space-y-5 h-full flex flex-col justify-between home-card-lift">
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-blue-900">
                    Ochiq imkoniyatlar
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                    Ilmiy faoliyatingizni bir joyda yuriting
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                    Loyiha va yutuqlaringizni tasdiqlang, fan olimpiadalarida qatnashing va QR-kodli rasmiy sertifikatga ega bo‘ling.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-600">Tasdiqlangan loyiha va startaplar</span>
                    <span className="font-mono font-bold text-blue-900 tabular-nums">
                      {stats.projectsCount + stats.startupsCount}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-600">Berilgan rasmiy sertifikatlar</span>
                    <span className="font-mono font-bold text-blue-900 tabular-nums">
                      {stats.certificatesCount}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-slate-600">O‘tkazilgan va faol tadbirlar</span>
                    <span className="font-mono font-bold text-blue-900 tabular-nums">
                      {stats.eventsCount}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onGoToFeedTab('events')}
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-bold text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Calendar className="w-4 h-4" />
                  <span>Tadbirlar va olimpiadalarni ko‘rish</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
  );
};

export const PlatformStatsAndVerifySection: React.FC<PlatformStatsAndVerifyProps> = ({
  isLoading,
  stats,
  onOpenVerifyModal,
  onShareStats,
}) => {
  const [verifyCode, setVerifyCode] = useState('');
  const { ref: statsRef, inView: statsInView } = useInViewOnce<HTMLElement>(0.15);

  const handleVerifySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = verifyCode.trim();
    onOpenVerifyModal(cleaned || undefined);
  };

  const statItems = [
    { label: 'Talaba', value: stats.studentsCount },
    { label: 'Ilmiy rahbar', value: stats.supervisorsCount },
    { label: 'Loyiha', value: stats.projectsCount },
    { label: 'Startap', value: stats.startupsCount },
    { label: 'Yutuq', value: stats.achievementsCount },
    { label: 'Sertifikat', value: stats.certificatesCount },
    { label: 'Tadbir', value: stats.eventsCount },
  ];

  return (
    <div className="space-y-4">
      {/* REAL STATISTICS STRIP (Unified hairline row with animated count-up) */}
      <section
        id="statistika"
        ref={statsRef}
        aria-label="Platforma real statistikasi"
        className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden"
      >
        <div className="px-5 py-3 border-b border-slate-100 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold text-slate-600">
            Platforma real ko‘rsatkichlari
          </p>
          <button
            type="button"
            onClick={onShareStats}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-blue-900 transition-colors cursor-pointer"
            title="Statistika bo‘limi havolasini nusxalash"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Havola</span>
          </button>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
            {[...Array(7)].map((_, idx) => (
              <div key={idx} className="p-4 space-y-2 animate-pulse">
                <div className="h-7 w-12 bg-slate-200 rounded" />
                <div className="h-3 w-16 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
            {statItems.map((item, idx) => (
              <div
                key={item.label}
                className={`px-4 py-4 flex flex-col justify-center ${
                  idx === statItems.length - 1 ? 'col-span-2 sm:col-span-1' : ''
                }`}
              >
                <CountUpNumber
                  value={item.value}
                  active={statsInView}
                  className="text-2xl sm:text-3xl font-extrabold text-slate-900 font-mono tabular-nums tracking-tight leading-none"
                />
                <span className="text-xs font-medium text-slate-500 mt-1.5">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* QUICK CERTIFICATE / DOCUMENT VERIFICATION BAR (Light surface) */}
      <section
        id="sertifikat-tekshirish"
        aria-label="Sertifikat va hujjatni tezkor tekshirish"
        className="bg-gradient-to-r from-blue-50/90 via-white to-slate-50 text-slate-900 rounded-2xl border border-blue-200/80 px-5 py-4 sm:px-6 sm:py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-900 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
              Sertifikat va diplom haqiqiyligini tekshirish
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Hujjat raqamini kiriting va uning rasmiy ma’lumotlarini bir zumda tasdiqlang
            </p>
          </div>
        </div>

        <form
          onSubmit={handleVerifySubmit}
          className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto lg:min-w-[400px]"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={verifyCode}
              onChange={e => setVerifyCode(e.target.value)}
              placeholder="Masalan: CERT-2026-001"
              aria-label="Sertifikat raqami"
              className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-900 font-mono text-sm"
            />
          </div>
          <button
            type="submit"
            className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs sm:text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Tekshirish
          </button>
        </form>
      </section>
    </div>
  );
};
