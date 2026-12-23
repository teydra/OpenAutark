// A snapshot's matching lines, browser.console, browser.network, browser.eval and waits in an agent's own browser:
// find returns the snapshot lines that match (with their refs) instead of the whole page; console and network read
// devtools.ts buffers; eval runs an expression in the page (result capped at EVAL_MAX); wait is event-driven (a
// MutationObserver in the page, navigation events or Playwright's network-idle signal – never a polling loop of ours)
// and answers with the change list against the agent's last snapshot (service.ts review).
// Owns: these reads and waits. Never: returns header values outside devtools.ts SAFE_HEADERS.

import { WorkforceError } from '../../shared/errors.ts';
import type { BrowserService, Reviewed } from './service.ts';
import type { UseContext } from './takeover.ts';
import { urlMatcher } from '../../shared/text/url-match.ts';
import { consoleLines, networkLines } from './devtools.ts';
import type { PageLike } from './page.ts';

export const WAIT_MAX_MS = 30_000;
export const EVAL_MAX = 4000;
const FIND_MAX = 40;
const LINE_MAX = 240;

/** Snapshot lines matching every word of `query` (role, name, text or ref), at most FIND_MAX. */
export function findLines(snapshot: string, query: string): { lines: string[]; total: number } {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = snapshot.split('\n').map((line) => line.trim().replace(/^- /, '')).filter((line) => line && words.every((word) => line.toLowerCase().includes(word)));
  return { lines: hits.slice(0, FIND_MAX).map((line) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line)), total: hits.length };
}

export async function find(browser: BrowserService, key: string, input: { tab?: string; query: string; use?: UseContext }) {
  const state = await browser.snapshot(key, { tab: input.tab, use: input.use }); // refs of this look count for the next act
  return { state, ...findLines(state.snapshot, input.query) };
}

export async function consoleOf(browser: BrowserService, key: string, input: { tab?: string; pattern?: string; errorsOnly?: boolean; limit?: number; use?: UseContext }) {
  const { session, page, tab } = await browser.tabOf(key, input.tab, input.use);
  await browser.refreshHidden(session, page);
  return { tab, url: session.hidden.redact(page.url()), lines: consoleLines(session.logs.get(page)?.console ?? [], input, session.hidden.redact) };
}

export async function networkOf(browser: BrowserService, key: string, input: { tab?: string; urlPattern?: string; failedOnly?: boolean; limit?: number; requestId?: string; use?: UseContext }) {
  const { session, page, tab } = await browser.tabOf(key, input.tab, input.use);
  const log = session.logs.get(page);
  await browser.refreshHidden(session, page);
  const redact = session.hidden.redact;
  if (!input.requestId) {
    return { tab, url: redact(page.url()), lines: networkLines(log?.network ?? [], input, redact) };
  }
  const details = await log?.details(input.requestId, redact);
  if (!details) throw new WorkforceError('not_found', `No request ${redact(input.requestId)} in this tab's log. List requests with browser.network.`);
  const { entry, headers, body, bodyCut } = details;
  const lines = [
    `${entry.id} ${entry.method} ${entry.failure ? `failed: ${entry.failure}` : entry.status ?? 'pending'} ${entry.url} (${entry.type})`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    '(other headers are not shown)',
    ...(body !== undefined ? ['---', body, ...(bodyCut ? ['… (body cut)'] : [])] : []),
  ];
  return { tab, url: redact(page.url()), lines };
}

export async function evaluate(browser: BrowserService, key: string, input: { tab?: string; expression: string; use?: UseContext }) {
  const { session, page, tab } = await browser.tabOf(key, input.tab, input.use);
  if (!page.evaluate) throw new WorkforceError('unavailable', 'This browser cannot evaluate scripts.');
  let text: string;
  try {
    const value = await page.evaluate(input.expression);
    text = value === undefined ? 'undefined' : typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  } catch (error) {
    text = `Error: ${(error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300)}`;
  }
  text = session.hidden.redactCodes(text); // before the cut: a one-time code of this session, whole or box by box
  return { tab, url: session.hidden.redactCodes(page.url()), text: text.slice(0, EVAL_MAX), truncated: text.length > EVAL_MAX };
}

export interface WaitFor { text?: string; gone?: string; url?: string; change?: boolean; idle?: boolean; timeoutMs?: number }

