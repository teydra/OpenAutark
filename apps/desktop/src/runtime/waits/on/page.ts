// A task's watch on a page, {page: url, part?}: its text changed – with `part` only the value right after those words (part "Preis"
// → "1.299,00 €"; words, not a CSS selector: they survive a redesign and need no HTML parser). The first look only keeps the
// value, and a value that disappears (the words no longer on the page) keeps the old one.
// A page is read on web.fetch's own path (tools/builtin/web.ts readPageFor) for the task's owner: the web gate is asked before
// every look and at every redirect, so a site the person closes in Secure mode is no longer read.
// Owns: reading a page, its part and the change. Never: runs a page's scripts.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../../contracts.ts';
import { readPageFor, webSiteOpen } from '../../tools/builtin/web.ts';
import type { SecurityService } from '../../security/service.ts';
import type { Eye, Sight } from './eye.ts';
import type { Watched } from './tasks.ts';
import { UNTRUSTED, quoted } from './words.ts';

const VALUE_MAX = 80;
const TEXT_MAX = 20_000; // a whole page is kept up to here (the excerpts); what follows, only as its digest
const READ_MS = 30_000;

/** Who a page is read for: the task's owner and the gate that decides for them. */
export interface Reader { agentId: string; security?: SecurityService }
export type PageFetch = (url: string, signal: AbortSignal, by: Reader) => Promise<string>;

/** Reads a page as text (HTML stripped), at most 2 MB – web.fetch's path, gated for its owner. */
export const fetchPageText: PageFetch = (url, signal, by) => readPageFor(by.security, by.agentId, url, signal);

export function pageEye(s: RuntimeServices, on: Watched<'page'>, read: PageFetch = fetchPageText): Eye {
  return async (wait) => {
    if (!webSiteOpen(s.security, wait.agentId, new URL(on.page).hostname)) return undefined;
    try { return seePage(on, wait.value, await readOnce(s, wait.agentId, on.page, read)); } catch (error) { return { failed: error instanceof Error ? error.message : String(error) }; }
  };
}

const reading = new WeakMap<RuntimeServices, Map<string, Promise<string>>>();

/** Watches on one page that look at the same moment share the read; the gate decides per owner, so each has its own. */
function readOnce(s: RuntimeServices, agentId: string, url: string, read: PageFetch): Promise<string> {
  const now = reading.get(s) ?? new Map<string, Promise<string>>();
  reading.set(s, now);
  const key = `${agentId}\n${url}`;
  const text = now.get(key) ?? read(url, AbortSignal.timeout(READ_MS), { agentId, ...(s.security ? { security: s.security } : {}) }).finally(() => now.delete(key));
  now.set(key, text);
  return text;
}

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

/** `kept`: {value, rest?} as JSON, `rest` the digest of what follows on a whole page (older ones have none: it is only kept then). */
function seePage({ page, part }: Watched<'page'>, kept: string | undefined, text: string): Sight {
  const whole = part ? undefined : flat(text);
  const value = part ? partValue(text, part) : whole!.slice(0, TEXT_MAX);
  if (value === undefined) return {};
  const rest = whole === undefined ? undefined : createHash('sha256').update(whole.slice(TEXT_MAX)).digest('hex');
  const seen = { value: JSON.stringify({ value, rest }) };
  const old = kept === undefined ? undefined : JSON.parse(kept) as { value: string; rest?: string };
  if (!old || (old.value === value && (old.rest === rest || old.rest === undefined))) return seen;
  const [before, after] = part ? [old.value, value] : differ(old.value, value);
  const change = old.value === value ? ': only text past the first 20,000 characters changed, so there is no excerpt' : `: ${quoted(before, 200)} → ${quoted(after, 200)} ${UNTRUSTED}`;
  return { ...seen, came: [`What changed on ${page.slice(0, 200)}${part ? ` after ${quoted(part, 60)}` : ''}${change}.`] };
}
