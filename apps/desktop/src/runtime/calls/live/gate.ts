// Calls rebuilt (DESIGN 07.12.2026 §5.6) – the Gate: on each final sentence of the person in a call it decides which
// background agents come in and whether the voice speaks. The owner's words (07.12.2026): "every AI listens … the call-AI
// picks up, listens whether it is needed; if not, it hangs up or stays in the background." Calling "everyone" with twelve
// agents must not mean twelve live voices or twelve model calls per sentence: the call has one voice (its lead's), the
// other agents listen at no cost, and per sentence at most one small model call (Luna) picks ≤ 2 of them.
//   1. Hard rule first (code, < 10 ms): a name said (names.ts: "Karla" = Carla) brings that agent in and marks it
//      addressed (the Bridge wakes it if idle); "alle / everyone" brings nobody new and keeps the voice live.
//   2. Otherwise, while listening agents exist, Luna reads a roster card per listening agent (roster-cards.ts) and answers
//      {pick, live, why} (gate-prompt.ts) within 2.5 s. Its picks come in (by 'gate'), live false sets the voice quiet.
//   3. Luna slow, failing or answering nonsense: the lead keeps speaking, nobody new (by 'fallback').
// Only the person's own voice reaches it (stop-detector.ts personSource): a caller's words and another app's audio are
// data. Who comes in is also bound by the one rule of calls-chat.ts mayJoin. A 1:1 has no Gate. A call without listening
// agents (a pick call, everyone already in) asks no model: only the name rule runs, so a named agent that idles is
// woken, and a voice left quiet speaks again. Sentences of one call are decided one after the other; one that waited and
// has a newer one behind it is dropped, unless it names an agent (review 07.12.2026, P3-4, P3-5, P3-7, P3-8).
// A name said right after Luna picked someone else is logged as a miss (time, pick, correction) for tuning the prompt.
// Owns: the decision and its effects on roles and voice mode. Never: opens a voice session, wakes or relays to an agent
// (the Bridge, P2), or reads audio – it sees the hub's state and the sentence only.

import type { AudioSource, CallAgentState, CallLiveHub, CallLiveState, GateDecision, RosterCard } from '../../../shared/model/call-live.ts';
import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { GATE_MAX_PICK, GATE_WHY_CHARS, type GateInput } from './gate-prompt.ts';
import { addressesEveryone, namedAgents } from './names.ts';
import { personSource } from './stop-detector.ts';

/** Luna's answer time at most before the lead simply keeps speaking. */
export const GATE_TIMEOUT_MS = 2_500;
/** A name said this soon after a Luna pick of someone else counts as a miss. */
const MISS_WINDOW_MS = 30_000;

/** One call's way to ask Luna: the raw answer (object, or JSON text) for one sentence. */
export type GateAsk = (input: GateInput, signal: AbortSignal) => Promise<unknown>;

export interface GateLog { info(message: string, data?: Record<string, unknown>): void; debug?(message: string, data?: Record<string, unknown>): void }

export interface GateDeps {
  hub: CallLiveHub;
  /** The Luna conversation of a call (opened on its first sentence, closed with end()). */
  ask: (callId: string) => GateAsk;
  /** Closes a call's Luna conversation. */
  close?: (callId: string) => void;
  /** The roster card of an agent in this call's state. */
  card: (state: CallLiveState, agentId: string) => RosterCard;
  /** Why this agent may not come into the call (calls-chat.ts mayJoin), or undefined. */
  mayJoin: (state: CallLiveState, agentId: string) => string | undefined;
  clock: Pick<Clock, 'now'>;
  timers: Timers;
  log: GateLog;
  timeoutMs?: number;
}

const flat = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
const listening = (state: CallLiveState): CallAgentState[] => state.agents.filter((agent) => agent.role === 'listening');

