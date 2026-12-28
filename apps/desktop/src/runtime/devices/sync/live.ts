// The live work between the PCs of the company's CEOs. Each PC asks the others for their running runs and says whether
// somebody looks at it (chat/looking.ts); they answer with the whole list, then tell what changed on feed.changed – the
// steps only while somebody looks (live-wire.ts). No rows, no command log, no queues: ChatLive owns the state. A number
// that does not fit, or a PC that takes this one for something else, makes this one ask again; silence or link-down
// clears the bar. Stop remains a command.
// Owns: current runs, when each PC hears of them, and remote Stop. Never: stores or relays another PC's work.

import type { AgentActivity } from '../../../shared/model/runs.ts';
import { withRunChanges } from '../../../shared/model/run-changes.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { GAP_MS, type ChatLive } from '../../chat/live.ts';
import { anybodyLooks, onLook } from '../../chat/looking.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { StopHere } from '../../rpc/handlers/org.ts';
import { withoutCallWords } from '../../rpc/own-events.ts';
import { isOwnPc, pcPerson } from './home.ts';
import { ceoReads, chatOfRun, taskOfRun } from './co-ceo.ts';
import { FOLLOW_METHOD, LiveOut, type LiveAnswer, type LiveNotice } from './live-wire.ts';
import { errorText, plain, unref } from '../basics.ts';

export const CANCEL_METHOD = 'sync.live.cancel';
/** While a PC has running work it says so this often. */
export const LIVE_PULSE_MS = 5_000;
/** Another PC's runs leave this long after its last message (three pulses). */
export const LIVE_TTL_MS = 15_000;
/** This PC counts as looked at this long after the last look: who changes between two windows starts nothing anew. */
export const LOOK_KEEP_MS = 10_000;
/** The runs of one PC taken (more would be a fault there). */
const MAX_RUNS = 100;
/** How long a message or a forwarded Stop may take once it is sent. */
const CALL_MS = 15_000;

type Live = Pick<ChatLive, 'snapshot' | 'onChange' | 'setRemote' | 'all' | 'of'>;
/** The work view's Stop: the agent of its line and the chat it shows in. */
export interface ShownStop { agentId: string; chatId: string }
/** The linked PCs of the company's CEOs, and the way to one (notices.ts). */
export interface LiveWay { peers(): string[]; send(peer: string, notice: LiveNotice): void }
/** What this PC holds of another one's running work. `n`: the number of `runs`, undefined while the whole list has to be
 *  asked for; `look`: what that PC takes this one for; `older`: it cannot be asked; `missed`: a number that did not fit
 *  while this PC was asking. */
interface Held { runs: AgentActivity[]; n?: number; look?: boolean; older?: boolean; asking?: boolean; missed: number; expiry?: Timer }
type Services = Pick<RuntimeServices, 'db' | 'bus' | 'devices' | 'log'>;
type Timer = ReturnType<typeof setTimeout>;
type Plain = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const ids = (value: unknown): string[] | undefined => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : undefined);

// Only display fields. In particular no device attribution, tool calls or unrecognized payloads.
function display(values: unknown[]): AgentActivity[] {
  const runs: AgentActivity[] = [];
  for (const value of values.slice(0, MAX_RUNS)) {
    if (!plain(value) || typeof value.agentId !== 'string' || typeof value.runId !== 'string' || value.runId.length > 200 || typeof value.startedAt !== 'number') continue;
    const run: AgentActivity = {
      agentId: value.agentId, runId: value.runId, startedAt: value.startedAt, note: str(value.note).slice(0, 300),
      chats: Array.isArray(value.chats) ? value.chats.filter((chat): chat is string => typeof chat === 'string').slice(0, 20) : [],
    };
    if (str(value.step)) run.step = str(value.step).slice(0, 300);
    if (run.step && str(value.plain)) run.plain = str(value.plain).slice(0, 300);
    for (const key of ['conversationId', 'taskId', 'model', 'modelName', 'effort', 'engine', 'queued']) {
      if (typeof value[key] === 'string') Object.assign(run, { [key]: value[key] });
    }
    if (run.step && typeof value.stepSince === 'number') run.stepSince = value.stepSince;
    for (const key of ['fold', 'local', 'thinking', 'waiting'] as const) if (value[key] === true) run[key] = true;
    if (typeof value.temperature === 'number') run.temperature = value.temperature;
    if (typeof value.temperatureSent === 'boolean') run.temperatureSent = value.temperatureSent;
    if (plain(value.origin)) run.origin = { source: str(value.origin.source), label: str(value.origin.label) };
    if (plain(value.split)) {
      const { id, groupId, idx, of, parentRunId, title } = value.split;
      if (typeof idx === 'number' && typeof of === 'number') run.split = { id: str(id), groupId: str(groupId), idx, of, parentRunId: str(parentRunId), title: str(title) };
    }
    if (JSON.stringify(run).length <= 4_000) runs.push(run);
  }
  return runs;
}

