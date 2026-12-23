// Agents' own browsers: one persistent Chrome/Edge profile per agent (<data>/browser-profiles/<agentId>) driven by
// playwright-core, imported lazily on first use. Logins and cookies stay in the profile. The window is real but
// off-screen (launch.ts); the person watches it live (view.ts), can show the real window and take it over
// (takeover.ts: while that flag is on, every agent step answers that the person has it).
// Owns: through sessions.ts the browsers' lifetime; act-and-verify (steps answer with a change list against the
// agent's last snapshot of the tab, shared/text/change-list.ts), screenshots, page text, tabs, and the runtime-only reads for the vault
// (one field's value, the 2FA setup keys a page shows). Password field values never show in a snapshot. A batch
// moves like a hand to each pointed step unless the caller passes another motion (motion.ts).
// Never: touches the person's own browser profile or opens non-http(s) pages.

import type { Logger, Paths } from '../contracts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { DEFAULT_MOTION, type MotionStyle } from '../../shared/model/pointer-motion.ts';
import { findSetupKeys, type TotpParams } from '../secrets/totp.ts';
import type { BrowserChannel } from './channel.ts';
import type { Launcher } from './launch.ts';
import { maskDrawnText } from '../../shared/secrets/code-boxes.ts';
import { hostOf, locate, normaliseUrl, orLate, readField, safeTitle, snapshotText, translateError, type PageLike } from './page.ts';
import { hiddenBoxes, maskCodes, maskPasswords, pageSecrets, PASSWORD_MASK } from './page-secrets.ts';
import { workspaceFile } from './downloads.ts';
import { activePage, BrowserSessions, openPages, type BrowserChange, type Session, type ViewSession } from './sessions.ts';
import { PERSON_USING, Takeovers, type UseContext } from './takeover.ts';
import { changeList } from '../../shared/text/change-list.ts';
import { isChallengeAnswer, isHumanCheck } from './human-check.ts';
import { runSteps, type BatchStep, type StepOptions } from './batch.ts';
import type { BatchOutcome, Mark, PageState, Reviewed, TabInfo } from './states.ts';
import { takeHeld, withPass, type NavGuard } from './nav-guard.ts';
import { readHiddenFieldsScript } from '../../shared/secrets/hidden-fields.ts';

export type { BatchStep } from './batch.ts';
export type { BatchOutcome, Reviewed } from './states.ts';
export type { LaunchOptions } from './launch.ts';
export type { BrowserChange, ViewSession } from './sessions.ts';

/** The most steps one browser.act call runs. */
export const BATCH_MAX = 20;

export interface BrowserDeps {
  paths: Pick<Paths, 'data' | 'workspace'>;
  log: Logger;
  launcher?: Launcher; // tests inject a fake Playwright
  channel?: () => BrowserChannel;
  idleMs?: number; // default 10 min
  actionTimeoutMs?: number; // default 10 s
  settleMs?: number; // pause after an action before the verifying snapshot (default 400 ms)
  /** 25.11.2026: Secure mode's check of a tab's move to another site (nav-guard.ts); absent: none. */
  guard?: NavGuard;
}

export class BrowserService {
  private readonly deps: BrowserDeps;
  private readonly pool: BrowserSessions;
  /** The person's takeover flags; every agent step checks them first. */
  readonly takeovers = new Takeovers();

  constructor(deps: BrowserDeps) {
    this.deps = deps;
    this.pool = new BrowserSessions({ ...deps, personHas: (agentId) => this.takeovers.active(agentId), closed: (agentId, reason) => this.takeovers.forget(agentId, reason) });
  }

  // ------------------------------------------------------------------ the agent's steps

  async open(agentId: string, input: { url: string; newTab?: boolean; tab?: string; use?: UseContext }): Promise<PageState> {
    this.takeovers.guard(agentId, input.use);
    return this.navigate(agentId, input);
  }

  /** The person opens the agent's closed browser at `url` (Take over). */
  async openForPerson(agentId: string, url: string): Promise<void> {
    await this.navigate(agentId, { url });
  }

