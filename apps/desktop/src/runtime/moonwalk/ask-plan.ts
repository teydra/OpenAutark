// One Moonwalk question over a plan: through the plan's own, unmodified program (Claude Code, Codex), as Autark's engines run it.
// Starting that program takes longer than the answer, so a job's work keeps one conversation open: each step says only its
// new message, and the program still holds the ones before. A check or a login's name is one question without a past, and the
// two checks of a press run at the same time; each gets a program of its own that ends with its answer, so nothing an earlier
// check read can colour the next one.
// A plan's program takes no answer length and cannot switch thinking off: an answer far past its length is stopped here, and
// the smallest effort stands in for no thinking.
// Owns: the kept conversation of one job, and one engine call per try. Never: reads a sign-in, chooses the account, or sends a
// failed question again (only a conversation whose program has ended meanwhile is told anew, once).

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { EngineTurnResult } from '../engines/types.ts';
import { assertChargeAllowed } from '../accounts/paid-lock.ts';
import { HELPER_DIR, runOnce } from '../decision/engine-runner.ts';
import { assertCurrent, MAX_ANSWER, type MoonTry } from './ask-key.ts';
import type { MoonSeat } from './ask-seats.ts';
import type { MoonQuestion } from './types.ts';

/** Characters a token holds at most in such short lines: past max * this the answer is surely longer than allowed. */
const CHARS_PER_TOKEN = 4;

type Said = MoonQuestion['messages'];
interface Talk { seat: MoonSeat; system: string; session: { ref: string; generation: number }; said: Said; answer: string }

export interface PlanLine {
  send(seat: MoonSeat, question: MoonQuestion, feed: (delta: string) => void, signal: AbortSignal): Promise<MoonTry>;
  /** Starts the program for the job's work ahead, while the page still loads. Sends nothing; a failure shows at the first question. */
  warm(seat: MoonSeat, system: string): Promise<void>;
  /** The job has ended: the kept program ends too. */
  close(): void;
}