export class LiveSync {
  private readonly s: Services;
  private readonly live: Live;
  private readonly cancelHere: (runId: string) => Promise<StopHere>;
  private readonly gapMs: number;
  private readonly pulseMs: number;
  private readonly ttlMs: number;
  private readonly keepMs: number;
  private way?: LiveWay;
  private timer?: Timer;
  /** This PC's runs as they went out last, and when they were looked at. */
  private last: AgentActivity[] = [];
  private flushedAt = 0;
  private lookedAt?: number;
  private readonly outs = new Map<string, LiveOut>();
  private readonly held = new Map<string, Held>();

  /** `cancelHere`: stops a run of this PC (rpc/handlers/org.ts cancelRunHere) – undefined when it has no such run. */
  constructor(s: Services, live: Live, cancelHere: (runId: string) => Promise<StopHere>, gapMs = GAP_MS, pulseMs = LIVE_PULSE_MS, ttlMs = LIVE_TTL_MS, keepMs = LOOK_KEEP_MS) {
    this.s = s;
    this.live = live;
    this.cancelHere = cancelHere;
    this.gapMs = gapMs;
    this.pulseMs = pulseMs;
    this.ttlMs = ttlMs;
    this.keepMs = keepMs;
  }

  /** From now on the PCs of `way` hear what runs here, and are asked for theirs. */
  attach(way: LiveWay): () => void {
    this.way = way;
    const offs = [
      this.live.onChange(() => { // rapid steps are gathered, an end never waits
        const now = new Set(this.live.snapshot().map((run) => run.runId));
        this.flushIn(this.last.some((run) => !now.has(run.runId)) ? 0 : this.flushedAt + this.gapMs - Date.now());
      }),
      onLook(this.s.bus, () => {
        if (this.looks()) for (const [peer, held] of this.held) if (!held.older && !held.look) void this.ask(peer, held);
      }),
    ];
    for (const peer of way.peers()) this.linkUp(peer);
    return () => {
      for (const off of offs) off();
      clearTimeout(this.timer);
      this.way = undefined;
      for (const peer of [...this.outs.keys(), ...this.held.keys()]) this.linkDown(peer);
    };
  }

  /** `peer` is linked from now on, and both agree whose they are – also over a link that took over from one that died without a
   *  word: what was under way there is lost, a question of this PC too. So it asks for the whole list; the bar stays until that is here. */
  linkUp(peer: string): void {
    this.flushIn(0);
    const before = this.held.get(peer);
    clearTimeout(before?.expiry);
    const held: Held = { runs: [], missed: 0 }; // an answer to the old question no longer counts
    this.held.set(peer, held);
    if (before?.runs.length) this.hold(peer, held, before.runs);
    void this.ask(peer, held);
  }

  linkDown(peer: string): void {
    this.outs.delete(peer);
    const held = this.held.get(peer);
    if (!held) return;
    this.hold(peer, held, []);
    this.held.delete(peer);
  }

  // ---------------------------------------------------------------- this PC's runs, to the others

  /** 'sync.live.follow' from a PC of a CEO: whether somebody looks at it. It gets every run it may hear of, and from now on what changes. */
  follow(params: unknown, peer: string): LiveAnswer {
    const runs = this.view(display(this.live.snapshot()), peer);
    this.flushIn(0); // from here on it is owed a sign of life
    return this.outOf(peer).follow(plain(params) && params.look === true, runs, Date.now());
  }

  private flushIn(ms: number): void {
    clearTimeout(this.timer);
    this.timer = unref(setTimeout(() => this.flush(), Math.max(0, ms)));
  }