  private async navigate(agentId: string, input: { url: string; newTab?: boolean; tab?: string }): Promise<PageState> {
    const url = normaliseUrl(input.url);
    const session = await this.pool.session(agentId);
    const page = input.newTab ? await session.context.newPage()
      : input.tab ? this.pool.page(session, input.tab) : activePage(session) ?? await session.context.newPage();
    this.pool.track(session, page);
    session.active = page;
    takeHeld(session);
    let response: unknown;
    try {
      // 25.11.2026: its site passed the gate (browser.open) or the person opened it – open for this call alone (nav-guard.ts)
      response = await withPass(session, url, () => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }));
    } catch (error) {
      const held = takeHeld(session); // a redirect of the page's own script to another site
      throw held ? new WorkforceError('forbidden', held) : translateError(error, undefined);
    } finally {
      this.pool.changed(agentId);
    }
    await this.settle(page);
    const state = await this.state(session, page);
    // B-080: Cloudflare's challenge answer header says so in every page language.
    if (isChallengeAnswer(response)) state.humanCheck = true;
    return state;
  }

  async snapshot(agentId: string, input: { tab?: string; use?: UseContext } = {}): Promise<PageState> {
    const { session, page } = await this.tabOf(agentId, input.tab, input.use);
    return this.state(session, page);
  }

  /**
   * Up to BATCH_MAX steps on one tab (browser.act is one step), stopping at the first failing one or when the person
   * takes the browser over; answers with one change list (the whole snapshot for a new tab or `full`).
   */
  async batch(agentId: string, input: {
    tab?: string; steps: BatchStep[]; motion?: MotionStyle; pace?: number; full?: boolean; use?: UseContext;
    /** A stored secret's value for the page's host (steps with `secretId`). */
    secret?: (id: string, host: string) => Promise<string>;
    /** Browser-Ask: asked right before each step (batch.ts StepOptions.before). */
    before?: StepOptions['before'];
  }): Promise<BatchOutcome> {
    if (!input.steps.length || input.steps.length > BATCH_MAX) throw new WorkforceError('bad_request', `A batch has 1 to ${BATCH_MAX} steps.`);
    const { session, page, tab } = await this.tabOf(agentId, input.tab, input.use);
    const before = this.mark(session, page);
    takeHeld(session);
    const run = await runSteps(page, input.steps, {
      tab, motion: input.motion ?? DEFAULT_MOTION, pace: input.pace, timeoutMs: this.timeout(), file: (file) => workspaceFile(this.deps.paths.workspace, file), before: input.before,
      ...(input.secret ? { secret: async (id: string, host: string) => {
        const value = await input.secret!(id, host);
        session.hidden.typed(value); // 23.12.2026: found again in split fields the page gives no name (page-secrets.ts)
        return value;
      } } : {}),
      stop: () => (this.takeovers.active(agentId) ? PERSON_USING : undefined),
    });
    const reviewed = await this.review(session, page, before, input.full);
    const held = takeHeld(session); // 25.11.2026: a click or form that would have moved the tab to a site not open yet
    if (held) reviewed.changes = { ...reviewed.changes, text: `${held}\n${reviewed.changes.text}`.trim() };
    return { ...reviewed, ...run, total: input.steps.length };
  }

  /** What the agent last saw of `page` – before steps; review() compares against it. */
  mark(session: Session, page: PageLike): Mark {
    return { url: page.url(), look: session.looks.get(page), pages: new Set(session.context.pages()) };
  }

  /** After steps: settles, follows a tab the steps opened (or the one left when it closed), snapshots and lists the changes. */
  async review(session: Session, page: PageLike, before: Mark, full?: boolean): Promise<Reviewed> {
    await this.settle(page);
    const open = openPages(session);
    const opened = open.filter((candidate) => !before.pages.has(candidate));
    const next = opened[opened.length - 1] ?? (page.isClosed() ? open[open.length - 1] : page);
    if (!next || next.isClosed()) { this.pool.changed(session.agentId); throw new WorkforceError('not_found', 'The tab closed after the action. Open a page again with browser.open.'); }
    this.pool.track(session, next);
    session.active = next;
    this.pool.changed(session.agentId);
    if (next !== page) await this.settle(next);
    let state: PageState;
    try {
      state = await this.state(session, next);
    } catch {
      // The steps ran; only reading the page back failed – it is mid-navigation. Answer with the url and tab (no snapshot),
      // so a submit that went through is not reported as failed. The agent reads it with browser.snapshot once it is there.
      const url = next.url();
      return { tab: this.pool.idOf(session, next), url: session.hidden.redactCodes(url), title: '', snapshot: '', truncated: false,
        changed: true, urlChanged: url !== (before.look?.url ?? before.url),
        changes: { text: 'The page is still loading – browser.snapshot reads it once it is there.', full: false, added: 0, removed: 0 },
        ...(next === page ? {} : { newTab: true as const }) };
    }
    const same = next === page;
    const list = changeList(full || !same ? undefined : before.look, { lines: state.snapshot.split('\n'), url: state.url, title: state.title });
    const changes = list.full ? { ...list, text: [list.text, state.snapshot].filter(Boolean).join('\n') } : list;
    return { ...state, changed: !same || state.url !== before.url || state.snapshot !== before.look?.text, urlChanged: state.url !== before.url, changes, ...(same ? {} : { newTab: true as const }) };
  }

  /** The session and tab of an agent's call (refused while the person has the browser; counts as use). */
  async tabOf(agentId: string, tab?: string, use?: UseContext): Promise<{ session: Session; page: PageLike; tab: string }> {
    this.takeovers.guard(agentId, use);
    const session = await this.pool.session(agentId);
    const page = this.pool.current(session, tab);
    return { session, page, tab: this.pool.idOf(session, page) };
  }

  async screenshot(agentId: string, input: { tab?: string; fullPage?: boolean; use?: UseContext } = {}): Promise<{ data: Uint8Array; mime: string; tab: string; url: string; title: string }> {
    const { session, page, tab } = await this.tabOf(agentId, input.tab, input.use);
    try {
      const mask = await hiddenBoxes(page, session.hidden.known()); // 22.11.2026: card, code and password fields are painted over (page-secrets.ts)
      const data = await page.screenshot({ type: 'jpeg', quality: 70, fullPage: input.fullPage ?? false, scale: 'css', timeout: 20_000, ...(mask.length ? { mask, maskColor: '#000000' } : {}) });
      if (data.byteLength > 8 * 1024 * 1024) throw new WorkforceError('conflict', 'The page screenshot is too large; take a viewport screenshot instead of fullPage.');
      return { data: new Uint8Array(data), mime: 'image/jpeg', tab, url: session.hidden.redactCodes(page.url()), title: session.hidden.redactCodes(await safeTitle(page)) };
    } catch (error) {
      throw translateError(error, undefined);
    }
  }

  /** Update in-memory field values in all live frames, supplementing input capture. */
  async refreshHidden(session: Session, page: PageLike): Promise<void> {
    const frames = page.frames?.() ?? [page];
    await orLate(Promise.all(frames.map(async (frame) => {
      try { session.hidden.learn(await frame.evaluate?.(readHiddenFieldsScript)); } catch { /* navigated or detached */ }
    })), []);
  }

  async extract(agentId: string, input: { tab?: string; css?: string; maxChars?: number; use?: UseContext } = {}): Promise<{ text: string; truncated: boolean; tab: string; url: string; title: string }> {
    const { session, page, tab } = await this.tabOf(agentId, input.tab, input.use);
    await this.refreshHidden(session, page);
    const { shown } = await pageSecrets(page);
    const max = Math.max(500, Math.min(input.maxChars ?? 30_000, 100_000));
    let raw: string;
    try {
      raw = await page.locator(input.css ?? 'body').first().innerText({ timeout: this.timeout() });
    } catch (error) {
      const clean = new Error(session.hidden.redact(error instanceof Error ? error.message : String(error)));
      throw translateError(clean, input.css ? { css: session.hidden.redact(input.css) } : undefined);
    }
    const text = maskDrawnText(session.hidden.redact(raw), shown, PASSWORD_MASK).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const title = await page.title().catch(() => '');
    return { text: text.slice(0, max), truncated: text.length > max, tab, url: session.hidden.redact(page.url()), title: session.hidden.redact(title).slice(0, 300) };
  }

  async tabs(agentId: string, input: { close?: string; activate?: string; use?: UseContext } = {}): Promise<{ tabs: TabInfo[]; downloads: string[] }> {
    this.takeovers.guard(agentId, input.use);
    const session = await this.pool.session(agentId);
    if (input.close) {
      const page = this.pool.page(session, input.close);
      await page.close().catch(() => undefined);
      if (!page.isClosed()) throw new WorkforceError('conflict', `Tab ${input.close} did not close and stays your working tab. Try again.`);
      if (session.active === page) session.active = undefined;
    }
    if (input.activate) {
      const page = this.pool.page(session, input.activate);
      try { await page.bringToFront(); } catch { throw new WorkforceError('conflict', `Could not switch to tab ${input.activate}; your working tab is unchanged. Try again.`); }
      session.active = page;
    }
    if (input.close || input.activate) this.pool.changed(agentId);
    const pages = openPages(session);
    const active = activePage(session, pages);
    const tabs = await Promise.all(pages.map(async (page) => ({ tab: this.pool.idOf(session, page), url: session.hidden.redactCodes(page.url()), title: session.hidden.redactCodes(await safeTitle(page)), active: page === active })));
    return { tabs, downloads: [...session.downloads] };
  }

  // ------------------------------------------------------------------ runtime-only reads for the vault (never logged)

  /** The value of the element `ref` (a field's value, else its text) and the page's host – for browser.save_secret. */
  async fieldValue(agentId: string, input: { tab?: string; ref: string; use?: UseContext }): Promise<{ host: string; value: string; password: boolean }> {
    const { page } = await this.tabOf(agentId, input.tab, input.use);
    const read = await readField(locate(page, { ref: input.ref }), this.timeout());
    return { host: hostOf(page.url()), ...read };
  }

  /** The 2FA setup keys the page shows (otpauth links first) – for browser.save_totp. */
  async setupKeys(agentId: string, input: { tab?: string; use?: UseContext } = {}): Promise<{ host: string; keys: TotpParams[] }> {
    const { page } = await this.tabOf(agentId, input.tab, input.use);
    const links = page.evaluate ? await page.evaluate(OTPAUTH).catch(() => []) : [];
    const [snapshot, body] = await Promise.all([
      page.ariaSnapshot({ mode: 'ai', timeout: 5000 }).catch(() => ''),
      page.locator('body').first().innerText({ timeout: 5000 }).catch(() => ''),
    ]);
    const found = Array.isArray(links) ? links.filter((value): value is string => typeof value === 'string' && value.length <= 4096) : [];
    return { host: hostOf(page.url()), keys: findSetupKeys([snapshot, body, ...found].join('\n')) };
  }

  // ------------------------------------------------------------------ the live view's port (view.ts)

  isOpen(agentId?: string): boolean { return this.pool.isOpen(agentId); }
  agents(): string[] { return this.pool.agents(); }
  onChange(listener: (agentId: string, why: BrowserChange) => void): () => void { return this.pool.onChange(listener); }
  viewOf(agentId: string): ViewSession | undefined { return this.pool.viewOf(agentId); }
  close(agentId?: string): Promise<void> { return this.pool.close(agentId); }

  // ------------------------------------------------------------------ page state

  private async state(session: Session, page: PageLike): Promise<PageState> {
    let snapshot: { text: string; truncated: boolean };
    try { snapshot = await snapshotText(page); } catch (error) { throw translateError(error, undefined); }
    const secrets = await pageSecrets(page, session.hidden.known());
    session.hidden.learn([...secrets.values, ...secrets.groups, ...secrets.shown.map((code) => [...code])]);
    // BEFUND §6: card, code and password fields in every frame; a split code first, while its boxes still show what they hold
    const text = session.hidden.redactCodes(maskPasswords(maskCodes(snapshot.text, secrets, session.hidden.known()), secrets.values));
    const url = session.hidden.redactCodes(page.url());
    const title = session.hidden.redactCodes(await safeTitle(page));
    session.looks.set(page, { lines: text.split('\n'), text, url, title });
    const state: PageState = { tab: this.pool.idOf(session, page), url, title, snapshot: text, truncated: snapshot.truncated };
    if (isHumanCheck(state)) state.humanCheck = true;
    return state;
  }

  private timeout(): number { return this.deps.actionTimeoutMs ?? 10_000; }

  /** Waits for the page to settle after an action (navigation or DOM update), bounded. */
  private async settle(page: PageLike): Promise<void> {
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => undefined);
    const ms = this.deps.settleMs ?? 400;
    if (ms > 0) await new Promise<void>((resolve) => { const timer = setTimeout(resolve, ms); (timer as { unref?: () => void }).unref?.(); });
  }
}

/** Evaluated in the page (a string: the runtime has no DOM types): otpauth: links and values. */
const OTPAUTH = "Array.from(document.querySelectorAll('a[href],input,textarea,[data-otpauth],img[alt]'), (el) => [el.getAttribute('href'), el.value, el.getAttribute('data-otpauth'), el.getAttribute('alt')]).flat().filter((value) => typeof value === 'string' && /^otpauth:/i.test(value.trim())).slice(0, 20)";
