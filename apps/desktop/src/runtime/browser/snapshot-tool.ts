// browser.snapshot, the one tool that reads a page: its elements with refs, only the lines that match `query`, or its
// visible text – after `waitFor`, what changed since my last look. Until 0.3.69 these were browser.snapshot, browser.find,
// browser.extract and browser.wait; the first two old names run here (`replaces`), browser.wait keeps its own code
// (inspect-tools.ts) for `change` and `idle`, and a linked PC gets the call under the name it knows (`wire`).
// Owns: this tool's schema, what one call gives, and its outputs. Never: acts on the page.

import type { ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SIDE_WAIT_MAX_MS } from '../../shared/model/side-browser.ts';
import { conditionOf } from '../waits/condition.ts';
import { find, WAIT_MAX_MS, type WaitFor } from './inspect.ts';
import { waitOnPage } from './page-wait.ts';
import { maskSetupKeys, pageText, sideOn, tabLine, TAB_PROP, UNTRUSTED, useOf, WHERE_PROP, type On, type Places } from './place.ts';
import type { BrowserService } from './service.ts';
import { sideCall, sidePage } from './side.ts';

const NAME = 'browser.snapshot';
/** The first Autark whose browser.snapshot waits and reads text: an older linked PC gets the old names instead. */
const SINCE = '0.3.70';

type Read = On & { query?: string; text?: boolean; css?: string; maxChars?: number; full?: boolean; waitFor?: Record<string, unknown> };

/** What the call gives: the elements, the lines that match `query`, or the text (css and maxChars say so as well). */
function wanted(args: Read): 'elements' | 'lines' | 'text' {
  const words = args.text === true || args.css !== undefined || args.maxChars !== undefined;
  if (words && args.query !== undefined) throw new WorkforceError('bad_request', 'query gives the elements that match, text the visible text: one of them in a call.');
  return words ? 'text' : args.query !== undefined ? 'lines' : 'elements';
}

/** The call's wait when the page itself shows it (text, gone, url); undefined for a pause, a file, a window and the like. */
function onPage(waitFor: Record<string, unknown>): (WaitFor & { timeoutMs: number }) | undefined {
  const { kind, value, timeoutMs } = conditionOf(waitFor, 'page', NAME);
  return kind === 'text' || kind === 'gone' || kind === 'url' ? { [kind]: value, timeoutMs } : undefined;
}

