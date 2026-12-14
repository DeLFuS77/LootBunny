import type { Lang, Price } from './api';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const localeOf = (lang: Lang) => (lang === 'es' ? 'es-ES' : 'en-US');

/** A price in its own currency: no conversion, ever. */
export function formatPrice(price: Price, lang: Lang): string {
  return new Intl.NumberFormat(localeOf(lang), { style: 'currency', currency: price.currency }).format(
    price.amount / 100,
  );
}

/** 24-hour clock time, like 17:05. */
export function formatTime(at: number, lang: Lang): string {
  return new Date(at).toLocaleTimeString(localeOf(lang), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

/** Today's events show their time; older ones their day. */
export function formatWhen(at: number, now: number, lang: Lang): string {
  const date = new Date(at);
  if (date.toDateString() === new Date(now).toDateString()) return formatTime(at, lang);
  return date.toLocaleDateString(localeOf(lang), { day: 'numeric', month: 'short' });
}

/** "2 minutes ago", "hace 2 minutos". */
export function formatAgo(at: number, now: number, lang: Lang): string {
  const rtf = new Intl.RelativeTimeFormat(localeOf(lang), { numeric: 'auto' });
  const seconds = Math.round((at - now) / 1000);
  if (Math.abs(seconds) < 60) return rtf.format(0, 'minute');
  const minutes = Math.round(seconds / 60);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(hours / 24), 'day');
}

/** How long an offer has left: hours under a day, the weekday within a week, days after that. */
export function endsIn(
  endsAt: number,
  now: number,
  lang: Lang,
): { kind: 'hours' | 'day' | 'days'; n: number; day: string } {
  const left = endsAt - now;
  const day = new Date(endsAt).toLocaleDateString(localeOf(lang), { weekday: 'long' });
  if (left < DAY) return { kind: 'hours', n: Math.max(1, Math.floor(left / HOUR)), day };
  if (left < 7 * DAY) return { kind: 'day', n: 0, day };
  return { kind: 'days', n: Math.floor(left / DAY), day };
}

/** "11 h 58 min" until the next round. */
export function formatCountdown(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

export function joinList(items: string[], lang: Lang): string {
  return new Intl.ListFormat(localeOf(lang), { type: 'conjunction' }).format(items);
}
