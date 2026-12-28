// One Moonwalk job on one open tab, whoever ordered it: an agent (moon-tool.ts) or the person (moon-person.ts).
// Owns: what a job may start with, the preview's inputs, the line to the models and what it costs.
// Never: chooses the tab or who may start a job, asks for an approval, or words the report.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonRun } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { isSendName, type MoonPermit } from '../../shared/model/moon-permit.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import type { RuntimeServices } from '../contracts.ts';
import { combineCosts, type AttemptCost } from '../models/pricing.ts';
import { openMoonLine, type MoonLineOptions } from '../moonwalk/ask.ts';
import { pickSeat } from '../moonwalk/ask-seats.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import type { MoonResult } from '../moonwalk/job-result.ts';
import type { MoonJob } from '../moonwalk/job-state.ts';
import { moonwalk } from '../moonwalk/job.ts';
import { gotchaAction } from '../tools/builtin/gotcha.ts';
import { safeRedact } from '../tools/outputs.ts';
import type { MoonGate } from './moon-gate.ts';
import { MOON_STOPPED } from './moon-live.ts';
import { MoonTabPage } from './moon-page.ts';
import { normaliseUrl } from './page.ts';
import { maskSetupKeys } from './place.ts';

/** Text on its way to a model, a screen or a log: without stored secrets and setup keys. */
export function moonSafe(services: RuntimeServices, value: string): string {
  return maskSetupKeys(safeRedact(services.secrets, value));
}

/** The job's words and the one press an agent allows are checked; the address it starts at, when it names one. */
export function moonStart(services: RuntimeServices, args: { job: string; url?: string; send?: MoonPermit }): string | undefined {
  if (!args.job.trim()) throw new WorkforceError('bad_request', 'Give Moonwalk a job in words.');
  const { send } = args;
  const sent = send ? [send.button, send.to, send.toField ?? '', ...send.fields.flatMap((f) => [f.name ?? '', f.text]), ...(send.also ?? [])] : [];
  for (const input of [args.job, args.url ?? '', ...sent]) {
    if (/secret:\/\//i.test(input) || moonSafe(services, input) !== input) {
      throw new WorkforceError('bad_request', `Give the job${send ? ', the web address and what to send' : ' and web address'} without secrets or private links.`);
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

/** On GOTCHA opening an address can publish. The small models of a job never do that in someone's name. */
function refuse(address: string): string | undefined {
  return gotchaAction(address) && 'This address writes on GOTCHA, a public place. Moonwalk leaves it closed; the agent opens it with web.fetch.';
}

/** A stop that came with its own words (moon-live.ts) keeps them. */
export function moonActive(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof WorkforceError ? signal.reason : new WorkforceError('cancelled', 'Moonwalk was cancelled.');
}

/** Check cancellation again after an approval wait. Ending the job must work even after cancellation. */
function preview(signal: AbortSignal, run: MoonRun): MoonRun {
  return async (call) => {
    if (call.op !== 'end') moonActive(signal);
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

/** Both measured seats and the worker are there, before a tab is touched. Each check also chooses again at the time of the press. */
export function moonSeats(services: RuntimeServices): void {
  pickSeat(services, 'check');
  pickSeat(services, 'second-check');
  pickSeat(services, 'work');
}

export interface MoonWork {
  job: string;
  /** Where it starts, as moonStart gave it back; without it the job begins on the page the tab shows. */
  url?: string;
  /** The one final press an agent allowed. A person's own job has none: that press stays theirs. */
  send?: MoonPermit;
  human?: boolean;
  signal: AbortSignal;
  run: MoonRun;
  gate: MoonGate;
  /** Who pays, and under which run or job the cost is booked. */
  payer: string;
  ref: string;
  limits?: MoonJob['limits'];
  /** What it does right now, in a few words that hold nothing typed or stored. */
  onStep?: (step: string) => void;
  /** The tab is there and was looked at once. */
  opened?: () => void;
}

export interface MoonWorked { result: MoonResult; dollars: number; basis: AttemptCost['basis'] }

export async function workMoon(services: RuntimeServices, work: MoonWork, options: MoonLineOptions = {}): Promise<MoonWorked> {
  const { job, url, signal } = work;
  const page = new MoonTabPage(preview(signal, work.run), { human: work.human, gate: work.gate, passed: url, refuse, signal });
  const prices: AttemptCost[] = [];
  const line = openMoonLine(services, {
    ...options,
    onUsage(entry) {
      const price = priceAttempt(services, entry, entry.usage, work.ref);
      prices.push(price);
      bookTurnCost(services, work.payer, work.ref, combineCosts([price]));
      options.onUsage?.(entry);
    },
  });
  try {
    await page.open();
    moonActive(signal);
    work.opened?.();
    const result = await moonwalk({
      job, url, page, send: work.send, signal, ...(work.limits ? { limits: work.limits } : {}),
      onStep: (step) => work.onStep?.(moonSafe(services, step)),
      ask: (question, bill) => line.ask({
        ...question, messages: question.messages.map(({ role, content }) => ({ role, content: moonSafe(services, content) })),
      }, bill),
    });
    // A driver interrupted mid-command can report a closed tab before the loop sees Stop. The one allowed press that went out stays told.
    if (signal.aborted && result.end !== 'pressed') {
      const theirs = signal.reason instanceof WorkforceError && signal.reason.message === MOON_STOPPED;
      result.end = 'stopped';
      result.answer = `${theirs ? MOON_STOPPED : 'The job was stopped.'} An interrupted step may have reached the page. Check the tab before retrying.`;
      result.plain = 'You stopped it. The last step may still have reached the page.';
      result.claim = undefined;
      result.unused ??= work.send?.button; // the one allowed press ends the job, so it did not go
    }
    const { costUsd: dollars = 0, basis } = combineCosts(prices);
    return { result, dollars, basis };
  } catch (error) {
    moonActive(signal); // a stop during begin or the first look, before the loop can report it
    // A question can arrive between starting the job and its first look, before the loop can report the stop.
    if (error instanceof MoonRefused) throw new WorkforceError('conflict', error.message);
    throw error;
  } finally {
    line.close();
    await page.close();
  }
}
