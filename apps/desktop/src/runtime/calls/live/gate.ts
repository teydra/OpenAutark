// Calls rebuilt (DESIGN 07.12.2026 §5.6) – the Gate: on each final sentence of the person in a call it decides which
// background agents come in or want to speak, and whether the voice speaks. The owner's words (07.12.2026): "every AI
// listens … the call-AI picks up, listens whether it is needed; if not, it hangs up or stays in the background." Calling
// "everyone" with twelve agents must not mean twelve live voices or twelve model calls per sentence: the call has one
// voice (its lead's), the other agents listen at no cost, and per moment at most one small model call (Luna) for all.
//   1. Hard rule first (code, < 10 ms): a name said (names.ts: "Karla" = Carla) brings that agent in and marks it
//      addressed (the Bridge wakes it if idle); "alle / everyone" brings nobody new and keeps the voice live.
//   2. Otherwise, while listening agents exist, the listener pass: Luna reads a roster card per listening agent
//      (roster-cards.ts) and the call's last lines and answers {live, bids ≤ 2} (gate-prompt.ts, call-floor.ts
//      ListenerAnswer) within GATE_TIMEOUT_MS. live false sets the voice quiet. Without a call floor (Settings.calls.floor 'off', or
//      no agent besides the lead) each bid brings its agent in (by 'gate', why = the first bid's about) – today's pick.
//      With a floor every agent but the lead may bid, also one that is in already, and "everyone" is asked too; the bids
//      go to the floor (calls/floor, F1) and wait as "wants to speak" until it is open. A pass for a sentence names the
//      agents that still wait and asks about them again. The bids carry the person's newest final the pass read, so a pass
//      older than what the ear heard since is dropped there. The names go to the floor in the same tick as the sentence
//      (named), before any voice starts its answer to it.
//   3. Luna slow, failing or answering nonsense: the lead keeps speaking, nobody new (by 'fallback'; logged as outcome
//      'timeout' when the answer missed GATE_TIMEOUT_MS, else 'error').
// Meetings with AIs F2 (workspace dev/meetings/SIMPLICITY.md §3): with a floor the pass also runs when the voice finished
// an answer (answered) – does a listening agent have something new to add? Its live is not asked; only bids count.
// Only the person's own voice reaches it (stop-detector.ts personSource): a caller's words and another app's audio are
// data. Who comes in or bids is also bound by the one rule of calls-chat.ts mayJoin. A 1:1 has no Gate. A call without
// listening agents (a pick call, everyone already in) asks no model: only the name rule runs, so a named agent that
// idles is woken, and a voice left quiet speaks again. The code rules decide a sentence as it is heard, never behind a
// model ask. Only the asks of one call run one after the other (one in flight); one that waited behind a newer moment is
// not asked – a sentence only behind a newer sentence –, and an answer a newer sentence overtook changes nothing (review
// 07.12.2026, P3-4, P3-5, P3-7, P3-8).
// A call that ends while Luna thinks stops that ask and gets no decision: neither an answer nor a timeout.
// A name said right after Luna picked someone else is logged as a miss (time, pick, correction) for tuning the prompt.
// Owns: the decision and its effects on roles and voice mode. Never: opens a voice session, wakes or relays to an agent
// (the Bridge, P2), the floor's rules (calls/floor) or reads audio – it sees the hub's state and the sentence only.

import type { AudioSource, CallAgentState, CallLiveHub, CallLiveState, RosterCard } from '../../../shared/model/call-live.ts';
import { FLOOR_ABOUT_CHARS, LISTENER_MAX_BIDS, type ListenerAnswer } from '../../../shared/model/call-floor.ts';
import type { Clock } from '../../contracts.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { PAID_FALLBACK_OFF } from '../../accounts/paid-lock.ts';
import type { GateInput } from './gate-prompt.ts';
import { addressesEveryone, namedAgents } from './names.ts';
import { personSource } from './stop-detector.ts';

