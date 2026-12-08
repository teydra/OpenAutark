// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.6–5.7, package P3): wires the Gate (Luna decides which agents come
// into a call) into today's calls (runtime/calls/wiring.ts createCalls calls wireGate after wireLive; stopCalls calls
// stopGate). The Gate hears each final sentence of the person through the hub (onUtterance) and asks Luna on the helper
// lane – the talker's lane (decision/engine-runner.ts createChatOpener), one kept conversation per call with the answer
// form GATE_SCHEMA, effort low – so its stable system text stays cached for the call; every GATE_SESSION_ASKS sentences
// the session starts anew, since each ask is whole by itself and a kept one grows with every ask. A call's end closes it.
// The agents the person named hear it at once: the Bridge relays to their running turn or wakes them (P2's addressed,
// not while the call is stopped); with a call floor they are also its `named` input (calls/floor, F1). With a floor the
// Gate's listener pass also runs when the voice finished an answer (hub.onAnswerDone), and its bids go to the floor
// (CallFloor.bids, F2) instead of bringing agents in. Who may come in or bid is calls-chat.ts mayJoin. An agent that turns `in` in a call of the standing "Calls" chat becomes a member there
// (calls-chat.ts). Without a hub (tests, headless, before P2) nothing is wired and calls behave as before.
// Owns: that wiring. Never: the Gate's or the ring policy's logic, another package's wiring.

import type { RuntimeServices } from '../../contracts.ts';
import { createChatOpener, type ChatOpener, type KeptChat } from '../../decision/engine-runner.ts';
import { realTimers } from '../../flow/timers.ts';
import type { CallParts } from '../wiring.ts';
import { isCallsChat, joinCallsChat, mayJoin } from './calls-chat.ts';
import { Gate, GATE_TIMEOUT_MS, type GateAsk } from './gate.ts';
import { GATE_SCHEMA, GATE_SYSTEM, gateLine } from './gate-prompt.ts';
import { callHub } from './hub-of.ts';
import { floorOf, liveOf } from './live-wiring.ts';
import { rosterCard } from './roster-cards.ts';

interface Wired { gate: Gate; off: Array<() => void>; chats: Map<string, KeptChat> }
const wired = new WeakMap<object, Wired>();

/** Sentences one kept Luna session takes before a new one starts. */
export const GATE_SESSION_ASKS = 20;

/** One call's Luna conversation as the Gate asks it: the structured answer, else the text. */
export function lunaAsk(opener: ChatOpener, chats: Map<string, KeptChat>, callId: string): GateAsk {
  const open = (): KeptChat => {
    const chat = opener({ purpose: 'call gate', system: GATE_SYSTEM, effort: 'low', schema: GATE_SCHEMA, history: { lines: 0, chars: 0 }, label: 'call gate' });
    chat.open();
    chats.set(callId, chat);
    return chat;
  };
  let kept = chats.get(callId) ?? open();
  let asked = 0;
  return async (input, signal) => {
    if (asked >= GATE_SESSION_ASKS) { kept.close(); kept = open(); asked = 0; }
    asked += 1;
    const said = await kept.say({ input: gateLine(input), signal, deadlineMs: GATE_TIMEOUT_MS });
    return said.structured ?? said.text;
  };
}

/** Starts the Gate for this runtime; options.opener for tests. */
export function wireGate(services: object, calls: CallParts, options: { opener?: ChatOpener } = {}): void {
  const s = services as RuntimeServices;
  const hub = callHub(services);
  if (!hub || wired.has(services)) return;
  const chats = new Map<string, KeptChat>();
  let opener = options.opener;
  const gate = new Gate({
    hub,
    ask: (callId) => lunaAsk(opener ??= createChatOpener(s), chats, callId),
    close: (callId) => { chats.get(callId)?.close(); chats.delete(callId); },
    card: (state, agentId) => rosterCard(s, state, agentId),
    mayJoin: (state, agentId) => mayJoin(s, state, agentId, 'gate'),
    bids: (callId, bids, heard) => floorOf(services)?.bids(callId, bids, heard),
    clock: s.clock,
    timers: realTimers,
    log: s.log,
  });
  const off = [
    hub.onUtterance((callId, text, source) => {
      void gate.utterance(callId, text, source)
        .then((decision) => {
          if (!decision?.addressed?.length) return undefined;
          if (hub.state(callId)?.floor) floorOf(services)?.named(callId, decision.addressed);
          return hub.state(callId)?.stop ? undefined : liveOf(services)?.bridge.addressed(callId, decision.addressed);
        })
        .catch((error: unknown) => s.log.warn('gate failed', { callId, error: String(error) }));
    }),
    hub.onAnswerDone((callId, agentId) => {
      void gate.answered(callId, agentId).catch((error: unknown) => s.log.warn('gate failed', { callId, error: String(error) }));
    }),
    hub.onChange((state) => {
      if (!isCallsChat(s, state.conversationId)) return;
      for (const agent of state.agents) if (agent.role === 'in') { try { joinCallsChat(s, state.conversationId, agent.agentId); } catch (error) { s.log.warn('calls chat: member not added', { error: String(error) }); } }
    }),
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
