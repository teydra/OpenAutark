// One Moonwalk job from start to end, on whatever screen somebody opened for it: the model line, what its calls cost and
// whom they are booked to, and how a stop is told.
// Owns: the job's words before they go out (no secret, no private link), the spend, the stop. Never: opens a place to work in,
// asks its gates or words the result for a reader (browser/moon-tool.ts, phone/moon-work.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonPermit } from '../../shared/model/moon-permit.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import { MOON_STOPPED } from '../browser/moon-live.ts';
import { maskSetupKeys } from '../browser/place.ts';
import type { RuntimeServices } from '../contracts.ts';
import { combineCosts, type AttemptCost } from '../models/pricing.ts';
import { safeRedact } from '../tools/outputs.ts';
import { openMoonLine, type MoonLineOptions } from './ask.ts';
import { pickSeat } from './ask-seats.ts';
import { moonwalk } from './job.ts';
import { MoonRefused } from './job-refused.ts';
import type { MoonResult } from './job-result.ts';
import type { MoonJob } from './job-state.ts';
import type { MoonPage } from './types.ts';

export interface MoonWork {
  /** What to do, what to bring back, where to stop. */
  job: string;
  /** Where it starts, checked by whoever opens the page; without it the job begins on what the page shows. */
  url?: string;
  /** The one final press an agent allowed. A person's own job has none: `review` shows them such a press, or it stays theirs. */
  send?: MoonPermit;
  /** The page to work on, not opened yet. It is closed when the job ends. */
  page: MoonPage & { open(): Promise<unknown>; close(): Promise<void> };
  signal: AbortSignal;
  /** Whom the model calls are booked to, and under which run or task. */
  payer: string;
  ref: string;
  /** The worker's rules, where they are not those of a web page. */
  rules?: string;
  /** Phone only: open an app while the plan's worker starts, before the page asks for its first screen. */
  startApp?: () => Promise<void>;
  limits?: MoonJob['limits'];
  /** Each step in a few words, as it begins. */
  onStep?(step: string): void;
  /** Only a person's own job: the pause before a press that can't be taken back, and the words they add (job-state.ts). */
  review?: MoonJob['review'];
  listen?: MoonJob['listen'];
  parts?: MoonJob['parts'];
  /** The page is open; from here on the job may act. */
  opened?(): void;
  /** What a stop leaves open: for the agent, and for the person who ordered the job. */
  cut: { answer: string; plain: string };
}

export interface MoonWorked { result: MoonResult; dollars: number; basis: AttemptCost['basis'] }

/** Text on its way to a model, a screen or a log: without stored secrets and setup keys. */
export const moonSafe = (services: Pick<RuntimeServices, 'secrets'>, value: string): string => maskSetupKeys(safeRedact(services.secrets, value));

/** The job's words as they may go to a model; throws where they hold a secret or a private link. */
export function moonWords(services: Pick<RuntimeServices, 'secrets'>, ...words: string[]): void {
  if (!words[0]?.trim()) throw new WorkforceError('bad_request', 'Give Moonwalk a job in words.');
  if (words.some((value) => /secret:\/\//i.test(value) || moonSafe(services, value) !== value)) {
    throw new WorkforceError('bad_request', 'Give the job without secrets or private links.');
  }
}

/** Both checks and the worker have a model, before anything is touched. Each check also chooses again at the time of the press. */
export function moonSeats(services: RuntimeServices): void {
  for (const seat of ['check', 'second-check', 'work'] as const) pickSeat(services, seat);
}

/** A stop that came with its own words (browser/moon-live.ts) keeps them. */
export function moonActive(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof WorkforceError ? signal.reason : new WorkforceError('cancelled', 'Moonwalk was cancelled.');
}

export async function workJob(services: RuntimeServices, work: MoonWork, options: MoonLineOptions = {}): Promise<MoonWorked> {
  const { job, url, send, page, signal, rules, limits, onStep, review, listen, parts } = work;
  moonActive(signal);
  moonWords(services, job);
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
    if (page.apps && rules) void line.warm('work', rules);
    if (work.startApp) {
      await work.startApp();
      moonActive(signal);
    }
    await page.open();
    moonActive(signal);
    work.opened?.();
    const result = await moonwalk({
      job, url, send, page, signal,
      ...(rules ? { rules } : {}), ...(limits ? { limits } : {}), ...(listen ? { listen, parts } : {}),
      ...(review ? { review: (text: string) => review(moonSafe(services, text)) } : {}),
      ...(onStep ? { onStep: (step: string) => onStep(moonSafe(services, step)) } : {}),
      ask: (question, bill) => line.ask({
        ...question, messages: question.messages.map(({ role, content }) => ({ role, content: moonSafe(services, content) })),
      }, bill),
    });
    // A driver interrupted mid-step can report a closed page before the loop sees the stop. The one allowed press that went out stays told.
    if (signal.aborted && result.end !== 'pressed') {
      const { reason } = signal;
      const theirs = reason instanceof WorkforceError && reason.message.startsWith(MOON_STOPPED) ? reason.message : 'The job was stopped.';
      result.end = 'stopped';
      result.answer = `${theirs} ${work.cut.answer}`;
      result.plain = `You stopped it. ${work.cut.plain}`;
      result.claim = undefined;
      result.unused ??= send?.button; // the one allowed press ends the job, so it did not go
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
