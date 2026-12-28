// Moonwalk in one of an agent's open tabs. The normal web gate checks a start site; later visits go through the tab's gates.
// Owns: the preview's inputs, model route, spend and result. Never: lends files, credentials, another PC or a person's Chrome.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { isSendName, type MoonPermit } from '../../shared/model/moon-permit.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import { combineCosts, type AttemptCost } from '../models/pricing.ts';
import { openMoonLine, type MoonLineOptions } from '../moonwalk/ask.ts';
import { pickSeat } from '../moonwalk/ask-seats.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import { moonwalk } from '../moonwalk/job.ts';
import { report } from '../moonwalk/job-result.ts';
import { gotchaAction } from '../tools/builtin/gotcha.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { safeRedact } from '../tools/outputs.ts';
import { text, type ToolContext, type ToolDef } from '../tools/types.ts';
import { moonGate } from './moon-gate.ts';
import { ownMoon } from './moon-own.ts';
import { MoonTabPage } from './moon-page.ts';
import { sideMoon } from './moon-side.ts';
import { normaliseUrl } from './page.ts';
import { maskSetupKeys, type On, PLACE_NAMES, type Places, sideOn, TAB_PROP, UNTRUSTED, WHERE_PROP } from './place.ts';
import type { BrowserService } from './service.ts';

type Job = On & { job: string; url?: string; human?: boolean; send?: MoonPermit };

function safe(ctx: ToolContext, value: string): string {
  return maskSetupKeys(safeRedact(ctx.services.secrets, value));
}

function start(args: Job, ctx: ToolContext): string | undefined {
  if (!args.job.trim()) throw new WorkforceError('bad_request', 'Give Moonwalk a job in words.');
  const { send } = args;
  const sent = send ? [send.button, send.to, send.toField ?? '', ...send.fields.flatMap((f) => [f.name ?? '', f.text]), ...(send.also ?? [])] : [];
  for (const input of [args.job, args.url ?? '', ...sent]) {
    if (/secret:\/\//i.test(input) || safe(ctx, input) !== input) {
      throw new WorkforceError('bad_request', 'Give the job, the web address and what to send without secrets or private links.');
    }
  }
  if (send && !isSendName(send.button)) {
    throw new WorkforceError('bad_request', `Moonwalk presses only a button that does nothing but send, such as Send, Send message or Absenden. "${send.button}" stays with you: leave send out, and it prepares everything up to that press.`);
  }
  if (args.url === undefined) return undefined;
  let url: URL;
  try { url = new URL(normaliseUrl(args.url)); } catch { throw new WorkforceError('bad_request', 'Give a web address (http or https).'); }
  if (url.protocol === 'about:' || url.username || url.password) throw new WorkforceError('bad_request', 'Give a web address without credentials.');
  const closed = refuse(url.href);
  if (closed) throw new WorkforceError('bad_request', closed);
  return url.href;
}

/** On GOTCHA opening an address can publish. The small models of a job never do that in the agent's name. */
function refuse(address: string): string | undefined {
  return gotchaAction(address) && 'This address writes on GOTCHA, a public place. Moonwalk leaves it closed; the agent opens it with web.fetch.';
}

function active(ctx: ToolContext): void {
  if (ctx.signal.aborted) throw new WorkforceError('cancelled', 'Moonwalk was cancelled.');
}

/** Check cancellation again after an approval wait. Ending the job must work even after cancellation. */
function preview(ctx: ToolContext, run: MoonRun): MoonRun {
  return async (call) => {
    if (call.op !== 'end') active(ctx);
    if (call.op === 'do') {
      // A single approval cannot cover what replaces the first target between clicks.
      if (call.step.do === 'double') return { why: 'No double-clicks in this preview. Choose a single action.' };
      const { last, held } = readKey(call.step.keys ?? '');
      // Even in an agent's own tab, copy and cut could overwrite the person's clipboard.
      const clipboard = call.step.do === 'key' && (((held & 6) && /^(?:c|x|v|insert)$/.test(last))
        || ((held & 8) && (last === 'insert' || last === 'delete')));
      if (call.step.do === 'upload' || call.step.do === 'secret' || clipboard) {
        return { why: 'No files, logins or clipboard shortcuts in this preview.' };
      }
    }
    const answer = await run(call);
    if (answer.view && !/^https?:\/\//i.test(answer.view.raw) && answer.view.raw !== 'about:blank') {
      throw new WorkforceError('forbidden', 'Moonwalk needs an open web page.');
    }
    return answer;
  };
}

