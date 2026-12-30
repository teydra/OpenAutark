// What Moonwalk's job loop reads out of words: the page as the model gets it, and the sites and words of a JOB.
// Owns: reading only. Never: presses something, or asks a model.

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

/** Behind the state of a secret field that is the browser's own, not the page's. */
export const APART = ', of the browser itself';

/** A secret field of the page itself. After a sign-in a browser may ask whether to save the password, in a field of its own. */
export const isPageSecret = (page: Fields, n: number): boolean => isHidden(page, n) && !(page.state[n] ?? '').includes(APART);

/** A place that asks for a password now. */
export const asksLogin = (page: Fields & Pick<MoonPage, 'order'>): boolean =>
  page.order.some((n) => isPageSecret(page, n) && /^empty, secret/.test(page.state[n] ?? ''));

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

