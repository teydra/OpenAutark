// Moonwalk in the agent's own browser: the same engine that works the side panel's tabs (shared/model/moon-engine.ts), here on
// a DevTools session of the agent's page. The engine runs in this process, so a call of the job loop costs no trip at all.
// Owns: one job's DevTools sessions, the tabs it goes along to, and the page's dialogs while it works (Playwright answers
// them by itself as soon as nobody listens). Never: opens or closes a browser or a tab (sessions.ts), works on while the
// person has the browser (takeover.ts), or lets a tab reach a site that is not open (nav-guard.ts holds here too).

import { setTimeout as sleep } from 'node:timers/promises';
import { WorkforceError } from '../../shared/errors.ts';
import type { MotionStep } from '../../shared/model/pointer-motion.ts';
import type { ToolContext } from '../tools/types.ts';
import { MoonBusy, type MoonAnswer, type MoonCall, type MoonRun, type MoonSeat } from '../../shared/model/moon-call.ts';
import { MoonEngine, unreached } from '../../shared/model/moon-engine.ts';
import { takeHeld, withPass } from './nav-guard.ts';
import type { CdpSessionLike, PageLike } from './page.ts';
import { surfaceOf, useOf } from './place.ts';
import type { BrowserService } from './service.ts';
import type { Session } from './sessions.ts';
import { PERSON_USING, type UseContext } from './takeover.ts';

const ANSWER_MS = 10_000;
const NAVIGATE_MS = 30_000;
/** A window the page opens is reported at once, its page only with the first answer of its site; so long the job waits there. */
const WINDOW_MS = 8000;
const CLOSED = 'The tab of this Moonwalk job was closed.';

/** What this file needs of a Playwright page, context and dialog beside PageLike and ContextLike. */
interface Heard { on(event: string, listener: (what: never) => void): unknown; off?(event: string, listener: (what: never) => void): unknown }
interface PageDialog { type(): string; accept(text?: string): Promise<void>; dismiss(): Promise<void> }

interface OwnMoonDeps {
  browser: Pick<BrowserService, 'tabOf' | 'takeovers'>;
  agentId: string;
  /** The tab it begins in; left out: the agent's current one. */
  tab?: string;
  /** The chat or task that is woken when the person hands the browser back. */
  use?: UseContext;
  /** The agent's cursor went along `path` in `tab`. */
  drawn(tab: string, path: MotionStep[], pressed: boolean): void;
}

/** The job at work in a page: a second one there ends the first, so that two never press into one page. */
const working = new WeakMap<PageLike, OwnJob>();

async function inTime<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error(`the page gave no answer in time (${what})`)), ms); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

class OwnJob {
  private readonly deps: OwnMoonDeps;
  private readonly engine = new MoonEngine({ now: () => performance.now(), sleep: (ms) => sleep(ms) });
  private session: Session | undefined;
  /** The agent's name for the tab the job is in. */
  private tab = '';
  private count = 0;
  private over = false;
  private handoff: Promise<void> | undefined;
  private finishing: Promise<void> | undefined;
  private readonly pages = new Map<string, PageLike>();
  private readonly lines = new Map<string, CdpSessionLike>();
  private readonly dialogs = new Map<string, PageDialog>();
  /** Windows that were reported and whose page has not come yet, the oldest first. */
  private readonly coming: { came(page: PageLike): void; never(): void }[] = [];
  private readonly offs: (() => void)[] = [];

  constructor(deps: OwnMoonDeps) { this.deps = deps; }

