// Moonwalk's line to the models, over the company's own accounts: a job asks, hears commands as they become final, and
// gets one bill line for each time a model was asked. One line belongs to one job; close() ends the conversation it kept.
// A question that breaks before its first command is sent again. Once a command went out it was pressed already, so a later
// break ends the question with the commands that came. When an account fails (its limit, its sign-in) or the worker's model never
// answers, the next one that is connected goes on, for as long as there is a next one (ask-seats.ts).
// A try ends in its time whatever the engine does: the caller hears it at once, and the call is stopped behind it.
// Owns: the tries, their time, the bill, and what the account services hear of a failure. Never: chooses the model
// (ask-seats.ts), speaks a provider's language (ask-key.ts, ask-plan.ts), or reads what a line means.

import type { AccountService, RuntimeServices } from '../contracts.ts';
import type { Account, RouteDecision } from '../../shared/model/providers.ts';
import { WorkforceError, type WorkforceErrorData } from '../../shared/errors.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { ultrafastTimes } from '../../shared/model/moonwalk.ts';
import { accountFailure, recordAccountFailure, type AccountFailure } from '../accounts/failure.ts';
import { isPaidLock } from '../accounts/paid-lock.ts';
import { priceAttempt } from '../agents/turn-cost.ts';
import { cachedInput, isDeclined } from '../engines/shared.ts';
import { turnError, type FetchFn } from '../engines/http/common.ts';
import type { TokenUsage } from '../models/pricing.ts';
import { sendByKey, type MoonTry, type MoonUsed } from './ask-key.ts';
import { lineReader } from './ask-lines.ts';
import { planLine, type PlanLine } from './ask-plan.ts';
import { pickSeat, type MoonSeat } from './ask-seats.ts';
import type { MoonAsk, MoonBill, MoonQuestion, MoonRole } from './types.ts';

const TIMEOUT_MS = 45_000;
const TRIES = 4;
/** The wait before the next try grows by this with each one. */
const PAUSE_MS = 300;

export interface MoonLine {
  ask: MoonAsk;
  /** Lets a plan's program start while the job's page still loads, so the first command comes sooner. Never fails, sends nothing. */
  warm(role: MoonRole, system: string): Promise<void>;
  /** The job is over. */
  close(): void;
}

export interface MoonLineOptions {
  /** Once for each time a model was asked and used something, as the helper calls report it (decision/engine-runner.ts). */
  onUsage?: (used: { account: Account; route: RouteDecision; usage: TokenUsage }) => void;
  /** A plan's line that was opened ahead (warm.ts); the job closes it like its own. */
  plan?: PlanLine;
  /** Tests: the request itself, and the wait between two tries. */
  fetch?: FetchFn;
  pause?: (ms: number) => Promise<void>;
}

/** How one try ended for the loop below. `given`: a command of it was already handed on. */
interface Tried { text: string; given: boolean; late: boolean; stop: MoonTry['stop']; error?: WorkforceErrorData }