export function planLine(s: RuntimeServices): PlanLine {
  let talk: Talk | undefined; // taken out while a question runs on it, so no second one can get in between
  let opening: Promise<void> | undefined;
  let closed = false;

  const drop = (one: Talk | undefined) => {
    if (!one) return;
    try { void s.engines.get(one.seat.model.engine).unload?.(one.seat.account, one.session.ref)?.catch(() => {}); } catch { /* the engine is gone, its program with it */ }
  };
  const keep = (one: Talk) => { if (closed) drop(one); else { drop(talk); talk = one; } };

  /** The kept conversation when `question` is its next step, else nothing (a kept one that does not fit ends here). */
  const take = (seat: MoonSeat, question: MoonQuestion): Talk | undefined => {
    const one = talk;
    talk = undefined;
    if (!one) return undefined;
    const alive = s.engines.get(one.seat.model.engine).keeps?.(one.session.ref) !== false;
    if (alive && one.seat.account.id === seat.account.id && one.seat.model.id === seat.model.id && one.system === question.system && follows(one, question.messages)) return one;
    drop(one);
    return undefined;
  };

  const send: PlanLine['send'] = async (seat, question, feed, signal) => {
    const kept = question.role === 'work' && s.engines.get(seat.model.engine).caps.sessions;
    if (kept) await opening;
    const exact = question.role === 'check' || question.role === 'second-check';
    if (exact) {
      // The catalog combines accounts and can fill in missing efforts from priors. Check this plan's own listing.
      assertCurrent(s, seat, true);
      const listed = await s.engines.get(seat.model.engine).listModels(seat.account).catch(() => []);
      if (signal.aborted || question.signal?.aborted) return { stop: 'interrupted', error: { code: 'cancelled', message: 'The job was stopped.' } };
      if (!listed.some((model) => model.model === seat.model.model && model.efforts.includes(seat.effort))) {
        return { stop: 'error', error: { code: 'unavailable', details: { local: true, sent: false },
          message: `The plan could not confirm ${seat.model.name} at ${seat.effort} effort. The check was not sent.` } };
      }
    }
    const full = new AbortController();
    const most = (question.max ?? MAX_ANSWER) * CHARS_PER_TOKEN;
    // A CLI can retry behind the engine's back. Deltas from a discarded try are not commands.
    // Count them to bound the turn, but dispatch only the final text, once.
    let size = 0;
    const run = (one: Talk | undefined): Promise<EngineTurnResult> => {
      assertCurrent(s, seat, exact);
      return runOnce(s, seat.model.engine, { account: seat.account, model: seat.model.model, effort: seat.effort }, {
        system: question.system,
        ...(seat.model.provider === 'claude' ? { finalResultOnly: true } : {}),
        ...(exact ? { exact: true, exactEffort: true } : {}),
        input: [{ type: 'text', text: one ? question.messages[question.messages.length - 1].content : asText(question.messages) }],
        signal: AbortSignal.any([signal, full.signal]),
        onEvent: (event) => {
          if (event.type === 'text') {
            size += event.delta.length;
            if (size > most) full.abort();
          } else if (event.type === 'limits') s.accounts.updateLimits(seat.account.id, event.limits);
        },
        ...(kept ? { keep: true as const } : {}),
        ...(one ? { session: one.session } : {}),
      });
    };

    let one = kept ? take(seat, question) : undefined;
    let result: EngineTurnResult;
    try {
      result = await run(one);
      if (one && !size && !signal.aborted && result.stop === 'error' && result.error?.code === 'conflict') {
        drop(one);
        one = undefined; // its program ended between two steps: a new one hears the whole conversation
        result = await run(undefined);
      }
    } catch (error) {
      drop(one); // refused before anything was sent (the paid lock), or the program could not start
      throw error;
    }
    const cut = full.signal.aborted || result.text.length > most;
    const done = result.stop === 'done' && !result.error && !cut && !signal.aborted;
    const session = result.session ?? one?.session;
    if (kept && session) {
      const next: Talk = { seat, system: question.system, session: { ref: session.ref, generation: session.generation }, said: [...question.messages], answer: result.text.trim() };
      if (done) keep(next); else drop(next); // after a break nobody knows what the program still holds
    }
    const usage = result.usage && tokensOf(result.usage);
    if (cut) return { stop: 'interrupted', cut, usage, error: { code: 'unavailable', message: 'The plan answer was too long.' } };
    if (done) {
      feed(result.text);
      return { stop: 'done', usage };
    }
    return { stop: result.stop, usage, error: result.error ?? { code: 'unavailable', message: 'The model stopped without an answer.' } };
  };

  return {
    send,
    warm(seat, system) {
      const engine = s.engines.get(seat.model.engine);
      if (closed || talk || opening || seat.way !== 'plan' || !engine.keepOpen || !engine.caps.sessions) return Promise.resolve();
      const start = async () => {
        assertChargeAllowed(s.settings, seat.account, 'helper call', { now: s.clock.now(), model: seat.model.model, work: true });
        const cwd = path.join(s.paths.temp, HELPER_DIR);
        await mkdir(cwd, { recursive: true, mode: 0o700 });
        const session = await engine.keepOpen!({ account: seat.account, model: seat.model.model, effort: seat.effort, system: { stable: system, volatile: '' }, cwd });
        keep({ seat, system, session, said: [], answer: '' });
      };
      opening = start().catch(() => {}).finally(() => { opening = undefined; });
      return opening;
    },
    close() { closed = true; drop(talk); talk = undefined; },
  };
}

/** Whether `messages` is the kept conversation plus the model's answer plus one new message. */
function follows(one: Talk, messages: Said): boolean {
  if (!one.said.length) return messages.length === 1;
  if (messages.length !== one.said.length + 2) return false;
  const answer = messages[one.said.length];
  return one.said.every((said, at) => said.role === messages[at].role && said.content === messages[at].content)
    && answer.role === 'assistant' && (answer.content === one.answer || !one.answer) // an empty answer stands in the job's list as words of its own
    && messages[messages.length - 1].role === 'user';
}

/** A whole conversation as one message, for a program that has not heard it. */
function asText(messages: Said): string {
  if (messages.length === 1) return messages[0].content;
  const earlier = messages.slice(0, -1).map(({ role, content }) => (role === 'assistant' ? `I answered:\n${content}` : content));
  return ['Earlier in this conversation, in order:', ...earlier, 'And now:', messages[messages.length - 1].content].join('\n\n');
}

/** Only the tokens: the dollars a kept program names are the sum of its whole conversation, not of this answer. */
function tokensOf(usage: NonNullable<EngineTurnResult['usage']>) {
  const { inputTokens, outputTokens, cachedInputTokens, cacheReadTokens, cacheWriteTokens } = usage;
  return { inputTokens, outputTokens, cachedInputTokens, cacheReadTokens, cacheWriteTokens };
}