  async run(call: MoonCall): Promise<MoonAnswer> {
    if (call.op === 'end') { await this.finish(); return {}; }
    if (call.op === 'begin') return this.begin(call.human);
    if (this.over || !this.session || this.engine.closed) return unreached(call, new WorkforceError('not_found', CLOSED));
    const page = this.pages.get(this.engine.tabId ?? '');
    if (page) this.session.active = page;
    let reached = false;
    try {
      this.tab = (await this.deps.browser.tabOf(this.deps.agentId, undefined, this.deps.use)).tab; // also: the browser is in use, no idle close
      reached = true;
      return await this.engine.run(call);
    } catch (error) {
      if (this.taken) this.engine.personUsed();
      if (!reached) return unreached(call, error);
      if (!(error instanceof MoonBusy)) throw error;
      try { this.deps.browser.takeovers.guard(this.deps.agentId, this.deps.use); } catch (busy) { return unreached(call, busy); } // says so itself, and wakes the agent afterwards
      return unreached(call, new WorkforceError('conflict', PERSON_USING));
    }
  }

  /** The person works in this browser now. */
  private get taken(): boolean { return this.deps.browser.takeovers.active(this.deps.agentId); }

  private async begin(human: boolean): Promise<MoonAnswer> {
    const { session, page, tab } = await this.deps.browser.tabOf(this.deps.agentId, this.deps.tab, this.deps.use);
    if (!session.context.newCDPSession) throw new WorkforceError('unavailable', 'Moonwalk needs Chrome or Edge as my own browser.');
    const previous = working.get(page);
    if (this.over || previous === this) throw new WorkforceError('not_found', CLOSED);
    working.set(page, this); // reserve it before yielding: another begin must see us even while the old job is leaving
    try {
      this.handoff = previous?.finish();
      await this.handoff;
      if (this.over || page.isClosed()) throw new WorkforceError('not_found', CLOSED);
      this.session = session;
      this.tab = tab;
      takeHeld(session); // what was held back earlier is no news of this job
      this.hear(session.context as unknown as Heard, 'close', () => { void this.finish(); });
      await this.engine.start(this.seat(page), human);
      if (this.over) throw new WorkforceError('not_found', CLOSED);
    } catch (error) {
      await this.finish();
      if (working.get(page) === this) working.delete(page); // failed before joining
      throw error;
    }
    return {};
  }

  /** The job is over: its tabs stay as they are, without a listener or a session of it. */
  finish(): Promise<void> { return this.finishing ??= this.cleanup(); }

  private async cleanup(): Promise<void> {
    this.over = true;
    for (const window of this.coming.splice(0)) window.never();
    for (const dialog of this.dialogs.values()) dialog.dismiss().catch(() => {}); // nobody is left to answer it
    this.dialogs.clear();
    await this.engine.end().catch(() => {});
    for (const off of this.offs.splice(0)) off();
    await Promise.all([...this.lines.values()].map((line) => line.detach().catch(() => {})));
    this.lines.clear();
    for (const page of this.pages.values()) if (working.get(page) === this) working.delete(page);
    this.pages.clear();
    await this.handoff; // if replaced while waiting, the next job must still wait for our predecessor
  }

  // ---- what the browser reports ----

  private hear<T>(on: Heard, event: string, listener: (what: T) => void): void {
    on.on(event, listener as (what: never) => void);
    this.offs.push(() => { on.off?.(event, listener as (what: never) => void); });
  }

  /** Listen only on the joined page. A context listener would answer other jobs' dialogs too. */
  private asked(id: string, dialog: PageDialog): void {
    if (!this.over && !this.taken) { this.dialogs.set(id, dialog); return; }
    (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()).catch(() => {});
  }

  /** The page opened a window: the job goes there now, and waits for its page there. */
  private windowOpened(): void {
    if (this.over || this.taken) return;
    const { promise, resolve, reject } = Promise.withResolvers<PageLike>();
    const window = { came: resolve, never: () => { clearTimeout(timer); reject(new Error(CLOSED)); } };
    const timer = setTimeout(() => {
      const at = this.coming.indexOf(window);
      if (at >= 0) this.coming.splice(at, 1);
      window.never();
    }, WINDOW_MS);
    void promise.then(() => clearTimeout(timer), () => {});
    this.coming.push(window);
    this.engine.follow(this.seat(promise));
  }

