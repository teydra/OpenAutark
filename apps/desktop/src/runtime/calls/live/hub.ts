// The live hub of calls: one CallLiveState per call this PC holds – the one source for the screens (event calls.state,
// RPC calls.state), the agents' "## Live call" section, the Bridge, the Gate and the voice's context. Opened on the call
// log's start with the default roles (the lead in: the ringing agent, else the chat's voice agent, else its lead, else its
// first agent; the agents it brought in too; the chat's other agents listening; in a room only admitted agents listen), dropped on its end,
// where it has the call's summary written on the call row. A call of people only has its entry too (no lead until an agent
// comes); while a call runs its roster follows the chat's members (roster.ts).
// Keeps the call's final lines and the caption; emits calls.state at most every 250 ms, at once on a role or voice
// change; tells the call floor (when there is one) about role changes and the person speaking.
// Owns: the state, roles, the line log and the emitting. Never: delivery to agents (bridge.ts), stopping their work (the
// Stop button does, agents/stop-in-chat.ts), the work lines (digest.ts), voice engines, the call row's lines (call-log.ts), the floor's rules, or who joins
// with the chat and the summary's fields (roster.ts).

import { HUMAN_ID } from '../../../shared/ids.ts';
import { callDevices, callHolder, callState, LEG_PERSON, type CallRecord } from '../../../shared/model/call.ts';
import { speakable } from '../../../shared/voice/conversation-parts.ts';
import {
  CALL_CAPTION_LINES, SHARED_VOICE, personSource, type VoiceMouth, type AudioSource, type CallAgentState, type CallCaptionLine, type CallDeltaLine, type CallLiveHub, type CallLiveState,
  type CallPersonState, type CallRole, type CallRoleBy, type CallScope, type CallVoiceState,
  type LiveVoiceEvents, type LiveVoiceSession, type VoiceToolName,
} from '../../../shared/model/call-live.ts';
import type { CallShare } from '../../../shared/model/call-share.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { CallFloor } from '../floor/floor-of.ts';
import { quiet } from '../call-row.ts';
import { focusVideo } from './voice-focus.ts';
import { stopDirect } from './direct-live.ts';
import { joinedVoiceSeat } from '../voice/hang-up.ts';
import { drained } from '../voice/last-words.ts';
import { agentAdmitted } from '../topics/admission.ts';
import { chatAgents, requireVoiceAdmission, voiceEligible } from './calls-chat.ts';
import { callPeople, ownerHere, writePresent } from './call-people.ts';
import { CallMouths } from './mouths.ts';
import { followChats, seatedLead, voiceAgent, writeCallSummary } from './roster.ts';
import { openingSeats } from './start-scope.ts';
import { voiceSink } from './voice-events.ts';

/** calls.state at most this often per call (coalesced). */
export const STATE_EVERY_MS = 250;
/** Final lines a call keeps for the cursors (a long call's oldest go; a cursor before them reads "…N earlier lines"). */
const LINES_KEPT = 2_000;

/** What the hub needs of the call log (call-log.ts CallLog). */
export interface CallSource {
  onStart(listener: (conversationId: string, callId: string) => void): () => void;
  onEnd(listener: (conversationId: string, callId: string, handOver: boolean) => void): () => void;
  record(conversationId: string, callId: string): CallRecord | undefined;
  running(): Array<{ callId: string; conversationId: string }>;
  shares(callId: string): CallShare[]; // who shows a screen or camera in it
}

export interface LoggedLine extends CallDeltaLine { seq: number; agentId?: string }

export interface LiveEntry {
  state: CallLiveState;
  /** Final lines, oldest first; `lines[i].seq` grows by one. */
  lines: LoggedLine[];
  nextSeq: number;
  /** The call's voice sessions: the shared voice under SHARED_VOICE, an agent's own mouth under its id. */
  voices: Map<string, LiveVoiceSession>;
  /** The key of the one session that hears the call: its transcripts are the person's words; every other mouth is deaf. */
  ear?: string;
  /** The ear's session – a one-voice call's only one (derived from voices and ear). */
  readonly session?: LiveVoiceSession;
  inEver: Set<string>;
  listened: Set<string>;
  /** The chat's agents as last read: who joins or leaves it while the call runs is told by this (roster.ts). */
  members: Set<string>;
  /** Chat rows already taken in (voice-events.ts tap). */
  seen: Set<string>;
  emitTimer?: unknown;
  lastEmit: number;
  /** Hung up: waiting for the voice's last words and its silent last turn (session.drain) before the end. Over for everyone else. */
  closing?: true;
  /** The agents the voice handed work to after the hang-up: when no line came after it, the call's end wakes them no second time. */
  handed?: Set<string>;
}

