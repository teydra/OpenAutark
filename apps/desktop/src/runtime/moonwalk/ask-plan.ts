// One Moonwalk question over a plan: through the plan's own, unmodified program (Claude Code, Codex), as Autark's engines run it.
// Starting that program takes longer than the answer, so the worker keeps one conversation open, and its helper another: each
// step says only what came since, and the program still holds what was before. A login's name is one question without a past; it
// gets a program of its own that ends with its answer.
// A plan's program takes no answer length and cannot switch thinking off: an answer far past its length is stopped here, and
// the smallest effort stands in for no thinking.
// Owns: the kept conversation of one job, and one engine call per try. Never: reads a sign-in, chooses the account, or sends a
// failed question again (only a conversation whose program has ended meanwhile is told anew, once).

import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { EngineTurnResult } from '../engines/types.ts';
import { assertChargeAllowed } from '../accounts/paid-lock.ts';
import { HELPER_DIR, runOnce } from '../decision/engine-runner.ts';
import { assertCurrent, MAX_ANSWER, type MoonTry } from './ask-key.ts';
import { onceReader } from './ask-once.ts';
import type { MoonSeat } from './ask-seats.ts';
import type { MoonQuestion, MoonRole } from './types.ts';

/** Characters a token holds at most in such short lines: past max * this the answer is surely longer than allowed. */
const CHARS_PER_TOKEN = 4;

/** Codex offers its models functions that lead nowhere here, and in most answers the small one called them first, which cost a
 *  request each time (measured 29.12.2026). Claude's prompt stays as it is. */
const NO_CALLS = 'Never call exec, wait or any other function, not even to look which tools exist: there are none, and every call costs the person seconds. Write the commands as your reply, at once.';

type Said = MoonQuestion['messages'];
interface Talk { seat: MoonSeat; system: string; session: { ref: string; generation: number }; said: Said; answer: string }

export interface PlanLine {
  send(seat: MoonSeat, question: MoonQuestion, feed: (delta: string) => void, signal: AbortSignal): Promise<MoonTry>;
  /** Starts the program for the job's work ahead, while the page still loads. Sends nothing; a failure shows at the first question. */
  warm(seat: MoonSeat, system: string, role?: MoonRole): Promise<void>;
  /** The job has ended: the kept programs end too. */
  close(): void;
}