export function snapshotTool(browser: BrowserService, places: Places): ToolDef {
  /** The elements: all of them, or after a wait (`line`) what changed unless `full`. */
  async function elements(args: Read, ctx: ToolContext, line?: string, changes?: () => ReturnType<BrowserService['review']>): Promise<ToolOutput> {
    const place = places.use(ctx, args);
    if (place !== 'own') {
      const result = await sideCall(ctx, { action: 'snapshot', full: line === undefined || args.full === true, ...sideOn(ctx, place, args) });
      const page = sidePage(result);
      return { ...text(pageText(ctx, place, page, [result.changes, result.text].filter(Boolean).join('\n'), line)), structured: { url: page.url, tab: page.tab } };
    }
    if (changes) {
      const state = await changes();
      return { ...text(pageText(ctx, place, state, state.changes.text, line)), structured: { url: state.url, tab: state.tab, changed: state.changed } };
    }
    const state = await browser.snapshot(ctx.agent.id, { tab: args.tab, use: useOf(ctx) });
    return { ...text(pageText(ctx, place, state, state.snapshot, line)), structured: { url: state.url, tab: state.tab } };
  }

  async function matching(args: Read, ctx: ToolContext, line?: string): Promise<ToolOutput> {
    const query = args.query!;
    const nothing = `Nothing on the page matches "${query}".`;
    const place = places.use(ctx, args);
    if (place !== 'own') {
      const result = await sideCall(ctx, { action: 'find', query, ...sideOn(ctx, place, args) });
      const page = sidePage(result);
      return { ...text(pageText(ctx, place, page, result.text || nothing, line)), structured: { url: page.url, tab: page.tab } };
    }
    const found = await find(browser, ctx.agent.id, { tab: args.tab, query, use: useOf(ctx) });
    const more = found.total - found.lines.length;
    const body = found.lines.length ? [...found.lines, ...(more > 0 ? [`… ${more} more – narrow the query`] : [])].join('\n') : nothing;
    return { ...text(pageText(ctx, 'own', found.state, body, line)), structured: { url: found.state.url, tab: found.state.tab, matches: found.total } };
  }

  async function visibleText(args: Read, ctx: ToolContext, line?: string): Promise<ToolOutput> {
    let result: { text: string; truncated: boolean; tab: string; url: string; title: string };
    const place = places.use(ctx, args);
    if (place !== 'own') {
      const side = await sideCall(ctx, { action: 'text', ...sideOn(ctx, place, args) });
      const max = Math.max(500, Math.min(args.maxChars ?? 30_000, 100_000));
      const raw = side.text ?? '';
      result = { ...sidePage(side), text: raw.slice(0, max), truncated: raw.length > max };
    } else {
      result = await browser.extract(ctx.agent.id, { tab: args.tab, css: args.css, maxChars: args.maxChars, use: useOf(ctx) });
    }
    return { ...text(`${line ? `${line}\n` : ''}${tabLine(place, result)}\n${UNTRUSTED}\n---\n${maskSetupKeys(result.text)}${result.truncated ? '\n… (truncated)' : ''}`), structured: { url: result.url, tab: result.tab } };
  }

  const read = { elements, lines: matching, text: visibleText };

  return defineTool<Read>({
    name: NAME,
    replaces: { 'browser.find': true, 'browser.extract': (args) => ({ ...args, text: true }) },
    description: "Reads a tab as its snapshot: the page's elements with refs, which browser.act works on. With query only the matching lines come back, enough to find one button on a big page. With text: true the visible text comes instead, for reading what the page says. With waitFor it waits first, for a text, an address or just a while, and then gives what changed.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 200, description: 'Words of an element\'s role, name or text, e.g. "button send".' },
        text: { type: 'boolean', description: 'true: the visible text instead of the elements.' },
        css: { type: 'string', maxLength: 500, description: "With text: only this selector's text (my own browser)." },
        maxChars: { type: 'integer', minimum: 500, maximum: 100_000, description: 'With text.' },
        full: { type: 'boolean', description: 'With waitFor: true gives the whole snapshot instead of what changed.' },
        tab: TAB_PROP, where: WHERE_PROP,
      },
      additionalProperties: false,
    },
    category: 'read', remote: true, waits: true, waitsOn: 'page', waitsFirst: true,
    needs: { gate: 'web', web: 'tab' },
    describe(args) {
      const what = wanted(args);
      const summary = what === 'lines' ? `Find "${args.query!.slice(0, 80)}" on the browser page` : what === 'text' ? 'Read text from the browser page' : args.waitFor ? 'Wait for the browser page' : 'Read the browser page';
      return { summary, reversible: true, external: false };
    },
    wire(args) {
      const { query, text: _, css, maxChars, full, waitFor, tab, where } = args;
      const on = { ...(tab === undefined ? {} : { tab }), ...(where === undefined ? {} : { where }) };
      const what = wanted(args);
      if (waitFor) {
        const condition = onPage(waitFor);
        const known = what === 'elements' && condition && condition.gone === undefined && condition.timeoutMs <= Math.min(WAIT_MAX_MS, SIDE_WAIT_MAX_MS);
        return known ? { name: 'browser.wait', args: { ...condition, ...(full === undefined ? {} : { full }), ...on } } : { name: NAME, args: { ...args }, since: SINCE };
      }
      if (what === 'lines') return { name: 'browser.find', args: { query, ...on } };
      if (what === 'text') return { name: 'browser.extract', args: { ...(css === undefined ? {} : { css }), ...(maxChars === undefined ? {} : { maxChars }), ...on } };
      return { name: NAME, args: on };
    },
    async run(args, ctx) {
      const what = wanted(args);
      if (!args.waitFor) return read[what](args, ctx);
      const condition = onPage(args.waitFor);
      if (condition) {
        const { line, output } = await waitOnPage(browser, places, ctx, args, condition);
        // the person's browser answers a wait with what changed only: `full` is one more look there
        return what === 'elements' && !(args.full && places.use(ctx, args) !== 'own') ? output : read[what](args, ctx, line);
      }
      const ready = ctx.stepWait?.({ ...args });
      if (!ready) throw new WorkforceError('unavailable', 'Nothing here can wait for that.');
      if ('refused' in ready) return failure(ready.refused);
      try {
        let changes: (() => ReturnType<BrowserService['review']>) | undefined;
        if (what === 'elements' && places.use(ctx, args) === 'own') {
          const { session, page } = await browser.tabOf(ctx.agent.id, args.tab, useOf(ctx));
          const before = browser.mark(session, page);
          changes = () => browser.review(session, page, before, args.full);
        }
        const { line } = await ready.wait(text(''));
        return await read[what](args, ctx, line, changes);
      } finally { ready.close(); }
    },
  });
}