/** What the other live parts do at the hub's moments (live-wiring.ts connects them). */
export interface LiveParts {
  /** A final line someone said. */
  utterance(entry: LiveEntry): void;
  answered(entry: LiveEntry): void;
  delegated(entry: LiveEntry, agentId: string, text: string, mode: 'next' | 'now'): void;
  roles(entry: LiveEntry): void;
  brief(entry: LiveEntry, key: string, as?: string): Array<{ name: string; text: string }>;
  ended(entry: LiveEntry, handOver: boolean): void;
  /** The deliveries to agents still on their way are through. */
  settled?(entry: LiveEntry): Promise<void>;
  toolCall(entry: LiveEntry, name: VoiceToolName, args: Record<string, unknown>): Promise<string>;
}

export interface HubDeps {
  services: () => RuntimeServices;
  log: CallSource;
  timers: Timers;
}

/** Adds a listener; returns its removal. */
function listen<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export class CallLive implements CallLiveHub {
  private readonly deps: HubDeps;
  private readonly entries = new Map<string, LiveEntry>();
  private readonly changes = new Set<(state: CallLiveState) => void>();
  private readonly utterances = new Set<(callId: string, text: string, source: AudioSource) => void>();
  private readonly answers = new Set<(callId: string, agentId: string) => void>();
  private readonly offs: Array<() => void>;
  parts?: LiveParts;
  /** The calls' floors (live-wiring.ts sets it); a call has one only while it fits (CallFloor.sync). */
  floor?: CallFloor;
  /** Agents' own voices beside the shared one: whose words go when, and who may speak. */
  readonly mouths = new CallMouths(this);

  constructor(deps: HubDeps) {
    this.deps = deps;
    this.offs = [
      deps.log.onStart((c, id) => this.open(c, id)), deps.log.onEnd((c, id, handOver) => this.close(id, handOver)),
      quiet(() => followChats(this), () => {}), // a running call's roster follows its chat's members
    ];
    for (const call of quiet(() => deps.log.running(), [])) this.open(call.conversationId, call.callId);
  }

  private get s(): RuntimeServices { return this.deps.services(); }
  services(): RuntimeServices { return this.deps.services(); }
  nowMs(): number { return this.s.clock.now(); }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    for (const entry of this.entries.values()) { this.deps.timers.clear(entry.emitTimer); this.floor?.end(entry); }
    this.entries.clear();
  }
  // ------------------------------------------------------------------ reading
  entry(callId: string): LiveEntry | undefined { return this.entries.get(callId); }
  recordOf(entry: LiveEntry): CallRecord | undefined { return quiet(() => this.deps.log.record(entry.state.conversationId, entry.state.callId), undefined); } // its row (ring, lines), read at its source
  /** The running calls – one that waits for its voice's last words is over for the chat, its agents and the screens. */
  all(): LiveEntry[] { return [...this.entries.values()].filter((entry) => !entry.closing); }
  state(callId: string): CallLiveState | undefined { return this.entries.get(callId)?.state; }
  byChat(conversationId: string): CallLiveState | undefined { return this.entryOf(conversationId)?.state; }
  entryOf(conversationId: string): LiveEntry | undefined { return this.all().find((entry) => entry.state.conversationId === conversationId); }
  personCall(): CallLiveState | undefined { return this.all().find((entry) => entry.state.people.some((person) => person.state === 'in'))?.state; }
  /** The agents with this role, in roster order. */
  withRole(entry: LiveEntry, role: CallRole): CallAgentState[] { return entry.state.agents.filter((agent) => agent.role === role); }
  /**
   * The agent the shared voice speaks as now: the one it is (voice.agentId), else the speaking one, else the floor's next (it
   * was brought in to speak), else the lead when in, else the first in, else the lead – never one with a mouth of its own.
   * Undefined while the call has no agent: its empty lead is no agent to hand work to (no wake, no roster entry for '').
   */
  speaker(entry: LiveEntry): string | undefined {
    const own = voiceAgent(entry); if (own) return own; // not one that left the call (roster.ts)
    const ins = this.withRole(entry, 'in').filter((agent) => !entry.voices.has(agent.agentId));
    return (ins.find((agent) => agent.speaking) ?? ins.find((agent) => agent.agentId === entry.state.floor?.next?.agentId) ?? ins.find((agent) => agent.agentId === entry.state.lead) ?? ins[0])?.agentId ?? seatedLead(entry);
  }
  /** The calls an agent is in or listens to. */
  callsOf(agentId: string): LiveEntry[] {
    return this.all().filter((entry) => entry.state.agents.some((agent) => agent.agentId === agentId && (agent.role === 'in' || agent.role === 'listening')));
  }

  // ------------------------------------------------------------------ the call's life

  /** A call opened here (started or taken): its state with the default roles; a taken call keeps its state. */
  open(conversationId: string, callId: string): LiveEntry | undefined {
    const record = quiet(() => this.deps.log.record(conversationId, callId), undefined);
    const held = this.entries.get(callId);
    if (held) { if (record) this.refresh(held, record); return held; }
    const agents = quiet(() => chatAgents(this.s, conversationId), []);
    const ids = agents.map((agent) => agent.id);
    const s = this.s;
    // a call of people only: no lead until an agent comes in (applyRole)
    const { lead, ins, listened } = openingSeats(s, conversationId, callId, record, ids);
    const now = this.nowMs();
    const state: CallLiveState = {
      callId, conversationId, scope: 'chat', state: record ? callState(record, now) : 'running', startedAt: record?.startedAt ?? now, lead,
      agents: agents.map((agent) => ({ agentId: agent.id, name: agent.name, role: ins.has(agent.id) ? 'in' : listened.has(agent.id) ? 'listening' : 'out', by: 'start', since: now })),
      people: [], caption: [], media: { leg: 'device', holder: record ? callHolder(record) : '', transport: 'device-speech' }, seq: 0,
    };
    const entry: LiveEntry = {
      state, lines: [], nextSeq: 0, voices: new Map(), get session() { return this.ear === undefined ? undefined : this.voices.get(this.ear); }, inEver: ins, listened, members: new Set(ids), seen: new Set(), lastEmit: 0,
    };
    if (record) this.refresh(entry, record);
    this.entries.set(callId, entry);
    writePresent(s, entry.state);
    this.floor?.sync(entry);
    this.touch(entry, true);
    return entry;
  }

  /** The call ended here (`handOver`) or left this PC: the parts let go, the summary goes on the call row. */
  close(callId: string, handOver: boolean): void {
    const entry = this.entries.get(callId);
    if (!entry) return;
    stopDirect(entry);
    if (entry.state.voiceFocus?.tile) focusVideo(this, entry);
    // The person hung up right after speaking – the voice still gets the transcript of those last
    // words (LAST_WORDS_MS) and its silent last turn (voice/last-turn.ts); until then the entry stays, so that line and a
    // last hand-over reach the agents like any other before the end.
    const drain = handOver && !entry.closing ? drained(entry.session, this.deps.timers) : undefined;
    if (drain) {
      entry.closing = true;
      entry.state = { ...entry.state, state: 'ended' };
      this.touch(entry, true);
      void drain.then(() => this.parts?.settled?.(entry)).catch(() => undefined).then(() => this.close(callId, handOver));
      return;
    }
    this.entries.delete(callId);
    this.deps.timers.clear(entry.emitTimer);
    this.floor?.end(entry);
    try { this.parts?.ended(entry, handOver); } catch (error) { this.s.log.warn('call live end failed', { callId, error: String(error) }); }
    entry.state = { ...entry.state, state: handOver ? 'ended' : entry.state.state, seq: entry.state.seq + 1 };
    if (handOver) writeCallSummary(this.s, entry, (agentId) => this.nameOf(entry, agentId));
    this.emit(entry);
  }

  /** The call's row changed (a device joined or left): screens hear it when the people or the media's holder differ. */
  follow(entry: LiveEntry, record: CallRecord): void {
    const seen = () => JSON.stringify([entry.state.people, entry.state.media.holder]);
    const before = seen();
    this.refresh(entry, record);
    if (seen() !== before) {
      stopDirect(entry);
      if (entry.state.voiceFocus?.tile) focusVideo(this, entry);
      else this.touch(entry, true);
    }
  }

  /** The people in the call – one entry per person, each with their own devices – and the call's state from its row. */
  refresh(entry: LiveEntry, record: CallRecord): void {
    const people = callPeople(record, this.person(), ownerHere(this.s));
    const legs = new Set(people.map((person) => person.id));
    const names = new Set(people.map((person) => person.name));
    // a person rung into the call (ring-person.ts) stays listed until they are in on a leg of their own
    const rung = entry.state.people.filter((other) => !legs.has(other.id) && !other.id.startsWith(LEG_PERSON) && other.id !== HUMAN_ID && !names.has(other.name));
    entry.state = { ...entry.state, state: callState(record, this.nowMs()), people: [...people, ...rung], media: { ...entry.state.media, holder: callHolder(record) } };
  }
  // ------------------------------------------------------------------ the hub's API (CallLiveHub)

  configure(callId: string, init: { scope: CallScope['kind']; lead?: string; roles?: Record<string, CallRole>; why?: string }): CallLiveState {
    const entry = this.require(callId);
    const lead = init.lead && agentAdmitted(this.s, entry.state.conversationId, callId, init.lead) ? init.lead : undefined;
    entry.state = { ...entry.state, scope: init.scope, ...(lead ? { lead } : {}) };
    for (const [agentId, role] of Object.entries(init.roles ?? {})) this.applyRole(entry, agentId, role, 'start', init.why);
    if (lead) this.applyRole(entry, lead, 'in', 'start', init.why);
    writePresent(this.s, entry.state);
    this.floor?.sync(entry);
    this.touch(entry, true);
    return entry.state;
  }

  setRole(callId: string, agentId: string, role: CallRole, by: CallRoleBy, why?: string): CallLiveState {
    const entry = this.require(callId);
    if (this.applyRole(entry, agentId, role, by, why)) {
      if (role === 'out' && by === `agent:${agentId}`) {
        const { agents, lead, voice } = entry.state;
        const next = agents.find((one) => one.role === 'in' && !entry.voices.has(one.agentId)) ?? agents.find((one) => one.role === 'in');
        entry.state = { ...entry.state, lead: lead === agentId && next ? next.agentId : lead, ...(voice?.agentId === agentId ? { voice: { ...voice, agentId: undefined } } : {}) };
        this.mouths.left(entry, agentId);
      }
      writePresent(this.s, entry.state);
      this.floor?.sync(entry);
      this.touch(entry, true);
      this.parts?.roles(entry);
    }
    return entry.state;
  }

  setVoiceMode(callId: string, mode: 'live' | 'quiet'): void {
    const entry = this.require(callId);
    if (!entry.state.voice || entry.state.voice.mode === mode) return;
    entry.state = { ...entry.state, voice: { ...entry.state.voice, mode } };
    for (const session of voicesOf(entry)) quiet(() => session.setQuiet(mode === 'quiet'), undefined);
    this.touch(entry, true);
  }

  setVoiceModel(callId: string, model: string): void {
    const entry = this.entries.get(callId);
    if (!entry?.state.voice || entry.state.voice.model === model) return;
    entry.state = { ...entry.state, voice: { ...entry.state.voice, model } };
    this.touch(entry, true);
  }

  setGate(callId: string, gate: { pending: boolean }): void {
    const entry = this.require(callId);
    entry.state = { ...entry.state, gate };
    this.touch(entry);
  }

  setPeople(callId: string, people: CallPersonState[]): void {
    const entry = this.require(callId);
    entry.state = { ...entry.state, people };
    this.touch(entry, true);
  }

  attachVoice(callId: string, session: LiveVoiceSession, voice: CallVoiceState, mouth?: VoiceMouth): LiveVoiceEvents {
    const entry = this.require(callId);
    if (mouth) requireVoiceAdmission(this.s, entry.state.conversationId, callId, mouth.agentId, entry.state);
    if (voice.agentId) requireVoiceAdmission(this.s, entry.state.conversationId, callId, voice.agentId, entry.state);
    const key = mouth?.agentId ?? SHARED_VOICE;
    entry.voices.set(key, session); // the same key again: that voice's new session (a reconnect)
    // the shared voice is the call's ear; a mouth only when asked, and the first ear stays until it closes
    if (!mouth || (mouth.ear && (entry.ear === undefined || !entry.voices.has(entry.ear)))) entry.ear = key;
    // the call's voice state is the shared voice's; a mouth shows there only while no other voice does
    if (!mouth || !entry.state.voice) entry.state = { ...entry.state, voice, media: { ...entry.state.media, transport: voice.transport } };
    this.touch(entry, true);
    if (mouth) this.mouthChanged(entry);
    return voiceSink(this, entry, key, session);
  }
  hasVoice(callId: string): boolean { return Boolean(this.entries.get(callId)?.voices.size); }

  /** A mouth came or went (F3): every voice gets its rules again – not in a call that is ending. */
  mouthChanged(entry: LiveEntry): void {
    if (!entry.closing) this.parts?.roles(entry);
  }

  brief(callId: string, agentId?: string, as?: string): Array<{ name: string; text: string }> | undefined {
    const entry = this.entries.get(callId);
    if (entry && [agentId, as].some((id) => id && !voiceEligible(this.s, entry.state.conversationId, callId, entry.state)(id))) return undefined;
    return entry && this.parts?.brief(entry, agentId ?? SHARED_VOICE, as);
  }
  onUtterance(listener: (callId: string, text: string, source: AudioSource) => void): () => void {
    return listen(this.utterances, listener);
  }
  onAnswerDone(listener: (callId: string, agentId: string) => void): () => void {
    return listen(this.answers, listener);
  }

  /** The voice finished an answer as this agent (voice-events.ts answerDone): the listeners hear it. */
  answerDone(entry: LiveEntry, agentId: string): void {
    for (const listener of this.answers) { try { listener(entry.state.callId, agentId); } catch { /* a listener's own failure */ } }
  }
  onChange(listener: (state: CallLiveState) => void): () => void {
    return listen(this.changes, listener);
  }

  // ------------------------------------------------------------------ lines (voice-events.ts feeds them)

  /** A final line of the call: the log and the caption (`shown`: as in heardPartial) – a system line is for the agents, not for the caption. */
  addLine(entry: LiveEntry, line: Omit<LoggedLine, 'seq'>, shown = line.text): LoggedLine {
    const logged: LoggedLine = { ...line, seq: entry.nextSeq++ };
    entry.lines.push(logged);
    if (entry.lines.length > LINES_KEPT) entry.lines.splice(0, entry.lines.length - LINES_KEPT);
    if (line.who !== 'system') this.caption(entry, { at: line.at, from: captionFrom(line), name: line.name, text: line.who === 'agent' || line.who === 'voice' ? speakable(line.text) : shown, ...(line.source ? { source: line.source } : {}) }); // what is said reads as said, without Markdown
    if (line.who === 'voice' && entry.state.voice) entry.state = { ...entry.state, voice: { ...entry.state.voice, wordsSpoken: entry.state.voice.wordsSpoken + (line.words ?? 0) } };
    this.touch(entry);
    return logged;
  }

  /** A partial transcript: the caption's live line (`shown`: what of it stands in no chat line yet) and – the person's own – the floor's rule 0. */
  heardPartial(entry: LiveEntry, text: string, source: AudioSource, shown = text): void {
    if (entry.state.floor && personSource(source)) this.floor?.input(entry, { t: 'person', phase: 'start', at: this.nowMs() });
    const from = source === 'person-mic' || source === 'person' ? 'person' : source;
    this.caption(entry, { at: this.nowMs(), from, name: from === 'person' ? this.person() : source, text: shown, partial: true, source });
    this.touch(entry);
  }

  /** A final transcript of the person (or of a caller or app leg). `other`: another person of a Team-Call. `shown`: as in heardPartial. */
  heard(entry: LiveEntry, text: string, source: AudioSource, other?: string, shown = text): void {
    const own = !other && personSource(source);
    const who: CallDeltaLine['who'] = other || own ? 'person' : source.startsWith('caller:') ? 'caller' : 'app';
    const line = this.addLine(entry, { at: this.nowMs(), who, name: other ?? (own ? this.person() : source.slice(source.indexOf(':') + 1)), text, ...(other ? {} : { source }) }, shown);
    if (own && entry.state.floor) this.floor?.input(entry, { t: 'person', phase: 'final', at: line.at }); // before the gate names anyone
    for (const listener of this.utterances) { try { listener(entry.state.callId, text, source); } catch { /* a listener's own failure */ } }
    this.parts?.utterance(entry);
  }

  /** The voice speaks as this agent now, or stopped (CallAgentState.speaking – the one truth of who speaks). */
  setSpeaking(entry: LiveEntry, agentId: string, on: boolean): void {
    entry.state = { ...entry.state, agents: entry.state.agents.map((agent) => {
      if (agent.agentId !== agentId) return agent;
      const next = { ...agent };
      delete next.speaking;
      return on ? { ...next, speaking: true as const } : next;
    }) };
    this.touch(entry);
  }
  // ------------------------------------------------------------------ helpers
  /** Sets a role; false when nothing changed. Unknown agents join the roster; no agent ('') never does. */
  applyRole(entry: LiveEntry, agentId: string, role: CallRole, by: CallRoleBy, why?: string): boolean {
    if (!agentId) return false;
    if ((role === 'in' || role === 'listening') && !agentAdmitted(this.s, entry.state.conversationId, entry.state.callId, agentId)) return false;
    const now = this.nowMs();
    const agents = [...entry.state.agents];
    const at = agents.findIndex((agent) => agent.agentId === agentId);
    if (at >= 0 && agents[at].role === role && (why === undefined || agents[at].why === why)) return false;
    const prior = agents[at]?.role;
    if ((role === 'in' || role === 'listening') && prior !== 'in' && prior !== 'listening') joinedVoiceSeat(entry.voices.values(), agentId);
    const before = at >= 0 ? agents[at] : { agentId, name: quiet(() => this.s.org.get(agentId)?.name, undefined) ?? agentId, since: now };
    const next: CallAgentState = { ...before, role, by, since: now, ...(why ? { why: why.slice(0, 200) } : {}) };
    if (role !== 'in') delete next.speaking;
    if (at >= 0) agents[at] = next; else agents.push(next);
    entry.state = { ...entry.state, agents, ...(role === 'in' && !entry.state.lead ? { lead: agentId } : {}) }; // a people-only call: the first agent in leads
    if (role === 'in') entry.inEver.add(agentId);
    if (role === 'listening') entry.listened.add(agentId);
    return true;
  }

  /** A changed state goes out: at once (`now`), else at most every STATE_EVERY_MS. */
  touch(entry: LiveEntry, now = false): void {
    entry.state = { ...entry.state, seq: entry.state.seq + 1 };
    const wait = STATE_EVERY_MS - (this.nowMs() - entry.lastEmit);
    if (now || wait <= 0) { this.emit(entry); return; }
    if (entry.emitTimer === undefined) entry.emitTimer = this.deps.timers.set(() => { entry.emitTimer = undefined; this.emit(entry); }, wait);
  }

  private emit(entry: LiveEntry): void {
    this.deps.timers.clear(entry.emitTimer);
    entry.emitTimer = undefined;
    entry.lastEmit = this.nowMs();
    quiet(() => this.s.bus.emit('calls.state', entry.state), undefined);
    for (const listener of this.changes) { try { listener(entry.state); } catch { /* a listener's own failure */ } }
  }

  private caption(entry: LiveEntry, line: CallCaptionLine): void {
    const kept = entry.state.caption.filter((item) => !(item.partial && item.from === line.from));
    entry.state = { ...entry.state, caption: [...kept, ...(line.text ? [line] : [])].slice(-CALL_CAPTION_LINES) };
  }

  private require(callId: string): LiveEntry {
    const entry = this.entries.get(callId);
    if (!entry) throw new Error(`No live call ${callId} on this PC.`);
    return entry;
  }

  person(): string {
    return quiet(() => this.s.settings.get().profile?.name?.trim(), undefined) || 'The person';
  }

  nameOf(entry: LiveEntry, agentId: string): string {
    return entry.state.agents.find((agent) => agent.agentId === agentId)?.name ?? quiet(() => this.s.org.get(agentId)?.name, undefined) ?? agentId;
  }
}

/** Every voice session of the call (a quiet switch, a redirect reach them all). */
export function voicesOf(entry: LiveEntry): LiveVoiceSession[] {
  return [...entry.voices.values()];
}

/** The session that speaks for `agentId`: its own mouth, else the call's shared voice. */
export function voiceFor(entry: LiveEntry, agentId: string): LiveVoiceSession | undefined {
  return entry.voices.get(agentId) ?? entry.voices.get(SHARED_VOICE);
}

function captionFrom(line: Omit<LoggedLine, 'seq'>): string {
  if (line.who === 'voice') return `voice:${line.agentId ?? ''}`;
  if (line.who === 'person') return 'person';
  if (line.who === 'agent') return `agent:${line.agentId ?? ''}`;
  return line.source ?? 'system';
}