export function planLine(s: RuntimeServices): PlanLine {
  const talks = new Map<MoonRole, Talk>(); // taken out while a question runs on it, so no second one can get in between
  const opening = new Map<MoonRole, Promise<void>>();
  let closed = false;

  const drop = (one: Talk | undefined) => {
    if (!one) return;
    try { void s.engines.get(one.seat.model.engine).unload?.(one.seat.account, one.session.ref)?.catch(() => {}); } catch { /* the engine is gone, its program with it */ }
  };
  const keep = (role: MoonRole, one: Talk) => { if (closed) drop(one); else { drop(talks.get(role)); talks.set(role, one); } };

  /** The kept conversation when `question` is its next step, else nothing (a kept one that does not fit ends here). */
  const take = (seat: MoonSeat, question: MoonQuestion): Talk | undefined => {
    const one = talks.get(question.role);
    talks.delete(question.role);
    if (!one) return undefined;
    const alive = s.engines.get(one.seat.model.engine).keeps?.(one.session.ref) !== false;
    if (alive && one.seat.account.id === seat.account.id && one.seat.model.id === seat.model.id && one.system === question.system && follows(one, question.messages)) return one;
    drop(one);
    return undefined;
  };

  const send: PlanLine['send'] = async (seat, question, feed, signal) => {
    const works = question.role === 'work' || question.role === 'help';
    const kept = works && s.engines.get(seat.model.engine).caps.sessions;
    if (kept) await opening.get(question.role);
    const full = new AbortController();
    const most = (question.max ?? MAX_ANSWER) * CHARS_PER_TOKEN;
    // Lines for the page go out as they are written, each once, although a CLI can retry behind the engine's back (ask-once.ts).
    // Any other question needs its whole answer.
    const once = onceReader(feed);
    let size = 0;
    // A picture of the screen goes in as a file, which is gone once the model has answered.
    const shot = question.messages.at(-1)?.picture;
    let file: string | undefined;
    if (shot) {
      const dir = path.join(s.paths.temp, HELPER_DIR);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      file = path.join(dir, `screen-${randomUUID()}.${shot.mime === 'image/png' ? 'png' : 'jpg'}`);
      await writeFile(file, Buffer.from(shot.data, 'base64'), { mode: 0o600 });
    }
    const run = (one: Talk | undefined): Promise<EngineTurnResult> => {
      assertCurrent(s, seat);
      return runOnce(s, seat.model.engine, { account: seat.account, model: seat.model.model, effort: seat.effort }, {
        system: systemFor(seat, question.system),
        finalResultOnly: true,
        input: [
          { type: 'text', text: asText(one?.said.length ? question.messages.slice(one.said.length + 1) : question.messages) },
          ...(file ? [{ type: 'image' as const, path: file, mime: shot!.mime }] : []),
        ],
        signal: AbortSignal.any([signal, full.signal]),
        onEvent: (event) => {
          if (event.type === 'text') {
            size += event.delta.length;
            if (size > most) full.abort();
            else if (works && !signal.aborted) once.push(event.delta);
          } else if (event.type === 'answer') {
            if (event.at === 'start') { size = 0; once.start(); } else if (works && !full.signal.aborted && !signal.aborted) once.block();
          } else if (event.type === 'limits') s.accounts.updateLimits(seat.account.id, event.limits, seat.account);
        },
        ...(kept ? { keep: true as const } : {}),
        ...(one ? { session: one.session } : {}),
        ...(seat.fast ? { serviceTier: 'ultrafast' as const } : {}),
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
    } finally {
      if (file) await rm(file, { force: true }).catch(() => {});
    }
    const cut = full.signal.aborted || result.text.length > most;
    const ended = result.stop === 'done' && !result.error && !cut && !signal.aborted;
    // Said something else than what was pressed: the program is told anew what really went out, and the job looks again.
    const done = ended && once.end(result.text);
    const session = result.session ?? one?.session;
    if (kept && session) {
      const next: Talk = { seat, system: question.system, session: { ref: session.ref, generation: session.generation }, said: [...question.messages], answer: result.text.trim() };
      if (done) keep(question.role, next); else drop(next); // after a break nobody knows what the program still holds
    }
    const usage = result.usage && tokensOf(result.usage);
    if (cut) return { stop: 'interrupted', cut, usage, error: { code: 'unavailable', message: 'The plan answer was too long.' } };
    if (done) return { stop: 'done', usage };
    return { stop: ended ? 'interrupted' : result.stop, usage, error: result.error ?? { code: 'unavailable', message: ended ? 'The model began its answer again and said something else.' : 'The model stopped without an answer.' } };
  };

  return {
    send,
    warm(seat, system, role = 'work') {
      const engine = s.engines.get(seat.model.engine);
      if (closed || talks.has(role) || opening.has(role) || seat.way !== 'plan' || !engine.keepOpen || !engine.caps.sessions) return Promise.resolve();
      const start = async () => {
        assertChargeAllowed(s.settings, seat.account, 'helper call', { now: s.clock.now(), model: seat.model.model, work: true });
        const cwd = path.join(s.paths.temp, HELPER_DIR);
        await mkdir(cwd, { recursive: true, mode: 0o700 });
        const session = await engine.keepOpen!({ account: seat.account, model: seat.model.model, effort: seat.effort, system: { stable: systemFor(seat, system), volatile: '' }, cwd });
        keep(role, { seat, system, session, said: [], answer: '' });
      };
      const open = start().catch(() => {}).finally(() => { opening.delete(role); });
      opening.set(role, open);
      return open;
    },
    close() { closed = true; for (const one of talks.values()) drop(one); talks.clear(); },
  };
}

const systemFor = (seat: MoonSeat, system: string): string => (seat.model.provider === 'codex' ? `${system}\n\n${NO_CALLS}` : system);

/** Whether `messages` is the kept conversation plus the model's answer plus what is new: one message, or several when the
 *  worker or its helper answered in between. A program that was only started has heard nothing and takes any conversation. */
function follows(one: Talk, messages: Said): boolean {
  if (!one.said.length) return true;
  if (messages.length < one.said.length + 2) return false;
  const answer = messages[one.said.length];
  return one.said.every((said, at) => said.role === messages[at].role && said.content === messages[at].content)
    && answer.role === 'assistant' && (answer.content === one.answer || !one.answer) // an empty answer stands in the job's list as words of its own
    && messages[messages.length - 1].role === 'user';
}

/** Several messages as one, for a program that has not heard them. */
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
