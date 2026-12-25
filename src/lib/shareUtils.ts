/**
 * Deep-linking and Social Share Utilities
 * Provides reliable shareable links for Telegram, clipboard copy, and browser history sync.
 */

import type { OlympiadTest } from '../types';

export type ShareEntityType =
  | 'event'
  | 'announcement'
  | 'project'
  | 'student'
  | 'direction'
  | 'verify'
  | 'section'
  | 'club'
  | 'togaraklar'
  | 'olympiad'
  | 'scholarship'
  | 'author';

const UZBEK_CYRILLIC_MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j',
  з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
  п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu',
  я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h',
};

/**
 * Converts Uzbek Latin (including o‘, g‘, sh, ch, apostrophes) and Cyrillic titles
 * into clean, lowercase ASCII kebab-case slugs with single hyphens only.
 */
export function slugifyUzbek(input?: string | null, maxLen = 65): string {
  const raw = String(input || '').trim().toLowerCase();
  if (!raw) return '';

  // Normalize Uzbek modifiers/apostrophes and Turkish ş/ç/ğ/ı/ö/ü if pasted
  let normalized = raw
    .replace(/o[\u2018\u2019\u02BB\u02BC'`]/g, 'o')
    .replace(/g[\u2018\u2019\u02BB\u02BC'`]/g, 'g')
    .replace(/[\u2018\u2019\u02BB\u02BC'`"]/g, '')
    .replace(/ş/g, 'sh')
    .replace(/ç/g, 'ch')
    .replace(/ğ/g, 'g')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u');

  let out = '';
  for (const ch of normalized) {
    out += UZBEK_CYRILLIC_MAP[ch] !== undefined ? UZBEK_CYRILLIC_MAP[ch] : ch;
  }

  // Replace non-alphanumeric chars with single hyphen (guaranteeing "--" never appears inside the slug)
  out = out
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');

  if (out.length > maxLen) {
    const sliced = out.slice(0, maxLen);
    const lastDash = sliced.lastIndexOf('-');
    out = (lastDash >= Math.floor(maxLen * 0.5) ? sliced.slice(0, lastDash) : sliced).replace(/-+$/g, '');
  }

  return out;
}

/**
 * Builds a collision-free "sarlavha--id" URL segment so IDs containing single hyphens remain lossless.
 */
export function buildEntitySlug(title: string | undefined | null, id: string): string {
  const cleanId = String(id || '').trim();
  const encodedId = encodeURIComponent(cleanId);
  const slug = slugifyUzbek(title);
  return slug ? `${slug}--${encodedId}` : encodedId;
}

/**
 * Extracts the exact database ID from either a "sarlavha--id" slug or a legacy plain "id".
 */
export function extractIdFromSlug(rawParam?: string | null): string {
  const raw = String(rawParam || '').trim();
  if (!raw) return '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const sepIndex = decoded.lastIndexOf('--');
  if (sepIndex !== -1) {
    const candidate = decoded.slice(sepIndex + 2).trim();
    if (candidate) return candidate;
  }
  return decoded;
}

/**
 * Returns a universal, permanent public URL for any entity or section.
 * Works flawlessly across Telegram, WhatsApp, SMS, search engines, and direct browser visits.
 */
export function getShareUrl(type: ShareEntityType, idOrSlug?: string, title?: string): string {
  const origin = typeof window !== 'undefined' && window.location.origin
    ? window.location.origin
    : '';

  if (!idOrSlug) {
    if (type === 'togaraklar') return `${origin}/#togaraklar`;
    if (type === 'olympiad') return `${origin}/#olimpiadalar`;
    if (type === 'author') return `${origin}/muallif`;
    return `${origin}/#${type}`;
  }

  const trimmedId = idOrSlug.trim();
  const encodedId = encodeURIComponent(trimmedId);
  const slugSegment = title ? buildEntitySlug(title, trimmedId) : encodedId;

  switch (type) {
    case 'event':
      return `${origin}/tadbir/${slugSegment}`;
    case 'announcement':
      return `${origin}/elon/${slugSegment}`;
    case 'project':
      return `${origin}/#project/${encodedId}`;
    case 'student':
      return title ? `${origin}/talaba/${slugSegment}` : `${origin}/#student/${encodedId}`;
    case 'direction':
      return `${origin}/#direction/${encodedId}`;
    case 'verify':
      return `${origin}/#verify/${encodedId}`;
    case 'club':
      return `${origin}/#club/${encodedId}`;
    case 'olympiad':
      return `${origin}/olimpiada/${slugSegment}`;
    case 'scholarship':
      return `${origin}/stipendiya/${slugSegment}`;
    case 'author':
      return `${origin}/muallif`;
    case 'togaraklar':
      return `${origin}/#togaraklar`;
    case 'section':
      return `${origin}/#${encodedId}`;
    default:
      return `${origin}/#${type}/${encodedId}`;
  }
}

/**
 * Copies the link to the user's clipboard safely and returns a boolean success status.
 */
export async function copyShareLink(url: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch (err) {
    console.warn('Clipboard API error, trying fallback:', err);
  }

  // Fallback for older browsers / iframe restrictions
  try {
    const textArea = document.createElement('textarea');
    textArea.value = url;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);
    return successful;
  } catch (err) {
    console.error('Fallback clipboard copy failed:', err);
    return false;
  }
}

export interface TelegramShareOptions {
  title: string;
  url: string;
  category?: string;
  details?: string[];
  extraText?: string;
}

/**
 * Opens Telegram Web / Telegram Desktop share dialog with nicely formatted message.
 */
export function shareToTelegram(options: TelegramShareOptions): void {
  const lines: string[] = [];

  if (options.category) {
    lines.push(`📌 ${options.category.toUpperCase()}`);
    lines.push('');
  }

  lines.push(`📢 ${options.title}`);

  if (options.details && options.details.length > 0) {
    lines.push('');
    for (const d of options.details) {
      if (d && d.trim()) {
        lines.push(d.trim());
      }
    }
  }

  if (options.extraText && options.extraText.trim()) {
    lines.push('');
    lines.push(options.extraText.trim());
  }

  lines.push('');
  lines.push('🏛 Toshkent kimyo-texnologiya instituti Yangiyer filiali');
  lines.push('🎓 Iqtidorli talabalar ilmiy-innovatsion platformasi');
  lines.push('👉 Batafsil ma\'lumot va ro‘yxatdan o‘tish:');

  const fullText = lines.join('\n');
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(options.url)}&text=${encodeURIComponent(fullText)}`;

  if (typeof window !== 'undefined') {
    window.open(telegramUrl, '_blank', 'noopener,noreferrer');
  }
}

function formatDateForShare(iso?: string): string {
  if (!iso) return 'Belgilanmagan';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat('uz-UZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export interface OlympiadShareInput {
  id: string;
  title: string;
  subject: string;
  description?: string;
  mode: 'official' | 'practice';
  startTime: string;
  endTime: string;
  durationMinutes: number;
  questionCount: number;
  totalPoints: number;
  passingScorePercent: number;
  eligibleCourses?: number[];
  eligibleDirections?: string[];
}

export function buildOlympiadTelegramDetails(olympiad: OlympiadShareInput): string[] {
  const details: string[] = [
    `📚 Fan: ${olympiad.subject}`,
    `📝 Savollar: ${olympiad.questionCount} ta • ⏱ Vaqt: ${olympiad.durationMinutes} daqiqa`,
    `🎯 Maksimal ball: ${olympiad.totalPoints} ball (O‘tish: ${olympiad.passingScorePercent}%)`,
    `🗓 Boshlanishi: ${formatDateForShare(olympiad.startTime)}`,
    `⏳ Tugashi: ${formatDateForShare(olympiad.endTime)}`,
  ];

  if (olympiad.eligibleCourses && olympiad.eligibleCourses.length > 0) {
    details.push(`🎓 Kurslar: ${olympiad.eligibleCourses.map(c => `${c}-kurs`).join(', ')}`);
  }
  if (olympiad.eligibleDirections && olympiad.eligibleDirections.length > 0) {
    const dirsText =
      olympiad.eligibleDirections.length > 2
        ? `${olympiad.eligibleDirections.slice(0, 2).join(', ')} va yana ${olympiad.eligibleDirections.length - 2} ta yo‘nalish`
        : olympiad.eligibleDirections.join(', ');
    details.push(`🏛 Yo‘nalish: ${dirsText}`);
  }

  return details;
}

/**
 * Builds a complete, ready-to-publish Telegram channel post (with clickable link).
 */
export function buildOlympiadTelegramPost(olympiad: OlympiadShareInput | OlympiadTest, customUrl?: string): string {
  const shareUrl = customUrl || getShareUrl('olympiad', olympiad.id, olympiad.title);
  const category =
    olympiad.mode === 'practice'
      ? '📝 ONLINE MASHQ TESTI'
      : '🏆 ONLINE FAN OLIMPIADASI';

  const lines: string[] = [
    category,
    '',
    `📢 ${olympiad.title}`,
    '',
    ...buildOlympiadTelegramDetails(olympiad),
  ];

  if (olympiad.description && olympiad.description.trim()) {
    const shortDesc = olympiad.description.trim();
    lines.push('');
    lines.push(shortDesc.length > 200 ? `${shortDesc.slice(0, 197)}...` : shortDesc);
  }

  lines.push('');
  lines.push('🏛 Toshkent kimyo-texnologiya instituti Yangiyer filiali');
  lines.push('🎓 Iqtidorli talabalar ilmiy-innovatsion platformasi');
  lines.push('👇 Testni boshlash va qatnashish uchun havola:');
  lines.push(shareUrl);

  return lines.join('\n');
}

export function shareOlympiadToTelegram(olympiad: OlympiadShareInput | OlympiadTest, customUrl?: string): void {
  const shareUrl = customUrl || getShareUrl('olympiad', olympiad.id, olympiad.title);
  shareToTelegram({
    title: olympiad.title,
    url: shareUrl,
    category: olympiad.mode === 'practice' ? 'Online mashq testi' : 'Online fan olimpiadasi',
    details: buildOlympiadTelegramDetails(olympiad),
    extraText: olympiad.description ? olympiad.description.slice(0, 180) : '',
  });
}

