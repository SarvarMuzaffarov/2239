export interface CalendarBadge {
  day: string;
  month: string;
  year?: string;
}

const UZ_SHORT_MONTHS = [
  'YAN',
  'FEV',
  'MAR',
  'APR',
  'MAY',
  'IYN',
  'IYL',
  'AVG',
  'SEN',
  'OKT',
  'NOY',
  'DEK',
];

const UZ_MONTH_MAP: Record<string, number> = {
  yanvar: 0,
  yan: 0,
  fevral: 1,
  fev: 1,
  mart: 2,
  mar: 2,
  aprel: 3,
  apr: 3,
  may: 4,
  iyun: 5,
  iyn: 5,
  iyul: 6,
  iyl: 6,
  avgust: 7,
  avg: 7,
  sentabr: 8,
  sentyabr: 8,
  sen: 8,
  oktabr: 9,
  oktyabr: 9,
  okt: 9,
  noyabr: 10,
  noy: 10,
  dekabr: 11,
  dek: 11,
};

export function parseDateTimestamp(raw?: string, time?: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Handle YYYY-MM-DD directly with optional HH:MM
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const tMatch = (time || '').match(/(\d{1,2}):(\d{2})/);
    const hh = tMatch ? Math.min(23, Number(tMatch[1])) : 9;
    const mm = tMatch ? Math.min(59, Number(tMatch[2])) : 0;
    const dt = new Date(Number(y), Number(m) - 1, Number(d), hh, mm, 0);
    return Number.isNaN(dt.getTime()) ? null : dt.getTime();
  }

  // Handle DD.MM.YYYY
  const dotMatch = trimmed.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (dotMatch) {
    const [, d, m, y] = dotMatch;
    const tMatch = (time || '').match(/(\d{1,2}):(\d{2})/);
    const hh = tMatch ? Math.min(23, Number(tMatch[1])) : 9;
    const mm = tMatch ? Math.min(59, Number(tMatch[2])) : 0;
    const dt = new Date(Number(y), Number(m) - 1, Number(d), hh, mm, 0);
    return Number.isNaN(dt.getTime()) ? null : dt.getTime();
  }

  // Standard ISO datetime string
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return parsed;

  // Uzbek textual date like "24 dekabr 2026"
  const lower = trimmed.toLowerCase();
  const uzMatch = lower.match(/(\d{1,2})\s+([a-z‘’']+)\s*(\d{4})?/);
  if (uzMatch) {
    const day = Number(uzMatch[1]);
    const monthKey = uzMatch[2].replace(/[^a-z]/g, '');
    const monthIdx = UZ_MONTH_MAP[monthKey];
    if (monthIdx !== undefined) {
      const year = uzMatch[3] ? Number(uzMatch[3]) : new Date().getFullYear();
      const dt = new Date(year, monthIdx, day, 9, 0, 0);
      return Number.isNaN(dt.getTime()) ? null : dt.getTime();
    }
  }

  return null;
}

export function extractCalendarBadge(raw?: string): CalendarBadge | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ts = parseDateTimestamp(trimmed);
  if (ts !== null) {
    const d = new Date(ts);
    return {
      day: String(d.getDate()).padStart(2, '0'),
      month: UZ_SHORT_MONTHS[d.getMonth()] || '',
      year: String(d.getFullYear()),
    };
  }

  return null;
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isExpired: boolean;
}

export function getCountdownParts(targetMs: number, nowMs: number): CountdownParts {
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, isExpired: true };
  }
  const totalSec = Math.floor(diff / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { days, hours, minutes, seconds, isExpired: false };
}