export function moonTool(browser: BrowserService, places: Places, options: MoonLineOptions = {}): ToolDef {
  return defineTool<Job>({
    name: 'browser.moonwalk',
    description: 'Runs a job in one open browser tab on this PC (Moonwalk preview). I say what to do, what to bring back and where to stop. With url it opens that address first. No tab yet: I use browser.open first. No uploads or automatic sign-in. Needs Sonnet and Haiku; model calls can cost money. Returns a worker answer, page quotes and actions or where it stopped. Neither the answer nor a page quote confirms a final action. It is built to leave what can\'t be taken back (send, delete, publish, pay) to me: it prepares, I check and press. With send I allow one such press, never a payment. The models can make mistakes. I keep high-risk steps out of the job.',
    category: 'device', localAgentOnly: true, hideArgs: ['job', 'url', 'send'],
    needs: { gate: 'web', web: 'show' },
    inputSchema: {
      type: 'object',
      properties: {
        job: { type: 'string', minLength: 1, maxLength: 4000 },
        url: { type: 'string', minLength: 1, maxLength: 4000 },
        tab: TAB_PROP, where: WHERE_PROP,
        human: { type: 'boolean', description: 'Move the pointer and type at a human pace.' },
        send: {
          type: 'object',
          description: 'One final press I allow, on a button that does nothing but send; the job orders it in words too. It goes at most once, and only when the page shows this button, this recipient and these filled fields and nothing else I did not name. Otherwise it is left to me with the reason. Afterwards I check myself whether it worked. Not for payments, attached files or replies with a quote.',
          properties: {
            button: { type: 'string', minLength: 1, maxLength: 200, description: 'The button\'s name as the page shows it.' },
            to: { type: 'string', minLength: 1, maxLength: 400, description: 'The recipient as the page shows it: the address in its field, or the name over the open chat.' },
            toField: { type: 'string', minLength: 1, maxLength: 200, description: 'The name of the recipient field, e.g. To. Without it the heading over the message counts.' },
            fields: {
              type: 'array', minItems: 1, maxItems: 50,
              description: 'Every other filled field with its whole text, ticked boxes with the text on, lists with their chosen entry.',
              items: {
                type: 'object',
                properties: { name: { type: 'string', minLength: 1, maxLength: 200 }, text: { type: 'string', minLength: 1, maxLength: 4000 } },
                required: ['text'], additionalProperties: false,
              },
            },
            also: {
              type: 'array', maxItems: 30, items: { type: 'string', minLength: 1, maxLength: 300 },
              description: 'Only what I have seen there and accept: other words that stand in the form, whole, or the name of a hidden field. A reason that came back names them.',
            },
          },
          required: ['button', 'to', 'fields'], additionalProperties: false,
        },
      },
      required: ['job'], additionalProperties: false,
    },
    describe(args, ctx) {
      const url = start(args, ctx);
      const resource = url && new URL(url).hostname;
      const press = args.send ? `. It may press "${args.send.button}" once` : '';
      return { summary: 'Run a browser job with Moonwalk' + (resource ? ' starting at ' + resource : '') + press, resource, reversible: false, external: true };
    },
    async run(args, ctx) {
      active(ctx);
      const url = start(args, ctx);
      const place = places.of(ctx, args);
      // Check both measured seats before touching the tab. Each check also chooses again at the time of the press.
      pickSeat(ctx.services, 'check');
      pickSeat(ctx.services, 'second-check');
      pickSeat(ctx.services, 'work');
      const run = place === 'own' ? ownMoon(ctx, browser, args.tab) : sideMoon(ctx, sideOn(ctx, place, args));
      const page = new MoonTabPage(preview(ctx, run), { human: args.human, gate: moonGate(ctx), passed: url, refuse, signal: ctx.signal });
      const prices: AttemptCost[] = [];
      const line = openMoonLine(ctx.services, {
        ...options,
        onUsage(entry) {
          const price = priceAttempt(ctx.services, entry, entry.usage, ctx.runId);
          prices.push(price);
          bookTurnCost(ctx.services, ctx.agent.id, ctx.runId, combineCosts([price]));
          options.onUsage?.(entry);
        },
      });
      try {
        await page.open();
        active(ctx);
        places.use(ctx, { where: place });
        const result = await moonwalk({
          job: args.job, url, page, send: args.send, signal: ctx.signal,
          ask: (question, bill) => line.ask({
            ...question, messages: question.messages.map(({ role, content }) => ({ role, content: safe(ctx, content) })),
          }, bill),
        });
        // A driver interrupted mid-command can report a closed tab before the loop sees Stop.
        if (ctx.signal.aborted && result.end !== 'pressed') {
          result.end = 'stopped';
          result.claim = undefined;
          result.answer = 'The job was stopped. An interrupted step may have reached the page. Check the tab before retrying.';
          result.unused ??= args.send?.button; // the one allowed press ends the job, so it did not go
        }
        const { end, ms, calls, checks } = result;
        const { costUsd: dollars = 0, basis } = combineCosts(prices);
        const timing = PLACE_NAMES[place] + ' · ' + ms + ' ms · $' + dollars + ' in priced calls (' + basis + ')';
        return {
          ...text([timing, UNTRUSTED, safe(ctx, report({ ...result, answer: safe(ctx, result.answer), claim: result.claim && safe(ctx, result.claim) }))].join('\n')),
          structured: { end, ms, dollars, calls, checks, finalAction: 'unconfirmed' },
          // The preview has no delivery receipt. Never promote an answer into one in the journal.
          effect: { status: 'unknown' },
        };
      } catch (error) {
        active(ctx); // a stop during begin or the first look, before the loop can report it
        // A question can arrive between starting the job and its first look, before the loop can report the stop.
        if (error instanceof MoonRefused) throw new WorkforceError('conflict', error.message);
        throw error;
      } finally {
        line.close();
        await page.close();
      }
    },
  });
}
