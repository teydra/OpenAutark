// The Digest: what the voice and the screens see of the work – one line per agent of a live call,
// built from code only: the run's age, its step count, the tool it runs now and the last one it finished, with targets
// taken from the call's arguments by shared/text/step-label.ts (a file's name, a URL's host, a command's first two
// words, a task's title) – never the model's own words (the voice would repeat guesses). The line goes into
// CallLiveState.agents[i].doing (the line under each face) and, for `in` agents, to the voice as one status item per
// agent (session.inform, key status:<agentId>) on a meaningful change – a turn's start or end, a new kind of tool, a tool
// error – at most every 10 s. recent() gives the last tool events for the voice's agent_status and "Show work".
// A turn that waits at the memory gate (AgentActivity.queued, set once in agents/dispatch-runs.ts) has no steps to show: its
// line says it waits, the voice hears that as its status, and – when the wait lasts QUEUED_SAY_MS – it is told once to say so
// (else the voice says "one moment" and the call stays silent while the turn waits in the memory queue).
// Owns: the line and when it is pushed. Never: run journals' storage, what the voice says (it only tells it the fact).

import { moonLiveOf } from '../../browser/moon-live.ts';
import type { MoonwalkState } from '../../../shared/model/moonwalk.ts';
import type { AgentActivity, RunItem } from '../../../shared/model/runs.ts';
import { parsedArgs, stepLabel, type StepLabel } from '../../../shared/text/step-label.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { quiet } from '../call-row.ts';
import { QUEUE_WORDS } from '../../agents/wait-words.ts';
import { voiceFor, type CallLive } from './hub.ts';

/** A status push to the voice at most this often per agent. */
export const DIGEST_EVERY_MS = 10_000;
const LINE_CHARS = 600; // ≈ 150 tokens
/** A turn that still waits at the memory gate after this long has the voice told, once. */
export const QUEUED_SAY_MS = 5_000;
type Queued = NonNullable<AgentActivity['queued']>;
/** What the voice is told once: the fact and the one thing to do with it. */
export const queuedTell = (name: string, queued: Queued): string =>
  `[Status – not said by the person] ${name} has not started yet: ${QUEUE_WORDS[queued].why}, so its turn waits in line. I tell the person once, in one short spoken sentence in their language, that ${name} is waiting and the answer will come in the chat. I promise no time.`;

interface Work {
  runId?: string;
  startedAt?: number;
  steps: number;
  now?: { kind: string; text: string };
  last?: string;
  errors: number;
  calls: Map<string, StepLabel>;
  pushedKey?: string;
  pushedAt: number;
  timer?: unknown;
  /** The turn waits at the memory gate (AgentActivity.queued); `chat`: the chat it works for; `told`: the voice heard it for this run; `tellTimer`: the grace before it does. */
  queued?: Queued;
  chat?: string;
  told?: boolean;
  tellTimer?: unknown;
}

/** The target as the voice may say it: a command's first two words, a path's file name, a URL's host. A command without a verb is
 *  a line of its own ("Started a wait for the checks") and stays whole. */
export function shortTarget(step: StepLabel): string {
  const target = step.target.replace(/^"|"$/g, '');
  if (step.kind === 'command' && step.verb) return `"${target.split(/\s+/).slice(0, 2).join(' ')}"`;
  if (step.kind === 'read' || step.kind === 'edit' || step.kind === 'list') return target.split(/[\\/]/).filter(Boolean).at(-1) ?? target;
  if (step.kind === 'web' || step.kind === 'browser') return target.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0] || target;
  return target;
}

/** One tool call as a step label from its arguments only (no summary, no title, no `why`: those may be the model's words). */
export function digestStep(item: Pick<RunItem, 'name' | 'data'>): StepLabel {
  const given = parsedArgs(item.data.args);
  const args = given && typeof given === 'object' && !Array.isArray(given) ? { ...given, why: undefined, description: undefined } : given;
  const step = stepLabel(item.name, args, { own: item.data.own === true });
  return step.kind === 'agent' ? { ...step, target: 'a part of its work' } : step;
}

/** What makes a status worth a push: a turn's start or end, a wait at the gate, a new kind of tool, a tool error. */
const keyOf = (work: Work): string => `${work.runId ? 'working' : 'idle'}|${work.queued ?? ''}|${work.now?.kind ?? ''}|${work.errors}`;

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

