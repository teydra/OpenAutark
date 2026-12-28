// What Moonwalk's job loop reads out of words: the page as the model gets it, the sites and words of a JOB, and which
// presses a JOB speaks of most.
// Owns: reading only. Never: decides whether something may be pressed (guard.ts), or asks a model.

import { changes, web } from './words.ts';
import type { MoonPage } from './types.ts';

/** The host of an address, '' when it is none. */
export const siteOf = (address: string): string => (URL.canParse(address) ? new URL(address).hostname : '');

/** The sites which the words of a job name. The part behind an @ is a mail address and names none. */
export const sitesIn = (job: string): string[] => [
  ...(job.match(/https?:\/\/[^\s"')]+/g) ?? []),
  ...(job.match(/(?<![@\w./-])(?:[a-z\d-]+\.)+[a-z]{2,}(?![\w@-])/gi) ?? []).map(web),
].map(siteOf).filter(Boolean);

/** Compare the whole destination as the browser would open it. Even a fragment or a final slash can select another route. */
export const flat = (address: string): string => URL.canParse(address) ? new URL(address).href : address;

/** Only the bare front page, never a query or a route behind a #. */
export const isFront = (url: URL): boolean => url.href === `${url.origin}/`;

// ---- fields ----

type Fields = Pick<MoonPage, 'kinds' | 'state'>;

/** A field that shows nothing of what stands in it. */
export const isHidden = (page: Fields, n: number): boolean => page.kinds[n] === 'field' && /^(?:empty, |filled, hidden)/.test(page.state[n] ?? '');

/** A place that asks for a password now. */
export const asksLogin = (page: Fields & Pick<MoonPage, 'order'>): boolean =>
  page.order.some((n) => page.kinds[n] === 'field' && /^empty, secret/.test(page.state[n] ?? ''));

// ---- the page as text ----

interface Read { head: string; lines: string[] }

/** A line as a person would read it out: without the numbers of its things. */
export const readable = (line: string): string =>
  line.replace(/\[((?:field|box|pick|choice|item|upload|drawing field|open) )?\d{3,4} ?/g, '[$1');

/** The lines without what stands in the fields: what the hands wrote themselves is no answer of the page. */
export const quiet = (read: { lines: readonly string[] }): { lines: string[] } =>
  ({ lines: read.lines.map((l) => l.replace(/\[(?:field|choice) \d{3,4} [^\]]*\]/g, '[]')) });

/** The words of a job that are long enough to find lines by. */
export const wordsOf = (job: string): string[] => [...new Set(job.toLowerCase().match(/[\p{L}\d@._-]{4,}/gu) ?? [])];

/**
 * What the model gets of a page: all of it the first time, later only what is new. The words of the job choose what stays of
 * a very long page.
 */
export function pageText(now: Read, old: Read | null, words: readonly string[], more = 'l "words" shows those with these words'): string {
  const diff = old?.head === now.head ? changes(old, now) : '';
  if (diff === null) return 'SAME PAGE, nothing changed.';
  if (diff) return `SAME PAGE, only this changed:\n${diff}`;
  let lines = now.lines;
  let top = 0;
  while (old && top < lines.length && lines[top] === old.lines[top]) top += 1;
  if (top >= 4) lines = [`(first ${top} lines as on the page before)`, ...lines.slice(top)];
  if (lines.length > 220) {
    const rare = words.filter((w) => {
      const count = lines.filter((l) => l.toLowerCase().includes(w)).length;
      return count > 0 && count <= 12;
    });
    const fit = lines.slice(140).filter((l) => rare.some((w) => l.toLowerCase().includes(w)));
    lines = [
      ...lines.slice(0, 140),
      `(${lines.length - 140 - fit.length} more lines are not shown, ${more}${fit.length ? '; these fit the JOB' : ''})`,
      ...fit,
    ];
  }
  return `${now.head}\n${lines.join('\n')}`;
}

// ---- which press a job speaks of ----

const cut = (s: string): string[] => [...new Set(s.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [])];
/** order and orders, lösche and löschen. */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  return i >= 4 && i >= 0.6 * Math.max(a.length, b.length);
}

/** What likely() reads of a page. */
export type Things = Pick<MoonPage, 'order' | 'kinds' | 'state' | 'names' | 'what' | 'raw'> & Partial<Pick<MoonPage, 'to' | 'apps'>>;

/**
 * The presses the JOB speaks of most, the likeliest first: a word of the JOB in the name of a thing or in its row, and a word
 * counts more the fewer names or rows hold it. After them what is new on the page, buttons first. It is only a guess what to
 * look at early, nothing is ever pressed for it.
 */
export function likely(page: Things, job: string, most: number, known: ReadonlySet<string> = new Set(), lines?: readonly string[]): number[] {
  const want = cut(job.replace(/https?:\/\/\S+/g, ' '));
  const leads = (n: number): string => page.to?.[n] ?? '';
  const things = page.order.filter((n) => !/^(?:field|choice|upload|item|drawing field)$/.test(page.kinds[n])
    && !/\(off\)/.test(page.state[n] ?? '') && !(leads(n) && leads(n) === page.raw) && !known.has(page.what[n]));
  // A phone setting can stand only in the summary, e.g. "[108 Display & touch] | Dark theme, font size, touch".
  const summaries = page.apps ? new Map<number, string>() : undefined;
  for (const line of summaries && lines || []) {
    const row = /^\[(\d+) [^\]]+\] \| ([^[]+)$/.exec(line);
    if (row?.[2]) summaries?.set(Number(row[1]), row[2]);
  }
  const rowOf = (n: number): string => / in "([^]*)"$/.exec(page.what[n] ?? '')?.[1] ?? summaries?.get(n) ?? '';
  const held = new Map<string, string[]>();
  const wordsIn = (s: string): string[] => {
    const found = held.get(s) ?? want.filter((w) => cut(s).some((t) => same(w, t)));
    held.set(s, found);
    return found;
  };
  const count = (list: readonly string[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of new Set(list)) for (const w of wordsIn(s)) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const nameAt = (n: number): string => page.names[n] ?? '';
  const inNames = count(things.map(nameAt));
  const inRows = count(things.map(rowOf));
  const score = (n: number): number => wordsIn(nameAt(n)).reduce((a, w) => a + 1 / (inNames.get(w) ?? 1), 0)
    + wordsIn(rowOf(n)).reduce((a, w) => a + 1 / (inRows.get(w) ?? 1), 0)
    + (known.has(leads(n)) ? 0 : 0.02) + (leads(n) ? 0 : 0.01);
  const ranked = things.map((n, i) => ({ n, i, s: score(n) })).sort((a, b) => b.s - a.s || a.i - b.i);
  // A phone has no links. Starting four plan programs for the first two unrelated buttons competes with the worker
  // on every screen, even for a read. Guess only one matching name or row. An actual press still needs both checks.
  if (page.apps) {
    // Android settings often have two controls with the same name: the row opens a page, the switch acts here.
    const top = ranked[0];
    const best = top && (ranked.find(({ n, s }) => s === top.s && page.kinds[n] === 'box' && nameAt(n) === nameAt(top.n)) ?? top).n;
    return most > 0 && best !== undefined && (wordsIn(nameAt(best)).length || wordsIn(rowOf(best)).length) ? [best] : [];
  }
  return ranked.slice(0, most).map((x) => x.n);
}
