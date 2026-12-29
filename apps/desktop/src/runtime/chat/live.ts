// Who is working, and where: the running runs, each with its current step and the chats it works for – the one source
// of every "working" the person sees (chat header, chat list, work view, Team, Work page; every window, linked PC, phone).
// An agent works exactly while it has a running run: this PC's come from the dispatcher (agent.activity, memory only, so
// a restart starts with none); other PCs' from their live state (devices/sync/live.ts → setRemote, gone after LIVE_TTL_MS
// or when the link goes). Nothing about running work is stored, so no lost write leaves an agent "working".
// - `step`: the run journal's current step (itemStep, thoughtStep; a thought headline also sets `thinking`), or the
//   agent's own first sentence of its newest working note, held against tool steps for SAID_HOLD_MS. A step that waits
//   (kind 'wait', 2.1.189) shows at once, also under such a sentence, with `waiting` until its call's result is there; the
//   same wait taken up again keeps its time. `plain` says the same step in the person's words, for the work view.
// - `chats`: its own chat (a split part's: its group's), a chat whose person's line was steered into it, the chat its
//   task was started from (handedChat), and for a run without a chat the chat it posted into last. Nothing else.
// Announced as agent.activity (rpc/server.ts allActivity) – a change at once, further ones together after GAP_MS;
// `onChange` tells the sync. One ChatLive per runtime (chatLiveOf).
// Owns: that rule, each running run's step and chats, the other PCs' running runs.
// Never: writes a message or a run, keeps anything after its run ended, or copies a tool's input or output.

import type { Bus } from '../bus.ts';
import type { Db } from '../db/database.ts';
import { SplitRepo } from '../store/splits.ts';
import { TaskRepo } from '../tasks/repo.ts';
import type { LiveStep, Message } from '../../shared/model/chat.ts';
import { originChat } from '../../shared/model/origin.ts';
import { runsFor, type AgentActivity, type RunGlance, type RunItem } from '../../shared/model/runs.ts';
import { chatBlocks } from '../agents/chat-out.ts';
import { firstSentence, oneLine, parsedArgs, reasoningHeadline, stepLabel, stepText, type StepKind } from '../../shared/text/step-label.ts';
import { PLAIN_THINKING, plainSentence, plainStep } from '../../shared/text/plain-step.ts';

/** At most one announcement of a change the dispatcher did not announce itself per this many ms. */
export const GAP_MS = 500;
/** The agent's own sentence stays the step this long against its tool steps (its next sentence replaces it at once). */
export const SAID_HOLD_MS = 60_000;

/** A step's target (the journal keeps the longer one). */
const TARGET_MAX = 100;
/** The agent's own sentence as a step. */
const SENTENCE_MAX = 120;
const KINDS: ReadonlySet<string> = new Set<StepKind>([
  'command', 'read', 'edit', 'search', 'list', 'web', 'browser', 'computer', 'chat', 'task', 'agent', 'memory', 'image', 'mcp', 'plan', 'tool', 'wait',
]);

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A tool call's step: the step the runtime journaled (engine-native calls), else its label from name, arguments and summary. */
export function itemStep(call: Pick<RunItem, 'name' | 'data'>): LiveStep {
  const journaled = call.data.step as Partial<LiveStep> | undefined;
  const step = journaled && typeof journaled === 'object' && KINDS.has(str(journaled.kind)) && typeof journaled.target === 'string'
    ? { kind: journaled.kind as StepKind, verb: str(journaled.verb), active: str(journaled.active), target: journaled.target }
    : stepLabel(call.name, parsedArgs(call.data.args), { own: call.data.own === true, summary: str(call.data.summary) || undefined, title: str(call.data.title) || undefined });
  return { kind: step.kind, verb: step.verb, active: step.active, target: oneLine(step.target, TARGET_MAX) };
}

/** A reasoning summary's step ("Thought · <headline>"); undefined while it has no words. */
export function thoughtStep(item: Pick<RunItem, 'data'>): LiveStep | undefined {
  const headline = reasoningHeadline(str(item.data.summary));
  if (!headline) return undefined;
  return { kind: 'plan', verb: 'Thought', active: 'Thinking', target: headline, thought: true, ...(item.data.live === true ? { running: true as const } : {}) };
}

/** True for the agent's own working note between its steps (turn-attempt.ts journals it as note 'Update'). */
export function isSaid(item: Pick<RunItem, 'kind' | 'name'>): boolean {
  return item.kind === 'note' && item.name === 'Update';
}

