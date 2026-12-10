// 3.4.53 Watch, page source: {page: url, part?} fires when the page's text changes – with `part` only when the value
// right after those words changes (e.g. part "Preis" → "1.299,00 €"; words, not a CSS selector: they survive a redesign
// and need no HTML parser). Pages are read every PAGE_EVERY_MS (15 min) on the scheduler's one timer (service.ts); one
// fetch per URL serves every watch on it. A failed read waits longer each time (15 min doubling up to 6 h) and never
// fires. The first read only keeps the value; a value that disappears (the words no longer on the page) keeps the old one.
// What the watch last saw lives in the kv table ('watch', 'page:<id>'), so a change while the PC was off still fires.
// Page text reaches the note quoted as untrusted data, old → new.
// Owns: reading a page, its part and the change. Never: fires on a failed read, or runs a page's scripts.

import { htmlToText } from '../tools/builtin/web.ts';
import { KvRepo } from '../store/kv.ts';
import { UNTRUSTED, fireWatch, quoted, watchesHere, type WatchDeps, type WatchOf } from './fire.ts';

export const PAGE_EVERY_MS = 15 * 60_000;
export const PAGE_MAX_WAIT_MS = 6 * 60 * 60_000;
const MAX_BYTES = 2 * 1024 * 1024;
const VALUE_MAX = 80;
const TEXT_MAX = 20_000;
export const WATCH_NS = 'watch';

export type PageFetch = (url: string, signal: AbortSignal) => Promise<string>;

/** Reads a page as text (HTML stripped), at most 2 MB, within 30 s. */
export const fetchPageText: PageFetch = async (url, signal) => {
  const response = await fetch(url, { signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Autark watch)', accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const raw = Buffer.from(await response.arrayBuffer()).subarray(0, MAX_BYTES).toString('utf8');
  return /html/i.test(response.headers.get('content-type') ?? '') || /^\s*</.test(raw) ? htmlToText(raw) : raw;
};

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The value right after `part` in the text (case-insensitive; separators skipped), or undefined when the words are gone. */
export function partValue(text: string, part: string): string | undefined {
  const body = flat(text);
  const at = body.toLowerCase().indexOf(flat(part).toLowerCase());
  if (at < 0 || !part.trim()) return undefined;
  const rest = body.slice(at + flat(part).length).replace(/^[\s:=–—-]+/, '');
  const value = rest.slice(0, VALUE_MAX).split(/ (?=[A-ZÄÖÜ][a-zäöü]{3,} )/)[0].trim(); // up to the next word that starts a phrase
  return value || undefined;
}

/** Where two texts first differ, a few words of each (whole page). */
function differ(old: string, now: string): [string, string] {
  let i = 0;
  while (i < old.length && i < now.length && old[i] === now[i]) i++;
  const from = Math.max(0, old.lastIndexOf(' ', i - 20));
  return [old.slice(from, from + 160), now.slice(from, from + 160)];
}

/** One read of `url` for its watches: compares, keeps what it saw, fires the changed ones. */
export function seePage(s: WatchDeps, watches: Array<WatchOf<'page'>>, text: string): void {
  const kv = new KvRepo(s.db);
  for (const watch of watches) {
    const { page, part } = watch.spec.watch;
    const value = part ? partValue(text, part) : flat(text).slice(0, TEXT_MAX);
    if (value === undefined) continue;
    const key = `page:${watch.id}`;
    const old = kv.get<{ value: string }>(WATCH_NS, key)?.value;
    if (old === value) continue;
    kv.set(WATCH_NS, key, { value }, s.clock.now());
    if (old === undefined) continue; // the first read only keeps it
    const [before, after] = part ? [old, value] : differ(old, value);
    fireWatch(s, watch.id, `What changed on ${page.slice(0, 200)}${part ? ` after ${quoted(part, 60)}` : ''}: ${quoted(before, 200)} → ${quoted(after, 200)} ${UNTRUSTED}.`);
  }
}

interface Due { at: number; tries: number }

/** The page reads on the one timer: every URL when due, its watches grouped. */
export class PageReader {
  private readonly due = new Map<string, Due>();
  private readonly s: WatchDeps;
  private readonly read: PageFetch;
  constructor(s: WatchDeps, read: PageFetch = fetchPageText) { this.s = s; this.read = read; }

  async check(): Promise<void> {
    const now = this.s.clock.now();
    const byUrl = new Map<string, Array<WatchOf<'page'>>>();
    for (const watch of watchesHere(this.s, 'page')) byUrl.set(watch.spec.watch.page, [...(byUrl.get(watch.spec.watch.page) ?? []), watch]);
    for (const url of this.due.keys()) if (!byUrl.has(url)) this.due.delete(url);
    await Promise.all([...byUrl].map(async ([url, watches]) => {
      const due = this.due.get(url) ?? { at: now, tries: 0 };
      if (due.at > now) return;
      this.due.set(url, { at: Infinity, tries: due.tries }); // one read at a time per URL
      try {
        const text = await this.read(url, AbortSignal.timeout(30_000));
        this.due.set(url, { at: now + PAGE_EVERY_MS, tries: 0 });
        seePage(this.s, watches, text);
      } catch (error) {
        const tries = due.tries + 1;
        this.due.set(url, { at: now + Math.min(PAGE_EVERY_MS * 2 ** tries, PAGE_MAX_WAIT_MS), tries });
        this.s.log?.info('watch: page read failed', { tries, error: String(error).slice(0, 200) });
      }
    }));
  }
}
