// Meetings with AIs, F1 (workspace dev/meetings/SIMPLICITY.md): the floor of each live call, kept in its
// CallLiveState.floor and stepped by the pure arbiter. A call has a floor only while Settings.calls.floor.mode is 'on'
// and it has an agent besides the lead (sync, at its start and at each role change); without one nothing here runs –
// the hub and the voice's sink look at entry.state.floor before they build an input. The hub feeds the person's speech
// (its start, a first partial, the final), the voice's sink the answer's start, deltas, done and its session's end, the
// gate path the agents named in the person's final, and F2's listener pass its bids. A grant takes today's pick path
// (deps.grant: role 'in' by 'gate', addressed – the Bridge wakes the agent, its post is spoken by the voice); a release
// clears the silent holder's speaking flag, a cut goes to the hub's mouths (F3), whose held words go out after each
// input but the person's own; a granted or named agent gets a mouth. One timer per call wakes the floor when time alone
// changes it (nextTick).
// The runtime's CallFloor is found with live-wiring.ts floorOf.
// Owns: the per-call floor, its view of the call and its timer. Never: the rules (arbiter.ts), names (names.ts on the
// gate path), roles or voices themselves (hub.ts, voice-events.ts).

import type { FloorEffect, FloorInput, FloorSettings, FloorState, FloorStepFn, FloorView } from '../../../shared/model/call-floor.ts';
import type { Timers } from '../../flow/timers.ts';
import type { CallLive, LiveEntry } from '../live/hub.ts';
import { emptyFloor, nextTick, step } from './arbiter.ts';

export interface FloorDeps {
  hub: CallLive;
  timers: Timers;
  /** Settings.calls.floor.mode now. */
  mode: () => FloorSettings['mode'];
  /** Brings an agent in as the floor grants it – today's pick path. */
  grant: (entry: LiveEntry, agentId: string, about?: string) => void;
  /** Tests: another step. */
  step?: FloorStepFn;
}

export class CallFloor {
  private readonly deps: FloorDeps;
  private readonly ticks = new Map<string, { handle: unknown; at: number }>();
  /** Calls whose gate has no model: they go on without a floor (release). Dropped when the call leaves the hub (forget). */
  private readonly released = new Set<string>();

  constructor(deps: FloorDeps) {
    this.deps = deps;
  }

  /** The call's floor, or undefined (mode off, no agent besides the lead, no such call). */
  state(callId: string): FloorState | undefined {
    return this.deps.hub.entry(callId)?.state.floor;
  }

  /** The call started or its roles changed: its floor begins or ends. The caller emits the state. */
  sync(entry: LiveEntry): void {
    const { lead, agents } = entry.state;
    const fits = agents.some((agent) => agent.agentId !== lead && agent.role !== 'out') && this.deps.mode() === 'on' && !this.released.has(entry.state.callId);
    if (fits === (entry.state.floor !== undefined)) return;
    if (fits) { entry.state = { ...entry.state, floor: emptyFloor() }; return; }
    const { floor: _gone, ...rest } = entry.state;
    entry.state = rest;
    this.end(entry);
  }

  /** The call's gate has no model (it cannot bid): the call goes on as with the floor off, for the rest of this call. */
  release(callId: string): void {
    const entry = this.deps.hub.entry(callId);
    if (!entry || this.released.has(callId)) return;
    this.released.add(callId);
    const had = entry.state.floor !== undefined;
    this.sync(entry);
    if (had) this.deps.hub.touch(entry, true);
  }

  /** One input, applied in arrival order: the new floor goes into the call's state, then its effects. */
  input(entry: LiveEntry, input: FloorInput): void {
    const before = entry.state.floor;
    if (!before) return;
    const { state, effects } = (this.deps.step ?? step)(before, input, viewOf(entry));
    if (state !== before) entry.state = { ...entry.state, floor: state };
    for (const effect of effects) this.apply(entry, effect);
    if (state !== before || effects.length || input.t === 'tick') this.arm(entry);
    // a delta only keeps the holder alive: no screen needs it
    if (state !== before && !(input.t === 'answer' && input.phase === 'delta')) this.deps.hub.touch(entry);
    // F3: words that waited for their turn may go now – not at the person's own start or final: the ear's answer comes first
    if (input.t !== 'person') this.deps.hub.mouths.free(entry);
  }

  /** The gate path: the agents the person's final named (names.ts namedAgents, computed there once). */
  named(callId: string, agentIds: string[]): void {
    this.feed(callId, (at) => ({ t: 'named', agentIds, at }));
    // F3: a named agent that is next has no grant effect – it gets its own voice here
    const entry = this.deps.hub.entry(callId);
    const next = entry?.state.floor?.next?.agentId;
    if (entry && next && agentIds.includes(next) && !entry.state.stop) this.deps.hub.mouths.granted(entry, next);
  }

  /** F2's listener pass: its bids, the newest final it read and the waiting agents it was asked about again. */
  bids(callId: string, bids: Array<{ agentId: string; about: string }>, heard: number, asked: string[] = []): void {
    this.feed(callId, (at) => ({ t: 'bids', bids, asked, heard, at }));
  }

  /** The person's "Let speak" and "Not now". */
  tap(callId: string, op: 'grant' | 'dismiss', agentId: string): void {
    this.feed(callId, (at) => ({ t: 'tap', op, agentId, at }));
  }

  /** The call left the hub (or lost its floor): its timer goes. */
  end(entry: LiveEntry): void {
    if (this.deps.hub.entry(entry.state.callId) !== entry) this.released.delete(entry.state.callId);
    const tick = this.ticks.get(entry.state.callId);
    if (tick) this.deps.timers.clear(tick.handle);
    this.ticks.delete(entry.state.callId);
  }

  private feed(callId: string, input: (at: number) => FloorInput): void {
    const entry = this.deps.hub.entry(callId);
    if (entry?.state.floor) this.input(entry, input(this.deps.hub.nowMs()));
  }

  private apply(entry: LiveEntry, effect: FloorEffect): void {
    if (effect.t === 'grant') this.deps.grant(entry, effect.agentId, effect.about);
    else if (effect.t === 'cut') this.deps.hub.mouths.cut(entry, effect.agentId);
    else this.deps.hub.setSpeaking(entry, effect.agentId, false);
  }

  /** One timer per call, at the floor's next time-driven change; an earlier one stays and re-arms when it fires. */
  private arm(entry: LiveEntry): void {
    const callId = entry.state.callId;
    const floor = entry.state.floor;
    const at = floor ? nextTick(floor, viewOf(entry)) : undefined;
    const held = this.ticks.get(callId);
    if (held && at !== undefined && held.at <= at) return;
    this.end(entry);
    if (at === undefined) return;
    const handle = this.deps.timers.set(() => {
      this.ticks.delete(callId);
      if (this.deps.hub.entry(callId) === entry) this.input(entry, { t: 'tick', at: this.deps.hub.nowMs() });
    }, Math.max(0, at - this.deps.hub.nowMs()));
    this.ticks.set(callId, { handle, at });
  }
}

/** What the arbiter reads of the call now: who speaks (CallAgentState.speaking), who may bid, the person's newest final. */
export function viewOf(entry: LiveEntry): FloorView {
  const speaking = entry.state.agents.find((agent) => agent.speaking)?.agentId;
  const listening = entry.state.agents.filter((agent) => agent.role !== 'out' && agent.agentId !== entry.state.lead).map((agent) => agent.agentId);
  const heard = entry.lines.findLast((line) => line.who === 'person')?.at;
  return { listening, ...(speaking ? { speaking } : {}), ...(heard !== undefined ? { heard } : {}) };
}
