// browser.console, browser.network, browser.eval and browser.wait – in the agent's own browser through inspect.ts, in the
// person's browser through its driver (side.ts); where a call goes is place.ts. console, network and wait only read; eval
// runs a script in the page (a device step like browser.act). Outputs carry the untrusted-content line and pass the
// vault's redaction; B-080: a page head names its browser (place.ts PLACE_NAMES). browser.wait is in no list since 0.3.70
// (browser.snapshot with waitFor stands for it, snapshot-tool.ts) and runs on for old calls, `change` and `idle`.
// Owns: these schemas and outputs, and the page as a surface to wait on. Never: keeps time or waits by polling (page-wait.ts).

import type { ToolDef, ToolOutput } from '../tools/types.ts';
import { failure, text } from '../tools/types.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { SIDE_TEXT_MAX, SIDE_WAIT_MAX_MS } from '../../shared/model/side-browser.ts';
import type { BrowserService } from './service.ts';
import { consoleOf, evaluate, networkOf, WAIT_MAX_MS, type WaitFor } from './inspect.ts';
import { pageProbe, pageSign, waitOnPage } from './page-wait.ts';
import { waitUntil } from '../waits/engine.ts';
import { surfaceAnswer } from '../waits/short.ts';
import { sideCall } from './side.ts';
import { PLACE_NAMES, sideOn, TAB_PROP, UNTRUSTED, useOf, WHERE_PROP, type On, type Places } from './place.ts';

const LIMIT = { type: 'integer', minimum: 1, maximum: 200 };
const ON = { tab: TAB_PROP, where: WHERE_PROP };
const read = (summary: string) => ({ summary, reversible: true, external: false });
const lines = (head: string, body: readonly string[], empty: string, structured: unknown): ToolOutput => ({ ...text([head, UNTRUSTED, ...(body.length ? body : [empty])].join('\n')), structured });