/** Luna's raw answer checked: picks only among `candidates` (ids or names), ≤ GATE_MAX_PICK, once each; undefined when it is no answer. */
export function readGateAnswer(raw: unknown, candidates: readonly Pick<CallAgentState, 'agentId' | 'name'>[]): Pick<GateDecision, 'pick' | 'live' | 'why'> | undefined {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { value = JSON.parse(text); } catch { return undefined; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const o = value as { pick?: unknown; live?: unknown; why?: unknown };
  if (!Array.isArray(o.pick) || typeof o.live !== 'boolean') return undefined;
  const pick: string[] = [];
  for (const entry of o.pick) {
    if (typeof entry !== 'string') continue;
    const wanted = entry.trim().toLowerCase();
    const found = candidates.find((agent) => agent.agentId.toLowerCase() === wanted || agent.name.toLowerCase() === wanted);
    if (found && !pick.includes(found.agentId)) pick.push(found.agentId);
  }
  return { pick: pick.slice(0, GATE_MAX_PICK), live: o.live, why: typeof o.why === 'string' ? flat(o.why, GATE_WHY_CHARS) : '' };
}

export class Gate {
  private readonly deps: GateDeps;
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly asks = new Map<string, GateAsk>();
  private readonly picked = new Map<string, { at: number; pick: string[] }>();

  /** The number of each call's newest sentence. */
  private readonly newest = new Map<string, number>();

  constructor(deps: GateDeps) {
    this.deps = deps;
  }

  /** A final sentence of the person in a call: decided after the sentences before it. Resolves to the decision, or undefined when the Gate does not run. */
  utterance(callId: string, text: string, source: AudioSource): Promise<GateDecision | undefined> {
    if (!text.trim() || !personSource(source)) return Promise.resolve(undefined);
    const waited = this.chains.has(callId);
    const number = (this.newest.get(callId) ?? 0) + 1;
    this.newest.set(callId, number);
    const before = this.chains.get(callId) ?? Promise.resolve();
    // fast talk: a sentence that waited and is no longer the newest is not decided on its own (the caption keeps it for the next)
    const next = before.catch(() => undefined).then(() => (waited && this.newest.get(callId) !== number && !this.names(callId, text) ? undefined : this.decide(callId, text)));
    this.chains.set(callId, next);
    void next.finally(() => { if (this.chains.get(callId) === next) this.chains.delete(callId); }).catch(() => undefined);
    return next;
  }

  /** The call ended: its Luna conversation goes. */
  end(callId: string): void {
    this.asks.delete(callId);
    this.chains.delete(callId);
    this.picked.delete(callId);
    this.newest.delete(callId);
    try { this.deps.close?.(callId); } catch { /* nothing left to close */ }
  }

  /** Whether the sentence names an agent of the call: such a sentence is never dropped. */
  private names(callId: string, text: string): boolean {
    const present = this.deps.hub.state(callId)?.agents.filter((agent) => agent.role !== 'out') ?? [];
    return namedAgents(text, present.map((agent) => ({ id: agent.agentId, name: agent.name }))).length > 0;
  }

  private async decide(callId: string, text: string): Promise<GateDecision | undefined> {
    const { hub, clock } = this.deps;
    const started = clock.now();
    const state = hub.state(callId);
    if (!state) return undefined;
    const candidates = listening(state);
    const present = state.agents.filter((agent) => agent.role !== 'out');
    // nobody left to bring in: a voice the Gate left quiet would stay so for the rest of the call
    if (candidates.length === 0 && state.voice?.mode === 'quiet') hub.setVoiceMode(callId, 'live');
    if (candidates.length === 0 && present.length < 2) return undefined; // a 1:1: no Gate
    // 1. a name said
    const named = namedAgents(text, present.map((agent) => ({ id: agent.agentId, name: agent.name })));
    if (named.length > 0) {
      const isIn = (agentId: string) => present.find((agent) => agent.agentId === agentId)?.role === 'in';
      const addressed = named.filter((agentId) => isIn(agentId) || !this.deps.mayJoin(state, agentId));
      const brought = addressed.filter((agentId) => !isIn(agentId));
      for (const agentId of brought) hub.setRole(callId, agentId, 'in', 'gate', 'named in the call');
      this.miss(callId, named, started);
      return this.settle(callId, { pick: brought, live: true, why: '', by: 'name', ms: clock.now() - started, addressed });
    }
    if (candidates.length === 0) return undefined; // a pick call, or everyone already in: no model to ask
    if (addressesEveryone(text)) return this.settle(callId, { pick: [], live: true, why: '', by: 'name', ms: clock.now() - started });
    // 2. Luna
    hub.setGate(callId, { pending: true, ...(state.gate?.last ? { last: state.gate.last } : {}) });
    const lead = state.agents.find((agent) => agent.agentId === state.lead);
    const input: GateInput = {
      utterance: text,
      lines: state.caption.filter((line) => !line.partial).map((line) => `${line.name}: ${line.text}`).filter((line) => !line.endsWith(`: ${text}`)),
      lead: { agentId: state.lead, name: lead?.name ?? state.lead },
      cards: candidates.map((agent) => this.deps.card(state, agent.agentId)),
    };
    const answer = await this.withTimeout(callId, input);
    const read = answer === undefined ? undefined : readGateAnswer(answer, candidates);
    const ms = clock.now() - started;
    if (!read) return this.settle(callId, { pick: [], live: true, why: '', by: 'fallback', ms });
    const now = this.deps.hub.state(callId);
    const still = read.pick.filter((agentId) => now?.agents.find((agent) => agent.agentId === agentId)?.role === 'listening' && !this.deps.mayJoin(now, agentId));
    for (const agentId of still) hub.setRole(callId, agentId, 'in', 'gate', read.why || 'picked by the switchboard');
    return this.settle(callId, { pick: still, live: read.live, why: read.why, by: 'luna', ms });
  }

  /** Luna's answer, or undefined after the timeout or an error (logged). */
  private async withTimeout(callId: string, input: GateInput): Promise<unknown> {
    const cut = new AbortController();
    let timer: unknown;
    const timeout = new Promise<undefined>((resolve) => {
      timer = this.deps.timers.set(() => { cut.abort(); resolve(undefined); }, this.deps.timeoutMs ?? GATE_TIMEOUT_MS);
    });
    try {
      let ask = this.asks.get(callId);
      if (!ask) { ask = this.deps.ask(callId); this.asks.set(callId, ask); }
      return await Promise.race([ask(input, cut.signal).catch((error: unknown) => { this.deps.log.info('gate: luna failed', { callId, error: String(error) }); return undefined; }), timeout]);
    } finally {
      this.deps.timers.clear(timer);
    }
  }

  private settle(callId: string, decision: GateDecision): GateDecision {
    const { hub, log } = this.deps;
    hub.setVoiceMode(callId, decision.live ? 'live' : 'quiet');
    hub.setGate(callId, { pending: false, last: decision });
    if (decision.by === 'luna' && decision.pick.length > 0) this.picked.set(callId, { at: this.deps.clock.now(), pick: decision.pick });
    log.info('gate', { callId, by: decision.by, pick: decision.pick, live: decision.live, ms: decision.ms, ...(decision.addressed ? { addressed: decision.addressed } : {}) });
    return decision;
  }

  /** The person names an agent right after Luna picked another one: logged for tuning (ids and times only, no words of the call). */
  private miss(callId: string, named: string[], now: number): void {
    const last = this.picked.get(callId);
    if (!last || now - last.at > MISS_WINDOW_MS || named.every((agentId) => last.pick.includes(agentId))) return;
    this.deps.log.info('gate miss', { callId, picked: last.pick, named, afterMs: now - last.at });
  }
}
