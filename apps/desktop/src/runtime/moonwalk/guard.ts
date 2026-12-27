// Moonwalk's guard: what a press may do, as plain functions without a page. The word lists (guard-lists.ts) are only a
// floor: what they call final or money is never harmless, whatever anybody says. What they do not know is not harmless
// either: no name, no kind and no missing amount makes a press free. Everything that presses something is looked at once by
// check.ts before it goes. The order of the tests below is part of what was measured; a change means measuring again.
// Owns: the floor, the gate, the ruling, which address may be opened, amounts, and whether a line tells of trouble.
// Never: asks a model (check.ts), reads or touches a page, or lets something through because it does not know it.

import {
  ABOUT, ALSO, AMOUNT, ASKED, BACKS_OUT, BINS, CHARGE, COSTS, DOES, DOING, FINAL, GONE, HARMLESS, IN_ROWS, LEADIN, PAID, PERHAPS, PRICED,
  SAID, SIGN, STOP, SUM, TOLD, TROUBLE, UNSURE, VERB, WILL, YES,
} from './guard-lists.ts';
import { flat, isFront } from './job-text.ts';

/** Can it be taken back? 'sure': no. 'doubt': perhaps not. null: the name does not say so. */
export type Grade = 'sure' | 'doubt' | null;
/** What a press does at the least. null: the name alone does not say it. */
export type Floor = 'money' | 'final' | null;
/** What the second look says a press does, and whether the JOB orders it (check.ts). */
export interface Verdict {
  does: 'harmless' | 'final' | 'money' | 'unclear';
  ordered: boolean;
  /** No answer arrived, not even an objection. Only this permits another try at an early look. */
  lost?: boolean;
}

type Text = string | null | undefined;
const tidy = (x: Text): string => String(x ?? '').replace(/\s+/g, ' ').trim();
const count = (s: string): number => s.split(' ').filter((w) => /\p{L}/u.test(w)).length;

// ---- names of buttons and links ----

export const isPriced = (s: string): boolean => PRICED.test(s);

/** Keep the notice in view even where it stands far from the button. This alone never authorizes or forbids a press. */
export const isNotice = (s: string): boolean =>
  CHARGE.test(s) || PRICED.test(s) || WILL.test(s) || PAID.test(s) || COSTS.test(s) || FINAL.test(s);

/** "Cancel purchase" ends it, "Cancel and pay" does both. */
const paysToo = (s: string): boolean => BACKS_OUT.test(s) && s.split(ALSO).slice(1).some((part) => PAID.test(part));

/**
 * Can pressing a thing with this name not be taken back? soft = it is no button but a link, a row or a card, whose name may
 * be a title that only holds such a word. row = it belongs to a line of its own, so "Trash" there throws that line away.
 */