/** The step text for one journaled item: a call while it runs ("Reading a.pdf"), after it ("Read a.pdf"), a thought's headline, the agent's own sentence. */
export function stepOf(item: RunItem): string | undefined {
  if (isSaid(item)) return firstSentence(chatBlocks(str(item.data.text), { final: true }).rest, SENTENCE_MAX) || undefined; // its words outside <chat> blocks
  if (item.kind === 'tool_call') return stepText(itemStep(item), true);
  if (item.kind === 'tool_result') return undefined; // the call's own line stays until the next step
  if (item.kind === 'reasoning') return thoughtStep(item)?.target;
  return undefined;
}

/** The same item in the person's own words: the work view's line while no helper wrote one. */
export function plainOf(item: RunItem): string {
  if (item.kind === 'reasoning') return PLAIN_THINKING;
  if (item.kind === 'tool_call') return plainStep(itemStep(item), (parsedArgs(item.data.args) as { why?: unknown } | null)?.why);
  return plainSentence(stepOf(item)) ?? 'Working';
}

/** What this PC knows of one of its running runs beyond the dispatcher's entry. `said`: when the step became the agent's
 *  own sentence; `steered`: chats whose lines were folded into it; `handed`: the chat its work was started from
 *  (read once per task – `handedFor`); `lastPosted`: the chat it posted into last; `stepAt`: when `step` became its step
 *  (b1 G3: "19 Minuten den gleichen Kommand" – the same step again keeps its time); `waiting`: the call whose wait is the step; `waited`: the
 *  last wait that ended, and since when it had waited; `glances`: its short progress line per chat and until when it holds (chat/glance.ts). */
interface Work { step?: string; plain?: string; stepAt?: number; waiting?: string; waited?: { step: string; at: number }; thought?: true; said?: number; steered?: Set<string>; handed?: string; handedFor?: string; lastPosted?: string; glances?: Map<string, { glance: RunGlance; until: number }> }

/** The chat a running run's work was started from: its task's origin chat (a part's: its group's task's). */
export type HandedChat = (activity: AgentActivity) => string | undefined;

/** HandedChat from the task and split stores (chat/service.ts passes it with its db). */
export function handedChat(db: Db, activity: AgentActivity): string | undefined {
  const taskId = activity.taskId ?? (activity.split ? new SplitRepo(db).getGroup(activity.split.groupId)?.taskId : undefined);
  return taskId ? originChat(new TaskRepo(db).get(taskId)?.origin) : undefined;
}

/** The chats a running run works for (the rule in the header). */
export function chatsOf(run: Pick<AgentActivity, 'conversationId'>, work: Pick<Work, 'steered' | 'handed' | 'lastPosted'> | undefined): string[] {
  const out: string[] = [];
  const add = (chat: string | undefined) => { if (chat && !out.includes(chat)) out.push(chat); };
  add(run.conversationId ?? work?.lastPosted);
  for (const chat of work?.steered ?? []) add(chat);
  add(work?.handed);
  return out;
}

/** The chat whose person's line a run note folded into the running turn (dispatch-steer.ts), if it is one. */
function steeredChat(item: RunItem): string | undefined {
  const steered = item.kind === 'note' ? item.data.steered as { conversationId?: unknown } | undefined : undefined;
  return typeof steered?.conversationId === 'string' && steered.conversationId ? steered.conversationId : undefined;
}

/** One runtime's ChatLive, by its bus (the RPC side reaches it through ctx.services.bus). */
const lives = new WeakMap<object, ChatLive>();

export function chatLiveOf(bus: object): ChatLive | undefined {
  return lives.get(bus);
}

/** What windows and phones hear: this PC's running runs (`local`, the dispatcher's list) with their step and chats, then the other PCs'. */
export function allActivity(bus: object, local: readonly AgentActivity[]): AgentActivity[] {
  const live = lives.get(bus);
  return live ? live.all(local) : local.map((run) => ({ ...run, chats: chatsOf(run, undefined) }));
}

export class ChatLive {
  /** This PC's running runs as the dispatcher listed them last. */
  private local: readonly AgentActivity[] = [];
  private readonly work = new Map<string, Work>();
  /** The person's other PCs: deviceId → that PC's running runs as it sent them last (each with its deviceId). */
  private readonly remote = new Map<string, AgentActivity[]>();
  private readonly listeners = new Set<() => void>();
  private readonly offs: Array<() => void>;
  private readonly bus: Bus;
  private readonly gapMs: number;
  private readonly handedOf?: HandedChat;
  private readonly now: () => number;
  private timer?: ReturnType<typeof setTimeout>;
  private announcedAt = 0;

