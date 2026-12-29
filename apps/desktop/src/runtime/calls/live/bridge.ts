// The Bridge: what of a call reaches the big agents, code only. One cursor per (call, agent) into the
// hub's line log; each delivery renders the lines after it (delta-render.ts) and moves it, so an agent never reads a
// line twice or misses one. Per `in` agent: its turn runs → dispatcher.relay at the end of each person utterance
// (final + 700 ms quiet, coalesced) and of each voice answer (false: the cursor stays, the lines come with the next
// section or wake); it is idle → woken only on a hand-over (pass_on, a delegation) or when the Gate
// says the person addressed it – never per utterance. Listening agents: nothing live; their section at
// the next turn, the lines after their cursor at the end. "Now" = relay 'now' + cutting a tool that only waits. A turn
// that ends before it reported a step never read its section: its cursor goes back. Only a hand-over makes the call's chat
// the agent's next one; a plain delta stays a note in the turn it runs. At the end of a live voice's call it asks the
// closing verdict (call-end.ts). After the hang-up the voice may still hand work over (voice/last-turn.ts): the same way in, but
// a request the agent has already, word for word, goes nowhere, and any other comes with what the agent got before, so that
// the agent tells a repeat from new work. The verdict knows what was handed over, too.
// No word of a line changes how it goes: "Stop" reaches the agent like every other sentence, and the agent decides.
// 25.12.2026: in a chat where a part of the agent stays (splits/stays.ts) whoever speaks there speaks to that part: its turn is
// the running one, and the main part gets no section and no end block. The part has the lines in the chat too, so its turn is
// told only what was said after it began, and what stands in no line there.
// Owns: the cursors, when a delta goes, the section's and the end block's lines. Never: the text (delta-render.ts), roles
// (hub.ts), or stopping anything.

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CallDelta } from '../../../shared/model/call-live.ts';
import type { CallShare } from '../../../shared/model/call-share.ts';
import { VOICE_NAME } from '../../../shared/model/voice-line.ts';
import { MAIN_THREAD, threadKey } from '../../../shared/model/origin.ts';
import type { Run, RunItem } from '../../../shared/model/runs.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { unwritten } from '../../agents/held-chat.ts';
import { goOn } from '../../agents/team-rest.ts';
import { saveRepairNotes } from '../../agents/turn-finish.ts';
import { isDirect } from '../../chat/direct.ts';
import { isPrivatePhoneCall } from '../../../shared/text/chat-names.ts';
import { stayIn, type Stay } from '../../splits/stays.ts';
import { waitIn } from '../../tasks/transitions.ts';
import { clockSeconds, profileZone } from '../../context/time.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { quiet } from '../call-row.ts';
import { asksAgain, sameRequest } from '../voice/last-turn.ts';
import { liveCallEnd } from '../call-end.ts';
import type { ChatOpener } from '../../decision/engine-runner.ts';
import { renderEndBlock, renderSection, renderSteer, type DeltaView } from './delta-render.ts';
import type { CallLive, LiveEntry, LoggedLine } from './hub.ts';
import { durationClock } from '../../../shared/text/media-ref.ts';

/** Quiet after a final person line before it goes to the running turns (coalesced). */
export const UTTERANCE_QUIET_MS = 700;
/** A section rendered again within this (the prompt is built more than once per turn start) shows the same lines. */
const SECTION_SAME_MS = 30_000;
/** The call's end waits at most this long for a delivery on its way. */
const SETTLE_MS = 5_000;
/** So many requests an agent got in a call are remembered. */
const GIVEN_KEPT = 40;
/** The coalesce key of a call's hand-over wake. */
const handOverKey = (callId: string): string => `call:${callId}`;
/** What shows that a turn's model has read its prompt (not the runtime's own notes before it). */
const STEPS: ReadonlySet<string> = new Set(['tool_call', 'tool_result', 'reasoning', 'plan']);

/** A section a turn got: the cursor before it, and whether that turn has since shown that it read it. */
interface Section { from: number; at: number; runId?: string; read?: true; relayed?: true }

const ENGINE_LABEL: Record<string, string> = {
  'codex-live': `${VOICE_NAME['codex-live']} on the plan`, 'gpt-live': `${VOICE_NAME['gpt-live']} · API key`, 'gpt-realtime': `${VOICE_NAME['gpt-realtime']} · API key`,
  'gemini-live': `${VOICE_NAME['gemini-live']} · API key`,
};