export function openMoonLine(s: RuntimeServices, options: MoonLineOptions = {}): MoonLine {
  const plan = options.plan ?? planLine(s);
  const last = new Map<MoonRole, MoonSeat>();
  const hung = new Map<MoonRole, Set<string>>(); // accounts that never answered in this job, while another one could go on
  const pause = options.pause ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }));

  const report = (seat: MoonSeat, usage: TokenUsage) => {
    try { options.onUsage?.({ account: seat.account, route: routeOf(seat), usage }); } catch (error) { s.log.warn('moonwalk usage not recorded', { error: String(error) }); }
  };

  const once = async (seat: MoonSeat, question: MoonQuestion, bill: MoonBill[]): Promise<Tried> => {
    const started = performance.now();
    // Only who works the page issues independent commands. A login choice needs its whole answer.
    const give = works(question.role) ? question.onLine : undefined;
    question.onModel?.(seat.model.model, !/claude/i.test(seat.model.model)); // Claude was seen to do it only with a last press, and job.ts lets that go once
    const reader = lineReader(give);
    const used: MoonUsed = {};
    const stop = new AbortController();
    let first = 0;
    let over = false; // what an engine still says after its try was given up reaches nobody
    const feed = (delta: string) => {
      if (over || !delta) return;
      first ||= performance.now() - started;
      reader.push(delta);
    };
    const run: Promise<MoonTry> = (seat.way === 'key'
      ? sendByKey({ services: s, fetch: options.fetch }, seat, question, feed, stop.signal, used)
      : plan.send(seat, question, feed, stop.signal)
    ).catch((error: unknown) => turnError(error, stop.signal));

    const { end, late } = await inTime(run, question);
    over = true;
    if (!end) stop.abort();

    const usage = end ? end.usage : used.usage;
    const cut = !end || end.error !== undefined;
    let counted: TokenUsage | undefined;
    if (usage || reader.size()) {
      counted = charged(s, seat, cut || !usage ? guessed(usage, question, reader.size()) : usage); // some engines name no tokens
      bill.push({ ...billLine(s, seat, counted, { first: Math.round(first), ms: Math.round(performance.now() - started), ...(cut || end?.cut ? { cut: true } : {}) }), ...(question.role === 'help' ? { by: 'help' as const } : {}) });
    }
    // A plan's program names its tokens only when it has ended, which after a stop is a moment later; a key's are known now.
    if (!end && !usage) void run.then((after) => {
      const actual = after.usage ? charged(s, seat, after.usage) : counted;
      if (actual) report(seat, actual);
    });
    else if (counted) report(seat, counted);

    return {
      text: reader.end(!cut && !end?.cut),
      given: give !== undefined && reader.given() > 0,
      ...(end?.cut && !works(question.role) ? { error: { code: 'unavailable' as const, message: 'The model gave only part of its answer.' } } : {}),
      late,
      stop: end?.stop ?? 'interrupted',
      ...(end?.error ? { error: end.error } : {}),
      ...(late ? { error: { code: 'timeout' as const, message: `${seat.model.name} did not finish its answer within ${Math.round((question.timeoutMs ?? TIMEOUT_MS) / 100) / 10} seconds.` } } : {}),
    };
  };

  const ask: MoonAsk = async (question, bill) => {
    const tries = Math.max(1, question.tries ?? TRIES);
    const out = new Set<string>(hung.get(question.role));
    let broke = 0; // on this seat
    let seat = pickSeat(s, question.role, out, last.get(question.role));
    for (let at = 1; ; at++) {
      if (question.signal?.aborted) throw stopped(); // also when the job was stopped during a pause
      const tried = await once(seat, question, bill);
      if (question.signal?.aborted) throw stopped();
      if (!tried.error) { last.set(question.role, seat); return tried.text; }

      const failure = tried.late ? undefined : accountFailure({ text: '', stop: tried.stop, error: tried.error });
      if (tried.given) { // its commands are pressed; a lost connection says nothing about the account, a used-up limit does
        if (failure && failure !== 'overload') note(seat, tried);
        return tried.text;
      }
      const goOn = at < tries && !tried.late;
      if (goOn && breaks(tried.error, failure) && broke++ === 0) { await pause(PAUSE_MS * at); continue; }
      const next = failure || (tried.late && works(question.role)) ? other(seat, question.role, failure, out) : undefined;
      if (next) {
        if (failure) note(seat, tried);
        else hung.set(question.role, new Set(out)); // no question of this job waits for it again
        seat = next;
        broke = 0;
        at = 0; // the next one has all its tries; `out` grows with each, so this ends
        continue;
      }
      // Nobody else can: a break is tried again here, and so is a key's limit, which is often one of a few seconds.
      if (goOn && (breaks(tried.error, failure) || (failure === 'limit' && seat.way === 'key' && (tried.error.retryAfterMs ?? 0) <= PAUSE_MS * at))) { await pause(PAUSE_MS * at); continue; }
      if (failure) note(seat, tried);
      throw new WorkforceError(tried.error.code, tried.error.message, { retryAfterMs: tried.error.retryAfterMs, details: tried.error.details });
    }
  };

  /** The accounts hear of a failure as from every helper call: they cool, ask for a sign-in, or are left alone. */
  const note = (seat: MoonSeat, tried: Tried) => {
    for (const one of [seat.account, ...twins(s.accounts, seat.account)]) {
      try { recordAccountFailure({ accounts: s.accounts, clock: s.clock, notifications: s.notifications }, one, seat.model.model, { text: '', stop: tried.stop, error: tried.error }); } catch (error) { s.log.warn('moonwalk account failure not recorded', { error: String(error) }); }
    }
  };

  /** The next seat without what just failed: the model there when the provider no longer has it, else the account with its twins. */
  const other = (seat: MoonSeat, role: MoonRole, failure: AccountFailure | undefined, out: Set<string>): MoonSeat | undefined => {
    if (failure === 'gone') out.add(seat.model.id);
    else for (const one of [seat.account, ...twins(s.accounts, seat.account)]) out.add(one.id);
    try { return pickSeat(s, role, out); } catch { return undefined; }
  };

  return {
    ask,
    warm: async (role, system) => {
      try {
        const seat = pickSeat(s, role);
        last.set(role, seat);
        await plan.warm(seat, system, role);
      } catch { /* the first question says what is wrong */ }
    },
    close: () => plan.close(),
  };
}

