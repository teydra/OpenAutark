// Moonwalk on the tabs of the side panel: the jobs that run now, each worked by the shared engine (shared/model/moon-engine.ts)
// on its tab's own DevTools line. The job loop runs in the runtime; every call of it comes here as one trip (action moon).
// Owns: a job's beginning, the tabs it goes along to, its end – also of one that was forgotten – and the seat a tab offers the
// engine. Never: chooses or opens a tab (driver.ts), or decides what a job may press (the runtime's gates do, before the call).

import { MoonBusy, type MoonClock, type MoonSeat } from '../../shared/model/moon-call.ts';
import { MoonEngine, unreached } from '../../shared/model/moon-engine.ts';
import type { MotionStep } from '../../shared/model/pointer-motion.ts';
import type { PointerAction } from '../../shared/model/pointers.ts';
import type { SideBrowserCall, SideBrowserResult } from '../../shared/model/side-browser.ts';
import { SideError } from './cdp.ts';
import { dialogError } from './read.ts';
import type { SideTab } from './tab.ts';

/** A job nobody called for this long is over: its loop went without a word. */
const IDLE_MS = 10 * 60_000;
/** A tab that opens this soon after the person's click or key in the job's tab is theirs, and the job stays where it is. */
const THEIRS_MS = 2000;
const NAVIGATE_MS = 30_000;
const OVER = 'This Moonwalk job is over – start it again.';
const CLOSED = 'The tab of this Moonwalk job was closed.';
const TAKEN = 'Another agent runs a Moonwalk job in this tab – take a tab of your own.';

type Agent = SideBrowserCall['agent'];

export interface MoonJobsDeps {
  clock: MoonClock;
  /** What a call hears while the person uses the tab. */
  busy: string;
  /** Tab `id` for this call: its page awake, its line ready and Secure mode's guard as the call wants it. */
  tab(call: SideBrowserCall, id: string | undefined): Promise<SideTab>;
  /** A step in a tab makes it shared with its opener, like an ordinary act. */
  worked(id: string, agent: Agent): void;
  /** The agent's cursor went along `path`. */
  moved(tab: SideTab, agent: Agent, path: MotionStep[], action: PointerAction): void;
}

interface Job {
  key: string;
  agent: Agent;
  engine: MoonEngine;
  /** The tab it began in and the ones it went along to. */
  tabs: Map<string, SideTab>;
  /** When the person last clicked or typed in one of them. */
  personAt: number;
  idle?: ReturnType<typeof setTimeout>;
}

export class MoonJobs {
  private readonly deps: MoonJobsDeps;
  private readonly jobs = new Map<string, Job>();

  constructor(deps: MoonJobsDeps) { this.deps = deps; }

  async run(call: SideBrowserCall): Promise<SideBrowserResult> {
    const { job: name, call: asked } = call.moon!;
    const key = `${call.agent.id}|${name}`;
    if (asked.op === 'begin') return this.begin(key, call, asked.human);
    const job = this.jobs.get(key);
    if (asked.op === 'end') { if (job) await this.finish(job); return { ok: true, moon: {} }; } // also when its tab is gone
    if (!job) return { ok: true, moon: unreached(asked, new SideError(OVER)) };
    this.rest(job);
    let tab: SideTab;
    try { tab = await this.at(job, call); } catch (error) { return { ok: true, moon: unreached(asked, error) }; }
    const acts = asked.op === 'do' && !tab.dialog; // a page that waits for its dialog's answer takes no word from here
    if (acts) {
      this.deps.worked(tab.id, job.agent);
      void tab.refreshHidden(); // what stands in its frames is known before the step can send them away
      await tab.holdPicking(true);
    }
    try {
      const moon = await job.engine.run(asked);
      return { ok: true, tab: job.engine.tabId ?? tab.id, moon };
    } catch (error) {
      if (!(error instanceof MoonBusy)) throw error;
      return { ok: true, tab: tab.id, moon: unreached(asked, new SideError(this.deps.busy, { personActive: true })) };
    } finally {
      if (acts) void tab.holdPicking(false);
      if (this.jobs.get(key) === job) this.rest(job);
    }
  }