/** In the page: resolves true when `text` shows or `gone` no longer does (without either, at the first DOM change), false after `ms` or when `globalThis.__wfStop[arg.id]()` is called. A MutationObserver, no polling. */
const OBSERVE = `(function (arg) {
  return new Promise(function (resolve) {
    var want = (arg.text || arg.gone || '').toLowerCase();
    var met = function () { return !!want && !!document.body && ((document.body.innerText || '').toLowerCase().indexOf(want) >= 0) !== !!arg.gone; };
    if (met()) { resolve(true); return; }
    var done = false;
    var stops = globalThis.__wfStop = globalThis.__wfStop || {};
    var finish = function (value) { if (done) return; done = true; observer.disconnect(); clearTimeout(timer); delete stops[arg.id]; resolve(value); };
    stops[arg.id] = function () { finish(false); };
    var observer = new MutationObserver(function () { if (!want || met()) finish(true); });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: !!want });
    var timer = setTimeout(function () { finish(false); }, arg.ms);
  });
})`;

const destroyed = (error: unknown) => /Execution context was destroyed|navigat|Target closed|frame was detached/i.test(String(error));

/** Waits for text in the page, its going or the first change; a navigation counts as a change and re-arms a text or gone wait on the new page. */
async function observe(page: PageLike, { text, gone }: WaitFor, deadline: number, signal: AbortSignal): Promise<boolean> {
  const evaluate = page.evaluate?.bind(page);
  if (!evaluate) throw new WorkforceError('unavailable', 'This browser cannot wait for page changes.');
  const id = ++observing;
  // On abort the observer and timer in the page end now, not at their own time.
  const stop = () => { void Promise.resolve(evaluate(`(globalThis.__wfStop || {})[${id}] && globalThis.__wfStop[${id}]()`)).catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try { return await lookUntil(page, evaluate, { text, gone }, deadline, signal, id); } finally { signal.removeEventListener('abort', stop); }
}
let observing = 0;

async function lookUntil(page: PageLike, evaluate: NonNullable<PageLike['evaluate']>, { text, gone }: WaitFor, deadline: number, signal: AbortSignal, id: number): Promise<boolean> {
  for (;;) {
    const ms = deadline - Date.now();
    if (ms <= 0 || signal.aborted) return false;
    try {
      return (await evaluate(`${OBSERVE}(${JSON.stringify({ text: text ?? '', gone, ms, id })})`)) === true;
    } catch (error) {
      if (!destroyed(error)) throw error;
      if (!text && !gone) return true; // the page navigated: that is a change
      await page.waitForLoadState('domcontentloaded', { timeout: Math.max(1, deadline - Date.now()) }).catch(() => undefined);
    }
  }
}

/** `work`'s answer, or false the moment `signal` aborts (Playwright's own wait runs out at its timeout, which is no later than the deadline). */
function unlessStopped(signal: AbortSignal, work: Promise<boolean>): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  let onAbort!: () => void;
  const stopped = new Promise<boolean>((resolve) => { onAbort = () => resolve(false); signal.addEventListener('abort', onAbort, { once: true }); });
  return Promise.race([work, stopped]).finally(() => signal.removeEventListener('abort', onAbort));
}

/** One condition, event-driven, for a `waitFor` on the page and browser.wait (the caller bounds the time); answers whether it came and the change list. */
export async function wait(browser: BrowserService, key: string, input: { tab?: string; for: WaitFor; full?: boolean; use?: UseContext; signal?: AbortSignal }): Promise<Reviewed & { met: boolean; waitedMs: number }> {
  const conditions = [input.for.text, input.for.gone, input.for.url, input.for.change, input.for.idle].filter((value) => value !== undefined && value !== false && value !== '');
  if (conditions.length !== 1) throw new WorkforceError('bad_request', 'Wait for exactly one of text, gone, url, change or idle.');
  const ms = Math.max(input.for.timeoutMs ?? 10_000, 100);
  const { session, page } = await browser.tabOf(key, input.tab, input.use);
  const before = browser.mark(session, page);
  const started = Date.now();
  const deadline = started + ms;
  const signal = input.signal ?? new AbortController().signal;
  let met: boolean;
  if (input.for.url) {
    const matches = urlMatcher(input.for.url);
    if (matches(page.url())) met = true;
    else if (!page.waitForURL) throw new WorkforceError('unavailable', 'This browser cannot wait for an address.');
    else met = await unlessStopped(signal, page.waitForURL((url) => matches(url.href), { timeout: ms, waitUntil: 'commit' }).then(() => true, () => false));
  } else if (input.for.idle) {
    met = await unlessStopped(signal, page.waitForLoadState('networkidle', { timeout: ms }).then(() => true, () => false));
  } else {
    met = await observe(page, input.for, deadline, signal);
  }
  const waitedMs = Date.now() - started;
  return { ...await browser.review(session, page, before, input.full), met, waitedMs };
}