  /** Each PC hears what changed for it, or its sign of life; then this waits for the next round. */
  private flush(): void {
    if (!this.way) return;
    const runs = this.last = display(this.live.snapshot());
    const now = this.flushedAt = Date.now();
    let due = Infinity;
    for (const peer of this.way.peers()) {
      const out = this.outOf(peer);
      const notice = out.next(this.view(runs, peer), now, this.pulseMs);
      if (notice) this.way.send(peer, notice);
      due = Math.min(due, out.due(this.pulseMs) ?? Infinity);
    }
    if (due < Infinity) this.flushIn(due - now);
  }

  /** What `peer` may hear of: another CEO's PC only the work of the chats its person reads – all it is ever told comes from here. */
  private view(runs: AgentActivity[], peer: string): AgentActivity[] {
    const calm = withoutCallWords(this.s.db, '', runs); // before it leaves this PC: the other one may not know of the call yet
    return isOwnPc(this.s.db, peer) ? calm : this.shown(calm, peer);
  }

  private outOf(peer: string): LiveOut {
    let out = this.outs.get(peer);
    if (!out) this.outs.set(peer, out = new LiveOut());
    return out;
  }

  // ---------------------------------------------------------------- the other PCs' runs, here

  /** The whole list, from a PC this one has not asked yet, or from an older one. */
  receive(values: unknown[], peer: string): void {
    const held = this.heldOf(peer);
    held.n = undefined;
    this.hold(peer, held, display(values));
    if (!held.older) void this.ask(peer, held);
  }

  /** What changed there since the last number, or its sign of life. */
  changed(news: unknown, peer: string): void {
    if (!plain(news) || typeof news.n !== 'number') return;
    const held = this.heldOf(peer);
    const { n } = news;
    held.older = false;
    held.look = news.look === true;
    const changes = { runs: Array.isArray(news.runs) ? display(news.runs) : undefined, ended: ids(news.ended), order: ids(news.order) };
    const moved = Boolean(changes.runs ?? changes.ended ?? changes.order);
    if (held.n === undefined || n !== held.n + (moved ? 1 : 0)) { // what came before it is missing here: its runs no longer count as heard of
      held.missed = n;
      void this.ask(peer, held);
      return;
    }
    held.n = n;
    this.hold(peer, held, moved ? withRunChanges(held.runs, changes).slice(0, MAX_RUNS) : held.runs);
    if (held.look !== this.looks()) void this.ask(peer, held);
  }

  /** Asks `peer` for its runs, one question at a time; one that fails is asked again with that PC's next message. The question
   *  says whether somebody looks here, so a PC whose person is not known (home.ts) is not asked: it sends as to an older one. */
  private async ask(peer: string, held: Held): Promise<void> {
    if (held.asking || !(isOwnPc(this.s.db, peer) || pcPerson(this.s.db, peer))) return;
    held.asking = true;
    held.missed = 0;
    const look = this.looks();
    try {
      const answer = await this.s.devices.call(peer, FOLLOW_METHOD, { look }, undefined, CALL_MS);
      if (this.held.get(peer) !== held) return; // that link went, or another took over
      if (!plain(answer) || typeof answer.n !== 'number' || !Array.isArray(answer.runs)) throw new WorkforceError('internal', 'No list of running work.');
      held.n = answer.n;
      held.look = look;
      this.hold(peer, held, display(answer.runs));
    } catch (error) {
      held.n = undefined;
      held.older = (error as { code?: unknown }).code === 'not_found'; // it does not know the question; one out of reach is 'unavailable' (mesh.ts)
      return;
    } finally { held.asking = false; }
    if (held.missed > held.n || look !== this.looks()) void this.ask(peer, held);
  }

  private hold(peer: string, held: Held, runs: AgentActivity[]): void {
    held.runs = runs;
    clearTimeout(held.expiry);
    held.expiry = runs.length ? unref(setTimeout(() => { held.n = undefined; this.hold(peer, held, []); }, this.ttlMs)) : undefined;
    this.live.setRemote(peer, runs);
  }

  private heldOf(peer: string): Held {
    let held = this.held.get(peer);
    if (!held) this.held.set(peer, held = { runs: [], missed: 0 });
    return held;
  }

