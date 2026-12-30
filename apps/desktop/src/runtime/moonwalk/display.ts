// What stands on the display of a pad, held against what was typed there: a missed tap or digits left over from before would call a
// wrong number or send a wrong amount, and the worker would report the right one (30.12.2026).
// Owns: reading the number, comparing it, and whether a Call, Send or Next may go. Never: presses (job.ts), or types (pad.ts).

import { isFinal } from './ahead.ts';
import { digitOn, showsPad } from './pad.ts';
import type { MoonPage } from './types.ts';

/** `shown` is the number that goes out, null or missing where none can be read. `no`: never like this. `look`: once, then it may. */
export type Verdict = { go: true; shown: string | null } | { no: string } | { look: string; shown?: string };

const word = (list: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
/** Takes digits away or leaves: that is how a wrong number gets corrected, so it always goes. */
const BACK = word('delete|clear|erase|remove|backspace|reset|discard|cancel|decline|close|end|stop|löschen|entfernen|leeren|zurücksetzen|verwerfen|abbrechen|ablehnen|schließen|beenden|zurück|back|effacer|supprimer|annuler|borrar|eliminar|cancelar|apagar|cancella|elimina|annulla|wissen|verwijderen|annuleren|usuń|anuluj|sil|iptal');
/** Hands the number on to the page that sends it. */
const NEXT = word('next|review|weiter|prüfen|suivant|continuer|siguiente|continuar|seguinte|avanti|continua|volgende|doorgaan|dalej|ileri|devam');
const MONEY = /[€$£¥₺]|(?<!\p{L})(?:eur|euro|usd|chf|gbp|pln|zł|kr|sek|dkk|nok|try|tl)(?!\p{L})/giu;
/** A number as a display writes it, with a + * or # and signs between its groups. */
const NUMBER = /[+*#]?\d(?:[\d\s().,'’/*#-]*[\d*#])?/gu;

const digits = (text: string): string => text.replace(/[^\d+*#]/g, '');

/** "1.240,50" is 1240.5 and "1,240" is 1240: only the last separator with one or two digits behind it is a decimal one. */
function valueOf(text: string): number | null {
  const tight = text.replace(/[\s'’]/g, '');
  if (!/^\d[\d.,]*$/.test(tight)) return null;
  const [, whole, part = ''] = /^(0|.*?)(?:[.,](\d{1,2}|(?<=^0[.,])\d+))?$/.exec(tight) ?? [];
  return whole === undefined ? null : Number(`${whole.replace(/[.,]/g, '')}.${part || 0}`);
}

/** The same number: a phone number sign by sign, with its leading zeros; an amount by its value, 20 is "20.00 EUR". */
export function sameNumber(typed: string, shown: string): boolean {
  const money = shown.replace(MONEY, '').trim();
  if (digits(typed) === digits(money) && !/[.,]/.test(typed + money)) return true;
  if (/^0\d|[+*#]/.test(typed.trim()) || /^0\d|[+*#]/.test(money)) return false;
  const [a, b] = [valueOf(typed), valueOf(money)];
  return a !== null && a === b;
}

/** The display fills up from the cents: 2000 typed shows 20.00. */
const inCents = (typed: string, shown: string): boolean => {
  const value = valueOf(shown.replace(MONEY, '').trim());
  return /^\d+$/.test(typed) && value !== null && /[.,]\d\d$/.test(shown.replace(MONEY, '').trim()) && Math.round(value * 100) === Number(typed);
};

const numbersIn = (text: string): string[] => (text.match(NUMBER) ?? []).map((one) => one.trim());
/** Nothing but one number, with or without its currency. */
const isBare = (text: string): boolean => {
  const rest = text.replace(MONEY, '').trim();
  return numbersIn(rest).length === 1 && numbersIn(rest)[0] === rest;
};
/** The numbers a job names; "37 euros 50" is 37.50 too. */
const askedIn = (job: string): string[] => [
  ...numbersIn(job),
  ...[...job.matchAll(/(\d+)\s*(?:€|euros?|eur|dollars?|pounds?|francs?|franken)\s*(\d\d)(?!\d)/giu)].map(([, whole, part]) => `${whole}.${part}`),
];
const isZero = (text: string): boolean => /^[0.,\s]+$/.test(text.replace(MONEY, '').trim());

/** Every text of the screen that holds a digit, without the keys of the pad: what stands between things, in fields and on buttons. */
export function numberTexts(page: MoonPage, lines: readonly string[]): string[] {
  const between = lines.flatMap((line) => line.replace(/\[[^\]]*\]/g, ' | ').split(' | '));
  const things = page.order.filter((n) => digitOn(page, n) === null).flatMap((n) => [
    page.names[n] ?? '', ...(page.kinds[n] === 'field' ? [/"(.*)"/s.exec(page.state[n] ?? '')?.[1] ?? ''] : []),
  ]);
  return [...new Set([...between, ...things].map((text) => text.trim()).filter((text) => /\d/.test(text)))];
}

/** The pad's own way to take a digit back: it may go several times. */
export const takesBack = (page: MoonPage, n: number): boolean => showsPad(page) && BACK.test(page.names[n] ?? '');

/** Does this press hand on what stands on the pad? */
export const handsOn = (page: MoonPage, n: number): boolean => {
  const name = page.names[n] ?? '';
  return showsPad(page) && page.kinds[n] === '' && digitOn(page, n) === null && !BACK.test(name) && (NEXT.test(name) || isFinal(page, n));
};

/** What a job typed on a pad, and what stood on the screen before its first key. */
export class Typed {
  text = '';
  private before = new Set<string>();
  /** Something else was pressed since: a ⌫, a C, or the way to another screen. */
  private loose = false;
  private pad = '';

  /** The pad in front now. What was typed on another one does not count here: a sum from the calculator let any amount go (30.12.2026). */
  on(pad: string): void {
    if (pad !== this.pad) this.clear();
    this.pad = pad;
  }

  /** Something other than a key of `n` was pressed. */
  other(): void { this.loose = true; }

  /** A key of `n` went in. */
  key(sign: string): void { this.text += sign; this.loose = false; }

  /** Nothing typed by keys counts any more: it was handed on, or a number was written into a field as text. */
  clear(): void { this.text = ''; this.loose = false; }

  /** Another row of keys goes in now. */
  start(texts: readonly string[]): void {
    this.settle(texts);
    if (!this.text) this.before = new Set(texts);
  }

  private fresh(texts: readonly string[]): string[] { return texts.filter((text) => !this.before.has(text)); }

  /** After a ⌫ the display says how much is left. A number on it that was never typed stays a difference. */
  private settle(texts: readonly string[]): void {
    if (!this.loose || !this.text) return;
    this.loose = false;
    const shown = this.fresh(texts).filter((text) => isBare(text) && !isZero(text));
    if (!shown.length) { this.text = ''; return; }
    for (let k = this.text.length; k > 0; k--) {
      const left = this.text.slice(0, k);
      if (shown.some((text) => sameNumber(left, text))) { this.text = left; return; }
    }
  }

  /** May the press on `name` go with what the display shows? `job`: the person's words, which name the number as they want it. */
  verdict(texts: readonly string[], name: string, job: string): Verdict {
    const found = this.typedAndShown(texts, name, job);
    return 'go' in found && found.shown !== null ? asOrdered(found.shown, job) ?? found : found;
  }

  private typedAndShown(texts: readonly string[], name: string, job: string): Verdict {
    this.settle(texts);
    const { text } = this;
    const zero = texts.find((one) => isBare(one) && isZero(one));
    if (!text) {
      const there = texts.filter((one) => isBare(one) && !isZero(one));
      if (there.length) return { go: true, shown: there.length === 1 ? there[0]! : null };
      return zero ? { no: `the display shows ${zero}, nothing is typed yet` } : { look: 'nothing was typed here with n, and no number stands on the display' };
    }
    if (/[^\d\s+*#.,]/.test(text)) return { go: true, shown: null }; // a sum, not a number
    const fresh = this.fresh(texts);
    const own = numbersIn(name);
    const shown = [...fresh.filter(isBare), ...own];
    const same = shown.find((one) => sameNumber(text, one));
    if (same) return { go: true, shown: fresh.find((one) => isBare(one) && sameNumber(text, one)) ?? same };
    const cents = shown.find((one) => inCents(text, one));
    if (cents) {
      const asked = askedIn(job);
      if (asked.some((one) => sameNumber(one, cents))) return { go: true, shown: cents };
      const why = `you typed ${text}, and the display made ${cents} of it`;
      return asked.some((one) => sameNumber(text, one)) ? { no: `${why}. Clear it and type the cents too` } : { look: why };
    }
    if (shown.length) return { no: `the display shows ${shown[0]}, but you typed ${text}. Clear it, look that it is empty, and type all of it again with n` };
    if (zero) return { no: `the display still shows ${zero}, but you typed ${text}. Type it again with n` };
    const part = fresh.find((one) => numbersIn(one).some((number) => sameNumber(text, number)));
    return part ? { go: true, shown: part } : { look: `you typed ${text}, but it can't be read on the screen` };
  }
}

/**
 * The display shows what was typed, but was that what the person said? After a "." that did not land the worker once typed 37.50 as
 * 3750, in cents, and 3750 EUR went out. A hundred times too much or too little never goes. Another number may be worked out
 * or looked up, so it costs one look. Null: a number of the job, or the job names none.
 */
function asOrdered(shown: string, job: string): Verdict | null {
  const [here, asked] = [numbersIn(shown), askedIn(job)];
  if (!here.length || !asked.length || here.some((one) => asked.some((other) => sameNumber(other, one)))) return null;
  const cents = (text: string): number => Math.round((valueOf(text) ?? NaN) * 100);
  const slipped = asked.find((other) => here.some((one) => cents(one) === cents(other) * 100 || cents(one) * 100 === cents(other)));
  if (slipped === undefined) return { look: `the display shows ${shown}, and the JOB names ${asked.join(' and ')}`, shown };
  const why = `the display shows ${shown}, and the JOB says ${slipped}`;
  return /%|percent|prozent/iu.test(job) ? { look: why, shown } : { no: `${why}. Clear it and type ${slipped} with n, with its decimal sign. If the pad does not take that sign, stop with x and say so` };
}

/** A press that handed a number on, and what the display showed then; null: it could not be read. */
export interface Out { button: string; shown: string | null }

/** What the person hears when the worker's answer lacks a number that went out. One with a number in it that never went out is not repeated. */
export function told(answer: string, out: readonly Out[], german: boolean): string | null {
  const lacks = out.filter((one) => one.shown !== null && !namesNumber(answer, one.shown));
  if (!lacks.length) return null;
  const lines = lacks.map(({ button, shown }) => (german ? `Als ${button} gedrückt wurde, stand ${shown} auf dem Bildschirm.` : `The screen showed ${shown} when ${button} was pressed.`));
  const holds = numbersIn(answer).every((one) => out.some(({ shown }) => shown !== null && namesNumber(one, shown)));
  return [...(holds ? [answer] : []), ...lines].filter(Boolean).join(' ');
}

/** Does this answer name the number that went out? */
export const namesNumber = (answer: string, shown: string): boolean => {
  const out = numbersIn(shown);
  return numbersIn(answer).some((one) => out.some((number) => sameNumber(one, number) || (/^0\d|[+*#]/.test(number) && digits(one) === digits(number))));
};
