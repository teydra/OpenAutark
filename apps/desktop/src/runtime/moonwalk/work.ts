// One Moonwalk job from start to end, on whatever screen somebody opened for it: the model line, what its calls cost and
// whom they are booked to, and how a stop is told.
// Owns: the job's words before they go out (no secret, no private link), the spend, the stop. Never: opens a place to work in,
// asks its gates or words the result for a reader (browser/moon-tool.ts, phone/moon-work.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import { MOON_STOPPED } from '../browser/moon-live.ts';
import { maskSetupKeys } from '../browser/place.ts';
import type { RuntimeServices } from '../contracts.ts';
import { combineCosts, type AttemptCost } from '../models/pricing.ts';
import { safeRedact } from '../tools/outputs.ts';
import { openMoonLine, type MoonLineOptions } from './ask.ts';
import { quickAsker, warmQuick } from './ask-quick.ts';
import { pickSeat } from './ask-seats.ts';
import { moonwalk } from './job.ts';
import { MoonRefused } from './job-refused.ts';
import type { MoonResult } from './job-result.ts';
import type { MoonJob } from './job-state.ts';
import type { MoonStory } from './job-story.ts';
import { stepTimes } from './job-times.ts';
import { RULES } from './rules.ts';
import type { MoonLogins, MoonPage } from './types.ts';

export interface MoonWork {
  /** What to do, what to bring back, where to stop. */
  job: string;
  /** Where it starts, checked by whoever opens the page; without it the job begins on what the page shows. */
  url?: string;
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
  /** The saved logins it may sign in with (saved-logins.ts). Without them a login page is left alone. */
  logins?: MoonLogins;
  /** Each step in a few words, as it begins. */
  onStep?(step: string): void;
  /** Only a person's own job: where the worker's question stands, and the words they add (job-state.ts). */
  onAsk?: MoonJob['onAsk'];
  listen?: MoonJob['listen'];
  parts?: MoonJob['parts'];
  alone?: MoonJob['alone'];
  silence?: MoonJob['silence'];
  /** Finds a press faster than the worker, where it is sure (types.ts). Without it: the company's own (ask-quick.ts). */
  quick?: MoonJob['quick'];
  /** Phone only: the apps on it, by the names under their icons. One an order names can then be opened by the quick press. */
  apps?: () => readonly string[];
  /** The page is open; from here on the job may act. */
  opened?(): void;
  /** The job's story in the log, begun with its place in the list (browser/moon-live.ts). */
  story?: MoonStory;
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

/** The worker has a model, before anything is touched. */
export function moonSeats(services: RuntimeServices): void { pickSeat(services, 'work'); }

/** A stop that came with its own words (browser/moon-live.ts) keeps them. */
export function moonActive(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof WorkforceError ? signal.reason : new WorkforceError('cancelled', 'Moonwalk was cancelled.');
}

export async function workJob(services: RuntimeServices, work: MoonWork, options: MoonLineOptions = {}): Promise<MoonWorked> {
  const { job, url, page, signal, rules, limits, onStep, onAsk, listen, parts, alone, silence, story, logins } = work;
  moonActive(signal);
  moonWords(services, job);
  const log = story?.log ?? services.log;
  const prices: AttemptCost[] = [];
  const onUsage: NonNullable<MoonLineOptions['onUsage']> = (entry) => {
    const price = priceAttempt(services, entry, entry.usage, work.ref);
    prices.push(price);
    bookTurnCost(services, work.payer, work.ref, combineCosts([price]));
    options.onUsage?.(entry);
  };
  const line = openMoonLine(services, { ...options, onUsage });
  const quick = work.quick ?? quickAsker(services, { onUsage, apps: work.apps, fetch: options.fetch, log, safe: (text) => moonSafe(services, text) });
  try {
    if (page.apps && rules) void line.warm('work', rules);
    if (!work.quick) warmQuick(services, options.fetch);
    if (work.startApp) {
      await work.startApp();
      moonActive(signal);
    }
    await page.open();
    moonActive(signal);
    work.opened?.();
    const times = stepTimes(log, page, story?.steps);
    const result = await moonwalk({
      job, url, page, signal, log: (note) => { times(note); story?.note(note); },
      ...(rules ? { rules } : {}), ...(limits ? { limits } : {}), ...(logins ? { logins } : {}), ...(listen ? { listen, parts, silence } : {}), ...(alone ? { alone } : {}),
      quick, onTrouble: () => void line.warm('help', rules ?? RULES),
      ...(onAsk ? { onAsk: (text: string | null) => onAsk(text === null ? null : moonSafe(services, text)) } : {}),
      ...(onStep ? { onStep: (step: string) => onStep(moonSafe(services, step)) } : {}),
      ask: (question, bill) => line.ask({
        ...question, messages: question.messages.map((message) => ({ ...message, content: moonSafe(services, message.content) })),
      }, bill),
    });
    // A driver interrupted mid-step can report a closed page before the loop sees the stop.
    if (signal.aborted) {
      const { reason } = signal;
      const theirs = reason instanceof WorkforceError && reason.message.startsWith(MOON_STOPPED) ? reason.message : 'The job was stopped.';
      result.end = 'stopped';
      result.code = 'from_outside';
      result.answer = `${theirs} ${work.cut.answer}`;
      result.plain = `You stopped it. ${work.cut.plain}`;
      result.claim = undefined;
    }
    const { costUsd: dollars = 0, basis } = combineCosts(prices);
    story?.worked(result, dollars);
    return { result, dollars, basis };
  } catch (error) {
    story?.broke(error);
    moonActive(signal); // a stop during begin or the first look, before the loop can report it
    // A question can arrive between starting the job and its first look, before the loop can report the stop.
    if (error instanceof MoonRefused) throw new WorkforceError('conflict', error.message);
    throw error;
  } finally {
    line.close();
    await page.close();
  }
}