  /** `gapMs`: the announcements' gap (tests pass 0); `handedOf`: where a run's work was given away from; `now`: the runtime's clock, for how long a progress line holds. */
  constructor(bus: Bus, gapMs = GAP_MS, handedOf?: HandedChat, now: () => number = Date.now) {
    this.bus = bus;
    this.gapMs = gapMs;
    this.handedOf = handedOf;
    this.now = now;
    lives.set(bus, this);
    this.offs = [
      bus.on('agent.activity', ({ active }) => this.see(active)),
      bus.on('run.item', (item) => this.item(item)),
      bus.on('message.created', (message) => this.posted(message)),
    ];
  }

  /** This PC's running runs (`local`: the dispatcher's list – the last one it gave when left out) with their step and
   *  chats, then the other PCs' (each with its deviceId) that do not run here. */
  all(local?: readonly AgentActivity[]): AgentActivity[] {
    if (local) this.see(local);
    const here = this.local.map((run) => this.withWork(run));
    const ids = new Set(here.map((run) => run.runId));
    return [...here, ...[...this.remote.values()].flat().filter((run) => !ids.has(run.runId))];
  }

  /** The running runs that work for `chatId` – this PC's and the other PCs' –, in start order. */
  of(chatId: string): AgentActivity[] {
    return runsFor(this.all(), chatId);
  }

  /** This PC's running runs with their step and chats, as they travel to the person's other PCs – without the progress lines, which were made for a window here. */
  snapshot(): AgentActivity[] {
    return this.local.map((run) => this.withWork(run, false));
  }

  /** The short progress line of a run here in one chat (chat/glance.ts), held for `forMs`; undefined takes it off. Windows and phones hear a change, the other PCs do not. */
  glance(runId: string, chatId: string, glance: RunGlance | undefined, forMs = 0): void {
    const work = this.work.get(runId);
    if (!work) return; // the run ended meanwhile
    const before = JSON.stringify(work.glances?.get(chatId)?.glance);
    if (glance) (work.glances ??= new Map()).set(chatId, { glance, until: this.now() + forMs });
    else work.glances?.delete(chatId);
    if (JSON.stringify(glance) !== before) this.announce();
  }

  /** `listener` hears every change of this PC's own running work (not the other PCs'); returns its off switch. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** Another PC's running runs (undefined or none: none – its link went or its state expired); announced. */
  setRemote(deviceId: string, runs: readonly AgentActivity[] | undefined): void {
    const before = JSON.stringify(this.remote.get(deviceId) ?? []);
    if (runs?.length) this.remote.set(deviceId, runs.map((run) => ({ ...run, deviceId })));
    else this.remote.delete(deviceId);
    if (JSON.stringify(this.remote.get(deviceId) ?? []) !== before) this.announce();
  }

  /** A run that is over by every account (a Stop found it ended, or its PC stopped it): it leaves now – this PC's entry or
   *  another PC's run – instead of with the dispatcher's next list or that PC's next state; every window hears the
   *  running runs again (also when nothing was held for it: a bar a moment behind). */
  drop(runId: string): void {
    const local = this.local.some((run) => run.runId === runId);
    if (local) { this.local = this.local.filter((run) => run.runId !== runId); this.work.delete(runId); }
    for (const [deviceId, runs] of this.remote) {
      const kept = runs.filter((run) => run.runId !== runId);
      if (kept.length === runs.length) continue;
      if (kept.length) this.remote.set(deviceId, kept); else this.remote.delete(deviceId);
    }
    if (local) this.moved();
    this.announce();
  }

  dispose(): void {
    for (const off of this.offs) off();
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.listeners.clear();
    if (lives.get(this.bus) === this) lives.delete(this.bus);
  }

  // ---------------------------------------------------------------- this PC's runs