export function inspectTools(browser: BrowserService, places: Places): ToolDef[] {

  const consoleTool = defineTool<On & { pattern?: string; errorsOnly?: boolean; limit?: number }>({
    name: 'browser.console',
    description: "Returns a tab's console messages and uncaught errors since it opened, newest last.",
    inputSchema: { type: 'object', properties: { pattern: { type: 'string', maxLength: 200 }, errorsOnly: { type: 'boolean' }, limit: LIMIT, ...ON }, additionalProperties: false },
    category: 'read', remote: true,
    needs: { gate: 'web', web: 'tab' },
    describe: () => read('Read the browser console'),
    async run(args, ctx) {
      const place = places.use(ctx, args);
      if (place !== 'own') {
        const result = await sideCall(ctx, { action: 'console', ...(args.pattern ? { pattern: args.pattern } : {}), errorsOnly: args.errorsOnly === true, limit: args.limit ?? 50, ...sideOn(ctx, place, args) });
        return lines(`Console of tab ${result.tab ?? ''} · ${result.url ?? ''}`, (result.text ?? '').split('\n').filter(Boolean), 'No console messages.', { tab: result.tab });
      }
      const result = await consoleOf(browser, ctx.agent.id, { ...args, use: useOf(ctx) });
      return lines(`Console of tab ${result.tab} · ${result.url}`, result.lines, 'No console messages.', { tab: result.tab, count: result.lines.length });
    },
  });

  const network = defineTool<On & { urlPattern?: string; failedOnly?: boolean; limit?: number; requestId?: string }>({
    name: 'browser.network',
    description: "Lists a tab's network requests since it opened, or shows one with its body. Cookies and auth headers stay out.",
    inputSchema: { type: 'object', properties: { urlPattern: { type: 'string', maxLength: 300 }, failedOnly: { type: 'boolean' }, limit: LIMIT, requestId: { type: 'string', maxLength: 40, description: 'One request with its body.' }, ...ON }, additionalProperties: false },
    category: 'read', remote: true,
    needs: { gate: 'web', web: 'tab' },
    describe: (args) => read(args.requestId ? `Read browser request ${args.requestId}` : 'List browser requests'),
    async run(args, ctx) {
      const place = places.use(ctx, args);
      if (place !== 'own') {
        const result = await sideCall(ctx, { action: 'network', ...(args.urlPattern ? { pattern: args.urlPattern } : {}), errorsOnly: args.failedOnly === true, limit: args.limit ?? 50, ...(args.requestId ? { requestId: args.requestId } : {}), ...sideOn(ctx, place, args) });
        return lines(`Requests of tab ${result.tab ?? ''} · ${result.url ?? ''}`, (result.text ?? '').split('\n').filter(Boolean), 'No requests.', { tab: result.tab });
      }
      const result = await networkOf(browser, ctx.agent.id, { ...args, use: useOf(ctx) });
      return lines(`Requests of tab ${result.tab} · ${result.url}`, result.lines, 'No requests.', { tab: result.tab });
    },
  });

  const evalTool = defineTool<On & { expression: string }>({
    name: 'browser.eval',
    description: "Evaluates a JavaScript expression in the page and returns its JSON result. It reads what the snapshot does not show: a value in the page's state, a computed style, a long list in one go. Clicks and input go through browser.act, where the page gets real input and what is sent is journaled.",
    inputSchema: { type: 'object', properties: { expression: { type: 'string', minLength: 1, maxLength: 4000 }, ...ON }, required: ['expression'], additionalProperties: false },
    category: 'device', remote: true, waitsOn: 'page',
    needs: { gate: 'web' },
    describe: (args) => ({ summary: `Run a script in the browser page: ${args.expression.replace(/\s+/g, ' ').slice(0, 120)}`, reversible: false, external: false }),
    async run(args, ctx) {
      const place = places.use(ctx, args);
      if (place !== 'own') {
        const result = await sideCall(ctx, { action: 'eval', expression: args.expression, ...sideOn(ctx, place, args) });
        return { ...text(`Tab ${result.tab ?? ''} · ${PLACE_NAMES[place]} · ${result.url ?? ''}\n${UNTRUSTED}\n---\n${(result.text ?? '').slice(0, SIDE_TEXT_MAX)}`), structured: { tab: result.tab } };
      }
      const result = await evaluate(browser, ctx.agent.id, { ...args, use: useOf(ctx) });
      return { ...text(`Tab ${result.tab} · ${PLACE_NAMES.own} · ${result.url}\n${UNTRUSTED}\n---\n${result.text}${result.truncated ? '\n… (truncated)' : ''}`), structured: { tab: result.tab } };
    },
  });

  const waitTool = defineTool<On & WaitFor & { full?: boolean; state?: boolean }>({
    name: 'browser.wait', hidden: 'browser.snapshot',
    description: `Waits until the page shows a text, reaches an address, changes or goes idle, up to ${WAIT_MAX_MS / 1000} s. Then I get what changed.`,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 300 }, url: { type: 'string', minLength: 1, maxLength: 500, description: 'Part of the address.' }, change: { type: 'boolean' },
        gone: { type: 'string', minLength: 1, maxLength: 300, description: 'A text that should go.' },
        state: { type: 'boolean', description: 'true: no wait, one short sign that is another once the page looks different.' },
        idle: { type: 'boolean', description: 'Network idle.' }, timeoutMs: { type: 'integer', minimum: 100, maximum: Math.min(WAIT_MAX_MS, SIDE_WAIT_MAX_MS) }, ...ON,
        full: { type: 'boolean', description: 'true: the whole snapshot instead of what changed.' },
      },
      additionalProperties: false,
    },
    category: 'read', remote: true, waits: true,
    needs: { gate: 'web', web: 'tab' },
    describe: () => read('Wait for the browser page'),
    async run(args, ctx) {
      if (args.state) {
        const sign = await pageSign(browser, places, ctx, args);
        return sign ? text(sign) : failure('The page cannot be read right now.');
      }
      const wanted = { text: args.text, url: args.url, gone: args.gone, change: args.change, idle: args.idle };
      const timeoutMs = args.timeoutMs ?? 10_000;
      if (!ctx.look) return (await waitOnPage(browser, places, ctx, args, { ...wanted, timeoutMs })).output;
      const { probe, look } = pageProbe(browser, places, ctx, args, wanted);
      const waited = await waitUntil(probe, { timeoutMs, signal: ctx.signal });
      const tab = look()?.page.tab; // the next look stays on this tab
      return text(surfaceAnswer(waited.met ? waited.seen ?? '' : undefined, tab ? ` · tab ${tab}` : ''));
    },
    // `waitFor` text, gone, url and changed after a page step, on the tab the step answered for.
    watches: {
      surface: 'page', minMs: 100, maxMs: Math.min(WAIT_MAX_MS, SIDE_WAIT_MAX_MS), stateMs: 500,
      args: ({ kind, value }, { args, output, last }, ms) => {
        const tab = (output?.structured as { tab?: string } | undefined)?.tab ?? args.tab ?? / · tab (\S+)$/.exec(last ?? '')?.[1];
        const on = { ...(args.where ? { where: args.where } : {}), ...(tab ? { tab } : {}) };
        return kind === 'changed' ? { state: true, ...on } : { [kind]: value, timeoutMs: ms, ...on };
      },
    },
  });

  return [consoleTool, network, evalTool, waitTool];
}
