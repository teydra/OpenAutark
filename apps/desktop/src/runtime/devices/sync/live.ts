// Live bar snapshots ride feed.changed between the CEO's PCs. No rows, command log or peer queues:
// ChatLive already owns the state and announces a remote snapshot only when it actually changed.
// The next refresh repairs a missed change. Silence or link-down clears the bar. Stop remains a command.
// Owns: current runs and remote Stop. Never: stores or relays another PC's work.

import type { AgentActivity } from '../../../shared/model/runs.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { GAP_MS, type ChatLive } from '../../chat/live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { StopHere } from '../../rpc/handlers/org.ts';
import { isOwnPc, pcPerson } from './home.ts';
import { ceoReads, chatOfRun } from './co-ceo.ts';
import { errorText, plain, unref } from '../basics.ts';

export const CANCEL_METHOD = 'sync.live.cancel';
/** While a PC has running work it says so this often. */
export const LIVE_PULSE_MS = 5_000;
/** Another PC's runs leave this long after its last message (three pulses). */
export const LIVE_TTL_MS = 15_000;
/** The runs of one PC taken (more would be a fault there). */
const MAX_RUNS = 100;
/** How long a message or a forwarded Stop may take once it is sent. */
const CALL_MS = 15_000;

type Live = Pick<ChatLive, 'snapshot' | 'onChange' | 'setRemote' | 'all' | 'of'>;
/** The live bar's Stop: the agent of its line and the chat it shows in. */
export interface ShownStop { agentId: string; chatId: string }
type Services = Pick<RuntimeServices, 'db' | 'devices' | 'log'>;
type Timer = ReturnType<typeof setTimeout>;
type Plain = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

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
  private readonly expiry = new Map<string, Timer>();

  /** `cancelHere`: stops a run of this PC (rpc/handlers/org.ts cancelRunHere) – undefined when it has no such run. */
  constructor(s: Services, live: Live, cancelHere: (runId: string) => Promise<StopHere>, gapMs = GAP_MS, pulseMs = LIVE_PULSE_MS, ttlMs = LIVE_TTL_MS) {
    this.s = s;
    this.live = live;
    this.cancelHere = cancelHere;
    this.gapMs = gapMs;
    this.pulseMs = pulseMs;
    this.ttlMs = ttlMs;
  }

  /** Send the latest state at link-up and on changes. Gather rapid steps, never delay an end. */
  attach(send: (runs: AgentActivity[]) => boolean): () => void {
    let timer: Timer | undefined;
    let last: AgentActivity[] = [];
    let sentAt = 0;
    const flush = () => {
      timer = undefined;
      last = display(this.live.snapshot());
      sentAt = Date.now();
      if (send(last) && last.length) timer = unref(setTimeout(flush, this.pulseMs));
    };
    const off = this.live.onChange(() => {
      const now = this.live.snapshot();
      const ended = last.some((old) => !now.some((run) => old.runId === run.runId));
      clearTimeout(timer);
      timer = unref(setTimeout(flush, ended ? 0 : Math.max(0, sentAt + this.gapMs - Date.now())));
    });
    this.refresh = () => {
      if (!this.live.snapshot().length) return;
      clearTimeout(timer);
      timer = unref(setTimeout(flush, 0));
    };
    this.refresh();
    return () => {
      off();
      clearTimeout(timer);
      this.refresh = undefined;
      for (const peer of this.expiry.keys()) this.linkDown(peer);
    };
  }

  refresh?: () => void;

  receive(values: unknown[], peer: string): void {
    const runs = display(values);
    clearTimeout(this.expiry.get(peer));
    if (runs.length) this.expiry.set(peer, unref(setTimeout(() => this.linkDown(peer), this.ttlMs)));
    else this.expiry.delete(peer);
    this.live.setRemote(peer, runs);
  }

  linkDown(peer: string): void {
    clearTimeout(this.expiry.get(peer));
    if (this.expiry.delete(peer)) this.live.setRemote(peer, undefined);
  }

  /**
   * 'sync.live.cancel' from a PC of a CEO: the Stop of one of this PC's runs – that run, else (it is over here, the asking
   * PC's bar a moment behind) the run of the bar's agent that its chat shows here now. ok: something stopped, or the run
   * is over here and nothing of that agent runs for that chat. Another CEO's PC stops only what belongs to a chat its person reads.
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
    const now = agentId && chatId ? this.live.of(chatId).filter((run) => !run.deviceId && run.agentId === agentId && !run.split && run.runId !== runId && may(run.runId)) : [];
    for (const run of now) if (await this.cancelHere(run.runId) === 'stopped') return { ok: true };
    return { ok: here === 'ended' && !now.length };
  }

  /** Whether the CEO whose PC `peer` is reads the chat this PC's run belongs to; false for work outside a chat. */
  shows(runId: string, peer: string): boolean {
    const person = pcPerson(this.s.db, peer);
    if (!person) return false;
    const chat = chatOfRun(this.s.db, runId) ?? this.live.all().find((run) => run.runId === runId && !run.deviceId)?.conversationId;
    return ceoReads(this.s.db, person, chat);
  }

  /** `runs` as the CEO whose PC `peer` is hears of them: the work of the chats they read, naming no other chat it works for. */
  shown(runs: readonly AgentActivity[], peer: string): AgentActivity[] {
    const person = pcPerson(this.s.db, peer);
    return person ? runs.filter((run) => this.shows(run.runId, peer)).map((run) => ({ ...run, chats: run.chats?.filter((chat) => ceoReads(this.s.db, person, chat)) })) : [];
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
