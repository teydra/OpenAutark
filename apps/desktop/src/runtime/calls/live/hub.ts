// The live hub of calls (DESIGN calls §5.1): one CallLiveState per call this PC holds – the one source for the screens
// (event calls.state on the chat's topic, RPC calls.state), the agents' "## Live call" section, the Bridge, the Gate and
// the voice's context. Opened on the call log's start (call-log.ts onStart) with the default roles – the lead in (the
// ringing agent, else the chat's voice agent, else its lead, else its first agent), the agents it brought in too, the
// chat's other agents listening –, dropped on its end, where it writes the call's summary on the call row (§2.7).
// It keeps the call's final lines (the Bridge's cursors point into them) and the caption, and emits calls.state at most
// every 250 ms per call, at once on a role, stop or voice-mode change. With a call floor (calls/floor, F1) it tells the
// floor when the call's roles change and when the person speaks; without one, nothing of the floor runs.
// Calls v3 (08.12.2026): a call of people only (the default company room, a room nobody's agent is in yet) has its entry
// too – no lead until an agent comes in – so its roster, its Join and chat.call {room} see who is in. The people come from
// the call row's legs (call-people.ts callPeople).
// Owns: the state, roles, the line log and the emitting. Never: delivery to agents (bridge.ts), what a stop does
// (stop.ts), the work lines (digest.ts), voice engines (P4), the call row's lines (call-log.ts) or the floor's rules.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { callDevices, callHolder, callState, type CallRecord } from '../../../shared/model/call.ts';
import { speakable } from '../../../shared/voice/conversation-parts.ts';
import {
  CALL_CAPTION_LINES, LAST_WORDS_MS, SHARED_VOICE, type VoiceMouth, type AudioSource, type CallAgentState, type CallCaptionLine, type CallDeltaLine, type CallLiveHub, type CallLiveState,
  type CallPersonState, type CallRole, type CallRoleBy, type CallScope, type CallStopState, type CallVoiceState,
  type LiveVoiceEvents, type LiveVoiceSession, type VoiceToolName,
} from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import type { CallFloor } from '../floor/floor-of.ts';
import { ownerPersonId, quiet } from '../call-row.ts';
import { voiceAgent } from '../realtime/setup.ts';
import { callPeople, LEG_PERSON, writePresent } from './call-people.ts';
import { writeCallSummary } from './call-summary.ts';
import { CallMouths } from './mouths.ts';
import { StopDetector, defaultWords, personSource, type StopWords } from './stop-detector.ts';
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
}

export interface LoggedLine extends CallDeltaLine { seq: number; agentId?: string }

export interface LiveEntry {
  state: CallLiveState;
  /** Final lines, oldest first; `lines[i].seq` grows by one. */
  lines: LoggedLine[];
  nextSeq: number;
  /**
   * M-1 (REVIEW H1): the call's voice sessions – the shared voice under SHARED_VOICE (speaks for every agent in), an agent's
   * own mouth under its id. A stop, a quiet switch and a redirect reach all of them; a post or a status line the one of its
   * agent (voiceFor); one that closes leaves the others.
   */
  voices: Map<string, LiveVoiceSession>;
  /** The key of the one session that hears the call (REVIEW H3): its transcripts are the person's words; every other mouth is deaf. */
  ear?: string;
  /** The ear's session – a one-voice call's only one (derived from voices and ear). */
  readonly session?: LiveVoiceSession;
  detector: StopDetector;
  /** The person's final lines since the stop – a voice's hand-over resumes only after one (their explanation). */
  afterStop: number;
  /** The stop came from a partial: that utterance's final is no explanation. */
  skipFinal: boolean;
  stops: number[];
  inEver: Set<string>;
  listened: Set<string>;
  /** Chat rows already taken in (voice-events.ts tap). */
  seen: Set<string>;
  emitTimer?: unknown;
  lastEmit: number;
  /** Hung up: waiting for the voice's last words (session.drain) before the end. */
  closing?: true;
}