  /** Its page is there; one that was not reported before, or came later than the job waited, is followed now. */
  private popup(page: PageLike): void {
    if (this.over) return;
    const window = this.coming.shift();
    if (window) window.came(page);
    else if (!this.taken) this.engine.follow(this.seat(page));
  }

  private left(id: string): void {
    const page = this.pages.get(id);
    if (page && working.get(page) === this) working.delete(page);
    this.pages.delete(id);
    this.lines.delete(id);
    this.dialogs.delete(id);
    this.engine.gone(id);
    const next = this.pages.get(this.engine.tabId ?? '');
    if (this.session && next) this.session.active = next;
  }

  // ---- a tab for the engine ----

  /** The job joins a page: its DevTools session, and what the page opens or whether it closes. */
  private async join(id: string, page: PageLike): Promise<CdpSessionLike> {
    const { session } = this;
    const owner = working.get(page);
    if (this.over || !session || page.isClosed() || (owner && owner !== this)) throw new Error(CLOSED);
    this.pages.set(id, page);
    working.set(page, this);
    session.active = page;
    const heard = page as unknown as Heard;
    this.hear(heard, 'close', () => this.left(id));
    this.hear(heard, 'popup', (opened: PageLike) => this.popup(opened));
    const line = await session.context.newCDPSession!(page);
    if (this.over || page.isClosed()) { await line.detach().catch(() => {}); throw new Error(CLOSED); }
    this.lines.set(id, line);
    this.hear(heard, 'dialog', (dialog: PageDialog) => this.asked(id, dialog));
    this.hear(line as unknown as Heard, 'Page.windowOpen', () => this.windowOpened());
    return line;
  }

  private seat(from: PageLike | Promise<PageLike>): MoonSeat {
    this.count += 1;
    const id = `own-${this.count}`;
    const session = this.session!;
    const line = Promise.resolve(from).then((page) => this.join(id, page));
    line.catch(() => this.left(id)); // the window never got a page: back to the tab that opened it
    return {
      id,
      send: async (method, params) => {
        const cdp = await line;
        const dialog = method === 'Page.handleJavaScriptDialog' ? this.dialogs.get(id) : undefined;
        if (!dialog) return inTime(cdp.send(method, params), method === 'Page.navigate' ? NAVIGATE_MS : ANSWER_MS, method);
        this.dialogs.delete(id); // through Playwright, else it would take the dialog for still open
        await (params?.accept ? dialog.accept(params.promptText as string | undefined) : dialog.dismiss());
        return {};
      },
      on: (event, listener) => {
        let on = true;
        const heard = listener as (payload: never) => void;
        line.then((cdp) => { if (on) cdp.on(event, heard); }, () => {});
        return () => {
          on = false;
          line.then((cdp) => { cdp.off(event, heard); }, () => {});
        };
      },
      hidden: session.hidden,
      person: () => this.taken,
      pass: (url, work) => withPass(session, url, work),
      held: () => takeHeld(session) || undefined,
      drawn: (path, pressed) => {
        try { this.deps.drawn(this.tab, path, pressed); } catch { /* a cursor is a hint; the step counts */ }
      },
    };
  }
}

/** The calls of one job in the agent's own browser; `tab` left out: its current one. */
export function ownMoon(ctx: ToolContext, browser: OwnMoonDeps['browser'], tab?: string): MoonRun {
  const { id, name } = ctx.agent;
  const job = new OwnJob({
    browser, agentId: id, tab, use: useOf(ctx),
    drawn: (at, path, pressed) => {
      const last = path.at(-1);
      if (last) ctx.services.pointers?.point({ surface: surfaceOf(ctx, 'own', at), actor: { kind: 'agent', id, name }, x: last.x, y: last.y, action: !pressed ? 'move' : path.length > 1 ? 'drag' : 'click', path });
    },
  });
  return (call) => job.run(call);
}
