// A spreadsheet's date is a number of days: 45285.5 is noon on 25 December 2023 (24.12.2026). Two calendars exist. Most files
// count from 1900 and know a 29 February 1900 that never was, so that day 60 is that day and all later ones are right again;
// files from old Macs count from 1904. The file says which one, and four years lie between them.
// Owns: the way from that number to day and hour, its rounding, and drawing it by the signs of a format. Never: the time zone
// of the PC (a cell has none), or a date before 1900.

import type { Section, Sign } from './format-code.ts';
import { namesOf, type Language } from './language.ts';

export interface Moment { year: number; month: number; day: number; weekday: number; hour: number; minute: number; second: number; split: number }

const DAY = 86_400_000;
const LAST = 2_958_465; // 31.12.9999

/** `places`: digits of a second that will be drawn; undefined when only the day is. */
export function momentOf(serial: number, date1904: boolean, places?: number): Moment | undefined {
  if (!Number.isFinite(serial)) return undefined;
  const unit = places === undefined ? 0.1 : 1000 / 10 ** places; // milliseconds; a day alone only loses the computer's own error
  let day = Math.floor(serial);
  let rest = Math.round(((serial - day) * DAY) / unit) * unit;
  if (rest >= DAY) { day++; rest -= DAY; }
  if (date1904) day += 1462;
  if (day < 0 || day > LAST) return undefined;
  rest = Math.round(rest);
  const time = { hour: Math.floor(rest / 3_600_000), minute: Math.floor(rest / 60_000) % 60, second: Math.floor(rest / 1000) % 60, split: rest % 1000 };
  const weekday = (day + 6) % 7;
  // the days Excel counts and no calendar has
  if (!date1904 && day === 60) return { year: 1900, month: 2, day: 29, weekday, ...time };
  if (!date1904 && day === 0) return { year: 1900, month: 1, day: 0, weekday, ...time };
  const date = new Date(Date.UTC(1899, 11, day < 60 ? 31 : 30) + day * DAY);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(), weekday, ...time };
}

/** `serial` by the signs of `section`; undefined when it is no date this calendar has. */
export function drawMoment(section: Section, serial: number, date1904: boolean, language: Language): string | undefined {
  const { signs } = section;
  if (section.system) return systemMoment(section.system, serial, date1904, language);
  const timed = signs.some((sign) => sign.kind === 'half' || sign.kind === 'split' || (sign.kind === 'time' && 'hns'.includes(sign.unit)));
  const places = signs.reduce((most, sign) => (sign.kind === 'split' ? Math.max(most, sign.size) : most), 0);
  if (signs.some((sign) => sign.kind === 'time' && sign.whole)) return drawSpan(signs, serial, places, language);
  const moment = momentOf(serial, date1904, timed ? places : undefined);
  if (!moment) return undefined;
  const noon = signs.some((sign) => sign.kind === 'half');
  const tag = section.language ?? language.tag;
  return signs.map((sign) => {
    switch (sign.kind) {
      case 'words': return sign.text;
      case 'over': return language.dateMark;
      case 'split': return language.decimal + parts(moment.split, sign.size);
      case 'half': return (moment.hour < 12 ? 'AM' : 'PM').slice(0, sign.short ? 1 : 2);
      case 'time': return unitText(sign, moment, noon, tag);
      default: return '';
    }
  }).join('');
}

function unitText(sign: Extract<Sign, { kind: 'time' }>, moment: Moment, noon: boolean, tag: string): string {
  switch (sign.unit) {
    case 'y': return sign.size < 3 ? two(moment.year % 100) : String(moment.year);
    case 'm':
      if (sign.size < 3) return pad(moment.month, sign.size);
      return sign.size === 3 ? namesOf(tag, 'month', 'short')[moment.month - 1] : sign.size === 5 ? namesOf(tag, 'month', 'long')[moment.month - 1][0] : namesOf(tag, 'month', 'long')[moment.month - 1];
    case 'd':
      return sign.size < 3 ? pad(moment.day, sign.size) : namesOf(tag, 'weekday', sign.size === 3 ? 'short' : 'long')[moment.weekday];
    case 'h': return pad(noon ? moment.hour % 12 || 12 : moment.hour, sign.size);
    case 'n': return pad(moment.minute, sign.size);
    default: return pad(moment.second, sign.size);
  }
}

/** Hours that count on past a day: 1.5 days are 36:00:00. */
function drawSpan(signs: Sign[], days: number, places: number, language: Language): string | undefined {
  if (!Number.isFinite(days) || Math.abs(days) > 1e8) return undefined;
  const unit = 1000 / 10 ** places;
  const all = Math.round(Math.round((Math.abs(days) * DAY) / unit) * unit);
  const each = { h: 3_600_000, n: 60_000, s: 1000 };
  const text = signs.map((sign) => {
    if (sign.kind === 'words') return sign.text;
    if (sign.kind === 'split') return language.decimal + parts(all % 1000, sign.size);
    if (sign.kind !== 'time' || !(sign.unit in each)) return '';
    const unitSize = each[sign.unit as 'h'];
    const count = Math.floor(all / unitSize);
    return pad(sign.whole ? count : count % (sign.unit === 'h' ? 24 : 60), sign.size);
  }).join('');
  return days < 0 && all > 0 ? `-${text}` : text;
}

/** The PC's own long date (Montag, 25. Dezember 2023) or time. */
function systemMoment(what: 'date' | 'time', serial: number, date1904: boolean, language: Language): string | undefined {
  const moment = momentOf(serial, date1904, what === 'time' ? 0 : undefined);
  if (!moment) return undefined;
  const at = Date.UTC(moment.year, moment.month - 1, moment.day, moment.hour, moment.minute, moment.second);
  const options: Intl.DateTimeFormatOptions = what === 'time'
    ? { hour: language.tag === 'en-US' ? 'numeric' : '2-digit', minute: '2-digit', second: '2-digit' }
    : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  return new Intl.DateTimeFormat(language.tag, { ...options, timeZone: 'UTC' }).format(at);
}

const pad = (value: number, size: number): string => (size > 1 ? two(value) : String(value));
const two = (value: number): string => String(value).padStart(2, '0');
const parts = (milliseconds: number, size: number): string => String(milliseconds).padStart(3, '0').slice(0, size);
