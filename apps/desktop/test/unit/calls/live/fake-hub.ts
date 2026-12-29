// A call hub in memory for P3's tests (Calls rebuilt, DESIGN 07.12.2026 §6 CallLiveHub): the live state of calls, the
// roles as they change, the voice mode, the Gate state, and every voice session attached (proof that background agents
// cost none). Utterances are fed by the test (say()). Not the real hub (P2's hub.ts).
// Owns: this fake only. Never: a real voice session or the Bridge.

import type {
  AudioSource, CallAgentState, CallLiveHub, CallLiveState, CallPersonState, CallRole, CallRoleBy, CallScope, CallVoiceState,
  LiveVoiceEvents, LiveVoiceSession,
} from '../../../../src/shared/model/call-live.ts';

export interface FakeHubCall { callId: string; conversationId: string; lead: string; agents: Array<{ id: string; name: string; role?: CallRole }>; scope?: CallScope['kind'] }

export class FakeHub implements CallLiveHub {
  readonly calls = new Map<string, CallLiveState>();
  readonly roles: Array<{ callId: string; agentId: string; role: CallRole; by: CallRoleBy; why?: string }> = [];
  readonly modes: Array<{ callId: string; mode: 'live' | 'quiet' }> = [];
  readonly sessions: Array<{ callId: string; engine: string }> = [];
  readonly configured: Array<{ callId: string; scope: CallScope['kind']; lead?: string; roles?: Record<string, CallRole> }> = [];
  private readonly utteranceListeners = new Set<(callId: string, text: string, source: AudioSource) => void>();
  private readonly answerListeners = new Set<(callId: string, agentId: string) => void>();
  private readonly changeListeners = new Set<(state: CallLiveState) => void>();
  private seq = 0;
  /** The person's call for personCall() (RingPolicy's knock). */
  personCallId?: string;
  /** Names of agents the hub knows (configure adds roles for them). */
  names = new Map<string, string>();

  private readonly now: () => number;

  constructor(now: () => number = () => 0) { this.now = now; }

  open(call: FakeHubCall): CallLiveState {
    for (const agent of call.agents) this.names.set(agent.id, agent.name);
    const state: CallLiveState = {
      callId: call.callId, conversationId: call.conversationId, scope: call.scope ?? 'chat', state: 'running', startedAt: this.now(), lead: call.lead,
      agents: call.agents.map((agent) => ({ agentId: agent.id, name: agent.name, role: agent.role ?? (agent.id === call.lead ? 'in' : 'listening'), by: 'start', since: this.now() })),
      people: [], caption: [], media: { leg: 'device', holder: 'pc', transport: 'device-speech' }, seq: ++this.seq,
    };
    this.calls.set(call.callId, state);
    return state;
  }

  state(callId: string) { return this.calls.get(callId); }
  byChat(conversationId: string) { return [...this.calls.values()].find((call) => call.conversationId === conversationId); }
  personCall() { return this.personCallId ? this.calls.get(this.personCallId) : undefined; }

  configure(callId: string, init: { scope: CallScope['kind']; lead?: string; roles?: Record<string, CallRole>; why?: string }): CallLiveState {
    const call = this.require(callId);
    this.configured.push({ callId, scope: init.scope, ...(init.lead ? { lead: init.lead } : {}), ...(init.roles ? { roles: init.roles } : {}) });
    const agents: CallAgentState[] = [...call.agents];
    for (const [agentId, role] of Object.entries(init.roles ?? {})) {
      const at = agents.findIndex((agent) => agent.agentId === agentId);
      const next: CallAgentState = { agentId, name: this.names.get(agentId) ?? agentId, role, by: 'start', since: this.now() };
      if (at >= 0) agents[at] = { ...agents[at], role, by: 'start' }; else agents.push(next);
    }
    return this.put({ ...call, scope: init.scope, lead: init.lead ?? call.lead, agents });
  }

  setRole(callId: string, agentId: string, role: CallRole, by: CallRoleBy, why?: string): CallLiveState {
    const call = this.require(callId);
    this.roles.push({ callId, agentId, role, by, ...(why ? { why } : {}) });
    const has = call.agents.some((agent) => agent.agentId === agentId);
    const agents = has
      ? call.agents.map((agent) => agent.agentId === agentId ? { ...agent, role, by, ...(why ? { why } : {}), since: this.now() } : agent)
      : [...call.agents, { agentId, name: this.names.get(agentId) ?? agentId, role, by, ...(why ? { why } : {}), since: this.now() }];
    return this.put({ ...call, agents });
  }

  setVoiceMode(callId: string, mode: 'live' | 'quiet'): void {
    this.modes.push({ callId, mode });
    const call = this.require(callId);
    if (call.voice) this.put({ ...call, voice: { ...call.voice, mode } });
  }

  setVoiceModel(callId: string, model: string, route?: CallVoiceState): void {
    const call = this.calls.get(callId);
    if (call?.voice) this.put({ ...call, voice: { ...call.voice, ...route, model } });
  }

  setGate(callId: string, gate: { pending: boolean }): void { this.put({ ...this.require(callId), gate }); }
  setPeople(callId: string, people: CallPersonState[]): void { this.put({ ...this.require(callId), people }); }

  attachVoice(callId: string, _session: LiveVoiceSession, voice: CallVoiceState): LiveVoiceEvents {
    this.sessions.push({ callId, engine: voice.engine });
    return {} as LiveVoiceEvents;
  }

  hasVoice(callId: string) { return this.sessions.some((one) => one.callId === callId); }

  brief() { return undefined; }
  onUtterance(listener: (callId: string, text: string, source: AudioSource) => void) { this.utteranceListeners.add(listener); return () => { this.utteranceListeners.delete(listener); }; }
  onAnswerDone(listener: (callId: string, agentId: string) => void) { this.answerListeners.add(listener); return () => { this.answerListeners.delete(listener); }; }
  onChange(listener: (state: CallLiveState) => void) { this.changeListeners.add(listener); return () => { this.changeListeners.delete(listener); }; }

  /** The person says a final sentence (what the voice session reports). */
  say(callId: string, text: string, source: AudioSource = 'person-mic'): void { for (const listener of this.utteranceListeners) listener(callId, text, source); }

  /** The voice finished an answer as this agent. */
  answered(callId: string, agentId: string): void { for (const listener of this.answerListeners) listener(callId, agentId); }

  role(callId: string, agentId: string): CallRole | undefined { return this.calls.get(callId)?.agents.find((agent) => agent.agentId === agentId)?.role; }
  inAgents(callId: string): string[] { return this.calls.get(callId)?.agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId) ?? []; }

  private require(callId: string): CallLiveState {
    const call = this.calls.get(callId);
    if (!call) throw new Error(`no call ${callId}`);
    return call;
  }

  private put(state: CallLiveState): CallLiveState {
    const next = { ...state, seq: ++this.seq };
    this.calls.set(state.callId, next);
    for (const listener of this.changeListeners) listener(next);
    return next;
  }
}
