// 3.4.53 Watch, page source: {page: url, part?} fires when the page's text changes – with `part` only when the value
// right after those words changes (e.g. part "Preis" → "1.299,00 €"; words, not a CSS selector: they survive a redesign
// and need no HTML parser). Pages are read every PAGE_EVERY_MS (15 min) on the clock's one timer (service.ts); one
// fetch per owner and URL serves every watch on it. A failed read waits longer each time (15 min doubling up to 6 h) and never
// fires. The first read only keeps the value; a value that disappears (the words no longer on the page) keeps the old one.
// What the watch last saw lives in the kv table ('watch', 'page:<id>'), so a change while the PC was off still fires.
// Page text reaches the note quoted as untrusted data, old → new.
// Vera's review: a page is read on web.fetch's own path (tools/builtin/web.ts readPageFor) for the watch's owner – the web
// gate asked at every read and every redirect hop, so a site the person closes in Secure mode is no longer read (a failed
// read). Reads are grouped per owner and URL, as the gate's answer is the owner's.
// Owns: reading a page, its part and the change. Never: fires on a failed read, or runs a page's scripts.

import { createHash } from 'node:crypto';
import { readPageFor } from '../tools/builtin/web.ts';
import type { SecurityService } from '../security/service.ts';
import { KvRepo } from '../store/kv.ts';
import { UNTRUSTED, fireWatch, quoted, stillRuns, watchesHere, type WatchDeps, type WatchOf } from './fire.ts';

export const PAGE_EVERY_MS = 15 * 60_000;
export const PAGE_MAX_WAIT_MS = 6 * 60 * 60_000;
const VALUE_MAX = 80;
const TEXT_MAX = 20_000; // a whole page is kept up to here (the excerpts); what follows, only as its digest
export const WATCH_NS = 'watch';

/** Who a page is read for: the watch's owner and the gate that decides for them. */
export interface Reader { agentId: string; security?: SecurityService }
export type PageFetch = (url: string, signal: AbortSignal, by: Reader) => Promise<string>;

/** Reads a page as text (HTML stripped), at most 2 MB, within 30 s – web.fetch's path, gated for its owner. */
export const fetchPageText: PageFetch = (url, signal, by) => readPageFor(by.security, by.agentId, url, signal);

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The value right after `part` in the text (case-insensitive; separators skipped), or undefined when the words are gone. */
export function partValue(text: string, part: string): string | undefined {
  const body = flat(text);
  const at = body.toLowerCase().indexOf(flat(part).toLowerCase());
  if (at < 0 || !part.trim()) return undefined;
  const rest = body.slice(at + flat(part).length).replace(/^(?:[\s:=—]|[–-](?!\p{Sc}?\d))+/u, ''); // a dash on a number is its sign
  const value = rest.slice(0, VALUE_MAX).split(/ (?=[A-ZÄÖÜ][a-zäöü]{3,} )/)[0].trim(); // up to the next word that starts a phrase
  return value || undefined;
}

/** Where two texts first differ, a few words of each (whole page). */
function differ(old: string, now: string): [string, string] {
  let i = 0;
  while (i < old.length && i < now.length && old[i] === now[i]) i++;
  const from = Math.max(0, i - 40, old.lastIndexOf(' ', i - 20));
  return [old.slice(from, from + 160), now.slice(from, from + 160)];
}

/** One read of `url` for its watches: compares, keeps what it saw, fires the changed ones. */
export function seePage(s: WatchDeps, watches: Array<WatchOf<'page'>>, text: string): void {
  const kv = new KvRepo(s.db);
  for (const watch of watches) {
    const { page, part } = watch.on;
    const whole = part ? undefined : flat(text);
    const value = part ? partValue(text, part) : whole!.slice(0, TEXT_MAX);
    if (value === undefined) continue;
    const key = `page:${watch.key}`;
    const rest = whole === undefined ? undefined : createHash('sha256').update(whole.slice(TEXT_MAX)).digest('hex');
    const kept = kv.get<{ value: string; rest?: string }>(WATCH_NS, key);
    const old = kept?.value;
    if (old === value && kept?.rest === rest) continue;
    s.db.tx(() => { // what it saw and the wake are kept together, or neither
      kv.set(WATCH_NS, key, { value, rest }, s.clock.now());
      if (old === undefined || (old === value && kept!.rest === undefined)) return; // the first read only keeps it
      const [before, after] = part ? [old, value] : differ(old, value);
      const change = old === value ? ': only text past the first 20,000 characters changed, so there is no excerpt' : `: ${quoted(before, 200)} → ${quoted(after, 200)} ${UNTRUSTED}`;
      fireWatch(s, watch.id, `What changed on ${page.slice(0, 200)}${part ? ` after ${quoted(part, 60)}` : ''}${change}.`);
    });
  }
}

interface Due { at: number; tries: number; seen?: string[] } // seen: the watches the last good read served

/** The page reads on the one timer: every URL when due or joined by a new watch, its watches grouped. */
export class PageReader {
  private readonly due = new Map<string, Due>();
  private readonly s: WatchDeps;
  private readonly read: PageFetch;
  constructor(s: WatchDeps, read: PageFetch = fetchPageText) { this.s = s; this.read = read; }

  async check(): Promise<void> {
    const now = this.s.clock.now();
    const byKey = new Map<string, Array<WatchOf<'page'>>>(); // owner + URL: the gate decides per owner
    for (const watch of watchesHere(this.s, 'page')) {
      const key = `${watch.ownerId}\n${watch.on.page}`;
      byKey.set(key, [...(byKey.get(key) ?? []), watch]);
    }
    for (const key of this.due.keys()) if (!byKey.has(key)) this.due.delete(key);
    await Promise.all([...byKey].map(async ([key, watches]) => {
      const { ownerId, on: { page: url } } = watches[0];
      const due = this.due.get(key) ?? { at: now, tries: 0 };
      if (due.at > now && watches.every((watch) => due.seen?.includes(watch.key) ?? true)) return;
      this.due.set(key, { at: Infinity, tries: due.tries }); // one read at a time per owner and URL
      try {
        const text = await this.read(url, AbortSignal.timeout(30_000), { agentId: ownerId, ...(this.s.security ? { security: this.s.security } : {}) });
        this.due.set(key, { at: now + PAGE_EVERY_MS, tries: 0, seen: watches.map((watch) => watch.key) });
        seePage(this.s, watches.filter((watch) => stillRuns(this.s, watch)), text);
        await this.check(); // a watch that joined during this read takes its first look now
      } catch (error) {
        const tries = due.tries + 1;
        this.due.set(key, { at: now + Math.min(PAGE_EVERY_MS * 2 ** tries, PAGE_MAX_WAIT_MS), tries });
        this.s.log?.info('watch: page read failed', { tries, error: String(error).slice(0, 200) });
      }
    }));
  }
}
