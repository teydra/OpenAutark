// The Bridge (DESIGN calls §5.3): what of a call reaches the big agents, code only. One cursor per (call, agent) into the
// hub's line log; each delivery renders the lines after it (delta-render.ts) and moves it, so an agent never reads a
// line twice or misses one. Per `in` agent: its turn runs → dispatcher.relay at the end of each person utterance
// (final + 700 ms quiet, coalesced) and of each voice answer (false: the cursor stays, the lines come with the next
// section or wake); it is idle → woken only on a hand-over (pass_on, a delegation, the talker's <main>), when the Gate
// says the person addressed it, or on a resume – never per utterance. Listening agents: nothing live; their section at
// the next turn, the lines after their cursor at the end. "Now" = relay 'now' + cutting a tool that only waits. A turn
// that ends before it reported a step never read its section: its cursor goes back. Only a hand-over makes the call's chat
// the agent's next one; a plain delta stays a note in the turn it runs. At the end of a live voice's call it asks the
// verdict the talker asks for its own calls (call-end.ts).
// Owns: the cursors, when a delta goes, the section's and the end block's lines. Never: the text (delta-render.ts),
// stops and holds (stop.ts), roles (hub.ts).

import { HUMAN_ID } from '../../../shared/ids.ts';
import type { CallDelta } from '../../../shared/model/call-live.ts';
import type { CallShare } from '../../../shared/model/call-share.ts';
import { VOICE_NAME } from '../../../shared/model/voice-line.ts';
import { MAIN_THREAD } from '../../../shared/model/origin.ts';
import type { Run, RunItem } from '../../../shared/model/runs.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { saveRepairNotes } from '../../agents/turn-finish.ts';
import { linePrincipal } from '../../scope.ts';
import { isDirect } from '../../chat/direct.ts';
import { waitIn } from '../../tasks/transitions.ts';
import { clockSeconds, profileZone } from '../../context/time.ts';
import { quiet } from '../call-row.ts';
import { liveCallEnd } from '../call-end.ts';
import type { ChatOpener } from '../../decision/engine-runner.ts';
import { renderEndBlock, renderSection, renderSteer, type DeltaView } from './delta-render.ts';
import type { CallLive, LiveEntry, LoggedLine } from './hub.ts';

/** Quiet after a final person line before it goes to the running turns (coalesced). */
export const UTTERANCE_QUIET_MS = 700;
/** A section rendered again within this (the prompt is built more than once per turn start) shows the same lines. */
const SECTION_SAME_MS = 30_000;
/** How long an ended call's end blocks wait for the talker's hand-over. */
const END_KEPT_MS = 120_000;
/** The coalesce key of a call's hand-over wake. */
export const handOverKey = (callId: string): string => `call:${callId}`;
/** What shows that a turn's model has read its prompt (not the runtime's own notes before it). */
const STEPS: ReadonlySet<string> = new Set(['tool_call', 'tool_result', 'reasoning', 'plan']);

/** A section a turn got: the cursor before it, and whether that turn has since shown that it read it. */
interface Section { from: number; at: number; runId?: string; read?: true; relayed?: true }

const ENGINE_LABEL: Record<string, string> = {
  'codex-live': `${VOICE_NAME['codex-live']} on the plan, unofficial`, 'gpt-live': `${VOICE_NAME['gpt-live']} · API key`, 'gpt-realtime': `${VOICE_NAME['gpt-realtime']} · API key`,
  'gemini-live': `${VOICE_NAME['gemini-live']} · API key`, talker: VOICE_NAME.talker,
};

export interface BridgeDeps {
  services: () => RuntimeServices;
  hub: CallLive;
  timers: Timers;
  /** Who shows a screen or camera in the call now (call-log.ts shares) – the section says so. */
  shares(callId: string): CallShare[];
  /** Whether the talker writes the call's end blocks (calls/voice/wiring.ts voiceUsesTalker). */
  talkerEnds(callId: string): boolean;
  /** The small model that gives a live voice's closing verdict. */
  chats: ChatOpener;
}

type Read = { agentId: string; text: string; mode: 'next' | 'now' };