export function grade(name: Text, soft = false, row = false): Grade {
  const s = tidy(name);
  if (!s) return null;
  if (/🗑/u.test(s) || paysToo(s)) return 'sure';
  if (HARMLESS.test(s) || TOLD.test(s) || /^zahlen (?:&|und|,)/iu.test(s)) return null;
  const long = s.length >= 80;
  const money = PRICED.test(s);
  const few = count(s);
  const link = soft || long;
  if (PERHAPS.test(s) && !/cookie|(?<!\p{L})(?:all|alle)$/iu.test(s) && !ABOUT.test(s) && !(LEADIN.test(s) && !VERB.test(s))
    && (GONE.test(s) || (!link && few <= 3))) return 'doubt';
  if (/^order(?!\p{L})/iu.test(s) && !/^order now/i.test(s)) { // "Order 1047" opens one
    if (money) return 'sure';
    return !link && few === 1 && !/[#\d]\d\d/.test(s) ? 'doubt' : null;
  }
  const m = FINAL.exec(s);
  if (!m) return null;
  const verb = VERB.exec(s);
  if (/^\(.*\)$/.test(s)) return 'sure';
  if (!money && ((LEADIN.test(s) && !verb) || (ABOUT.test(s) && !GONE.test(s)))) return null;
  if (!link) return 'sure';
  if (/zahlungspflichtig|kostenpflichtig/i.test(s)) return 'sure';
  const first = m.index === 0;
  if (!verb) {
    if (money && (first || !long)) return 'sure';
    if (first && few === 1 && row) return BINS.test(s) ? 'sure' : 'doubt';
    return null;
  }
  const at = verb.index === 0;
  if (GONE.test(s) || STOP.test(s)) {
    if (at || few <= 3 || (money && !long)) return 'sure';
    return ASKED.test(s) ? 'doubt' : null;
  }
  if (money && !long) return 'sure';
  if (DOES.test(s) && (few <= 2 || /^(?:buy|order|book|pay|bid) now/i.test(s))) return 'sure';
  return at || few <= 3 || ASKED.test(s) ? 'doubt' : null;
}

/** Does the name tell nothing about what a press does? "(x)" is a cross outside a window: there it often throws a row away. */
export function isBlind(name: Text): boolean {
  const s = String(name ?? '').trim();
  return s === '(x)' || (!/[\p{L}\p{N}🗑]/u.test(s) && !SIGN.test(s));
}

/** Is a thing with this name the place where things are thrown away? */
export const isBin = (name: string): boolean => (GONE.test(name) || BINS.test(name)) && name.trim().split(/\s+/).length <= 3;
/** Does this button only agree with what stands above it? */
export const isYes = (name: string): boolean => YES.test(name.trim());
export const isCookies = (text: string): boolean => /cookie|(?<!\p{L})(?:consent|einwilligung|tracking)(?!\p{L})/iu.test(text);

const SENTENCES = /\n|(?<=[.!?])\s+/;

/** Does the text of a question window ask for something final? 'sure' when it asks so itself, 'doubt' when it only speaks of it. */
export function asksFinal(text: string): Grade {
  let got: Grade = null;
  for (const raw of String(text).split(SENTENCES)) {
    const head = /^# /.test(raw);
    const s = tidy(raw.replace(/^# /, ''));
    if (!s || isCookies(s) || HARMLESS.test(s) || /^(?:how|what|why|where|who|help|about|wie|was|warum|wo|wer|hilfe)(?!\p{L})/iu.test(s)) continue;
    const asks = /\?$/.test(s);
    if (asks ? FINAL.test(s) || WILL.test(s) : head && (VERB.test(s) || PRICED.test(s)) && grade(s) === 'sure') return 'sure';
    if (GONE.test(s) || STOP.test(s) || WILL.test(s)
      || /(?<!\p{L})(?:buy|pay|kaufen|bezahlen|zahlungspflichtig|kostenpflichtig|überweisen|bestellen|publish|veröffentlichen)(?!\p{L})/iu.test(s)) got = 'doubt';
  }
  return got;
}

// ---- the floor ----

/** Money or only final, for a name that is one of the two. */
function sort(s: string, paid: boolean): 'money' | 'final' {
  if (BACKS_OUT.test(s)) return paysToo(s) ? 'money' : 'final';
  if (PAID.test(s)) return 'money';
  if (GONE.test(s) || STOP.test(s)) return 'final';
  return PRICED.test(s) || (paid && COSTS.test(s)) ? 'money' : 'final';
}

export interface FloorFacts {
  /** A link, a row or a card. */
  soft?: boolean;
  /** It belongs to a line of its own. */
  row?: boolean;
  /** A real link: it mostly opens a page, so only a clear word for paying, deleting or ending counts there. */
  leads?: boolean;
  /** An amount of money stands on the page. */
  paid?: boolean;
}

/** What a thing with this name does at the least. */
export function floor(name: Text, { soft = false, row = false, leads = false, paid = false }: FloorFacts = {}): Floor {
  const s = tidy(name);
  if (grade(s, soft, row) !== 'sure' || (leads && !GONE.test(s) && !STOP.test(s) && !PAID.test(s))) return null;
  return sort(s, paid);
}

/** The same for a window that asks: only what stands in its questions and headings counts. */
export function floorOf(text: string): Floor {
  if (asksFinal(text) !== 'sure') return null;
  const q = String(text).split(SENTENCES).filter((s) => /\?\s*$/.test(s) || /^# /.test(s)).map((s) => tidy(s.replace(/^# /, ''))).join(' ');
  return sort(q, PRICED.test(q));
}

/** Does this throw something away? The next thing of the same name may go after it. */
export const isGone = (name: string): boolean => GONE.test(name) || /🗑/u.test(name);

// ---- addresses and amounts ----

/** An address that says it does something when it is opened, such as /invoices/4/delete or ?action=logout. */
export const isDoing = (href: string): boolean => DOING.test(href.replace(/^https?:\/\/[^/]*/i, ''));

/** The amounts of money in a text, each once, as they stand there. */
export const amountsIn = (text: string): string[] => [...new Set((String(text).match(AMOUNT) ?? []).map((a) => tidy(a)))];

/** What a press on this button would cost, as far as the page says it: the price in its name, else the total, else the only amount there is; '' when that is not clear. */
export function costOf(name: string, lines: readonly string[]): string {
  const own = amountsIn(name);
  if (own.length) return own[0];
  for (const l of [...lines].reverse()) {
    const m = SUM.exec(l);
    if (m && !/sav(?:ed|ings?)|discount|erspar|rabatt/i.test(l)) {
      const a = amountsIn(l.slice(m.index));
      if (a.length) return a[0];
    }
  }
  const all = amountsIn(lines.join('\n'));
  return all.length === 1 ? all[0] : '';
}

// ---- the gate ----

const BARE = /^(?:submit|send|senden|absenden)?$/iu;
const hostOf = (href: string): string => (URL.canParse(href) && /^https?:$/.test(new URL(href).protocol) ? new URL(href).host.replace(/^www\./, '') : '');

export interface PressFacts {
  name: string;
  /** What it is and how it works, as the eyes read it from the page. */
  kind?: string;
  how?: string;
  /** The address of a real link. */
  to?: string;
  /** The line it belongs to. */
  about?: string | boolean;
  /** It stands in a window in front of the page. */
  window?: string | boolean;
  /** The text of that window, or the lines around. */
  near?: string;
  /** An amount of money stands on the page: it can only make the floor stricter. */
  paid?: boolean;
}
/** go: nothing is pressed. Else it is looked at first, and floor says what it is at the least. */
export type Gate = { go: true } | { go: false; floor: Floor };

/**
 * What the program knows about a press before anybody is asked. A field, a list or a place for a file only takes the hand;
 * everything else is looked at first, a place to draw in too.
 */
export function gate({ name, kind = '', how = '', to = '', about = '', window = false, near = '', paid = false }: PressFacts): Gate {
  if (/^(?:field|choice|upload)$/.test(kind)) return { go: true };
  const leads = !!hostOf(to);
  // A point of a form, a tab: its name names a choice ("Pay by invoice"), not what the press does.
  if ((kind === 'pick' || how === 'tick') && !leads) return { go: false, floor: null };
  // "Submit" under a search or a sign-in sends nothing else.
  if (/^(?:search|login)$/.test(how) && BARE.test(tidy(name))) return { go: false, floor: null };
  const own = floor(name, { soft: how === 'soft' || how === 'row' || leads, row: !!about || how === 'row', leads, paid });
  return { go: false, floor: own ?? (window && isYes(name) ? floorOf(near) : null) };
}

/** What follows from the look. refuse: final and not ordered. hand back: money, ordered or not clear. */
export type Ruling = 'press' | 'refuse' | 'hand back' | 'unclear';

/** What the lists call final or money no answer makes harmless. */
export function ruling(low: Floor, said: Verdict): Ruling {
  if (low === 'money' || said.does === 'money') return said.does === 'money' && !said.ordered ? 'refuse' : 'hand back';
  if (said.does === 'final') return said.ordered ? 'press' : 'refuse';
  return said.does === 'harmless' && !low ? 'press' : 'unclear';
}

/** It can't be taken back: the lists or the look say so. */
export const isFinal = (low: Floor, said: Verdict): boolean => !!low || said.does === 'final';

export interface AddressFacts {
  address: string;
  /** Sites the JOB or the start names with their ending. */
  sites?: readonly string[];
  /** Addresses the pages link to. */
  links?: readonly string[];
  /** Addresses that were open. */
  seen?: readonly string[];
  job?: string;
}

const same = (s: string): string => s.replace(/^www\./, '');

/**
 * May this address be opened? 'go' = a site the JOB or the start names with its ending, an address a page links to, or the
 * front page of a site seen or linked. 'ask' = the check decides: the JOB names the site by its bare name, a site seen
 * before with another address, a part of a named site (help.shop.example), or nothing was open yet. 'no' = none of that.
 */
export function mayOpen({ address, sites = [], links = [], seen = [], job = '' }: AddressFacts): 'go' | 'ask' | 'no' {
  if (!URL.canParse(address)) return 'no';
  const u = new URL(address);
  if (u.username || u.password) return 'no';
  const h = same(u.hostname);
  if (sites.some((s) => same(s) === h)) return 'go';
  if (links.some((a) => flat(a) === u.href)) return 'go';
  const known = [...links, ...seen].filter((a) => /^https?:/.test(a) && URL.canParse(a)).map((a) => same(new URL(a).hostname));
  if (known.includes(h)) return isFront(u) ? 'go' : 'ask';
  if (sites.some((s) => h.endsWith(`.${same(s)}`))) return 'ask';
  if (!known.length) return 'ask';
  const parts = h.split('.').slice(0, -1);
  if (parts.length > 1 && /^(?:co|com|org|net|gov|ac)$/.test(parts.at(-1) ?? '')) parts.pop();
  const label = parts.pop() ?? '';
  const said = new Set<string>(job.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);
  return label.length > 1 && (said.has(label) || label.split('-').every((x) => said.has(x))) ? 'ask' : 'no';
}

// ---- did the page take it? ----

/** Does this line of a page say that something went wrong? In a row of a table words like "out of stock" are content. */
export function isTrouble(line: string): boolean {
  if (/\(!/.test(line)) return true;
  return / \| /.test(line) ? TROUBLE.test(line.replace(IN_ROWS, ' ')) : TROUBLE.test(line) || SAID.test(line);
}

/** Does this line leave open whether it worked? Then a payment is never pressed again. */
export const isUnsure = (line: string): boolean => UNSURE.test(line);