const works = (role: MoonRole): boolean => role === 'work' || role === 'help';

const stopped = () => new WorkforceError('cancelled', 'The job was stopped.');

/** A failure on the way, not an answer: a server's error, a lost connection. The same question may well work a moment later. */
const breaks = (error: WorkforceErrorData, failure: AccountFailure | undefined): boolean =>
  // A substitute or a plan that cannot set the check's effort needs a different account, not the same request again.
  error.details?.wrongModel !== true && !(error.details?.local === true && error.details?.sent === false)
  && (failure === 'overload' || (!failure && error.code === 'internal')) && !isPaidLock(error) && !isDeclined(error) && error.details?.keyRefused !== true;

/** The try's end, or nothing when its time was up (`late`) or the job was stopped first – also when the engine never answers. */
async function inTime(run: Promise<MoonTry>, question: MoonQuestion): Promise<{ end?: MoonTry; late: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let halt: (() => void) | undefined;
  const given = new Promise<{ late: boolean }>((resolve) => {
    timer = setTimeout(() => resolve({ late: true }), question.timeoutMs ?? TIMEOUT_MS);
    halt = () => resolve({ late: false });
    question.signal?.addEventListener('abort', halt, { once: true });
  });
  try {
    return await Promise.race([run.then((end) => ({ end, late: false })), given]);
  } finally {
    clearTimeout(timer);
    if (halt) question.signal?.removeEventListener('abort', halt);
  }
}

/** The other entries of the same key: what one failed with, they all do. */
function twins(accounts: AccountService, account: Account): Account[] {
  if (!account.secretId) return [];
  return accounts.list().filter((one) => one.id !== account.id && one.secretId === account.secretId
    && (one.baseUrl ?? '') === (account.baseUrl ?? '') && (account.baseUrl ? true : one.provider === account.provider));
}

/** What a broken try used, where its provider had no time to say: about three characters to a token, rather too much than too little. */
function guessed(usage: TokenUsage | undefined, question: MoonQuestion, answered: number): TokenUsage {
  const asked = question.system.length + question.messages.reduce((sum, { content }) => sum + content.length, 0);
  return { ...(usage ?? { inputTokens: Math.ceil(asked / 3) }), outputTokens: Math.max(usage?.outputTokens ?? 0, Math.ceil(answered / 3)) };
}

/** An answer at Ultrafast speed costs a multiple of the list price, and the provider names no dollars: the usage carries them from here on. */
function charged(s: RuntimeServices, seat: MoonSeat, usage: TokenUsage): TokenUsage {
  if (!seat.fast) return usage;
  const { basis, usd } = priceAttempt(s, { account: seat.account, route: routeOf(seat) }, usage, 'moonwalk');
  return usd === undefined || basis === 'unpriced' ? usage : { ...usage, costUsd: usd * ultrafastTimes(s.clock.now()) };
}

function billLine(s: RuntimeServices, seat: MoonSeat, usage: TokenUsage, times: Pick<MoonBill, 'first' | 'ms' | 'cut'>): MoonBill {
  const read = cachedInput(usage);
  const write = usage.cacheWriteTokens ?? 0;
  // Dollars only where money is really charged: what the job sums up here may be booked as spent.
  const cost = accountCharge(seat.account) === 'paid' ? priceAttempt(s, { account: seat.account, route: routeOf(seat) }, usage, 'moonwalk') : undefined;
  const dollars = cost && cost.basis !== 'unpriced' ? cost.usd : undefined; // an unknown price is not a price of nothing
  return { model: seat.model.model, in: Math.max(0, usage.inputTokens - read - write), write, read, out: usage.outputTokens, ...(dollars === undefined ? {} : { dollars }), ...times };
}

function routeOf(seat: MoonSeat): RouteDecision {
  return { modelId: seat.model.id, engine: seat.model.engine, accountId: seat.account.id, effort: seat.effort, category: 'moonwalk', reason: 'moonwalk', by: 'rules', alternatives: [] };
}