/** What the other live parts do at the hub's moments (live-wiring.ts connects them). */
export interface LiveParts {
  utterance(entry: LiveEntry): void;
  answered(entry: LiveEntry): void;
  delegated(entry: LiveEntry, agentId: string, text: string, mode: 'next' | 'now'): void;
  stop(entry: LiveEntry, by: CallStopState['by']): void;
  resume(entry: LiveEntry, how: string, note?: string): void;
  roles(entry: LiveEntry, agentId: string): void;
  brief(entry: LiveEntry, key: string): Array<{ name: string; text: string }>;
  ended(entry: LiveEntry, handOver: boolean): void;
  toolCall(entry: LiveEntry, name: VoiceToolName, args: Record<string, unknown>): Promise<string>;
}

export interface HubDeps {
  services: () => RuntimeServices;
  log: CallSource;
  timers: Timers;
  /** The stop and resume words now (settings calls.stopWords / resumeWords, else every language's). */
  words?: () => StopWords;
}

export class CallLive implements CallLiveHub {
  private readonly deps: HubDeps;
  private readonly entries = new Map<string, LiveEntry>();
  private readonly changes: Array<(state: CallLiveState) => void> = [];
  private readonly utterances: Array<(callId: string, text: string, source: AudioSource) => void> = [];
  private readonly answers: Array<(callId: string, agentId: string) => void> = [];
  private readonly offs: Array<() => void>;
  parts?: LiveParts;
  /** The calls' floors (live-wiring.ts sets it); a call has one only while it fits (CallFloor.sync). */
  floor?: CallFloor;
  /** Agents' own voices beside the shared one (F3): whose words go when, and who may speak. */
  readonly mouths = new CallMouths(this);

  constructor(deps: HubDeps) {
    this.deps = deps;
    this.offs = [deps.log.onStart((c, id) => this.open(c, id)), deps.log.onEnd((c, id, handOver) => this.close(id, handOver))];
    for (const call of quiet(() => deps.log.running(), [])) this.open(call.conversationId, call.callId);
  }