  /** Whether somebody looks at this PC, or did a moment ago. */
  private looks(): boolean {
    if (!anybodyLooks(this.s.bus)) return this.lookedAt !== undefined && Date.now() - this.lookedAt < this.keepMs;
    this.lookedAt = Date.now();
    return true;
  }

  /**
   * 'sync.live.cancel' from a PC of a CEO: the Stop of one of this PC's runs – that run, else (it is over here, the asking
   * PC's bar a moment behind) the run that goes on with the same job for the bar's agent in its chat now – the same task,
   * or the only one there is when this PC does not know the run – never another job of that agent (org.ts stopShown).
   * ok: something stopped, or the run is over here and nothing of that job runs for that chat. Another CEO's PC stops only what belongs to a chat its person reads.
   */
  async cancel(params: unknown, from: string): Promise<{ ok: boolean }> {
    const mine = isOwnPc(this.s.db, from);
    if (!mine && !pcPerson(this.s.db, from)) throw new WorkforceError('forbidden', 'A Stop comes only from the PCs of the company\'s CEOs.');
    const may = (id: string) => mine || this.shows(id, from);
    const body = plain(params) ? params : {};
    const runId = str(body.runId);
    if (!runId) throw new WorkforceError('bad_request', 'runId names the run to stop.');
    if (!may(runId)) throw new WorkforceError('forbidden', 'This work is not in a chat you read. Only the person whose PC it runs on can stop it.');
    const here = await this.cancelHere(runId);
    if (here === 'stopped') return { ok: true };
    const agentId = str(body.agentId);
    const chatId = str(body.chatId);
    const others = agentId && chatId ? this.live.of(chatId).filter((run) => !run.deviceId && run.agentId === agentId && !run.split && run.runId !== runId && may(run.runId)) : [];
    const job = taskOfRun(this.s.db, runId);
    const now = job === undefined ? (others.length === 1 && !others[0]?.taskId ? others : []) : others.filter((run) => (run.taskId ?? null) === job);
    for (const run of now) if (await this.cancelHere(run.runId) === 'stopped') return { ok: true };
    return { ok: here === 'ended' && !now.length && (job !== undefined || !others.length) };
  }

  /** Whether the CEO whose PC `peer` is reads the chat this PC's run belongs to; false for work outside a chat. */
  shows(runId: string, peer: string): boolean {
    const person = pcPerson(this.s.db, peer);
    if (!person) return false;
    const chat = chatOfRun(this.s.db, runId) ?? this.live.all().find((run) => run.runId === runId && !run.deviceId)?.conversationId;
    return ceoReads(this.s, person, chat);
  }

  /** `runs` as the CEO whose PC `peer` is hears of them: the work of the chats they read, naming no other chat it works for. */
  shown(runs: readonly AgentActivity[], peer: string): AgentActivity[] {
    const person = pcPerson(this.s.db, peer);
    return person ? runs.filter((run) => this.shows(run.runId, peer)).map((run) => ({ ...run, chats: run.chats?.filter((chat) => ceoReads(this.s, person, chat)) })) : [];
  }

  /** F21: the PC whose live state names this run (never this PC's own). */
  deviceOf(runId: string): string | undefined {
    return this.live.all().find((entry) => entry.runId === runId)?.deviceId;
  }

  /** F21: the Stop of a run `peer` runs – true when that PC stopped it or had it over; false when it did not answer or did not know it. */
  async cancelOn(peer: string, runId: string, shown?: ShownStop): Promise<boolean> {
    try {
      const answer = await this.s.devices.call(peer, CANCEL_METHOD, { runId, ...(shown ?? {}) }, undefined, CALL_MS) as { ok?: unknown } | undefined;
      return answer?.ok === true;
    } catch (error) {
      this.s.log.info('stop not forwarded', { peer, runId, error: errorText(error).slice(0, 200) });
      return false;
    }
  }
}

const bound = new WeakMap<object, LiveSync>();

/** Binds this runtime's live sync (sync/service.ts), keyed by its RuntimeServices. */
export function bindLiveSync(services: object, live: LiveSync | undefined): void {
  if (live) bound.set(services, live);
  else bound.delete(services);
}

/** This runtime's live sync, while it has one (runs.cancel reaches it through ctx.services). */
export function liveSyncOf(services: object): LiveSync | undefined {
  return bound.get(services);
}