/**
 * Luna's answer time at most before the lead simply keeps speaking (it speaks meanwhile anyway; a newer sentence voids the
 * answer). Above the model's slow tail, not inside it: 08.12.2026 on gpt-6-luna the direct request's p99 was 2.6 s
 * (max 2.8 s), so the 2.5 s before cut good answers.
 */
export const GATE_TIMEOUT_MS = 4_000;
/**
 * A Luna ask still silent after this long is asked once more, the first answer wins (engines/lean-codex.ts `hedged`).
 * 09.12.2026, gpt-6-luna on the plan, one ask every 2 s, no other load of ours: the single request answered p50 1.3 s, p95 2.4–3.1 s,
 * p99 3.3–4.0 s, so 0.5–1.3 % ended on the 4 s above (4 of 510 asks); with the second request at 2.0 s none of 350 did (max 3.9 s),
 * and about one ask in ten sent it. test/live/luna-gate-latency.ts repeats the measurement.
 */
export const GATE_HEDGE_MS = 2_000;
/** A name said this soon after a Luna pick of someone else counts as a miss. */
const MISS_WINDOW_MS = 30_000;

/** One call's way to ask Luna: the raw answer (object, or JSON text) for one moment. */
export type GateAsk = (input: GateInput, signal: AbortSignal) => Promise<unknown>;

export interface GateLog { info(message: string, data?: Record<string, unknown>): void; debug?(message: string, data?: Record<string, unknown>): void }

type Bid = ListenerAnswer['bids'][number];

/** One Gate decision – the log's and the tests' view of a moment. */
export interface GateDecision {
  /** Agents brought in by this moment (≤ 2): a name said, or – without a floor – the bids. */
  pick: string[];
  /** Should the voice speak (false: quiet). */
  live: boolean;
  /** Why they came in: the first bid's about (≤ 80 characters); it shows on the agent (CallAgentState.why). */
  why: string;
  by: 'name' | 'luna' | 'fallback';
  ms: number;
  /** A fallback because Luna's answer was not there by the deadline (logged as outcome 'timeout', not 'error'). */
  late?: boolean;
  /** Agents the person addressed by name with this utterance (the Bridge wakes them if idle). */
  addressed?: string[];
  /** With a call floor: the wishes handed to it instead of a pick. */
  bids?: Bid[];
}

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
  /** A call with a floor: the pass's bids, the person's newest final it read and the waiting agents it was asked about again (CallFloor.bids). Without it, no floor path. */
  bids?: (callId: string, bids: Bid[], heard: number, asked: string[]) => void;
  /** A call with a floor: the agents the sentence named, in the order said (CallFloor.named). */
  named?: (callId: string, agentIds: string[]) => void;
  /** The gate has no model to ask for this call (none usable, or paid use off): the call goes on without its floor (CallFloor.release). */
  down?: (callId: string) => void;
  clock: Pick<Clock, 'now'>;
  timers: Timers;
  log: GateLog;
  timeoutMs?: number;
}

const flat = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
const listening = (state: CallLiveState): CallAgentState[] => state.agents.filter((agent) => agent.role === 'listening');
/** Who the pass is asked about: the listening agents – with a floor, every agent but the lead (one brought in once may want to speak again). */
const mayBid = (state: CallLiveState): CallAgentState[] => (state.floor ? state.agents.filter((agent) => agent.role !== 'out' && agent.agentId !== state.lead) : listening(state));
/** The call's final lines with their speakers ("Name: text"), oldest first – the caption's (the hub's newest lines). */
const linesOf = (state: CallLiveState): string[] => state.caption.filter((line) => !line.partial).map((line) => `${line.name}: ${line.text}`);
/** When the newest final of the person among those lines was heard; 0 without one. */
const heardOf = (state: CallLiveState): number => state.caption.findLast((line) => !line.partial && line.from === 'person')?.at ?? 0;