  private async begin(key: string, call: SideBrowserCall, human: boolean): Promise<SideBrowserResult> {
    const { agent, tab: id } = call;
    const tab = await this.deps.tab(call, id);
    const before = [...this.jobs.values()].filter((job) => job.key === key || job.tabs.has(tab.id));
    if (before.some((job) => job.agent.id !== agent.id)) throw new SideError(TAKEN);
    if (tab.dialog) throw dialogError(tab)!;
    if (tab.personActive()) throw new SideError(this.deps.busy, { personActive: true });
    const job: Job = { key, agent, engine: new MoonEngine(this.deps.clock), tabs: new Map([[tab.id, tab]]), personAt: -Infinity };
    for (const old of before) this.jobs.delete(old.key);
    this.jobs.set(key, job);
    this.rest(job);
    try {
      await Promise.all(before.map((old) => this.finish(old)));
      tab.guard.take(); // what was held back earlier is no news of this job
      await tab.refreshHidden();
      await job.engine.start(this.seat(job, tab), human);
    } catch (error) {
      await this.finish(job);
      throw error;
    }
    return { ok: true, tab: tab.id, moon: {} };
  }

  /** The tab the job is in, made ready for this call; it may go along to another one meanwhile. */
  private async at(job: Job, call: SideBrowserCall): Promise<SideTab> {
    for (;;) {
      const id = job.engine.tabId;
      if (!id) throw new SideError(CLOSED);
      const tab = await this.deps.tab(call, id);
      if (job.engine.tabId === id) return tab;
    }
  }

  // ---- what happens to the tabs meanwhile ----

  /** The page of tab `from` opened a new tab: a job at work there goes along, unless it was the person who opened it. */
  opened(from: string, tab: SideTab | undefined): void {
    if (!tab) return;
    for (const job of this.jobs.values()) {
      if (job.engine.tabId !== from || this.deps.clock.now() - job.personAt < THEIRS_MS) continue;
      job.tabs.set(tab.id, tab);
      job.engine.follow(this.seat(job, tab));
    }
  }

  /** Tab `id` was closed, or its page was made anew. */
  gone(id: string): void {
    for (const job of this.jobs.values()) if (job.tabs.delete(id)) job.engine.gone(id);
  }

  /** The person clicked or typed in tab `id`, or sent it somewhere from the pane. */
  personUsed(id: string): void {
    for (const job of this.jobs.values()) {
      if (!job.tabs.has(id)) continue;
      job.personAt = this.deps.clock.now();
      if (job.engine.tabId === id) job.engine.personUsed();
    }
  }

  dispose(): void { for (const job of [...this.jobs.values()]) void this.finish(job).catch(() => {}); }

  // ---- one job ----

  private async finish(job: Job): Promise<void> {
    clearTimeout(job.idle);
    if (this.jobs.get(job.key) === job) this.jobs.delete(job.key);
    await job.engine.end();
  }

  private rest(job: Job): void {
    clearTimeout(job.idle);
    job.idle = setTimeout(() => { void this.finish(job).catch(() => {}); }, IDLE_MS);
    job.idle.unref?.();
  }

  private seat(job: Job, tab: SideTab): MoonSeat {
    const { cdp } = tab;
    return {
      id: tab.id,
      // The driver has the line's reports on already, its network list with a small buffer: asking again would undo that.
      send: (method, params) => (/\.enable$/.test(method) ? cdp.ready() : cdp.send(method, params, method === 'Page.navigate' ? NAVIGATE_MS : undefined)),
      on: (event, listener) => cdp.on(event, listener),
      hidden: tab.hidden,
      own: (what, x = 0, y = 0) => {
        if (what === 'point') tab.agentPoint(x, y);
        else if (what === 'key') tab.agentKey();
        else tab.agentDrag(what === 'drag');
      },
      person: () => tab.personActive() || this.deps.clock.now() - job.personAt < THEIRS_MS,
      pass: async (url, work) => {
        const release = tab.guard.pass(url);
        try { return await work(); } finally { release(); }
      },
      // a new tab's site is noted on the tab that opened it too: every note goes, one is told
      held: () => [...job.tabs.values()].map((one) => one.guard.take()).find(Boolean),
      drawn: (path, pressed) => this.deps.moved(tab, job.agent, path, !pressed ? 'move' : path.length > 1 ? 'drag' : 'click'),
    };
  }
}
