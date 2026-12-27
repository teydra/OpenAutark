// Reads the words after "Hey Autark" while the ChatGPT plan cannot (spoken-model.ts asks it then): the helper lane's model.
// 25.12.2026: with the plan at its limit every question started a process of its own, and on a loaded PC the nine seconds of a
// reading were over before its answer came. So one conversation always waits, open and with nothing said in it: a question
// takes it, and the next one opens. It holds one question only. What anybody said near a locked phone must not stand beside
// the next command, and the keys of the places (c1, t1 …) mean others in every question.
// The first question after a quiet time finds none waiting, unless the phone asked for its name before it (warm). The one that
// waits ends STAND_IN_IDLE_MS after the last question: a process costs memory.
// Its instructions and its form are there before the question is known. So what a locked phone or a doubtful take needs besides
// comes with the question, and the form has room for all of it; a field left empty that was asked for is read as the careful
// answer (spoken-reading.ts readingOf). It never costs money (allowPaid false).
// Owns: that conversation, one per runtime. Never: what is asked and what an answer means (spoken-reading.ts), or when (spoken-model.ts).

import { idleStop, type IdleTimers } from '../../shared/flow/lazy.ts';
import type { RuntimeServices } from '../contracts.ts';
import { createChatOpener, type ChatOpener, type KeptChat } from '../decision/engine-runner.ts';
import { realTimers } from '../flow/timers.ts';
import { MEANT, READING_SCHEMA, READING_SYSTEM, readingInput, readingRules, RISKS, type ReadingAsk } from './spoken-reading.ts';

/** Below the ten minutes after which the engine ends a quiet process by itself (engines/claude/kept.ts IDLE_MS). */
export const STAND_IN_IDLE_MS = 5 * 60_000;
/** A conversation younger than this may still be starting its process. The next one then opens after the answer: two that start at once slow each other. */
export const STARTS_MS = 5_000;

export const STAND_IN_SYSTEM = `${READING_SYSTEM}

The message may begin with further rules. They say what belongs in risk, called and meant, or how a name in the words is read. A field that no rule in the message speaks of is "".`;

/** The reading's form with room for what every question may need besides. All of it is required, for some models take no other form; "" says that it was not asked for. */
export const STAND_IN_SCHEMA: Record<string, unknown> = {
  ...READING_SCHEMA,
  properties: { ...READING_SCHEMA.properties as object, risk: { type: 'string', enum: [...RISKS, ''] }, called: { type: 'string' }, meant: { type: 'string', enum: [...MEANT, ''] } },
  required: [...READING_SCHEMA.required as string[], 'risk', 'called', 'meant'],
};

/** One question as the conversation gets it. */
export const standInInput = (ask: ReadingAsk): string => {
  const rules = readingRules(ask);
  return [...(rules.length ? ['Further rules for this message:', ...rules, 'The question:'] : []), readingInput(ask)].join('\n\n');
};

export interface StandIn {
  /** A question will come: its conversation opens now and not inside it. Never throws. */
  warm(): void;
  /** The answer to one question, in the reading's form; throws when none comes within `ms`. */
  ask(ask: ReadingAsk, ms: number): Promise<string>;
  stop(): void;
}

/** Rejects once the time is up. An answer waits for its process to start first, and nothing else ends that wait. */
const over = (signal: AbortSignal) => new Promise<never>((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); });

export function createStandIn(opener: ChatOpener, timers: IdleTimers = realTimers): StandIn {
  let waits: KeptChat | undefined; // open, and nothing was said in it
  let ended = false;
  const ready = (): KeptChat => {
    waits ??= opener({ purpose: 'spoken', system: STAND_IN_SYSTEM, effort: 'low', schema: STAND_IN_SCHEMA, needs: { structured: true }, label: 'spoken reading', allowPaid: false });
    waits.open(); // each time: one that found no model then may find one now, and one whose process has ended gets a new one
    return waits;
  };
  const rest = () => {
    idle.clear();
    waits?.close();
    waits = undefined;
  };
  const idle = idleStop({ ms: STAND_IN_IDLE_MS, stop: rest, timers });
  const prepare = () => {
    if (ended) return;
    try { ready(); } catch { /* the question opens it, or says why it cannot */ }
  };
  return {
    warm() {
      if (ended) return;
      prepare();
      idle.touch();
    },
    async ask(ask, ms) {
      const runs = (waits?.openFor?.() ?? 0) >= STARTS_MS;
      const chat = ready();
      waits = undefined;
      const used = idle.hold();
      try {
        const signal = AbortSignal.timeout(ms);
        const answer = chat.say({ input: standInInput(ask), signal, deadlineMs: ms });
        if (runs) prepare(); // for the question after this one
        const said = await Promise.race([answer, over(signal)]);
        return said.structured === undefined ? said.text : JSON.stringify(said.structured);
      } finally {
        chat.close();
        prepare();
        used();
      }
    },
    stop() {
      ended = true;
      rest();
    },
  };
}
const standIns = new WeakMap<object, StandIn>();
/** In its place once the app ends: a reading that still comes then starts no process. */
const CLOSED: StandIn = { warm() {}, ask: () => Promise.reject(new Error('Autark is closing.')), stop() {} };

/** This runtime's stand-in; nothing runs before its first use. */
export function standInOf(services: RuntimeServices): StandIn {
  let one = standIns.get(services);
  if (!one) standIns.set(services, one = createStandIn(createChatOpener(services)));
  return one;
}

/** Shutdown. */
export function stopStandIn(services: object): void {
  standIns.get(services)?.stop();
  standIns.set(services, CLOSED);
}