  /** The dispatcher's list: ended runs' work goes, a new run's handed chat is read; the sync hears a change. */
  private see(active: readonly AgentActivity[]): void {
    const local = active.filter((run) => !run.deviceId); // another PC's run never counts as this PC's
    const same = local.length === this.local.length && JSON.stringify(local) === JSON.stringify(this.local);
    this.local = local;
    if (same) return;
    const running = new Set(local.map((run) => run.runId));
    for (const runId of this.work.keys()) if (!running.has(runId)) this.work.delete(runId);
    for (const run of local) {
      let work = this.work.get(run.runId);
      if (!work) this.work.set(run.runId, work = {});
      const task = run.taskId ?? run.split?.groupId ?? '';
      if (work.handedFor !== task) { work.handedFor = task; work.handed = this.handed(run); }
    }
    this.moved();
  }

  /** A journaled item of a running run here: its step, or a chat whose line was folded into it. */
  private item(item: RunItem): void {
    const work = this.work.get(item.runId);
    if (!work) return;
    const folded = steeredChat(item);
    if (folded) {
      if (work.steered?.has(folded)) return;
      (work.steered ??= new Set()).add(folded);
      this.changed();
      return;
    }
    const step = stepOf(item);
    const said = isSaid(item);
    const at = Date.now();
    const callId = str(item.data.callId);
    if (item.kind === 'tool_result' && work.waiting !== undefined && work.waiting === callId) { // the wait is over: what it does next is not known yet
      work.waited = { step: work.step ?? '', at: work.stepAt ?? at };
      work.step = work.plain = work.stepAt = work.waiting = undefined;
      this.changed();
      return;
    }
    const waits = item.kind === 'tool_call' && itemStep(item).kind === 'wait';
    if (step && step === work.step && waits) work.waiting = callId;
    if (!step || step === work.step || (work.said !== undefined && !said && !waits && at - work.said < SAID_HOLD_MS)) return;
    work.step = step;
    work.plain = plainOf(item);
    work.stepAt = waits && work.waited?.step === step ? work.waited.at : at;
    work.waiting = waits ? callId : undefined;
    if (item.kind === 'tool_call') work.waited = undefined;
    work.thought = item.kind === 'reasoning' ? true : undefined;
    work.said = said ? at : undefined;
    this.changed();
  }

  /** A message a running run here posted: a run with no chat of its own works for the chat it posted into last. */
  private posted(message: Message): void {
    const work = message.runId ? this.work.get(message.runId) : undefined;
    if (!work || work.lastPosted === message.conversationId) return;
    const run = this.local.find((entry) => entry.runId === message.runId);
    work.lastPosted = message.conversationId;
    if (run && !run.conversationId) this.changed();
  }

  /** The run with its step and chats, and – for the windows of this PC – the progress lines that still hold. */
  private withWork(run: AgentActivity, here = true): AgentActivity {
    const work = this.work.get(run.runId);
    const now = this.now();
    const glances = here ? [...work?.glances?.values() ?? []].filter((entry) => entry.until > now).map((entry) => entry.glance) : [];
    return { ...run, ...(work?.step ? { step: work.step, ...(work.plain ? { plain: work.plain } : {}), ...(work.stepAt ? { stepSince: work.stepAt } : {}) } : {}), ...(work?.step && work.thought ? { thinking: true as const } : {}), ...(work?.step && work.waiting !== undefined ? { waiting: true as const } : {}), ...(glances.length ? { glances } : {}), chats: chatsOf(run, work) };
  }

  /** The chat `run`'s work was given away from, when it is another than its own. */
  private handed(run: AgentActivity): string | undefined {
    try {
      const chat = this.handedOf?.(run);
      return chat && chat !== run.conversationId ? chat : undefined;
    } catch { return undefined; } // a store that cannot be read shows the run where it runs
  }

  // ---------------------------------------------------------------- telling

  /** This PC's own work changed without a new list from the dispatcher. */
  private changed(): void {
    this.moved();
    this.announce();
  }

  private moved(): void {
    for (const listener of [...this.listeners]) {
      try { listener(); } catch { /* a listener's failure stays its own */ }
    }
  }

  /** Windows and phones hear the running runs again: the first change after a quiet moment at once, further ones together after gapMs. */
  private announce(): void {
    if (this.timer) return;
    const wait = this.announcedAt + this.gapMs - Date.now();
    if (wait <= 0) { this.emit(); return; }
    this.timer = setTimeout(() => { this.timer = undefined; this.emit(); }, wait);
    (this.timer as { unref?: () => void }).unref?.();
  }

  private emit(): void {
    this.announcedAt = Date.now();
    this.bus.emit('agent.activity', { active: [...this.local] }); // rpc/server.ts adds the steps, chats and the other PCs' runs
  }
}