export class Bridge {
  private readonly deps: BridgeDeps;
  /** `${callId} ${agentId}` → the seq of the first line it has not read. */
  private readonly cursors = new Map<string, number>();
  private readonly sections = new Map<string, Section>();
  private readonly offs: Array<() => void> = [];
  private readonly quietTimers = new Map<string, unknown>();
  private readonly busy = new Map<string, Promise<void>>();
  private readonly ended = new Map<string, { at: number; blocks: Map<string, string | null>; decided: ReadonlySet<string> }>();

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
    if (item.data.subconscious || !(STEPS.has(item.kind) || (item.kind === 'note' && item.name === 'Update'))) return;
    for (const section of this.sections.values()) if (section.runId === item.runId) section.read = true;
  }

  private over(run: Run): void {
    if (run.status === 'running' || run.status === 'queued') return;
    for (const [key, section] of this.sections) {
      if (section.runId !== run.id) continue;
      if (!section.read && run.status !== 'done') this.rewind(key, section.from);
      this.sections.delete(key);
    }
  }

  private rewind(key: string, from: number): void {
    this.cursors.set(key, Math.min(this.cursors.get(key) ?? 0, from));
  }

  cursor(callId: string, agentId: string): number { return this.cursors.get(`${callId} ${agentId}`) ?? 0; }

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
   * The voice hands work over (talker <main>, GPT-Live delegation, pass_on): the agent is in, and it gets the delta with the
   * voice's read – relayed into its running turn, else woken. False when there is no such live call.
   */
  async voiceRead(callId: string, agentId: string, text: string, mode: 'next' | 'now'): Promise<boolean> {
    const entry = this.deps.hub.entry(callId);
    if (!entry) return false;
    if (entry.state.stop) {
      // While stopped nothing passes on; a hand-over after the person explained is the resume (§5.5).
      if (entry.afterStop > 0 && !outsideLast(entry)) this.deps.hub.parts?.resume(entry, 'voice', text);
      return true;
    }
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
      roster: this.roster(entry, agentId), wordsSpokenTotal: entry.state.voice?.wordsSpoken ?? this.spoken(entry), ...(entry.state.stop ? { stop: entry.state.stop } : {}), mode,
    };
  }

  /**
   * The "## Live call" section of an agent's turn: '' when it is in no call here. Moves its cursor; built again for the same
   * turn (the prompt is built up to three times as a turn starts) it shows the same lines – without a running turn, within 30 s.
   */
  section(agentId: string): string {
    const entry = this.deps.hub.callsOf(agentId)[0];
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
      ...this.view(entry, agentId), role, chatTitle: this.title(entry), elapsed: elapsed(now - entry.state.startedAt),
      ...(entry.state.voice ? { engine: ENGINE_LABEL[entry.state.voice.engine] ?? entry.state.voice.engine } : {}), devices: record?.devices ?? [],
      shares: this.deps.shares(entry.state.callId),
    });
  }

  /** The end block of an ended call for one agent: its lines after its cursor; null: nothing new for it; undefined: unknown call. */
  endBlock(callId: string, agentId: string): string | null | undefined {
    const ended = this.ended.get(callId);
    if (!ended) return undefined;
    return ended.blocks.get(agentId) ?? null;
  }

  /** Whether the call's end already decided what this agent does (its stop, stop.ts): no verdict wakes it. */
  decided(callId: string, agentId: string): boolean {
    return this.ended.get(callId)?.decided.has(agentId) === true;
  }

  /** The call ended: every agent of its chat gets the lines after its cursor (the talker's hand-over, else here). */
  end(entry: LiveEntry, handOver: boolean, decided: readonly string[] = []): void {
    const callId = entry.state.callId;
    this.deps.timers.clear(this.quietTimers.get(callId));
    this.quietTimers.delete(callId);
    const blocks = new Map<string, string | null>();
    for (const agent of entry.state.agents) {
      const lines = entry.lines.filter((line) => line.seq >= this.cursor(callId, agent.agentId));
      blocks.set(agent.agentId, renderEndBlock(lines, this.view(entry, agent.agentId)) ?? null);
    }
    for (const key of [...this.cursors.keys()]) if (key.startsWith(`${callId} `)) { this.cursors.delete(key); this.sections.delete(key); }
    const now = this.s.clock.now();
    for (const [id, item] of this.ended) if (now - item.at > END_KEPT_MS) this.ended.delete(id);
    this.ended.set(callId, { at: now, blocks, decided: new Set(decided) });
    if (!handOver || this.deps.talkerEnds(callId)) return;
    for (const [agentId, block] of blocks) {
      if (block) { try { saveRepairNotes(this.s, agentId, MAIN_THREAD, [block]); } catch (error) { this.s.log.warn('call block not kept', { agentId, error: String(error) }); } }
    }
    const voice = entry.state.voice;
    if (voice && voice.engine !== 'talker') void this.verdict(entry, blocks).catch((error: unknown) => this.s.log.warn('call end verdict failed', { callId, error: String(error) }));
  }

  /** A live voice has no session of ours to ask: the lines go to a small model, with who has them all already. */
  private async verdict(entry: LiveEntry, blocks: ReadonlyMap<string, string | null>): Promise<void> {
    const { callId, conversationId, agents } = entry.state;
    const lines = renderEndBlock(entry.lines, this.view(entry, ''));
    if (!lines || !agents.length || !entry.lines.some((line) => line.who === 'person' || line.who === 'caller' || line.who === 'app')) return;
    await liveCallEnd(this.s, this.deps.chats, {
      conversationId, callId, lines,
      agents: agents.map((agent) => ({ id: agent.agentId, name: agent.name })),
      have: agents.filter((agent) => agent.role === 'in' && !blocks.get(agent.agentId)).map((agent) => agent.name),
      fallback: agents.filter((agent) => agent.role === 'in' && blocks.get(agent.agentId)).map((agent) => agent.agentId),
      skip: (agentId) => this.decided(callId, agentId),
    });
  }

  // ------------------------------------------------------------------ delivery

  /**
   * One delivery round for the `in` agents: running turns get the delta by relay; idle ones only with a hand-over to them
   * (`read`) or when `wake` names them. Agents on hold after a stop get nothing (their resume carries it, stop.ts).
   */
  async deliver(entry: LiveEntry, mode: 'next' | 'now', read?: Read, wake?: ReadonlySet<string>): Promise<void> {
    const targets = entry.state.agents.filter((agent) => agent.role === 'in' && !agent.held && !entry.state.stop?.agents.includes(agent.agentId));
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
    const delta = this.delta(entry, agentId, mode, read);
    if (!delta.lines.length && !delta.voiceRead) return;
    const view = { ...this.view(entry, agentId), chatTitle: this.title(entry) };
    const callChat = entry.state.conversationId;
    const run = quiet(() => s.dispatcher.activity(), []).find((item) => item.agentId === agentId && !item.split);
    if (run) {
      // A hand-over (or the person addressing it) makes this chat its next one; a plain delta does not.
      const relayed = await Promise.resolve(s.dispatcher.relay?.(agentId, callChat, renderSteer(delta, view), mode, { pick: handOver || wake })).catch(() => false);
      if (relayed) {
        this.take(entry, agentId, delta);
        if (mode === 'now') quiet(() => s.mcp.cutWaits?.(run.runId), 0);
        return;
      }
      if (!handOver && !wake) return; // the cursor stays: the lines come with the next section or wake
    } else if (!handOver && !wake) return;
    this.take(entry, agentId, delta);
    // The person's words in the call answer a task of the agent that waits on them here (as a typed line would,
    // chat/delivery-route.ts): the wake carries that task, so it goes on instead of a chat turn beside it.
    // A caller's or another app's words answer nothing the agent waits for from the person (review 07.12.2026 P4-1).
    const waiting = outsideLast(entry) ? undefined : this.waitingTask(callChat, agentId);
    // Rebuild A step 0: what the person said in the call makes them the principal; a caller or another app does not.
    const principal = outsideLast(entry) ? undefined : linePrincipal(s.db, { authorKind: 'human', authorId: HUMAN_ID });
    s.wakes.wake({ agentId, reason: 'message', conversationId: callChat, ...(waiting ? { taskId: waiting } : {}), note: renderSteer(delta, view, true), coalesceKey: handOverKey(entry.state.callId), principal });
    if (run && mode === 'now') await s.dispatcher.urgent(agentId, callChat).catch((error: unknown) => s.log.warn('call bridge: urgent failed', { error: String(error) }));
  }

  /** The agent's one task waiting on the person in the call's chat (tasks/transitions.ts waitIn), if any. */
  private waitingTask(conversationId: string, agentId: string): string | undefined {
    const s = this.s;
    return quiet(() => { const chat = s.chats.get(conversationId); return waitIn(s.tasks, conversationId, agentId, HUMAN_ID, Boolean(chat && isDirect(chat)))?.id; }, undefined);
  }

  /** The cursor moves past the delta's lines (never back). */
  private take(entry: LiveEntry, agentId: string, delta: CallDelta): void {
    const key = `${entry.state.callId} ${agentId}`;
    const last = (delta.lines.at(-1) as LoggedLine | undefined)?.seq;
    if (last !== undefined) this.cursors.set(key, Math.max(this.cursors.get(key) ?? 0, last + 1));
    const section = this.sections.get(key);
    if (section) section.relayed = true; // a prompt built again keeps what was relayed; a turn that never starts rewinds past it
  }

  // ------------------------------------------------------------------ views

  view(entry: LiveEntry, agentId: string): DeltaView {
    const zone = quiet(() => profileZone(this.s), undefined);
    return {
      selfName: this.deps.hub.nameOf(entry, agentId), role: 'in', person: this.deps.hub.person(),
      time: (ms) => clockSeconds(ms, zone),
      nameOf: (id) => this.deps.hub.nameOf(entry, id), ...(outsideLast(entry) ? { outside: true as const } : {}),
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

  /** The agent's delta as a wake's note (stop.ts: the resume) – its lines leave the cursor behind; '' without lines. */
  wakeText(entry: LiveEntry, agentId: string): string {
    const delta = this.delta(entry, agentId, 'next', undefined, true);
    return delta.lines.length ? renderSteer(delta, { ...this.view(entry, agentId), chatTitle: this.title(entry) }, true) : '';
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

function elapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