/**
 * Luna's raw answer checked: `{live, bids}` with bids only among `candidates` (an id or a name; a bare string counts as
 * one without about), once each, ≤ LISTENER_MAX_BIDS, about flattened to FLOOR_ABOUT_CHARS; undefined when it is no answer.
 */
export function readListenerAnswer(raw: unknown, candidates: readonly Pick<CallAgentState, 'agentId' | 'name'>[]): ListenerAnswer | undefined {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    try { value = JSON.parse(text); } catch { return undefined; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const o = value as { bids?: unknown; live?: unknown };
  if (!Array.isArray(o.bids) || typeof o.live !== 'boolean') return undefined;
  const bids: Bid[] = [];
  for (const entry of o.bids) {
    const one = typeof entry === 'string' ? { agentId: entry } : entry && typeof entry === 'object' ? entry as { agentId?: unknown; about?: unknown } : {};
    if (typeof one.agentId !== 'string') continue;
    const wanted = one.agentId.trim().toLowerCase();
    const found = candidates.find((agent) => agent.agentId.toLowerCase() === wanted || agent.name.toLowerCase() === wanted);
    if (!found || bids.some((bid) => bid.agentId === found.agentId)) continue;
    bids.push({ agentId: found.agentId, about: typeof one.about === 'string' ? flat(one.about, FLOOR_ABOUT_CHARS) : '' });
  }
  return { live: o.live, bids: bids.slice(0, LISTENER_MAX_BIDS) };
}

export class Gate {
  private readonly deps: GateDeps;
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly asks = new Map<string, GateAsk>();
  private readonly picked = new Map<string, { at: number; pick: string[] }>();
  /** The ask of each call that runs now (one in flight per call). */
  private readonly running = new Map<string, AbortController>();
  /** The calls whose end the Gate heard: no model is asked for them – a conversation opened then would never be closed. */
  private readonly over = new Set<string>();
  /** The calls whose gate found no model to ask: no more asks for them, one log line, and their floor is let go. */
  private readonly noModel = new Set<string>();

  /** Each call's newest moment and newest sentence, by one running number. */
  private readonly newest = new Map<string, { moment: number; sentence: number }>();

  constructor(deps: GateDeps) {
    this.deps = deps;
  }

  /** A final sentence of the person in a call. Resolves to the decision, or undefined when the Gate does not run or a newer sentence overtook it. */
  utterance(callId: string, text: string, source: AudioSource): Promise<GateDecision | undefined> {
    if (!text.trim() || !personSource(source)) return Promise.resolve(undefined);
    return this.decide(callId, text, this.nextNumber(callId, true));
  }

  /** The voice finished an answer as `agentId`: with a floor and another agent besides the lead, one pass asks whether one of them wants to add something. */
  answered(callId: string, agentId: string): Promise<GateDecision | undefined> {
    const state = this.deps.hub.state(callId);
    if (!state?.floor || !this.deps.bids || mayBid(state).every((agent) => agent.agentId === agentId)) return Promise.resolve(undefined);
    const number = this.nextNumber(callId, false);
    // a pass that waited behind a newer moment (a sentence, another answer) would read that moment's lines anyway: dropped
    return this.queue(callId, () => this.newest.get(callId)?.moment === number, () => this.after(callId, agentId, number));
  }

  /** The call opened here (again). */
  start(callId: string): void {
    this.over.delete(callId);
    this.noModel.delete(callId);
  }

  /** The call ended here, or left this PC, and has not opened again. */
  isOver(callId: string): boolean {
    return this.over.has(callId);
  }

  /** The call ended: the ask that runs stops and its Luna conversation goes. */
  end(callId: string): void {
    this.over.add(callId);
    this.noModel.delete(callId);
    this.running.get(callId)?.abort();
    this.running.delete(callId);
    this.asks.delete(callId);
    this.chains.delete(callId);
    this.picked.delete(callId);
    this.newest.delete(callId);
    try { this.deps.close?.(callId); } catch { /* nothing left to close */ }
  }

  /** Numbers a call's new moment: the newest one, and the newest sentence when it is one. */
  private nextNumber(callId: string, sentence: boolean): number {
    const before = this.newest.get(callId) ?? { moment: 0, sentence: 0 };
    const number = before.moment + 1;
    this.newest.set(callId, { moment: number, sentence: sentence ? number : before.sentence });
    return number;
  }

  /** One model ask after the ones before it (one in flight per call); one that waited runs only while `keep` says so. */
  private queue(callId: string, keep: () => boolean, run: () => Promise<GateDecision | undefined>): Promise<GateDecision | undefined> {
    const waited = this.chains.has(callId);
    const previous = this.chains.get(callId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => (waited && !keep() ? undefined : run()));
    this.chains.set(callId, next);
    void next.finally(() => { if (this.chains.get(callId) === next) this.chains.delete(callId); }).catch(() => undefined);
    return next;
  }

  /** The agents Luna could bring in. With none left, a voice the Gate left quiet speaks again (it would stay so for the rest of the call). */
  private toBringIn(callId: string, state: CallLiveState): CallAgentState[] {
    const candidates = mayBid(state);
    if (candidates.length === 0 && state.voice?.mode === 'quiet') this.deps.hub.setVoiceMode(callId, 'live');
    return candidates;
  }

  /** A sentence: the code rules apply before this returns its promise; only what they leave open waits for the model. */
  private async decide(callId: string, text: string, number: number): Promise<GateDecision | undefined> {
    const { hub, clock } = this.deps;
    const started = clock.now();
    const state = hub.state(callId);
    if (!state) return undefined;
    const candidates = this.toBringIn(callId, state);
    const present = state.agents.filter((agent) => agent.role !== 'out');
    if (candidates.length === 0 && present.length < 2) return this.unasked(callId, number, 'not asked'); // a 1:1: no Gate
    // 1. a name said
    const named = namedAgents(text, present.map((agent) => ({ id: agent.agentId, name: agent.name })));
    if (named.length > 0) {
      const isIn = (agentId: string) => present.find((agent) => agent.agentId === agentId)?.role === 'in';
      const addressed = named.filter((agentId) => isIn(agentId) || !this.deps.mayJoin(state, agentId));
      const brought = addressed.filter((agentId) => !isIn(agentId));
      for (const agentId of brought) hub.setRole(callId, agentId, 'in', 'gate', 'named in the call');
      if (addressed.length > 0) this.deps.named?.(callId, addressed);
      this.miss(callId, named, started);
      return this.settle(callId, number, { pick: brought, live: true, why: '', by: 'name', ms: clock.now() - started, addressed }, true);
    }
    if (candidates.length === 0) return this.unasked(callId, number, 'not asked'); // without a floor: a pick call, or everyone already in: no model to ask
    if (!state.floor && addressesEveryone(text)) return this.settle(callId, number, { pick: [], live: true, why: '', by: 'name', ms: clock.now() - started }, true);
    // 2. the listener pass, on the call as it is when its turn comes. Fast talk: a sentence that waited and is no longer
    // the newest is not decided on its own (the caption keeps it for the next)
    return this.queue(callId, () => this.newest.get(callId)?.sentence === number, async () => {
      const now = hub.state(callId);
      const open = now ? this.toBringIn(callId, now) : [];
      if (!now || open.length === 0) return undefined;
      return this.pass(callId, number, now, open, clock.now(), { utterance: text, lines: linesOf(now).filter((line) => !line.endsWith(`: ${text}`)) });
    });
  }

  /** The pass after an agent's answer: only bids, only into the floor. */
  private async after(callId: string, agentId: string, number: number): Promise<GateDecision | undefined> {
    const started = this.deps.clock.now();
    const state = this.deps.hub.state(callId);
    const candidates = state?.floor ? mayBid(state).filter((agent) => agent.agentId !== agentId) : [];
    if (!state || candidates.length === 0) return undefined;
    const answered = state.agents.find((agent) => agent.agentId === agentId)?.name ?? agentId;
    return this.pass(callId, number, state, candidates, started, { utterance: '', lines: linesOf(state), answered });
  }

  /** One Luna ask for all agents that may speak; its bids go to the floor when the call has one, else they come in. */
  private async pass(callId: string, number: number, state: CallLiveState, candidates: CallAgentState[], started: number, moment: Pick<GateInput, 'utterance' | 'lines' | 'answered'>): Promise<GateDecision | undefined> {
    const { hub, clock } = this.deps;
    const sentence = moment.answered === undefined;
    // the person's last words reach the hub after the end (the voice drains them): the name rule has run, no model is asked
    if (this.over.has(callId)) return this.unasked(callId, number, 'not asked');
    if (this.noModel.has(callId)) return undefined; // said once (modelGone); the lead keeps the voice, as with no floor
    hub.setGate(callId, { pending: true });
    const lead = state.agents.find((agent) => agent.agentId === state.lead);
    // the bids that still wait from before this sentence: the pass is asked about them again (the named keep their turn)
    const waiting = sentence ? (state.floor?.queue ?? []).filter((bid) => !bid.named && candidates.some((agent) => agent.agentId === bid.agentId)) : [];
    const input: GateInput = {
      ...moment, lead: { agentId: state.lead, name: lead?.name ?? state.lead }, cards: candidates.map((agent) => this.deps.card(state, agent.agentId)),
      ...(waiting.length ? { waiting: waiting.map((bid) => ({ agentId: bid.agentId, about: bid.about })) } : {}),
    };
    const heard = heardOf(state);
    const { answer, late } = await this.withTimeout(callId, input);
    if (!this.newest.has(callId)) return undefined; // the call ended while Luna thought
    // the person said more while Luna thought: that sentence has its own decision, this answer has no effect
    if ((this.newest.get(callId)?.sentence ?? 0) > number) {
      hub.setGate(callId, { pending: false });
      return this.unasked(callId, number, 'overtaken');
    }
    const read = answer === undefined ? undefined : readListenerAnswer(answer, candidates);
    const ms = clock.now() - started;
    if (!read) return this.settle(callId, number, { pick: [], live: true, why: '', by: 'fallback', ms, ...(late ? { late } : {}) }, sentence);
    const now = hub.state(callId);
    const floor = Boolean(now?.floor && this.deps.bids);
    const bids = read.bids.filter(({ agentId }) => {
      const role = now?.agents.find((agent) => agent.agentId === agentId)?.role;
      return (floor && role === 'in') || (role === 'listening' && !this.deps.mayJoin(now!, agentId));
    });
    const why = read.bids[0]?.about ?? '';
    if (floor) {
      const asked = waiting.map((bid) => bid.agentId);
      if (bids.length > 0 || asked.length > 0) this.deps.bids!(callId, bids, heard, asked);
      // the lead stays live for "everyone", and in a call where nobody only listens (as before the pass asked there)
      const live = read.live || addressesEveryone(moment.utterance) || listening(now!).length === 0;
      return this.settle(callId, number, { pick: [], live, why, by: 'luna', ms, bids }, sentence);
    }
    if (!sentence) return this.settle(callId, number, { pick: [], live: true, why: '', by: 'luna', ms }, false); // the floor went meanwhile
    // no floor: a bid brings its agent in – today's pick
    for (const { agentId } of bids) hub.setRole(callId, agentId, 'in', 'gate', why || 'picked by the switchboard');
    return this.settle(callId, number, { pick: bids.map((bid) => bid.agentId), live: read.live, why, by: 'luna', ms }, true);
  }

  /** Luna's answer, or none after the deadline (`late`) or an error (logged). */
  private async withTimeout(callId: string, input: GateInput): Promise<{ answer?: unknown; late?: boolean }> {
    const cut = new AbortController();
    this.running.set(callId, cut);
    let timer: unknown;
    const timeout = new Promise<{ late: true }>((resolve) => {
      timer = this.deps.timers.set(() => { cut.abort(); resolve({ late: true }); }, this.deps.timeoutMs ?? GATE_TIMEOUT_MS);
    });
    try {
      let ask = this.asks.get(callId);
      if (!ask) { ask = this.deps.ask(callId); this.asks.set(callId, ask); }
      const asked = ask(input, cut.signal).then((answer) => ({ answer }), (error: unknown) => { if (!cut.signal.aborted && !this.modelGone(callId, error)) this.deps.log.info('gate: luna failed', { callId, error: String(error) }); return {}; });
      return await Promise.race([asked, timeout]);
    } finally {
      this.deps.timers.clear(timer);
    }
  }

  /**
   * An ask that failed because no model can answer it ('unavailable': no usable account, or paid use off – Sara's F3 run,
   * 11.12.2026: every ask failed in 25 ms and the call card said nothing). The first time in a call: one log line and the
   * call's floor is let go – today's floor-off call, where the lead keeps speaking and a name said still brings its agent in.
   * True for that failure, so the caller does not log it again. A plain 'unavailable' (a provider blip) is not it: the floor
   * stays and the next ask tries again (Vera on #680).
   */
  private modelGone(callId: string, error: unknown): boolean {
    if (!noModel(error)) return false;
    if (this.noModel.has(callId)) return true;
    this.noModel.add(callId);
    this.deps.log.info('gate: no model for the gate – this call goes on without the floor', { callId, error: String(error) });
    try { this.deps.down?.(callId); } catch { /* the call goes on with the floor it has */ }
    return true;
  }

  /** A moment that gets no decision, for the log. */
  private unasked(callId: string, turn: number, outcome: 'not asked' | 'overtaken'): undefined {
    this.deps.log.info('gate', { callId, turn, outcome });
    return undefined;
  }

  /** The decision's effects on the voice (a sentence's live only) and the screens' "Luna is listening…"; logged. */
  private settle(callId: string, turn: number, decision: GateDecision, sentence: boolean): GateDecision {
    const { hub, log } = this.deps;
    if (sentence) hub.setVoiceMode(callId, decision.live ? 'live' : 'quiet');
    hub.setGate(callId, { pending: false });
    const picked = decision.pick.length > 0 ? decision.pick : (decision.bids ?? []).map((bid) => bid.agentId);
    if (decision.by === 'luna' && picked.length > 0) this.picked.set(callId, { at: this.deps.clock.now(), pick: picked });
    // the deadline's safe default (the lead keeps the floor, nobody new) is an outcome of its own; 'error' is a failed ask
    const outcome = decision.by === 'fallback' ? (decision.late ? 'timeout' : 'error') : decision.pick.length ? 'joins' : decision.bids?.length ? 'asks to speak' : 'nobody';
    log.info('gate', {
      callId, turn, outcome, by: decision.by, pick: decision.pick, live: decision.live, ms: decision.ms, ...(sentence ? {} : { after: 'answer' }),
      ...(decision.bids ? { bids: decision.bids.map((bid) => bid.agentId) } : {}), ...(decision.addressed ? { addressed: decision.addressed } : {}),
    });
    return decision;
  }

  /** The person names an agent right after Luna picked (or bid for) another one: logged for tuning (ids and times only, no words of the call). */
  private miss(callId: string, named: string[], now: number): void {
    const last = this.picked.get(callId);
    if (!last || now - last.at > MISS_WINDOW_MS || named.every((agentId) => last.pick.includes(agentId))) return;
    this.deps.log.info('gate miss', { callId, picked: last.pick, named, afterMs: now - last.at });
  }
}

/** No model can answer the gate until the setup changes: paid use is off (the cost lock) or no model fits (details.setup). */
function noModel(error: unknown): boolean {
  if (!(error instanceof WorkforceError) || error.code !== 'unavailable') return false;
  return error.details?.reason === PAID_FALLBACK_OFF || error.details?.setup === true;
}
