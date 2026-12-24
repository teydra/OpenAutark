// Wires the Gate (a small model decides which agents come into a call) into the calls (wiring.ts createCalls calls wireGate
// after wireLive; stopCalls calls stopGate). The Gate hears each final sentence of the person through the hub (onUtterance)
// and asks the model, effort low, with the answer form GATE_SCHEMA. While Decisions is "auto" or names Luna and a ChatGPT
// plan can answer, an ask is one direct request (engines/lean-codex.ts leanDecides), asked once more when no answer came after
// GATE_HEDGE_MS. Otherwise it goes on the helper lane (decision/engine-runner.ts createChatOpener): one kept conversation per
// call, opened ahead (openGateChat), renewed every GATE_SESSION_ASKS asks, closed with the call.
// The agents the person named hear it at once: the Bridge relays to their running turn or wakes them; with a
// call floor they are also its `named` input, in the same tick as the sentence. With a floor the listener pass
// also runs when the voice finished an answer (hub.onAnswerDone), and its bids go to the floor. Who may come in or bid is
// calls-chat.ts mayJoin; an agent that turns `in` in a call of the standing "Calls" chat becomes a member there.
// Without a hub nothing is wired.
// Owns: that wiring. Never: the Gate's or the ring policy's logic, another package's wiring.

import type { RuntimeServices } from '../../contracts.ts';
import { createChatOpener, type ChatOpener, type KeptChat } from '../../decision/engine-runner.ts';
import { LEAN_DECISIONS, leanCodex, leanDecides, type LeanDeps } from '../../engines/lean-codex.ts';
import { realTimers } from '../../flow/timers.ts';
import type { CallParts } from '../wiring.ts';
import { isCallsChat, joinCallsChat, mayJoin } from './calls-chat.ts';
import { amongPeople } from './deaf-agents.ts';
import { Gate, GATE_HEDGE_MS, GATE_TIMEOUT_MS, type GateAsk } from './gate.ts';
import { GATE_SCHEMA, GATE_SYSTEM, gateLine } from './gate-prompt.ts';
import { callHub } from './hub-of.ts';
import type { CallLiveState } from '../../../shared/model/call-live.ts';
import { floorOf, liveOf } from './live-wiring.ts';
import { rosterCard } from './roster-cards.ts';

interface Wired { gate: Gate; off: Array<() => void>; chats: Map<string, KeptChat> }
const wired = new WeakMap<object, Wired>();

/** The gate's purpose in the decisions and the lean call (engines/lean-codex.ts LEAN_DECISIONS). */
const GATE_PURPOSE = 'call gate';

/** Sentences one kept Luna session takes before a new one starts. */
export const GATE_SESSION_ASKS = 20;

/** One ask the direct way: Luna's answer, or undefined when that way cannot give one (the kept conversation then does). */
export type DirectAsk = (line: string, signal: AbortSignal) => Promise<string | undefined>;

/** The direct way: one request on the ChatGPT plan, when the lean call's own rule lets the gate take it (leanDecides). */
export function directLuna(services: RuntimeServices, deps: LeanDeps = {}, hedgeMs: number = GATE_HEDGE_MS): DirectAsk {
  return async (line, signal) => {
    if (!leanDecides(services, GATE_PURPOSE)) return undefined;
    const answer = await leanCodex(services, { system: GATE_SYSTEM, input: line, schema: GATE_SCHEMA, tier: LEAN_DECISIONS.get(GATE_PURPOSE), effort: 'low', purpose: GATE_PURPOSE, signal, hedgeMs }, deps);
    return answer?.text;
  };
}

/**
 * A call's kept gate conversation, opened now: its process starts before an ask needs it. 10.12.2026 (F3 on teydra-linux,
 * Haiku 5.5 on Claude Code, 138 decisions): 13 of the 14 asks that ran into GATE_TIMEOUT_MS were the first ask on a new
 * conversation – a call's first, or the first after a GATE_SESSION_ASKS renewal – because the Claude Code process started
 * inside the ask (≈ 3 s on a loaded PC, plus the answer). So it is opened when the call has listening agents (wireGate) and
 * the next one right after the last ask on the old one, in the quiet before the next sentence.
 */
export function openGateChat(opener: () => ChatOpener, chats: Map<string, KeptChat>, callId: string): KeptChat {
  chats.get(callId)?.close();
  const kept = opener()({ purpose: GATE_PURPOSE, system: GATE_SYSTEM, effort: 'low', schema: GATE_SCHEMA, history: { lines: 0, chars: 0 }, label: 'call gate' });
  kept.open();
  chats.set(callId, kept);
  return kept;
}

