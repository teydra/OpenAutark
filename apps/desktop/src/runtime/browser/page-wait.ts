// Waiting on a web page: one listen on a tab – in the agent's own browser through inspect.ts, in the person's browser
// through its driver (side.ts) – with waits/engine.ts. browser.wait answers with it, for a call of its own and for each look a
// `waitFor` takes at a page (SurfaceWatch).
// Owns: that probe, and what a wait on a page answers. Never: keeps time or waits by polling.

import type { ToolContext, ToolOutput } from '../tools/types.ts';
import { text } from '../tools/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SIDE_WAIT_MAX_MS } from '../../shared/model/side-browser.ts';
import type { BrowserService } from './service.ts';
import { wait, type WaitFor } from './inspect.ts';
import { sideCall, sidePage } from './side.ts';
import { pageText, sideOn, useOf, type On, type Place, type Places } from './place.ts';
import { waitLine, waitUntil, type Probe } from '../waits/engine.ts';
import { createHash } from 'node:crypto';

type WaitOn = On & { full?: boolean };
interface PageLook { met: boolean; error?: string; changed?: boolean; page: ReturnType<typeof sidePage>; body: string }

/** One listen on a page – its own browser's events or the side driver's wait; `look()` is what the last one saw. */
export function pageProbe(browser: BrowserService, places: Places, ctx: ToolContext, on: WaitOn, condition: WaitFor): { probe: Probe; place: Place; look(): PageLook | undefined } {
  const place = places.use(ctx, on);
  let look: PageLook | undefined;
  const probe: Probe = {
    ...(place === 'own' ? {} : { maxMs: SIDE_WAIT_MAX_MS }),
    async until(signal, ms) {
      if (place === 'own') {
        const outcome = await wait(browser, ctx.agent.id, { tab: on.tab, for: { ...condition, timeoutMs: ms }, full: on.full, use: useOf(ctx), signal });
        look = { met: outcome.met, changed: outcome.changed, page: outcome, body: outcome.changes.text };
      } else {
        const where = sideOn(ctx, place, on);
        // The person's browser cannot hear this signal: on abort it is told to end this agent's wait on that tab.
        const cancel = () => { void sideCall(ctx, { action: 'wait', wait: { cancel: true }, ...where }, 'any').catch(() => undefined); };
        signal.addEventListener('abort', cancel, { once: true });
        let result: Awaited<ReturnType<typeof sideCall>>;
        try { result = await sideCall(ctx, { action: 'wait', wait: { ...condition, timeoutMs: ms }, ...where }, 'any'); } finally { signal.removeEventListener('abort', cancel); }
        look = { met: result.ok, error: result.error, page: sidePage(result), body: [result.changes, result.text].filter(Boolean).join('\n') };
      }
      return look.met ? `\n${pageText(ctx, place, look.page, look.body)}` : undefined;
    },
  };
  return { probe, place, look: () => look };
}

/** Waits for one thing on a page, then answers with what changed there. `line`: how the wait went. */
export async function waitOnPage(browser: BrowserService, places: Places, ctx: ToolContext, on: WaitOn, { timeoutMs, ...condition }: WaitFor & { timeoutMs: number }): Promise<{ line: string; output: ToolOutput }> {
  ctx.status('waiting for the page');
  const { probe, place, look } = pageProbe(browser, places, ctx, on, condition);
  const waited = await waitUntil(probe, { timeoutMs, signal: ctx.signal });
  const seen = look();
  if (!seen) { const line = waitLine(waited); return { line, output: text(line) }; }
  const { page, changed } = seen;
  const met = waited.met; // an answer after the deadline came too late (engine.ts)
  const more = place === 'own' ? ` · page ${changed ? 'changed' : 'did not change'}` : !met && seen.error ? ` (${seen.error.slice(0, 200)})` : '';
  const line = waitLine({ met, afterMs: waited.afterMs }, { more });
  return { line, output: { ...text(pageText(ctx, place, page, seen.body, line)), structured: { url: page.url, tab: page.tab, met, ...(place === 'own' ? { changed } : {}) } } };
}

/** What `waitFor.changed` holds against: address, words, number of elements and what the fields hold. */
const READING = `(function () {
  var words = document.body ? document.body.innerText : '';
  var fields = Array.prototype.map.call(document.querySelectorAll('input,textarea,select'), function (e) { return e.type === 'password' ? e.value.length : e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value; });
  return JSON.stringify({ drawn: !words.trim(), seen: [location.href, words, document.getElementsByTagName('*').length, fields] });
})()`;

/** One sign for how a page stands. A page without words (a canvas game) is held against its picture. Undefined while it cannot be
 *  read (between two addresses): neither the start nor a change. */
export async function pageSign(browser: BrowserService, places: Places, ctx: ToolContext, on: WaitOn): Promise<string | undefined> {
  const place = places.use(ctx, on);
  const sign = createHash('sha256');
  if (place !== 'own') {
    const words = (await sideCall(ctx, { action: 'text', ...sideOn(ctx, place, on) })).text;
    if (words === undefined) return undefined;
    sign.update(words);
  } else {
    const { page } = await browser.tabOf(ctx.agent.id, on.tab, useOf(ctx));
    if (!page.evaluate) throw new WorkforceError('unavailable', 'This browser cannot wait for page changes.');
    const read = await page.evaluate(READING).catch(() => undefined) as string | undefined;
    if (read === undefined) return undefined;
    sign.update(read);
    if ((JSON.parse(read) as { drawn: boolean }).drawn) sign.update(await page.screenshot({ type: 'jpeg', quality: 50 }));
  }
  return `state ${sign.digest('hex').slice(0, 16)}`;
}