  private get s(): RuntimeServices { return this.deps.services(); }
  private now(): number { return this.s.clock.now(); }
  services(): RuntimeServices { return this.deps.services(); }
  nowMs(): number { return this.now(); }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    for (const entry of this.entries.values()) { entry.detector.close(); this.deps.timers.clear(entry.emitTimer); this.floor?.end(entry); }
    this.entries.clear();
  }

  // ------------------------------------------------------------------ reading

  entry(callId: string): LiveEntry | undefined { return this.entries.get(callId); }
  all(): LiveEntry[] { return [...this.entries.values()]; }
  state(callId: string): CallLiveState | undefined { return this.entries.get(callId)?.state; }
  byChat(conversationId: string): CallLiveState | undefined { return this.entryOf(conversationId)?.state; }
  entryOf(conversationId: string): LiveEntry | undefined { return this.all().find((entry) => entry.state.conversationId === conversationId); }
  personCall(): CallLiveState | undefined { return this.all().find((entry) => entry.state.people.some((person) => person.state === 'in'))?.state; }
  /** The agents with this role, in roster order. */
  withRole(entry: LiveEntry, role: CallRole): CallAgentState[] { return entry.state.agents.filter((agent) => agent.role === role); }
  /** The agent the shared voice speaks as now: the speaking one, else the floor's next (it was brought in to speak), else the lead when in, else the first in – never one with a mouth of its own. */
  speaker(entry: LiveEntry): string {
    const ins = this.withRole(entry, 'in').filter((agent) => !entry.voices.has(agent.agentId));
    const next = entry.state.floor?.next?.agentId;
    return (ins.find((agent) => agent.speaking) ?? ins.find((agent) => agent.agentId === next) ?? ins.find((agent) => agent.agentId === entry.state.lead) ?? ins[0])?.agentId ?? entry.state.lead;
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
    const agents = this.chatAgents(conversationId);
    const ids = agents.map((agent) => agent.id);
    const known = (id: string | undefined) => (id && ids.includes(id) ? id : undefined);
    const s = this.s;
    // a call of people only: no lead until an agent comes in (applyRole)
    const kept = record?.present?.filter((id) => ids.includes(id)); // a call that came here (moved from another PC): who was in stays in
    const lead = kept ? kept[0] ?? '' : known(record?.ring?.by) ?? known(quiet(() => voiceAgent(s, conversationId), undefined)) ?? known(quiet(() => s.chats.lead(conversationId), undefined)) ?? ids[0] ?? '';
    const now = this.now();
    const ins = new Set(kept ?? [...(lead ? [lead] : []), ...(record?.agents ?? []).filter((id) => ids.includes(id))]);
    const state: CallLiveState = {
      callId, conversationId, scope: 'chat', state: record ? callState(record, now) : 'running', startedAt: record?.startedAt ?? now, lead,
      agents: agents.map((agent) => ({ agentId: agent.id, name: agent.name, role: ins.has(agent.id) ? 'in' : 'listening', by: 'start', since: now })),
      people: [], caption: [], media: { leg: 'device', holder: record ? callHolder(record) : '', transport: 'device-speech' }, seq: 0,
    };
    const entry: LiveEntry = {
      state, lines: [], nextSeq: 0, voices: new Map(), get session() { return this.ear === undefined ? undefined : this.voices.get(this.ear); }, afterStop: 0, skipFinal: false, stops: [], inEver: new Set(ins), listened: new Set(ids.filter((id) => !ins.has(id))), seen: new Set(), lastEmit: 0,
      detector: new StopDetector({
        words: () => this.words(), now: () => this.now(), timers: this.deps.timers,
        onHit: (verdict) => (verdict === 'stop' ? this.stopHit(entry, 'word') : this.parts?.resume(entry, 'word')),
      }),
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
    // F2 (hand check 07.12.2026): the person hung up right after speaking – the voice still gets the transcript of those last
    // words (LAST_WORDS_MS); until then the entry stays, so that line reaches the agents like any other before the end.
    const drain = handOver && !entry.closing ? entry.session?.drain?.(LAST_WORDS_MS) : undefined;
    if (drain) {
      entry.closing = true;
      void drain.catch(() => undefined).then(() => this.close(callId, handOver));
      return;
    }
    this.entries.delete(callId);
    entry.detector.close();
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
    if (seen() !== before) this.touch(entry, true);
  }

  /** The people in the call – one entry per person, each with their own devices – and the call's state from its row. */
  refresh(entry: LiveEntry, record: CallRecord): void {
    const people = callPeople(record, this.person(), { personId: ownerPersonId(this.s), name: quiet(() => this.s.settings.get().profile?.name?.trim(), undefined) });
    const legs = new Set(people.map((person) => person.id));
    const names = new Set(people.map((person) => person.name));
    // a person rung into the call (ring-person.ts) stays listed until they are in on a leg of their own
    const rung = entry.state.people.filter((other) => !legs.has(other.id) && !other.id.startsWith(LEG_PERSON) && other.id !== HUMAN_ID && !names.has(other.name));
    entry.state = { ...entry.state, state: callState(record, this.now()), people: [...people, ...rung], media: { ...entry.state.media, holder: callHolder(record) } };
  }

  // ------------------------------------------------------------------ the hub's API (CallLiveHub)

  configure(callId: string, init: { scope: CallScope['kind']; lead?: string; roles?: Record<string, CallRole>; why?: string }): CallLiveState {
    const entry = this.require(callId);
    entry.state = { ...entry.state, scope: init.scope, ...(init.lead ? { lead: init.lead } : {}) };
    for (const [agentId, role] of Object.entries(init.roles ?? {})) this.applyRole(entry, agentId, role, 'start', init.why);
    if (init.lead) this.applyRole(entry, init.lead, 'in', 'start', init.why);
    writePresent(this.s, entry.state);
    this.floor?.sync(entry);
    this.touch(entry, true);
    return entry.state;
  }

  setRole(callId: string, agentId: string, role: CallRole, by: CallRoleBy, why?: string): CallLiveState {
    const entry = this.require(callId);
    if (this.applyRole(entry, agentId, role, by, why)) {
      writePresent(this.s, entry.state);
      this.floor?.sync(entry);
      this.touch(entry, true);
      try { this.parts?.roles(entry, agentId); } catch (error) { this.s.log.warn('call role hook failed', { callId, error: String(error) }); }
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
    const key = mouth?.agentId ?? SHARED_VOICE;
    entry.voices.set(key, session); // the same key again: that voice's new session (a reconnect)
    // the shared voice is the call's ear; a mouth only when asked, and the first ear stays until it closes
    if (!mouth || (mouth.ear && (entry.ear === undefined || !entry.voices.has(entry.ear)))) entry.ear = key;
    // the call's voice state is the shared voice's; a mouth shows there only while no other voice does
    if (!mouth || !entry.state.voice) entry.state = { ...entry.state, voice, media: { ...entry.state.media, transport: voice.transport } };
    this.touch(entry, true);
    if (mouth) this.mouthChanged(entry, mouth.agentId);
    return voiceSink(this, entry, key, session);
  }

  /** A mouth came or went (F3): every voice gets its rules again – never over a stop's rule, nor in a call that is ending. */
  mouthChanged(entry: LiveEntry, agentId: string): void {
    if (entry.state.stop || entry.closing) return;
    try { this.parts?.roles(entry, agentId); } catch (error) { this.s.log.warn('call role hook failed', { callId: entry.state.callId, error: String(error) }); }
  }

  brief(callId: string, agentId?: string): Array<{ name: string; text: string }> | undefined {
    const entry = this.entries.get(callId);
    return entry && this.parts?.brief(entry, agentId ?? SHARED_VOICE);
  }

  onUtterance(listener: (callId: string, text: string, source: AudioSource) => void): () => void {
    this.utterances.push(listener);
    return () => { const at = this.utterances.indexOf(listener); if (at >= 0) this.utterances.splice(at, 1); };
  }

  onAnswerDone(listener: (callId: string, agentId: string) => void): () => void {
    this.answers.push(listener);
    return () => { const at = this.answers.indexOf(listener); if (at >= 0) this.answers.splice(at, 1); };
  }

  /** The voice finished an answer as this agent (voice-events.ts answerDone): the listeners hear it. */
  answerDone(entry: LiveEntry, agentId: string): void {
    for (const listener of this.answers) { try { listener(entry.state.callId, agentId); } catch { /* a listener's own failure */ } }
  }

  onChange(listener: (state: CallLiveState) => void): () => void {
    this.changes.push(listener);
    return () => { const at = this.changes.indexOf(listener); if (at >= 0) this.changes.splice(at, 1); };
  }

  // ------------------------------------------------------------------ lines (voice-events.ts feeds them)

  /** A final line of the call: the log, the caption, and for the person's own words the stop detector and the Bridge. */
  addLine(entry: LiveEntry, line: Omit<LoggedLine, 'seq'>): LoggedLine {
    const logged: LoggedLine = { ...line, seq: entry.nextSeq++ };
    entry.lines.push(logged);
    if (entry.lines.length > LINES_KEPT) entry.lines.splice(0, entry.lines.length - LINES_KEPT);
    this.caption(entry, { at: line.at, from: captionFrom(line), name: line.name, text: line.who === 'agent' || line.who === 'voice' ? speakable(line.text) : line.text, ...(line.source ? { source: line.source } : {}) }); // what is said reads as said, without Markdown
    if (line.who === 'voice' && entry.state.voice) entry.state = { ...entry.state, voice: { ...entry.state.voice, wordsSpoken: entry.state.voice.wordsSpoken + (line.words ?? 0) } };
    this.touch(entry);
    return logged;
  }

  /** A partial transcript: the caption's live line, the stop detector and – the person's own – the floor's rule 0. */
  heardPartial(entry: LiveEntry, text: string, source: AudioSource): void {
    entry.detector.partial(text, source);
    if (entry.state.floor && personSource(source)) this.floor?.input(entry, { t: 'person', phase: 'start', at: this.now() });
    const from = source === 'person-mic' || source === 'person' ? 'person' : source;
    this.caption(entry, { at: this.now(), from, name: from === 'person' ? this.person() : source, text, partial: true, source });
    this.touch(entry);
  }

  /** A final transcript of the person (or of a caller or app leg). `other`: another person of a Team-Call – their words neither stop nor resume. */
  heard(entry: LiveEntry, text: string, source: AudioSource, other?: string): void {
    const own = !other && (source === 'person-mic' || source === 'person');
    const who: CallDeltaLine['who'] = other || own ? 'person' : source.startsWith('caller:') ? 'caller' : 'app';
    const line = this.addLine(entry, { at: this.now(), who, name: other ?? (own ? this.person() : source.slice(source.indexOf(':') + 1)), text, ...(other ? {} : { source }) });
    if (own && entry.state.floor) this.floor?.input(entry, { t: 'person', phase: 'final', at: line.at }); // before the gate names anyone
    const wasStopped = entry.state.stop !== undefined;
    if (!other) entry.detector.final(text, source);
    // The utterance that stopped (its partial hit before) is no explanation; one that stops with its final neither.
    if (own && wasStopped && entry.state.stop) { if (entry.skipFinal) entry.skipFinal = false; else entry.afterStop++; }
    else if (own) entry.skipFinal = false;
    for (const listener of this.utterances) { try { listener(entry.state.callId, text, source); } catch { /* a listener's own failure */ } }
    this.parts?.utterance(entry);
  }

  /** The stop detector, the Stop button or the voice's pass_on stop. */
  stopHit(entry: LiveEntry, by: CallStopState['by']): void {
    if (by === 'word') entry.skipFinal = true; // a hit on a partial: its final is part of the stop (heard() clears it)
    this.parts?.stop(entry, by);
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

  /** Sets a role; false when nothing changed. Unknown agents join the roster. */
  applyRole(entry: LiveEntry, agentId: string, role: CallRole, by: CallRoleBy, why?: string): boolean {
    const now = this.now();
    const agents = [...entry.state.agents];
    const at = agents.findIndex((agent) => agent.agentId === agentId);
    if (at >= 0 && agents[at].role === role && (why === undefined || agents[at].why === why)) return false;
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
    const wait = STATE_EVERY_MS - (this.now() - entry.lastEmit);
    if (now || wait <= 0) { this.emit(entry); return; }
    if (entry.emitTimer === undefined) entry.emitTimer = this.deps.timers.set(() => { entry.emitTimer = undefined; this.emit(entry); }, wait);
  }

  private emit(entry: LiveEntry): void {
    this.deps.timers.clear(entry.emitTimer);
    entry.emitTimer = undefined;
    entry.lastEmit = this.now();
    quiet(() => this.s.bus.emit('calls.state', entry.state), undefined);
    for (const listener of this.changes) { try { listener(entry.state); } catch { /* a listener's own failure */ } }
  }

  private caption(entry: LiveEntry, line: CallCaptionLine): void {
    const kept = entry.state.caption.filter((item) => !(item.partial && item.from === line.from));
    entry.state = { ...entry.state, caption: [...kept, line].slice(-CALL_CAPTION_LINES) };
  }

  private require(callId: string): LiveEntry {
    const entry = this.entries.get(callId);
    if (!entry) throw new Error(`No live call ${callId} on this PC.`);
    return entry;
  }

  private words(): StopWords {
    if (this.deps.words) return this.deps.words();
    const settings = quiet(() => this.s.settings.get(), undefined);
    const base = defaultWords();
    return { stop: settings?.calls?.stopWords?.length ? settings.calls.stopWords : base.stop, resume: settings?.calls?.resumeWords?.length ? settings.calls.resumeWords : base.resume };
  }

  person(): string {
    return quiet(() => this.s.settings.get().profile?.name?.trim(), undefined) || 'The person';
  }

  nameOf(entry: LiveEntry, agentId: string): string {
    return entry.state.agents.find((agent) => agent.agentId === agentId)?.name ?? quiet(() => this.s.org.get(agentId)?.name, undefined) ?? agentId;
  }

  /** The chat's agents now (not left, not archived). */
  private chatAgents(conversationId: string): Array<{ id: string; name: string }> {
    const s = this.s;
    return quiet(() => s.chats.members(conversationId), []).filter((member) => member.kind === 'agent' && member.leftAt === undefined)
      .map((member) => s.org.get(member.memberId)).filter((agent) => agent !== undefined && agent.archivedAt === undefined)
      .map((agent) => ({ id: agent!.id, name: agent!.name }));
  }
}

/** Every voice session of the call (a stop, a quiet switch, a redirect reach them all). */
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