export interface BridgeDeps {
  services: () => RuntimeServices;
  hub: CallLive;
  timers: Timers;
  /** Who shows a screen or camera in the call now (call-log.ts shares) – the section says so. */
  shares(callId: string): CallShare[];
  /** The small model that gives a live voice's closing verdict. */
  chats: ChatOpener;
}

type Read = { agentId: string; text: string; mode: 'next' | 'now' };
/** What woke or was handed to an agent in a call: every text of it, the request of each delivery, and the first line after it. */
interface Given { texts: string[]; requests: string[]; next: number }
const asks = (line: { who: string }): boolean => line.who === 'person' || line.who === 'caller' || line.who === 'app';

export class Bridge {
  private readonly deps: BridgeDeps;
  /** `${callId} ${agentId}` → the seq of the first line it has not read. */
  private readonly cursors = new Map<string, number>();
  private readonly sections = new Map<string, Section>();
  private readonly given = new Map<string, Given>();
  private readonly offs: Array<() => void> = [];
  private readonly quietTimers = new Map<string, unknown>();
  private readonly busy = new Map<string, Promise<void>>();

  constructor(deps: BridgeDeps) {
    this.deps = deps;
    const bus = quiet(() => this.s.bus, undefined);
    if (bus) this.offs.push(bus.on('run.item', (item) => this.stepped(item)), bus.on('run.upserted', (run) => this.over(run)));
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  stop(): void {
    for (const timer of this.quietTimers.values()) this.deps.timers.clear(timer);
    this.quietTimers.clear();
    for (const off of this.offs.splice(0)) off();
  }

  private stepped(item: RunItem): void {
    if (!(STEPS.has(item.kind) || (item.kind === 'note' && item.name === 'Update'))) return;
    for (const section of this.sections.values()) if (section.runId === item.runId) section.read = true;
  }

  private over(run: Run): void {
    if (run.status === 'running' || run.status === 'queued') return;
    for (const [key, section] of this.sections) {
      if (section.runId !== run.id) continue;
      if (!section.read && run.status !== 'done') this.rewind(key, section.from);
      this.sections.delete(key);
    }
    // A part that stays has read in its input what was said while it rested; its stay ends only after this (agents/turn-finish.ts).
    if (run.status !== 'done' || !run.splitId || !run.conversationId) return;
    const stay = quiet(() => stayIn(this.s.db, run.agentId, run.conversationId!), undefined);
    if (stay?.splitId === run.splitId) for (const entry of this.deps.hub.callsOf(run.agentId)) quiet(() => this.pastInput(entry, stay, run), undefined);
  }

  private rewind(key: string, from: number): void {
    this.cursors.set(key, Math.min(this.cursors.get(key) ?? 0, from));
  }

  cursor(callId: string, agentId: string): number { return this.cursors.get(`${callId} ${agentId}`) ?? 0; }

  /**
   * A turn of the part that stays in this call's chat began with the lines of the chat it had not read: what was said before is
   * read and goes to nobody again, up to the first line that stands in none of them. A line twice is better than a line lost.
   */
  private pastInput(entry: LiveEntry, stay: Stay, run: { conversationId?: string; startedAt?: number }): void {
    const { callId, conversationId } = entry.state;
    const start = run.startedAt;
    if (conversationId !== stay.conversationId || conversationId !== run.conversationId || start === undefined || start < stay.since) return;
    const from = this.cursor(callId, stay.agentId);
    const next = entry.lines.find((line) => line.seq >= from && line.at >= start)?.seq ?? entry.nextSeq;
    const before = entry.lines.filter((line) => line.seq >= from && line.seq < next);
    if (before.length) this.cursors.set(`${callId} ${stay.agentId}`, unwritten(this.s, stay, before, { before: start })[0]?.seq ?? next);
  }

  /** A final person line: the running `in` turns get it after UTTERANCE_QUIET_MS without a newer one. */
  utterance(entry: LiveEntry): void {
    const callId = entry.state.callId;
    this.deps.timers.clear(this.quietTimers.get(callId));
    this.quietTimers.set(callId, this.deps.timers.set(() => { this.quietTimers.delete(callId); void this.deliver(entry, 'next'); }, UTTERANCE_QUIET_MS));
  }

  /** A voice answer ended: what it said (and the person's lines before it) go to the running `in` turns now. */
  answered(entry: LiveEntry): void {
    this.deps.timers.clear(this.quietTimers.get(entry.state.callId));
    this.quietTimers.delete(entry.state.callId);
    void this.deliver(entry, 'next');
  }

  /**
   * The voice hands work over (GPT-Live delegation, pass_on): the agent is in, and it gets the delta with the
   * voice's read – relayed into its running turn, else woken. False when there is no such live call.
   */
  async voiceRead(callId: string, agentId: string, text: string, mode: 'next' | 'now'): Promise<boolean> {
    const entry = this.deps.hub.entry(callId);
    if (!entry) return false;
    if (!entry.state.agents.some((agent) => agent.agentId === agentId && agent.role === 'in')) this.deps.hub.setRole(callId, agentId, 'in', 'gate', 'the voice handed work to it');
    await this.deliver(entry, mode, { agentId, text, mode });
    return true;
  }

  /** The Gate's name rule (P3): the person addressed these agents – woken when idle, relayed when running. */
  async addressed(callId: string, agentIds: string[]): Promise<void> {
    const entry = this.deps.hub.entry(callId);
    if (entry) await this.deliver(entry, 'next', undefined, new Set(agentIds));
  }

  /** The lines after the agent's cursor as a delta; `take` moves the cursor past them (the caller delivers them). */
  delta(entry: LiveEntry, agentId: string, mode: 'next' | 'now', read?: Read, take = false): CallDelta {
    const key = `${entry.state.callId} ${agentId}`;
    const from = this.cursors.get(key) ?? 0;
    const first = entry.lines[0]?.seq ?? entry.nextSeq;
    const lines = entry.lines.filter((line) => line.seq >= from);
    if (take) this.cursors.set(key, entry.nextSeq);
    return {
      callId: entry.state.callId, agentId, from: lines[0]?.at ?? this.s.clock.now(), to: lines.at(-1)?.at ?? this.s.clock.now(),
      lines, collapsed: Math.max(0, first - from), ...(read && read.agentId === agentId ? { voiceRead: { text: read.text, mode: read.mode } } : {}),
      roster: this.roster(entry, agentId), wordsSpokenTotal: entry.state.voice?.wordsSpoken ?? this.spoken(entry), mode,
    };
  }

  /**
   * The "## Live call" section of an agent's turn: '' when it is in no call here. Moves its cursor; built again for the same
   * turn (the prompt is built up to three times as a turn starts) it shows the same lines – without a running turn, within 30 s.
   */
  section(agentId: string, conversationId?: string): string {
    const entry = this.deps.hub.callsOf(agentId).find((item) => !stayIn(this.s.db, agentId, item.state.conversationId) && this.heardFrom(item.state.conversationId, conversationId));
    if (!entry) return '';
    const key = `${entry.state.callId} ${agentId}`;
    const now = this.s.clock.now();
    const runId = quiet(() => this.s.dispatcher.activity(), []).find((run) => run.agentId === agentId && !run.split)?.runId;
    const earlier = this.sections.get(key);
    const same = earlier && (runId || earlier.runId ? earlier.runId === runId : now - earlier.at < SECTION_SAME_MS);
    if (earlier && same) { if (!earlier.relayed) this.rewind(key, earlier.from); }
    else {
      if (earlier?.runId && !earlier.read) this.rewind(key, earlier.from); // that turn never started: its lines again
      this.sections.set(key, { from: this.cursor(entry.state.callId, agentId), at: now, ...(runId ? { runId } : {}) });
    }
    const role = entry.state.agents.find((agent) => agent.agentId === agentId)?.role === 'in' ? 'in' : 'listening';
    const delta = this.delta(entry, agentId, 'next', undefined, true);
    const record = entry.state.people.find((person) => person.state === 'in');
    return renderSection(delta, {
      ...this.view(entry, agentId), role, chatTitle: this.title(entry), elapsed: durationClock(now - entry.state.startedAt),
      ...(entry.state.voice ? { engine: ENGINE_LABEL[entry.state.voice.engine] ?? entry.state.voice.engine } : {}), devices: record?.devices ?? [],
      shares: this.deps.shares(entry.state.callId),
    });
  }

  /** A private phone call's words reach only turns in its own meeting. */
  private heardFrom(callChat: string, turnChat: string | undefined): boolean {
    return callChat === turnChat || !isPrivatePhoneCall(this.s.chats.get(callChat)?.settings);
  }

  /** The call ended: every agent of its chat gets the lines after its cursor (the hand-over). */
  end(entry: LiveEntry, handOver: boolean): void {
    const callId = entry.state.callId;
    this.deps.timers.clear(this.quietTimers.get(callId));
    this.quietTimers.delete(callId);
    const blocks = new Map<string, string | null>();
    const notes = new Map<string, { thread: string; block: string | undefined }>();
    const given = new Map(entry.state.agents.map((agent) => [agent.agentId, this.given.get(`${callId} ${agent.agentId}`)?.requests ?? []]));
    for (const agent of entry.state.agents) {
      const lines = entry.lines.filter((line) => line.seq >= this.cursor(callId, agent.agentId));
      const block = renderEndBlock(lines, this.view(entry, agent.agentId));
      blocks.set(agent.agentId, block ?? null);
      if (block && handOver) notes.set(agent.agentId, quiet(() => this.endNote(entry, agent.agentId, lines, block), { thread: MAIN_THREAD, block }));
    }
    for (const map of [this.cursors, this.sections, this.given]) for (const key of [...map.keys()]) if (key.startsWith(`${callId} `)) map.delete(key);
    if (!handOver || isPrivatePhoneCall(this.s.chats.get(entry.state.conversationId)?.settings)) return; // no note outside its meeting
    for (const [agentId, { thread, block }] of notes) {
      if (block) { try { saveRepairNotes(this.s, agentId, thread, [block]); } catch (error) { this.s.log.warn('call block not kept', { agentId, error: String(error) }); } }
    }
    const voice = entry.state.voice;
    if (voice) void this.verdict(entry, blocks, given).catch((error: unknown) => this.s.log.warn('call end verdict failed', { callId, error: String(error) }));
  }

  /** The end block is a note for the agent's next turn; a part that stays has the chat, and is told only what stands in no line of it. */
  private endNote(entry: LiveEntry, agentId: string, lines: LoggedLine[], block: string): { thread: string; block: string | undefined } {
    const stay = stayIn(this.s.db, agentId, entry.state.conversationId);
    if (!stay) return { thread: MAIN_THREAD, block };
    const since = entry.lines.findLast((line) => line.seq < lines[0].seq)?.at; // a line of the chat from before that may have been read already
    return { thread: threadKey({ split: stay.splitId }), block: renderEndBlock(unwritten(this.s, stay, lines, { since }), this.view(entry, agentId)) };
  }

  /** A live voice has no session of ours to ask: the lines go to a small model, with who has them all already. */
  private async verdict(entry: LiveEntry, blocks: ReadonlyMap<string, string | null>, given: ReadonlyMap<string, string[]>): Promise<void> {
    const { callId, conversationId, agents } = entry.state;
    const lines = renderEndBlock(entry.lines, this.view(entry, ''));
    if (!lines || !agents.length || !entry.lines.some((line) => line.who === 'person' || line.who === 'caller' || line.who === 'app')) return;
    await liveCallEnd(this.s, this.deps.chats, {
      conversationId, callId, lines,
      agents: agents.map((agent) => ({ id: agent.agentId, name: agent.name })),
      have: agents.filter((agent) => agent.role === 'in' && !blocks.get(agent.agentId)).map((agent) => agent.name),
      fallback: agents.filter((agent) => agent.role === 'in' && blocks.get(agent.agentId)).map((agent) => agent.agentId),
      handed: [...(entry.handed ?? [])].filter((agentId) => !blocks.get(agentId)),
      given, spokeAt: entry.lines.findLast((line) => line.who === 'person')?.at,
    });
  }

  /** The call's deliveries on their way are through (a last hand-over may wait behind a relay), at the latest after SETTLE_MS. */
  async settled(callId: string): Promise<void> {
    const busy = [...this.busy].filter(([key]) => key.startsWith(`${callId} `)).map(([, run]) => run);
    if (!busy.length) return;
    let timer: unknown;
    await Promise.race([Promise.all(busy), new Promise<void>((resolve) => { timer = this.deps.timers.set(resolve, SETTLE_MS); })]);
    this.deps.timers.clear(timer);
  }

  // ------------------------------------------------------------------ delivery

  /**
   * One delivery round for the `in` agents: running turns get the delta by relay; idle ones only with a hand-over to them
   * (`read`) or when `wake` names them.
   */
  async deliver(entry: LiveEntry, mode: 'next' | 'now', read?: Read, wake?: ReadonlySet<string>): Promise<void> {
    const targets = entry.state.agents.filter((agent) => agent.role === 'in');
    await Promise.all(targets.map((agent) => this.serial(entry.state.callId, agent.agentId, () => this.deliverOne(entry, agent.agentId, read?.agentId === agent.agentId ? read.mode : mode, read, wake?.has(agent.agentId) === true))));
  }

  /** One agent's deliveries run one after the other (a relay in flight, then the next delta). */
  private serial(callId: string, agentId: string, run: () => Promise<void>): Promise<void> {
    const key = `${callId} ${agentId}`;
    const next = (this.busy.get(key) ?? Promise.resolve()).then(run, run).catch((error: unknown) => this.s.log.warn('call bridge delivery failed', { callId, error: String(error) }));
    this.busy.set(key, next);
    void next.finally(() => { if (this.busy.get(key) === next) this.busy.delete(key); });
    return next;
  }

  private async deliverOne(entry: LiveEntry, agentId: string, mode: 'next' | 'now', read: Read | undefined, wake: boolean): Promise<void> {
    if (this.deps.hub.entry(entry.state.callId) !== entry) return;
    const s = this.s;
    const handOver = read?.agentId === agentId;
    if (handOver && entry.closing && this.holds(entry, agentId, read.text)) { s.log.info('call hand-over not repeated', { callId: entry.state.callId, agentId }); return; }
    const callChat = entry.state.conversationId;
    const stay = stayIn(s.db, agentId, callChat);
    const run = quiet(() => s.dispatcher.activity(), []).find((item) => item.agentId === agentId && item.split?.id === stay?.splitId);
    if (stay && run) this.pastInput(entry, stay, run);
    const delta = this.delta(entry, agentId, mode, read);
    if (!delta.lines.length && !delta.voiceRead) return;
    const had = entry.closing && handOver ? this.given.get(`${entry.state.callId} ${agentId}`)?.requests : undefined;
    const view = { ...this.view(entry, agentId), chatTitle: this.title(entry), ...(entry.closing ? { over: true as const } : {}), ...(had ? { had } : {}) };
    const here = whileHere(s.db);
    if (run && !this.heardFrom(callChat, run.conversationId)) {
      if (!handOver && !wake) return; // a turn elsewhere hears nothing of it; its next turn in the meeting does
    } else if (run) {
      // A hand-over (or the person addressing it) makes this chat its next one; a plain delta does not.
      const relayed = await Promise.resolve(s.dispatcher.relay?.(agentId, callChat, renderSteer(delta, view), mode, { pick: handOver || wake })).catch(() => false);
      if (relayed) {
        this.take(entry, agentId, delta, handOver || wake);
        if (mode === 'now') quiet(() => s.mcp.cutWaits?.(run.runId), 0);
        return;
      }
      if (!handOver && !wake) return; // the cursor stays: the lines come with the next section or wake
    } else if (!handOver && !wake) return;
    if (here.aborted) return; // removed while the turn was asked: no agent is woken for that company here
    const back = this.take(entry, agentId, delta, true);
    // The person's words in the call answer a task of the agent that waits on them here (as a typed line would,
    // chat/delivery-route.ts): the wake carries that task, so it goes on instead of a chat turn beside it.
    // A caller's or another app's words answer nothing the agent waits for from the person.
    const waiting = outsideLast(entry) ? undefined : this.waitingTask(callChat, agentId);
    if (!outsideLast(entry)) goOn(s, [agentId]); // 3.1.65: work the person speaks, like a line they type
    try {
      s.wakes.wake({ agentId, reason: 'message', conversationId: callChat, ...(waiting ? { taskId: waiting } : {}), note: renderSteer(delta, view, true), coalesceKey: handOverKey(entry.state.callId) });
    } catch (error) { back(); throw error; } // it got nothing: the lines come with the next delivery, or at the call's end
    if (run && mode === 'now') await s.dispatcher.urgent(agentId, callChat).catch((error: unknown) => s.log.warn('call bridge: urgent failed', { error: String(error) }));
  }

  /** The agent's one task waiting on the person in the call's chat (tasks/transitions.ts waitIn), if any. */
  private waitingTask(conversationId: string, agentId: string): string | undefined {
    const s = this.s;
    return quiet(() => { const chat = s.chats.get(conversationId); return waitIn(s.tasks, conversationId, agentId, HUMAN_ID, Boolean(chat && isDirect(chat)))?.id; }, undefined);
  }

  /** The agent got exactly this request in this call already, and nobody asked for it again since. */
  private holds(entry: LiveEntry, agentId: string, request: string): boolean {
    const got = this.given.get(`${entry.state.callId} ${agentId}`);
    if (!got || !sameRequest(request, got.texts, entry.state.agents.find((agent) => agent.agentId === agentId)?.name)) return false;
    return !entry.lines.some((line) => line.seq >= got.next && asks(line) && asksAgain(line.text, request));
  }

  /** The cursor moves past the delta's lines (never back). `given`: the delta woke the agent or handed it work. Returns what undoes it. */
  private take(entry: LiveEntry, agentId: string, delta: CallDelta, given: boolean): () => void {
    const key = `${entry.state.callId} ${agentId}`;
    const before = { cursor: this.cursors.get(key) ?? 0, given: this.given.get(key), handed: entry.handed?.has(agentId) === true };
    const back = () => {
      this.rewind(key, before.cursor);
      if (before.given) this.given.set(key, before.given); else this.given.delete(key);
      if (!before.handed) entry.handed?.delete(agentId);
    };
    const last = (delta.lines.at(-1) as LoggedLine | undefined)?.seq;
    if (last !== undefined) this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, last + 1));
    const section = this.sections.get(key);
    if (section) section.relayed = true; // a prompt built again keeps what was relayed; a turn that never starts rewinds past it
    if (!given) return back;
    const said = delta.lines.filter(asks).map((line) => line.text);
    const request = delta.voiceRead?.text ?? said.join(' ');
    this.given.set(key, {
      texts: [...(before.given?.texts ?? []), ...said, ...(delta.voiceRead ? [request] : [])].slice(-GIVEN_KEPT),
      requests: [...(before.given?.requests ?? []), ...(request ? [request] : [])].slice(-GIVEN_KEPT),
      next: this.cursors.get(key) ?? 0,
    });
    if (entry.closing && delta.voiceRead) (entry.handed ??= new Set()).add(agentId);
    return back;
  }

  // ------------------------------------------------------------------ views

  view(entry: LiveEntry, agentId: string): DeltaView {
    const zone = quiet(() => profileZone(this.s), undefined);
    return {
      selfName: this.deps.hub.nameOf(entry, agentId), role: 'in', person: this.deps.hub.person(),
      time: (ms) => clockSeconds(ms, zone),
      ...(outsideLast(entry) ? { outside: true as const } : {}),
    };
  }

  private title(entry: LiveEntry): string {
    return quiet(() => this.s.chats.get(entry.state.conversationId)?.title, undefined) || 'this chat';
  }

  /** "Also in: Clara. Listening: Paula, Lukas +8. Knocking: –" as `agentId` reads it. */
  roster(entry: LiveEntry, agentId: string): string {
    const names = (role: string) => entry.state.agents.filter((agent) => agent.role === role && agent.agentId !== agentId).map((agent) => agent.name);
    const list = (items: string[]) => (items.length ? items.length > 3 ? `${items.slice(0, 3).join(', ')} +${items.length - 3}` : items.join(', ') : '–');
    return `Also in: ${list(names('in'))}. Listening: ${list(names('listening'))}. Knocking: ${list(names('knocking'))}.`;
  }

  private spoken(entry: LiveEntry): number {
    return entry.lines.reduce((sum, line) => sum + (line.who === 'voice' ? line.words ?? 0 : 0), 0);
  }
}

/** What was heard last came from outside the person: a caller, or another app's audio. */
function outsideLast(entry: LiveEntry): boolean {
  for (let i = entry.lines.length - 1; i >= 0; i--) {
    const who = entry.lines[i].who;
    if (who === 'person' || who === 'caller' || who === 'app') return who !== 'person';
  }
  return false;
}
