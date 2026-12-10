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
  | 'olympiad';

/**
 * Returns a universal, permanent public URL for any entity or section.
 * Works flawlessly across Telegram, WhatsApp, SMS, and direct browser visits.
 */
export function getShareUrl(type: ShareEntityType, idOrSlug?: string): string {
  const origin = typeof window !== 'undefined' && window.location.origin
    ? window.location.origin
    : '';

  if (!idOrSlug) {
    if (type === 'togaraklar') return `${origin}/#togaraklar`;
    if (type === 'olympiad') return `${origin}/#olimpiadalar`;
    return `${origin}/#${type}`;
  }

  const encodedId = encodeURIComponent(idOrSlug.trim());

  switch (type) {
    case 'event':
      return `${origin}/#event/${encodedId}`;
    case 'announcement':
      return `${origin}/#announcement/${encodedId}`;
    case 'project':
      return `${origin}/#project/${encodedId}`;
    case 'student':
      return `${origin}/#student/${encodedId}`;
    case 'direction':
      return `${origin}/#direction/${encodedId}`;
    case 'verify':
      return `${origin}/#verify/${encodedId}`;
    case 'club':
      return `${origin}/#club/${encodedId}`;
    case 'olympiad':
      return `${origin}/#olympiad/${encodedId}`;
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
  const shareUrl = customUrl || getShareUrl('olympiad', olympiad.id);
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
  const shareUrl = customUrl || getShareUrl('olympiad', olympiad.id);
  shareToTelegram({
    title: olympiad.title,
    url: shareUrl,
    category: olympiad.mode === 'practice' ? 'Online mashq testi' : 'Online fan olimpiadasi',
    details: buildOlympiadTelegramDetails(olympiad),
    extraText: olympiad.description ? olympiad.description.slice(0, 180) : '',
  });
}