function age(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export class Digest {
  private readonly deps: { services: () => RuntimeServices; hub: CallLive; timers: Timers };
  private readonly work = new Map<string, Work>();
  private using = new Set<string>();
  private readonly offs: Array<() => void> = [];

  constructor(deps: { services: () => RuntimeServices; hub: CallLive; timers: Timers }) {
    this.deps = deps;
    const bus = deps.services().bus;
    this.moonwalk(moonLiveOf(deps.services()).state());
    this.offs.push(bus.on('moonwalk.state', (state) => this.moonwalk(state)));
    this.offs.push(bus.on('agent.activity', (event) => this.onActivity(event.active)), bus.on('run.item', (item) => this.onItem(item)));
  }

  /** Never infer usage from a tool name, order or old status. Only a change of state reaches the voice,
   *  without the ten-second wait: a whole job can fit between two ordinary status updates. */
  private moonwalk(state: MoonwalkState): void {
    const before = this.using;
    this.using = new Set(state.jobs.flatMap((job) => job.agentId && !job.end ? [job.agentId] : []));
    for (const id of new Set([...before, ...this.using])) {
      if (before.has(id) === this.using.has(id)) continue;
      for (const entry of this.deps.hub.callsOf(id)) {
        if (!entry.state.agents.some((agent) => agent.agentId === id && agent.role === 'in')) continue;
        const text = this.moonStatus(id, this.deps.hub.nameOf(entry, id));
        quiet(() => voiceFor(entry, id)?.inform(text, `moonwalk:${id}`), undefined);
      }
    }
  }

  moonStatus(id: string, name: string): string {
    return `${name} is ${this.using.has(id) ? '' : 'not '}using Moonwalk now.`;
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    for (const work of this.work.values()) { this.deps.timers.clear(work.timer); this.deps.timers.clear(work.tellTimer); }
    this.work.clear();
  }

  /** "Konrad: working 2m10s · step 14 · now: running "npm test" · last: edited call-row.ts"; undefined: idle. */
  line(agentId: string, name: string): string | undefined {
    const work = this.work.get(agentId);
    if (!work?.runId) return undefined;
    if (work.queued) return `${name}: ${lowerFirst(QUEUE_WORDS[work.queued].line)} · not started yet`;
    const parts = [`${name}: working ${age(this.s.clock.now() - (work.startedAt ?? this.s.clock.now()))}`, `step ${work.steps}`];
    if (work.now) parts.push(`now: ${work.now.text}`);
    if (work.last) parts.push(`last: ${work.last}`);
    if (work.errors) parts.push(`${work.errors} tool error${work.errors === 1 ? '' : 's'}`);
    const line = parts.join(' · ');
    return line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1)}…` : line;
  }

  /** The agent's last `n` tool events of its running (else newest) run, one line each – for agent_status and "Show work". */
  recent(agentId: string, n = 10): string[] {
    const runId = this.work.get(agentId)?.runId;
    if (!runId) return [];
    const items = quiet(() => this.s.runs.items(runId), [] as RunItem[]);
    return items.filter((item) => item.kind === 'tool_call' || item.kind === 'error').slice(-n).map((item) => {
      if (item.kind === 'error') return 'a tool error';
      const step = digestStep(item);
      return [step.verb || step.kind, shortTarget(step)].filter(Boolean).join(' ');
    });
  }

  // ------------------------------------------------------------------ events

  private watched(agentId: string): boolean {
    return this.deps.hub.callsOf(agentId).length > 0;
  }

  private onActivity(active: AgentActivity[]): void {
    const main = new Map(active.filter((run) => !run.split && !run.deviceId).map((run) => [run.agentId, run]));
    const agents = new Set<string>([...this.work.keys(), ...[...main.keys()].filter((id) => this.watched(id))]);
    for (const agentId of agents) {
      const run = main.get(agentId);
      const work = this.workOf(agentId);
      if (run && run.runId !== work.runId) Object.assign(work, { runId: run.runId, startedAt: run.startedAt, steps: 0, now: undefined, errors: 0, calls: new Map(), queued: run.queued, chat: run.conversationId, told: false });
      else if (!run && work.runId) Object.assign(work, { runId: undefined, now: undefined, queued: undefined });
      else if (run && run.queued !== work.queued) work.queued = run.queued;
      else continue;
      this.changed(agentId);
    }
  }

  private onItem(item: RunItem): void {
    const [agentId, work] = [...this.work].find(([, one]) => one.runId === item.runId) ?? [];
    if (!agentId || !work || !this.watched(agentId)) return;
    const callId = typeof item.data.callId === 'string' ? item.data.callId : '';
    if (item.kind === 'tool_call') {
      const step = digestStep(item);
      if (!callId || !work.calls.has(callId)) work.steps++; // a call that says anew what it does is still one step
      work.calls.set(callId, step);
      work.now = { kind: step.kind, text: [step.active.toLowerCase(), shortTarget(step)].filter(Boolean).join(' ') };
    } else if (item.kind === 'tool_result') {
      const step = work.calls.get(callId);
      work.calls.delete(callId);
      if (step) work.last = [step.verb.toLowerCase(), shortTarget(step)].filter(Boolean).join(' ');
      if (item.data.ok === false) work.errors++;
      if (!work.calls.size) work.now = undefined;
    } else if (item.kind === 'error') work.errors++;
    else return;
    this.changed(agentId);
  }

  private workOf(agentId: string): Work {
    let work = this.work.get(agentId);
    if (!work) { work = { steps: 0, errors: 0, calls: new Map(), pushedAt: 0 }; this.work.set(agentId, work); }
    return work;
  }

  /** The line into every call's state; to the voice when it changed meaningfully. */
  private changed(agentId: string): void {
    const work = this.workOf(agentId);
    for (const entry of this.deps.hub.callsOf(agentId)) {
      const name = this.deps.hub.nameOf(entry, agentId);
      const doing = this.line(agentId, name);
      entry.state = { ...entry.state, agents: entry.state.agents.map((agent) => {
        if (agent.agentId !== agentId) return agent;
        const next = { ...agent };
        delete next.doing;
        delete next.working;
        return { ...next, ...(doing ? { doing } : {}), ...(work.runId ? { working: true } : {}) };
      }) };
      this.deps.hub.touch(entry);
    }
    this.watchQueue(agentId, work);
    if (keyOf(work) === work.pushedKey) return;
    const wait = DIGEST_EVERY_MS - (this.s.clock.now() - work.pushedAt);
    if (wait <= 0) { this.push(agentId); return; }
    if (work.timer === undefined) work.timer = this.deps.timers.set(() => { work.timer = undefined; this.push(agentId); }, wait);
  }

  /** A wait at the gate that lasts has each voice of a call the turn works for told once (the one hold the card and the status show). */
  private watchQueue(agentId: string, work: Work): void {
    if (!work.queued) { this.deps.timers.clear(work.tellTimer); work.tellTimer = undefined; return; }
    if (work.told || work.tellTimer !== undefined) return;
    work.tellTimer = this.deps.timers.set(() => {
      work.tellTimer = undefined;
      if (!work.queued || work.told) return;
      const queued = work.queued;
      // Told only once a voice really heard it; a call of this chat that starts later is told on the next grace (the watch re-arms).
      let told = false;
      for (const entry of this.deps.hub.callsOf(agentId)) {
        if (work.chat !== entry.state.conversationId || !entry.state.agents.some((agent) => agent.agentId === agentId && agent.role === 'in')) continue;
        const voice = voiceFor(entry, agentId);
        if (voice && quiet(() => { voice.tell(queuedTell(this.deps.hub.nameOf(entry, agentId), queued)); return true; }, false)) told = true;
      }
      if (told) work.told = true;
      else this.watchQueue(agentId, work);
    }, QUEUED_SAY_MS);
  }

  private push(agentId: string): void {
    const work = this.workOf(agentId);
    work.pushedKey = keyOf(work);
    work.pushedAt = this.s.clock.now();
    for (const entry of this.deps.hub.callsOf(agentId)) {
      const session = voiceFor(entry, agentId); // the agent's own mouth, else the shared voice
      if (!session || !entry.state.agents.some((agent) => agent.agentId === agentId && agent.role === 'in')) continue;
      const name = this.deps.hub.nameOf(entry, agentId);
      const text = this.line(agentId, name) ?? `${name}: not working right now.`;
      quiet(() => session.inform(`Status of ${text}`, `status:${agentId}`), undefined);
    }
  }
}
