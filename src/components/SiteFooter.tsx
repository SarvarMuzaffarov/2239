import React, { useState, useEffect } from 'react';
import {
  GraduationCap,
  Phone,
  Send,
  Mail,
  MapPin,
  Clock,
  Globe,
  Settings,
  ShieldCheck,
  ExternalLink,
  User,
  ChevronRight,
} from 'lucide-react';
import type { SiteFooterSettings } from '../types';
import { DEFAULT_SITE_FOOTER_SETTINGS } from '../services/firestoreService';

interface Props {
  settings?: SiteFooterSettings | null;
  isSuperAdmin?: boolean;
  onOpenSettings?: () => void;
  onNavigateSection?: (sectionId: string) => void;
  onOpenVerifyModal?: () => void;
  onOpenAuthorPage?: () => void;
  isPreview?: boolean;
}

export function formatTelegramHref(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  if (/^t\.me\//i.test(val)) return `https://${val}`;
  return `https://t.me/${val.replace(/^@+/, '')}`;
}

export function formatTelegramLabel(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  const match = val.match(/(?:https?:\/\/)?t\.me\/([^/?#]+)/i);
  if (match?.[1]) return `@${match[1]}`;
  return val.startsWith('@') ? val : `@${val}`;
}

export function formatWebsiteHref(raw?: string): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  return `https://${val}`;
}

export const SiteFooter: React.FC<Props> = ({
  settings,
  isSuperAdmin = false,
  onOpenSettings,
  onNavigateSection,
  onOpenVerifyModal,
  onOpenAuthorPage,
  isPreview = false,
}) => {
  const data: SiteFooterSettings = {
    ...DEFAULT_SITE_FOOTER_SETTINGS,
    ...(settings || {}),
  };

  const [imgFailed, setImgFailed] = useState(false);
  const [imgRetryCount, setImgRetryCount] = useState(0);

  useEffect(() => {
    setImgFailed(false);
    setImgRetryCount(0);
  }, [data.authorPhotoUrl]);

  const effectiveAuthorPhotoSrc = (() => {
    const raw = (data.authorPhotoUrl || '').trim();
    if (!raw) return '';
    if (imgRetryCount === 0 || raw.startsWith('data:')) return raw;
    const sep = raw.includes('?') ? '&' : '?';
    return `${raw}${sep}r=${imgRetryCount}`;
  })();

  const telegramHref = formatTelegramHref(data.telegramUrl);
  const telegramLabel = formatTelegramLabel(data.telegramUrl);
  const websiteHref = formatWebsiteHref(data.websiteUrl);
  const phoneHref = data.phone ? `tel:${data.phone.replace(/[^\d+]/g, '')}` : '';

  const authorInitials = (data.authorName || data.organizationName || 'IT')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(w => w.charAt(0).toUpperCase())
    .join('');

  const showAuthor = data.showAuthorCard !== false;

  useEffect(() => {
    if (isPreview || typeof document === 'undefined' || !showAuthor || !data.authorName) return;
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://www.iqtidorlitalabalar.uz';
    const rawPhoto = (data.authorPhotoUrl || '').trim();
    const resolvedImage =
      rawPhoto.startsWith('/') ? `${origin}${rawPhoto}` : rawPhoto;
    const scriptId = 'author-person-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = scriptId;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }
    const personSchema: Record<string, any> = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: data.authorName,
      ...(data.authorTitle ? { jobTitle: data.authorTitle } : {}),
      ...(data.authorBio ? { description: data.authorBio } : {}),
      ...(resolvedImage && !resolvedImage.startsWith('data:') ? { image: resolvedImage } : {}),
      url: `${origin}${typeof window !== 'undefined' ? window.location.pathname : '/'}`,
      ...(telegramHref ? { sameAs: [telegramHref] } : {}),
      ...(data.organizationName
        ? {
            worksFor: {
              '@type': 'EducationalOrganization',
              name: data.organizationName,
            },
          }
        : {}),
    };
    scriptEl.textContent = JSON.stringify(personSchema);
  }, [
    isPreview,
    showAuthor,
    data.authorName,
    data.authorTitle,
    data.authorBio,
    data.authorPhotoUrl,
    data.organizationName,
    telegramHref,
  ]);

  return (
    <footer
      id={isPreview ? undefined : 'sayt-haqida-aloqa'}
      className={
        isPreview
          ? 'bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs'
          : 'bg-white border-t border-slate-200 mt-12'
      }
    >
      <div className={isPreview ? 'p-6 sm:p-8' : 'w-full max-w-[100rem] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12'}>
        <div
          className={`grid grid-cols-1 gap-8 ${
            showAuthor ? 'md:grid-cols-2 lg:grid-cols-12' : 'md:grid-cols-2 lg:grid-cols-8'
          }`}
        >
          {/* COLUMN 1: ORGANIZATION & PLATFORM */}
          <div className={showAuthor ? 'lg:col-span-4 space-y-4' : 'lg:col-span-4 space-y-4'}>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-900 text-white flex items-center justify-center shrink-0 shadow-xs">
                <GraduationCap className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-slate-900 leading-snug">
                  {data.organizationName}
                </h4>
                {data.departmentName && (
                  <p className="text-xs font-medium text-blue-900 mt-0.5 leading-snug">
                    {data.departmentName}
                  </p>
                )}
              </div>
            </div>

            {data.platformDescription && (
              <p className="text-xs text-slate-600 leading-relaxed">
                {data.platformDescription}
              </p>
            )}

            {!isPreview && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-semibold text-slate-600">
                {onNavigateSection && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigateSection('tadbirlar')}
                      className="hover:text-blue-900 transition-colors cursor-pointer"
                    >
                      Tadbirlar
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateSection('togaraklar')}
                      className="hover:text-blue-900 transition-colors cursor-pointer"
                    >
                      To‘garaklar
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateSection('yonalishlar')}
                      className="hover:text-blue-900 transition-colors cursor-pointer"
                    >
                      Yo‘nalishlar
                    </button>
                  </>
                )}
                {onOpenVerifyModal && (
                  <button
                    type="button"
                    onClick={onOpenVerifyModal}
                    className="inline-flex items-center gap-1 text-blue-900 hover:underline cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Sertifikat tekshirish</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* COLUMN 2: CONTACT DETAILS */}
          <div className={showAuthor ? 'lg:col-span-3 space-y-3.5' : 'lg:col-span-4 space-y-3.5'}>
            <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Aloqa ma’lumotlari
            </h5>

            <div className="space-y-2.5 text-xs text-slate-600">
              {data.phone && (
                <a
                  href={phoneHref}
                  className="flex items-center gap-2.5 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-7 h-7 rounded-lg bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Phone className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-semibold tabular-nums">{data.phone}</span>
                </a>
              )}

              {telegramHref && (
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 text-slate-700 hover:text-sky-700 transition-colors group"
                >
                  <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                    <Send className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-semibold">{telegramLabel}</span>
                  <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-sky-600" />
                </a>
              )}

              {data.email && (
                <a
                  href={`mailto:${data.email}`}
                  className="flex items-center gap-2.5 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-7 h-7 rounded-lg bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Mail className="w-3.5 h-3.5" />
                  </span>
                  <span className="truncate">{data.email}</span>
                </a>
              )}

              {websiteHref && (
                <a
                  href={websiteHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2.5 text-slate-700 hover:text-blue-900 transition-colors group"
                >
                  <span className="w-7 h-7 rounded-lg bg-slate-100 group-hover:bg-blue-50 text-slate-600 group-hover:text-blue-900 flex items-center justify-center shrink-0 transition-colors">
                    <Globe className="w-3.5 h-3.5" />
                  </span>
                  <span className="truncate">{data.websiteUrl}</span>
                  <ExternalLink className="w-3 h-3 text-slate-400" />
                </a>
              )}

              {data.address && (
                <div className="flex items-start gap-2.5 text-slate-600">
                  <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                    <MapPin className="w-3.5 h-3.5" />
                  </span>
                  <span className="pt-1 leading-snug">{data.address}</span>
                </div>
              )}

              {data.workHours && (
                <div className="flex items-center gap-2.5 text-slate-600">
                  <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </span>
                  <span>{data.workHours}</span>
                </div>
              )}

              {!data.phone && !telegramHref && !data.email && !websiteHref && !data.address && (
                <p className="text-slate-400 italic">Aloqa ma’lumotlari hali kiritilmagan.</p>
              )}
            </div>
          </div>

          {/* COLUMN 3: AUTHOR / CREATOR CARD */}
          {showAuthor && (
            <div className="md:col-span-2 lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                  Platforma muallifi
                </h5>
                {isSuperAdmin && onOpenSettings && !isPreview && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200 transition-colors cursor-pointer"
                  >
                    <Settings className="w-3 h-3" />
                    <span>Tahrirlash</span>
                  </button>
                )}
              </div>

              <div
                itemScope
                itemType="https://schema.org/Person"
                className="p-5 sm:p-6 rounded-2xl bg-slate-50 border border-slate-200/90 shadow-2xs flex flex-col sm:flex-row items-center sm:items-center gap-5 sm:gap-6"
              >
                {effectiveAuthorPhotoSrc && !imgFailed ? (
                  <img
                    src={effectiveAuthorPhotoSrc}
                    itemProp="image"
                    alt={`${data.authorName || 'Platforma muallifi'}${data.organizationName ? ` — ${data.organizationName}` : ''}`}
                    onError={() => {
                      if (imgRetryCount < 1 && !effectiveAuthorPhotoSrc.startsWith('data:')) {
                        setTimeout(() => setImgRetryCount(c => c + 1), 1800);
                      } else {
                        setImgFailed(true);
                      }
                    }}
                    className="w-40 h-40 sm:w-44 sm:h-44 rounded-2xl object-cover border-2 border-white shadow-md shrink-0 bg-white"
                  />
                ) : (
                  <div className="w-40 h-40 sm:w-44 sm:h-44 rounded-2xl bg-blue-900 text-white flex items-center justify-center font-bold text-4xl shrink-0 shadow-sm">
                    {data.authorName ? authorInitials : <User className="w-16 h-16" />}
                  </div>
                )}

                <div className="min-w-0 flex-1 w-full text-center sm:text-left space-y-1.5">
                  <div itemProp="name" className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                    {data.authorName || 'Muallif nomi kiritilmagan'}
                  </div>
                  {data.authorTitle && (
                    <div itemProp="jobTitle" className="text-xs sm:text-sm font-semibold text-blue-900 leading-snug">
                      {data.authorTitle}
                    </div>
                  )}
                  {data.authorBio && (
                    <p itemProp="description" className="text-xs sm:text-sm text-slate-600 leading-relaxed pt-0.5">
                      {data.authorBio}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-2">
                    {telegramHref && (
                      <a
                        href={telegramHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-sky-50 text-sky-700 border border-sky-200 rounded-xl text-xs font-semibold transition-colors shadow-2xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Telegram</span>
                      </a>
                    )}
                    {phoneHref && (
                      <a
                        href={phoneHref}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-blue-50 text-blue-900 border border-slate-200 rounded-xl text-xs font-semibold transition-colors shadow-2xs"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Qo‘ng‘iroq</span>
                      </a>
                    )}
                    {!isPreview && (
                      <a
                        href="/muallif"
                        onClick={e => {
                          if (onOpenAuthorPage) {
                            e.preventDefault();
                            onOpenAuthorPage();
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3.5 py-1.5 bg-blue-900 hover:bg-blue-800 text-white rounded-xl text-xs font-bold transition-colors shadow-2xs"
                      >
                        <span>Batafsil</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* BOTTOM COPYRIGHT BAR */}
        <div className="mt-8 pt-5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
          <p>{data.copyrightText}</p>
          <div className="flex flex-wrap items-center gap-3">
            {isSuperAdmin && onOpenSettings && !showAuthor && !isPreview && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-lg border border-blue-200 transition-colors cursor-pointer"
              >
                <Settings className="w-3 h-3" />
                <span>Sayt ma’lumotlarini sozlash</span>
              </button>
            )}
            <span className="text-[11px] text-slate-400">
              Iqtidorli talabalar ilmiy-innovatsion platformasi
            </span>
            <span
              aria-hidden="true"
              className="text-slate-300 select-none"
            >
              ·
            </span>
            <span
              title={`Oxirgi yangilanish: ${typeof __APP_BUILT_AT__ !== 'undefined' ? __APP_BUILT_AT__ : ''}`}
              className="font-mono text-[11px] text-slate-400 tabular-nums select-all"
            >
              {typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'v1.0'}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
};
