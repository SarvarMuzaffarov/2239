import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Building2,
  Check,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  FlaskConical,
  Globe,
  Mail,
  MapPin,
  Phone,
  Rocket,
  Send,
  Sparkles,
  User,
} from 'lucide-react';
import type { SiteFooterSettings } from '../types';
import { DEFAULT_SITE_FOOTER_SETTINGS } from '../services/firestoreService';
import { copyShareLink, getShareUrl } from '../lib/shareUtils';
import { formatTelegramHref, formatTelegramLabel, formatWebsiteHref } from './SiteFooter';

interface PublicAuthorPageProps {
  settings?: SiteFooterSettings | null;
  onBack: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const AUTHOR_STATS = [
  {
    value: '60+',
    label: 'Ilmiy maqolalar',
    sub: 'Respublika va xalqaro nashrlar',
    icon: FileText,
    tone: 'bg-blue-50 text-blue-900 border-blue-200/80',
    numColor: 'text-blue-950',
  },
  {
    value: '10+',
    label: 'DGU guvohnomalar',
    sub: 'Dasturiy mahsulotlar ro‘yxati',
    icon: Code2,
    tone: 'bg-sky-50 text-sky-800 border-sky-200/80',
    numColor: 'text-sky-900',
  },
  {
    value: '1',
    label: 'O‘quv qo‘llanma',
    sub: 'Talabalar uchun nashr',
    icon: BookOpen,
    tone: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
    numColor: 'text-emerald-900',
  },
  {
    value: '5',
    label: 'Startap loyihalar',
    sub: 'Innovatsion tashabbuslar',
    icon: Rocket,
    tone: 'bg-amber-50 text-amber-800 border-amber-200/80',
    numColor: 'text-amber-900',
  },
  {
    value: '4',
    label: 'Ilmiy ishlanmalar',
    sub: 'Amaliy yechim va modellar',
    icon: FlaskConical,
    tone: 'bg-indigo-50 text-indigo-800 border-indigo-200/80',
    numColor: 'text-indigo-900',
  },
];

const AUTHOR_WORK_AREAS = [
  {
    title: 'Ilmiy maqola va tezislar',
    count: '60 dan ortiq',
    description:
      'Respublika va xalqaro ilmiy jurnallar, konferensiya to‘plamlarida chop etilgan ilmiy-tadqiqot maqolalari va tezislari.',
    icon: FileText,
    iconBg: 'bg-blue-50 text-blue-900',
  },
  {
    title: 'Dasturiy mahsulotlar (DGU)',
    count: '10 dan ortiq',
    description:
      'EHM uchun yaratilgan dasturlar bo‘yicha rasmiy ro‘yxatdan o‘tkazilgan guvohnomalar va raqamli axborot tizimlari.',
    icon: Code2,
    iconBg: 'bg-sky-50 text-sky-800',
  },
  {
    title: 'O‘quv-uslubiy faoliyat',
    count: '1 ta o‘quv qo‘llanma',
    description:
      'Talabalarning nazariy bilimi va amaliy ko‘nikmalarini mustahkamlashga qaratilgan o‘quv qo‘llanma va uslubiy materiallar.',
    icon: BookOpen,
    iconBg: 'bg-emerald-50 text-emerald-800',
  },
  {
    title: 'Startap loyihalar',
    count: '5 ta loyiha',
    description:
      'Ta’lim, raqamlashtirish va innovatsion boshqaruv yo‘nalishlarida ishlab chiqilgan hamda amaliyotga yo‘naltirilgan startaplar.',
    icon: Rocket,
    iconBg: 'bg-amber-50 text-amber-800',
  },
  {
    title: 'Ilmiy ishlanmalar',
    count: '4 ta ishlanma',
    description:
      'Ilmiy izlanishlar asosida yaratilgan amaliy texnologik, metodik va raqamli ishlanmalar.',
    icon: FlaskConical,
    iconBg: 'bg-indigo-50 text-indigo-800',
  },
  {
    title: 'Raqamli ekotizim loyihasi',
    count: 'Platforma muallifi',
    description:
      'Toshkent kimyo-texnologiya instituti Yangiyer filiali iqtidorli talabalarining ilmiy loyihalari, olimpiadalari va elektron portfoliolarini birlashtiruvchi yagona platforma muallifi.',
    icon: Award,
    iconBg: 'bg-slate-100 text-blue-900',
  },
];

export const PublicAuthorPage: React.FC<PublicAuthorPageProps> = ({
  settings,
  onBack,
  onNotify,
}) => {
  const data: SiteFooterSettings = {
    ...DEFAULT_SITE_FOOTER_SETTINGS,
    ...(settings || {}),
  };

  const [imgFailed, setImgFailed] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [data.authorPhotoUrl]);

