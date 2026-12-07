// Formatting helpers for times, dates, sizes and short texts (also an agent's live note: a bare tool
// name reads as what it does, workNote). Display words follow the profile, region follows the browser.
// Owns: display formatting only. Never: parses user input into dates (schedules do that).

import { computed } from '@preact/signals';
import { browserLanguage, language, type UiLanguage } from './i18n.ts';
import { toolDoing } from '../../shared/text/step-label.ts';

/** UI wording with the region of the browser locale (e.g. English in Austria keeps a 24 h clock). */
export function uiLocale(browser: string | undefined, words: UiLanguage = 'en'): string {
  try {
    const region = browser ? new Intl.Locale(browser).maximize().region : undefined;
    if (region) return Intl.DateTimeFormat.supportedLocalesOf(`${words}-${region}`).length ? `${words}-${region}` : words;
  } catch { /* malformed tag */ }
  return words;
}

const formatters = computed(() => {
  const words = language.value;
  const locale = uiLocale(browserLanguage(), words);
  const clock = words === 'de' ? { hourCycle: 'h23' as const } : {};
  const hours = { hour: '2-digit', minute: '2-digit', ...clock } as const;
  const date = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options);
  return {
    locale,
    time: date(hours),
    weekdayTime: date({ weekday: 'short', ...hours }),
    timeWithSeconds: date({ ...hours, second: '2-digit' }),
    weekday: date({ weekday: 'short' }),
    date: date({ day: '2-digit', month: '2-digit' }),
    full: date({ dateStyle: 'medium', timeStyle: 'short', ...clock }),
    reset: date({ day: 'numeric', month: 'short', ...hours }),
    dayMonth: date({ day: 'numeric', month: words === 'de' ? 'long' : 'short' }),
    relative: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }),
  };
});

export const weekdayTime = (ms: number): string => formatters.value.weekdayTime.format(ms);
export const timeWithSeconds = (ms: number): string => formatters.value.timeWithSeconds.format(ms);
/** The region's clock has AM/PM: a time-only slot needs wider room (call.css). */
export const clock12 = (): boolean => /^h1[12]$/.test(formatters.value.time.resolvedOptions().hourCycle ?? '');

const DAY = 86_400_000;

function startOfDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** "14:05" */
export function time(ms: number): string {
  return formatters.value.time.format(ms);
}

/** Full date and time for tooltips. */
export function fullDate(ms: number): string {
  return formatters.value.full.format(ms);
}

/** List-row time: today → "14:05", yesterday → "Yesterday", this week → "Mon", else "12.10". */
export function listTime(ms: number | undefined, now = Date.now()): string {
  if (!ms) return '';
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / DAY);
  if (days <= 0) return formatters.value.time.format(ms);
  if (days === 1) return formatters.value.relative.format(-1, 'day').replace(/^./, (c) => c.toUpperCase());
  if (days < 7) return formatters.value.weekday.format(ms);
  return formatters.value.date.format(ms);
}

/** A moment in a short log, said once: today "19:57", any other day the date with the time, "16.11. 19:57". */
export function logTime(ms: number, now = Date.now()): string {
  return startOfDay(ms) === startOfDay(now) ? formatters.value.time.format(ms) : `${formatters.value.date.format(ms)} ${formatters.value.time.format(ms)}`;
}

/** "in 3 h", "5 min ago" … */
export function relative(ms: number, now = Date.now()): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  if (abs < 60_000) return formatters.value.relative.format(0, 'second');
  if (abs < 3_600_000) return formatters.value.relative.format(Math.round(diff / 60_000), 'minute');
  if (abs < DAY) return formatters.value.relative.format(Math.round(diff / 3_600_000), 'hour');
  return formatters.value.relative.format(Math.round(diff / DAY), 'day');
}

/**
 * "tomorrow", "in 2 days", "yesterday" by calendar days – a moment 27 h ahead on Tuesday night is Thursday:
 * "in 2 days", never the rounded "tomorrow" of relative().
 */
export function relativeDay(ms: number, now = Date.now()): string {
  return formatters.value.relative.format(Math.round((startOfDay(ms) - startOfDay(now)) / DAY), 'day');
}

/** "30 Oct" – a day without its time, the month as a word (the reset dates' style) */
export function dayMonth(ms: number): string {
  return formatters.value.dayMonth.format(ms);
}

/** "20 Oct, 14:27" */
export function resetTime(ms: number): string {
  return formatters.value.reset.format(ms);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Markdown's backslash escapes (CommonMark: ASCII punctuation), kept aside while markup is stripped. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
/** Private-use stand-ins for escaped characters (U+E000 + the character's code). */
const KEPT = 0xe000;

/**
 * One-line plain preview of markdown text: fences, images and markup stripped, links as their text,
 * escapes resolved ("\[18:21]" → "[18:21]"); an underscore or asterisk inside a word stays
 * ("task_1m5z…"), only emphasis around words goes.
 */
export function plainPreview(markdown: string, max = 140): string {
  const text = markdown
    .replace(ESCAPED, (_, char: string) => String.fromCharCode(KEPT + char.charCodeAt(0)))
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[*+][ \t]+)/gm, '')
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}])[*_](?=\S)(.*?\S)[*_](?![\p{L}\p{N}])/gu, '$1$2')
    .replace(/\*{2,}|`+/g, '')
    .replace(/\|/g, ' ')
    .replace(/[-]/g, (char) => String.fromCharCode(char.charCodeAt(0) - KEPT))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(formatters.value.locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}


/**
 * An agent's live note as a person reads it: a bare tool name ("bash", "browser.show", "Browser show")
 * becomes what the agent does ("running a command", "showing a page" – C5: never 'bash'); any other note
 * stays as written. The words are the run line's (shared/text/step-label.ts toolDoing), so a chat's
 * header and its run lines say the same.
 */
export function workNote(note: string): string {
  return toolDoing(note) ?? note.trim();
}