/** One call's Luna as the Gate asks it: the direct request, else the kept conversation (structured answer, else the text). */
export function lunaAsk(opener: () => ChatOpener, chats: Map<string, KeptChat>, callId: string, direct?: DirectAsk): GateAsk {
  let asked = 0;
  let on: KeptChat | undefined;
  return async (input, signal) => {
    const line = gateLine(input);
    const answer = await direct?.(line, signal);
    if (answer !== undefined) return answer;
    signal.throwIfAborted(); // the call ended meanwhile: no conversation is opened for it
    let kept = chats.get(callId);
    // none yet, or the session's last ask is still stopping (the Gate's deadline passed) and the next sentence is already here
    if (!kept || (kept === on && asked >= GATE_SESSION_ASKS)) kept = openGateChat(opener, chats, callId);
    if (kept !== on) { on = kept; asked = 0; } // opened ahead (at the call's start or after the last ask), or now
    const nth = (asked += 1); // this ask's own number: a late end of an earlier one must not close under a later one
    try {
      const said = await kept.say({ input: line, signal, deadlineMs: GATE_TIMEOUT_MS });
      return said.structured ?? said.text;
    } finally {
      // the session's last ask: the next one opens now, not inside the next ask; a call that ended took its conversation already
      // a failed open must not replace this ask's answer: the next ask finds the old one spent and opens one itself
      if (nth >= GATE_SESSION_ASKS && chats.get(callId) === kept) { try { openGateChat(opener, chats, callId); } catch { /* opened by the next ask */ } }
    }
  };
}

/** Starts the Gate for this runtime; options for tests. */
export function wireGate(services: object, calls: CallParts, options: { opener?: ChatOpener; lean?: LeanDeps; hedgeMs?: number } = {}): void {
  const s = services as RuntimeServices;
  const hub = callHub(services);
  if (!hub || wired.has(services)) return;
  const chats = new Map<string, KeptChat>();
  let opener = options.opener;
  const direct = directLuna(s, options.lean, options.hedgeMs);
  const openerOf = () => opener ??= createChatOpener(s);
  const gate = new Gate({
    hub,
    ask: (callId) => lunaAsk(openerOf, chats, callId, direct),
    close: (callId) => { chats.get(callId)?.close(); chats.delete(callId); },
    card: (state, agentId) => rosterCard(s, state, agentId),
    mayJoin: (state, agentId) => mayJoin(s, state, agentId, 'gate'),
    amongPeople: (state) => amongPeople(s, state),
    bids: (callId, bids, heard, asked) => floorOf(services)?.bids(callId, bids, heard, asked),
    named: (callId, agentIds) => floorOf(services)?.named(callId, agentIds),
    down: (callId) => floorOf(services)?.release(callId),
    clock: s.clock,
    timers: realTimers,
    log: s.log,
  });
  /** A running call with listening agents whose asks go to the kept conversation gets it now (openGateChat). */
  const warm = (state: CallLiveState) => {
    if (state.state !== 'running' || gate.isOver(state.callId) || chats.has(state.callId) || !state.agents.some((agent) => agent.role === 'listening')) return;
    if (leanDecides(s, GATE_PURPOSE)) return; // the direct request needs no conversation
    try { openGateChat(openerOf, chats, state.callId); } catch (error) { s.log.warn('gate: conversation not opened ahead', { error: String(error) }); }
  };
  const off = [
    hub.onUtterance((callId, text, source) => {
      void gate.utterance(callId, text, source)
        .then((decision) => {
          if (!decision?.addressed?.length) return undefined;
          const state = hub.state(callId);
          // Before a voice is attached, the floor can already be held for this line.
          if (state && !state.voice && state.floor?.until !== undefined) return undefined;
          return liveOf(services)?.bridge.addressed(callId, decision.addressed);
        })
        .catch((error: unknown) => s.log.warn('gate failed', { callId, error: String(error) }));
    }),
    hub.onAnswerDone((callId, agentId) => {
      void gate.answered(callId, agentId).catch((error: unknown) => s.log.warn('gate failed', { callId, error: String(error) }));
    }),
    hub.onChange((state) => {
      warm(state);
      if (!isCallsChat(s, state.conversationId)) return;
      for (const agent of state.agents) if (agent.role === 'in') { try { joinCallsChat(s, state.conversationId, agent.agentId); } catch (error) { s.log.warn('calls chat: member not added', { error: String(error) }); } }
    }),
    calls.log.onStart((_conversationId, callId) => gate.start(callId)), // a call that left this PC and comes back
    calls.log.onEnd((_conversationId, callId) => gate.end(callId)),
  ];
  wired.set(services, { gate, off, chats });
}

/** Shutdown of the Gate: listeners off, every call's Luna conversation closed. */
export function stopGate(services: object): void {
  const entry = wired.get(services);
  if (!entry) return;
  for (const off of entry.off.splice(0)) off();
  for (const chat of entry.chats.values()) chat.close();
  entry.chats.clear();
  wired.delete(services);
}