  const photoSrc = (data.authorPhotoUrl || '').trim();
  const telegramHref = formatTelegramHref(data.telegramUrl);
  const telegramLabel = formatTelegramLabel(data.telegramUrl);
  const websiteHref = formatWebsiteHref(data.websiteUrl);
  const phoneHref = data.phone ? `tel:${data.phone.replace(/[^\d+]/g, '')}` : '';

  const authorInitials = (data.authorName || 'MS')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w.charAt(0).toUpperCase())
    .join('');

  const shareUrl = getShareUrl('author');

  const handleCopyLink = async () => {
    const ok = await copyShareLink(shareUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify?.('success', 'Muallif sahifasi havolasi nusxalandi!');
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
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 hover:text-blue-900 transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifaga qaytish</span>
        </button>

        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-slate-500">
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
          <span className="font-semibold text-slate-700">Platforma muallifi</span>
        </nav>
      </div>

      {/* Hero Author Card */}
      <section className="relative overflow-hidden rounded-3xl border border-slate-200 bg-linear-to-br from-blue-50/75 via-white to-amber-50/35">
        <div className="h-2 bg-linear-to-r from-blue-900 via-sky-600 to-amber-500" />
        <div className="p-6 sm:p-8 lg:p-10 flex flex-col md:flex-row items-center md:items-start gap-7 lg:gap-9">
          {/* Portrait */}
          <div className="shrink-0">
            <div className="w-48 h-56 sm:w-56 sm:h-64 rounded-2xl bg-white p-1.5 border border-slate-200 shadow-sm overflow-hidden">
              {photoSrc && !imgFailed ? (
                <img
                  src={photoSrc}
                  alt={data.authorName || 'Platforma muallifi'}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover object-[50%_15%] rounded-xl block"
                />
              ) : (
                <div className="w-full h-full rounded-xl bg-blue-900 text-white flex items-center justify-center font-black text-5xl">
                  {data.authorName ? authorInitials : <User className="w-16 h-16" />}
                </div>
              )}
            </div>
          </div>

          {/* Author Identity & Quick Actions */}
          <div className="flex-1 min-w-0 text-center md:text-left space-y-4">
            <div className="space-y-2">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                <span>Platforma muallifi</span>
              </p>
              <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black text-slate-900 tracking-tight leading-tight">
                {data.authorName || 'Muzaffarov Sarvar'}
              </h1>
              {data.authorTitle && (
                <p className="text-sm sm:text-base font-bold text-blue-900 leading-snug max-w-2xl">
                  {data.authorTitle}
                </p>
              )}
              {data.organizationName && (
                <p className="inline-flex items-center justify-center md:justify-start gap-1.5 text-xs sm:text-sm text-slate-600 font-medium pt-0.5">
                  <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{data.organizationName}</span>
                </p>
              )}
            </div>

            {data.authorBio && (
              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl whitespace-pre-line">
                {data.authorBio}
              </p>
            )}

            {/* Quick Contact & Share Actions */}
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5 pt-1">
              {telegramHref && (
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold transition-colors"
                >
                  <Send className="w-3.5 h-3.5 text-sky-600" />
                  <span>Telegram</span>
                </a>
              )}
              {phoneHref && (
                <a
                  href={phoneHref}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Qo‘ng‘iroq qilish</span>
                </a>
              )}
              {data.email && (
                <a
                  href={`mailto:${data.email}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
                >
                  <Mail className="w-3.5 h-3.5 text-slate-500" />
                  <span>Elektron pochta</span>
                </a>
              )}
              <button
                type="button"
                onClick={handleCopyLink}
                className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  copiedLink
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>{copiedLink ? 'Nusxalandi' : 'Havolani nusxalash'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Key Scientific Output Metrics */}
      <section className="space-y-3">
        <h2 className="text-base sm:text-lg font-bold text-slate-900">
          Asosiy ilmiy va innovatsion ko‘rsatkichlar
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          {AUTHOR_STATS.map(item => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="rounded-2xl bg-white border border-slate-200/90 p-5 space-y-2.5 shadow-2xs"
              >
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center ${item.tone}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <p className={`text-2xl sm:text-3xl font-black tabular-nums ${item.numColor}`}>
                    {item.value}
                  </p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5 leading-snug">
                    {item.label}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{item.sub}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Main Content + Contact Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Work Portfolio Areas */}
        <section className="lg:col-span-8 space-y-4">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Amalga oshirilgan ishlar va faoliyat yo‘nalishlari
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Ilmiy tadqiqot, dasturiy ishlanmalar, startap loyihalar va ta’lim tashabbuslari
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {AUTHOR_WORK_AREAS.map(area => {
              const Icon = area.icon;
              return (
                <div
                  key={area.title}
                  className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3 hover:border-blue-300 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${area.iconBg}`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="text-xs font-extrabold text-blue-900 tabular-nums text-right">
                      {area.count}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                      {area.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {area.description}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Sticky Contact Sidebar */}
        <aside className="lg:col-span-4 space-y-5 lg:sticky lg:top-24">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 pb-3 border-b border-slate-100">
              Aloqa ma’lumotlari
            </h2>

            <div className="space-y-3 text-xs text-slate-600">
              {data.phone && (
                <a
                  href={phoneHref}
                  className="flex items-center gap-3 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-9 h-9 rounded-xl bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Phone className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-400 font-medium">Telefon</p>
                    <p className="font-bold text-slate-900 tabular-nums">{data.phone}</p>
                  </div>
                </a>
              )}

              {telegramHref && (
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 text-slate-700 hover:text-sky-700 transition-colors group"
                >
                  <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                    <Send className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-slate-400 font-medium">Telegram</p>
                    <p className="font-bold text-slate-900 flex items-center gap-1 truncate">
                      <span>{telegramLabel}</span>
                      <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                    </p>
                  </div>
                </a>
              )}

              {data.email && (
                <a
                  href={`mailto:${data.email}`}
                  className="flex items-center gap-3 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-9 h-9 rounded-xl bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Mail className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-400 font-medium">Elektron pochta</p>
                    <p className="font-semibold text-slate-900 truncate">{data.email}</p>
                  </div>
                </a>
              )}

              {websiteHref && (
                <a
                  href={websiteHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-9 h-9 rounded-xl bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Globe className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-400 font-medium">Veb-sayt</p>
                    <p className="font-semibold text-slate-900 truncate">{data.websiteUrl}</p>
                  </div>
                </a>
              )}

              {data.address && (
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-[11px] text-slate-400 font-medium">Manzil</p>
                    <p className="font-medium text-slate-800 leading-snug">{data.address}</p>
                  </div>
                </div>
              )}

              {data.workHours && (
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-[11px] text-slate-400 font-medium">Ish vaqti</p>
                    <p className="font-medium text-slate-800 leading-snug">{data.workHours}</p>
                  </div>
                </div>
              )}
            </div>

            <p className="text-[11px] text-slate-500 pt-3 border-t border-slate-100 leading-relaxed">
              Ilmiy hamkorlik, startap tashabbuslar, DGU yoki platforma bo‘yicha savollar uchun yuqoridagi aloqa kanallari orqali murojaat qilishingiz mumkin.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
};
