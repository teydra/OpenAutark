// B-078 (D6): phone use through the Autark Android app – no ADB, no cable. The app's own use socket attaches
// (phoneUse.attach, rpc/handlers/phone-use.ts) and hears `phoneUse.request` for its device only; this driver sends one
// request per step on the bus, with the run (`job`) and the agent's name (`by`), and waits for its phoneUse.reply (20 s,
// a question APP_PHONE_ASK_TIMEOUT_MS, or the run's cancel). The serial of an app phone is its device id. On the phone
// an AccessibilityService reads nothing until a request asks, and a bubble names the agent while it acts (feedback
// 16.11.2026 F16, apps/android phoneuse/*): the person's Pause holds until Continue, their ✕ ends it for the job; their
// own taps and typing change nothing (owner 20.11.2026) – my next look shows the screen as it is. `say` puts the AI's
// line or question (✓ / ✕) in the bubble. `open` with `app` opens an app by the name under its icon (Konrad 19.11.2026
// guessed SimplySign's package twice). An app below the update floor (0.3.21: before 0.3.15 no `say`, before 0.3.18 no
// open by name) gets no words of its own – its refusal reaches the AI as it is (Einfach-Runde 2, 30.11.2026).
// `say` with buttons (owner 19.11.2026) puts the AI's own labels there. When a run that used a phone is over
// (run.upserted with its end), that phone hears 'done' and its bubble goes at once instead of lingering (owner 19.11.:
// "sehe ich immer noch, dass sie gerade mein Handy verwendet, obwohl sie schon längst aufgehört hat").
// The phone's refusals reach the AI in its own words. A type step brings back what the field reads afterwards (`text`): extra words show at once.
// status and logcat (3.1.31, app-maintenance.ts) ride the same request, read-only: maintainStep; notifications and their actions (3.1.216, notifications.ts): notifyStep; an agent's own code (18.1.3, script.ts): codeStep; a Moonwalk job (18.1.41, moon-run.ts): moon.
// useOf tells the rest of the runtime (RuntimeServices.phones) whether an app phone is attached and its phone use on.
// A phone found locked (2.1.98) says so in a step's answer (`relock`): it gets life signs (`alive`, relock.ts) until its run is really over.
// Owns: the attached phones, the request/answer pairing (its waiting steps: shared/flow/pending.ts), the runs that used each phone, and turning answers into PhoneDriver values.
// Never: reaches a phone that is not attached, or keeps a request beyond its timeout.

import { randomBytes } from 'node:crypto';
import type { Bus } from '../bus.ts';
import type { Device } from '../../shared/model/devices.ts';
import { PHONE_BUTTON_MAX, type PhoneUseAttach, type PhoneUseOp, type PhoneUseReply } from '../../shared/api/methods-phone.ts';
import { WorkforceError, type ErrorCode } from '../../shared/errors.ts';
import { pendingCalls, type PendingCalls } from '../../shared/flow/pending.ts'; // Einfach-Runde 2: the one request/answer block
import { realTimers } from '../flow/timers.ts';
import { PHONE_SWITCH } from '../devices/comm-only.ts';
import { phoneLink } from './link.ts';
import { isShow } from './adb-args.ts';
import { entriesOf, forApp, openedOf, placeOf } from './entries.ts';
import { entriesOfIphone, isIphone, NEEDS_IPHONE_APP } from './iphone-entries.ts';
import { SETTINGS_PAGES } from './settings-pages.ts';
import { NEEDS_BUBBLE_APP, NEEDS_MOON_APP, NEEDS_RECORD_APP, NEEDS_SHORTCUTS_APP, tooOldFor, tooOldForShow } from './old-app.ts';
import { ENDED, HeldPhones } from './relock.ts';
import type { PhoneApp, PhoneDriver, PhoneEntries, PhoneExpect, PhoneOpened, PhoneOpenTarget, PhonePressed, PhoneState, PhoneSaid, PhoneShot, PhoneStepOptions, PhoneStroke, PhoneTouched, PhoneTree } from './driver.ts';
import { MAX_POINTS, MAX_STROKES, RECORD_SECONDS, RECORD_WAIT_MS, REPLAY_MAX_MS, type RawRecording } from '../secrets/input-sequence.ts';
import { recordingOf } from './recording-of.ts';
export { recordingOf } from './recording-of.ts';
import { renderDump, screenOf, type PhoneDevice, type PhoneNode } from './uiautomator.ts';
import { BubbleInputs, takesBubble, type BubbleInputDeps } from './bubble-input.ts';
import { sayButtons, sayLine } from './bubble-text.ts';
import { phoneAway, phoneGone, phoneLate } from './late.ts';

export const APP_PHONE_TIMEOUT_MS = 20_000;
/** A question in the bubble: the phone waits 60 s for ✓ or ✕, plus the way there and back. */
export const APP_PHONE_ASK_TIMEOUT_MS = 75_000;
/** The most of a field's text a type step brings back (the app cuts it to this too). */
export const FIELD_MAX = 300;
const ANDROID_NODE_MAX = 1500; // the app stops walking here (ScreenTree.java): a reply this long may be cut, however few rows render

/** What the phone says when phone use is not on yet (it shows the enable notification itself). */
export const PHONE_USE_OFF = 'Phone use is off on this phone. The app showed the person a notification "Let the AI use this phone"; one tap opens Android\'s Accessibility settings (an app from outside the Play Store first needs Settings › Apps › Autark › ⋮ › Allow restricted settings). I try again once it is on.';

/** Without `lines` no line is taken: the bubble says the PC is not taking them. */
const NO_LINES: Pick<BubbleInputDeps, 'tell' | 'post'> = { tell: async () => 'held', post: () => undefined };

/** How many running jobs the driver remembers per phone use (a run that never reports its end drops out first). */
const JOBS_KEPT = 64;

export interface AppPhonesDeps {
  bus: Pick<Bus, 'on' | 'emit'>;
  /** Durable device inventory, including paired phones before they reconnect. */
  devices(): Device[];
  /** Where a line typed into the bubble goes: the run's turn, else the chat (bubble-input.ts lineDeps); without it no line is taken. */
  lines?: Pick<BubbleInputDeps, 'tell' | 'post' | 'announce'>;
  timeoutMs?: number;
  idleMs?: number;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}

interface Attached { model?: string; screen?: { width: number; height: number }; ready: boolean; sockets: number }
/**
 * What a step waiting for its phone keeps: the phone asked (only it may answer), the run it belongs to, how many of that
 * phone's sockets had ended when it went out (a timeout then names a drop meanwhile) and whether it changes the phone.
 */
interface Step { deviceId: string; job?: string; drops: number; acts: boolean; files?: boolean }

/** Steps that only read the phone: repeating one changes nothing on it. */
const READS: ReadonlySet<PhoneUseOp> = new Set(['ui_tree', 'screenshot', 'state', 'status', 'logcat', 'notifications', 'shortcuts']);

/** Appended where the PC refuses before anything left for the phone. */
const NOT_SENT = 'The step was not sent.';

/** Without a phone step of its run for this long (and none waiting), the phone hears 'done' – the AI is thinking or finished (owner 24.11.2026). */
export const PHONE_IDLE_MS = 15_000;
/** How long a life sign waits for its answer; the next one comes anyway. */
const ALIVE_MS = 6_000;

const KNOWN: ReadonlySet<string> = new Set(['bad_request', 'not_found', 'forbidden', 'conflict', 'unavailable', 'timeout', 'cancelled', 'rate_limited']);

export class AppPhones implements PhoneDriver {
  private readonly deps: AppPhonesDeps;
  private revision = 0;
  private readonly disconnected = new Map<string, string | undefined>();
  /** A dropped socket does not make its phone unmanaged for screenshots. */
  get attachmentRevision(): number { return this.revision; }
  /** The paired phones whose app is not attached now. */
  private away(): Device[] {
    return this.deps.devices().filter(({ id, kind, self, status, revokedAt }) => kind === 'phone' && !self && status !== 'revoked' && revokedAt == null && !this.attached.has(id));
  }
  /** This paired phone (none named: one of them) is offline, the word phone.status has for it (list.ts), or its link just ended: ADB has no answer for it (drivers.ts). */
  offline(serial?: string): boolean { return this.away().some(({ id, status }) => (!serial || id === serial) && (status === 'offline' || this.disconnected.has(id))); }
  *disconnectedModels(): Iterable<string | undefined> {
    yield* this.disconnected.values();
    // After restart a paired phone has only an editable name, so its hardware model is unknown.
    for (const { id } of this.away()) if (!this.disconnected.has(id)) yield undefined;
  }
  /** Paired phones with agents off whose app is not attached, by their last hardware model (unknown: undefined): ADB on their cable is refused too (drivers.ts appsFor). */
  *offModels(): Iterable<string | undefined> { for (const { id, commOnly } of this.away()) if (commOnly) yield this.disconnected.get(id); }

  private readonly attached = new Map<string, Attached>();
  /** The steps waiting for their phone (shared/flow/pending.ts); a step that ends lets its run's phone hear 'done' soon. */
  private readonly steps: PendingCalls<Step>;
  /** Runs that sent a step, and the phones they used: each hears 'done' when its run ends. */
  private readonly jobs = new Map<string, Set<string>>();
  /** The runs that hold a phone and the person's lines from its bubble (bubble-input.ts, 3.4.13). */
  readonly inputs: BubbleInputs;
  /** Keep the person's Stop in reach between model calls. Another job must not replace the pill. */
  private readonly moonJobs = new Map<string, { job: string; lost: boolean }>();

  holdMoon(device: string, job: string): () => void {
    if (this.moonJobs.has(device) || [...this.jobs].some(([run, devices]) => devices.has(device) && this.inputs.holds(run, device))) {
      throw new WorkforceError('conflict', 'An agent is using this phone. Wait until it has finished, then start Moonwalk.');
    }
    this.moonJobs.set(device, { job, lost: false });
    return () => {
      if (this.moonJobs.get(device)?.job !== job) return;
      this.moonJobs.delete(device);
      this.inputs.finished(job);
      this.idleSoon(job);
    };
  }

  private readonly idle = new Map<string, unknown>();
  /** The phones a run works on although they were found locked: kept past the idle 'done'. */
  private readonly held: HeldPhones;
  /** How often a socket of each phone ended (task_fcse84jh): a step that sees the count change while it waits names the drop. */
  private readonly drops = new Map<string, number>();
  private readonly offs: Array<() => void>;

  constructor(deps: AppPhonesDeps) {
    this.deps = deps;
    this.inputs = new BubbleInputs({ ready: (deviceId) => this.useOf(deviceId) === 'on', ...(deps.lines ?? NO_LINES) });
    this.held = new HeldPhones(deps.timers ?? realTimers);
    this.steps = pendingCalls<Step>({
      timers: deps.timers ?? realTimers,
      timeout: (step, ms) => new WorkforceError('timeout', phoneLate(ms, (this.drops.get(step.deviceId) ?? 0) !== step.drops, step.acts)),
      settled: ({ job }) => { if (job) this.idleSoon(job); },
    });
    this.offs = [
      deps.bus.on('phoneUse.attached', (event) => this.attach(event)),
      deps.bus.on('phoneUse.reply', (reply) => this.answer(reply)),
      deps.bus.on('run.upserted', (run) => { if (ENDED.has(run?.status)) { this.finished(run.id, true); this.inputs.finished(run.id); } }),
    ];
  }

  stop(): void {
    for (const off of this.offs.splice(0)) off();
    this.held.close();
    this.steps.close(new WorkforceError('unavailable', 'Autark is shutting down.'));
    for (const job of [...this.idle.keys()]) this.unidle(job);
  }

  /** True when an app phone with this serial (device id) is attached. */
  has(serial: string | undefined): boolean { return Boolean(serial && this.attached.has(serial)); }

  /** The reported hardware model, not the user-editable linked device name. */
  hardwareModel(serial: string): string | undefined { return this.attached.get(serial)?.model; }

  /** The attached app phones' serials. */
  serials(): string[] { return [...this.attached.keys()]; }

  async available(): Promise<boolean> { return this.attached.size > 0; }

  /** Phone use on an app phone now (RuntimeServices.phones, contracts/phones.ts): on, off, or undefined while it is not attached. */
  useOf(deviceId: string): 'on' | 'off' | undefined {
    const entry = this.attached.get(deviceId);
    return entry ? (entry.ready ? 'on' : 'off') : undefined;
  }

  async devices(): Promise<PhoneDevice[]> {
    const names = new Map(this.deps.devices().map((device) => [device.id, device.name]));
    const off = new Set(this.deps.devices().filter((device) => device.commOnly).map((device) => device.id)); // agents off there: ADB on its cable is refused too (drivers.ts appsFor)
    return [...this.attached].map(([serial, entry]) => ({
      serial, state: off.has(serial) ? 'agents off' : entry.ready ? 'device' : 'phone use off', model: entry.model ?? names.get(serial), transport: 'autark-app',
    }));
  }

  async screenshot(serial?: string, step?: PhoneStepOptions): Promise<PhoneShot> {
    const device = this.pick(serial);
    const shot = await this.ask(device, 'screenshot', step?.bubble ? { bubble: true } : {}, step) as { data?: unknown; mime?: unknown; width?: unknown; height?: unknown; screen?: { width?: unknown; height?: unknown }; bubble?: unknown; woke?: unknown };
    if (typeof shot?.data !== 'string' || !shot.data) throw new WorkforceError('unavailable', 'The phone sent no screenshot.');
    if (step?.bubble && shot.bubble !== true) throw new WorkforceError('unavailable', NEEDS_BUBBLE_APP);
    const width = num(shot.width);
    const screen = { width: num(shot.screen?.width) || width, height: num(shot.screen?.height) || num(shot.height) };
    return { serial: device, data: Buffer.from(shot.data, 'base64'), mime: typeof shot.mime === 'string' ? shot.mime : 'image/jpeg', width, height: num(shot.height), scale: width ? screen.width / width : 1, screen, ...woke(shot) };
  }

  async state(serial?: string, step?: PhoneStepOptions, aside = false): Promise<PhoneState> {
    const device = this.pick(serial);
    const sample = await this.ask(device, 'state', { aside, ...(step?.waiting ? { waiting: true } : {}) }, step, 6_000)
      .catch(tooOldFor('state', 'This version of Autark cannot wait for the screen on this phone.')) as { interactive?: unknown; locked?: unknown; biometric?: unknown; pkg?: unknown; title?: unknown; wrote?: unknown } | undefined;
    if (typeof sample?.interactive !== 'boolean' || typeof sample.locked !== 'boolean' || typeof sample.biometric !== 'boolean') {
      throw new WorkforceError('unavailable', 'The phone did not report its screen state.');
    }
    const pkg = str(sample.pkg, 200);
    return { serial: device, interactive: sample.interactive, locked: sample.locked, biometric: sample.biometric, ...(sample.wrote === true ? { wrote: true as const } : {}), ...(pkg ? { front: { pkg, title: str(sample.title, 200) } } : {}) };
  }

  /** The same read-only 'state' step with `place`: also whether the front is the home screen and which app an open would start; the person's bubble
   *  line stays for my next wait. An app before that ignores the extra words and an iPhone has no such step: there a package or a name stands for itself. */
  async appFor(serial?: string, open?: { app?: string; package?: string }, step?: PhoneStepOptions): Promise<PhoneApp | undefined> {
    const named = open?.package ? { package: open.package } : open?.app ? { app: open.app } : {};
    const seen = isIphone(this.hardwareModel(this.pick(serial))) ? undefined : await this.ask(this.pick(serial), 'state', { aside: false, place: true, ...named }, step, 6_000) as { pkg?: unknown; title?: unknown; home?: unknown; target?: { pkg?: unknown; title?: unknown } } | undefined;
    const target = str(seen?.target?.pkg, 200);
    if (target) return { pkg: target, label: str(seen?.target?.title, 200) };
    if (open?.package) return { pkg: open.package };
    if (open?.app) return { pkg: `name:${open.app.trim().toLowerCase()}`, label: open.app.trim() };
    const pkg = str(seen?.pkg, 200);
    return pkg ? { pkg, label: str(seen?.title, 200), ...(seen?.home === true ? { home: true as const } : {}) } : undefined;
  }

  async uiTree(serial?: string, step?: PhoneStepOptions): Promise<PhoneTree> {
    const device = this.pick(serial);
    const args = { ...(step?.passive ? { passive: true } : {}), ...(step?.bubble ? { bubble: true } : {}) };
    const tree = await this.ask(device, 'ui_tree', args, step) as { nodes?: unknown; screen?: { width?: unknown; height?: unknown }; bubble?: unknown };
    if (step?.bubble && tree?.bubble !== true) throw new WorkforceError('unavailable', NEEDS_BUBBLE_APP);
    const sent = Array.isArray(tree?.nodes) ? tree.nodes : [];
    const nodes = sent.slice(0, 3000).map(safeNode);
    const rendered = renderDump(nodes);
    const screen = tree?.screen && num(tree.screen.width) ? { width: num(tree.screen.width), height: num(tree.screen.height) } : screenOf(nodes);
    return { serial: device, text: rendered.text, count: rendered.count, truncated: rendered.truncated || sent.length >= ANDROID_NODE_MAX, nodes, ...(screen ? { screen } : {}) };
  }

  /** With `bubble` a step of its own: an app that does not know it touches nothing, never the app under the bubble. */
  async tap(serial: string | undefined, x: number, y: number, step?: PhoneStepOptions): Promise<PhoneTouched> {
    return woke(await this.ask(this.pick(serial), step?.bubble ? 'bubble_tap' : 'tap', { x: Math.round(x), y: Math.round(y) }, step)
      .catch(tooOldFor('bubble_tap', `${NEEDS_BUBBLE_APP} Nothing was touched.`)));
  }

  async swipe(serial: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }, durationMs = 400, step?: PhoneStepOptions, via?: Array<{ x: number; y: number }>): Promise<PhoneTouched> {
    const between = via?.length ? { via: via.flatMap((point) => [Math.round(point.x), Math.round(point.y)]) } : {};
    return woke(await this.ask(this.pick(serial), 'swipe', { x1: Math.round(from.x), y1: Math.round(from.y), x2: Math.round(to.x), y2: Math.round(to.y), durationMs, ...between }, step));
  }

  /** What the field reads after typing (`text`, cut on the phone) when the app tells it. */
  async type(serial: string | undefined, value: string, step?: PhoneStepOptions): Promise<string | undefined> {
    const result = await this.ask(this.pick(serial), 'type', { text: value }, step) as { text?: unknown } | undefined;
    return typeof result?.text === 'string' ? result.text.slice(0, FIELD_MAX) : undefined;
  }

  async key(serial: string | undefined, name: string, step?: PhoneStepOptions): Promise<PhonePressed> {
    const asked = this.ask(this.pick(serial), 'key', { key: name }, step);
    const result = await (isShow(name) ? asked.catch(tooOldForShow) : asked) as Record<string, unknown> | undefined;
    const key = typeof result?.key === 'string' ? result.key : name;
    const told = (['dark', 'already', 'noCode', 'open'] as const).filter((word) => result?.[word] === true);
    return told.length ? { key, ...Object.fromEntries(told.map((word) => [word, true])) } : key;
  }

  async open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const url = target.url ? phoneLink(target.url) : undefined;
    if (target.shortcut?.kind === 'place') { // the state is asked with `place`: what the person wrote stays for my next wait
      const device = this.pick(serial); await this.key(device, target.shortcut.place, step);
      return placeOf(target.shortcut.place, async () => this.ask(this.pick(device), 'state', { aside: false, place: true }, step, 6_000));
    }
    const args = target.iphone !== undefined ? { shortcut: { id: target.iphone } } : target.shortcut ? { shortcut: forApp(target.shortcut) } : { ...(url ? { url } : {}), ...(target.package ? { package: target.package } : {}), ...(target.app ? { app: target.app } : {}) };
    return openedOf(await this.ask(this.pick(serial), 'open', args, step).catch(tooOldFor('open', NEEDS_IPHONE_APP)), url ?? target.package ?? target.app ?? '');
  }

  /** What the app can start on its phone: it is asked for every settings page there is, and answers with those it has. */
  async entries(serial?: string, step?: PhoneStepOptions): Promise<PhoneEntries> {
    const asked = (args: Record<string, unknown>) => this.ask(this.pick(serial), 'shortcuts', args, { signal: step?.signal, job: step?.job });
    return isIphone(this.hardwareModel(this.pick(serial))) ? entriesOfIphone(asked({})) : entriesOf(await asked({ actions: SETTINGS_PAGES.map((page) => page.action) }).catch(tooOldFor('shortcuts', NEEDS_SHORTCUTS_APP)));
  }

  /** My line in the bubble (until the next one or the job's end); with `buttons` a question – the tapped label ('yes'
   *  for ✓, 'no' for ✕), 'none' after the phone's 60 s, or `wrote` when they typed instead. `ask` goes along, so an app
   *  before buttons shows ✓ and ✕. */
  async say(serial: string | undefined, value: string, buttons: string[] | undefined, step?: PhoneStepOptions): Promise<PhoneSaid> {
    const line = sayLine(value);
    if (!line) throw new WorkforceError('bad_request', 'phone.say needs a text.');
    const device = this.pick(serial);
    const labels = buttons === undefined ? undefined : sayButtons(buttons);
    const asks = labels !== undefined;
    const own = labels?.length && !(labels.length === 1 && labels[0] === '✓') ? { buttons: labels } : {};
    const result = await this.ask(device, 'say', { text: line, ...(asks ? { ask: true, ...own } : {}) }, step, asks ? APP_PHONE_ASK_TIMEOUT_MS : undefined) as { answer?: unknown; wrote?: unknown } | undefined;
    if (!asks) return { serial: device };
    if (result?.wrote === true) return { serial: device, wrote: true };
    const answer = typeof result?.answer === 'string' && result.answer ? sayLine(result.answer, PHONE_BUTTON_MAX) : 'none';
    return { serial: device, answer };
  }

  /** Input secrets (owner 06.12.2026): the phone's recording state until the person's ✓ – their own touches in the app
   *  in front, each passed on to it – and what it reports: screen, app, the touches with the element under each, the
   *  clickable boxes. The phone's 'cancelled' (✕) and 'timeout' come back as they are. Never logged. */
  async record(serial: string | undefined, step?: PhoneStepOptions): Promise<RawRecording & { serial: string }> {
    const device = this.pick(serial);
    // One recording per phone (09.12.2026: two calls ended each other): the phone holds the one open recording and refuses a
    // second at once ('conflict', RecordSession.ALREADY_OPEN) – its answer is the rule, also for a second PC.
    const raw = await this.ask(device, 'record', { seconds: RECORD_SECONDS }, step, RECORD_WAIT_MS)
      .catch(tooOldFor('record', `${NEEDS_RECORD_APP} Nothing was recorded.`)) as Record<string, unknown> | undefined;
    return { serial: device, ...recordingOf(raw) };
  }

  /** One replay of strokes: the phone checks `expect` first and touches nothing when it does not hold. */
  async gesture(serial: string | undefined, strokes: PhoneStroke[], expect: PhoneExpect, step?: PhoneStepOptions): Promise<{ dark?: boolean }> {
    const device = this.pick(serial);
    const end = Math.max(0, ...strokes.map((stroke) => stroke.t + stroke.d));
    if (!strokes.length || strokes.length > MAX_STROKES || end > REPLAY_MAX_MS) throw new WorkforceError('bad_request', `A replay holds 1–${MAX_STROKES} strokes and lasts at most ${REPLAY_MAX_MS / 1000} s. Nothing was touched.`);
    const args = { strokes: strokes.map((stroke) => ({ t: Math.round(stroke.t), d: Math.max(1, Math.round(stroke.d)), points: stroke.points.slice(0, MAX_POINTS).flatMap((point) => [Math.round(point.x), Math.round(point.y)]) })),
      expect: { ...(expect.pkg ? { pkg: expect.pkg } : {}), ...(expect.locked !== undefined ? { locked: expect.locked } : {}), width: expect.width, height: expect.height, ...(expect.rotation !== undefined ? { rotation: expect.rotation } : {}) }, durationMs: end };
    const result = await this.ask(device, 'gesture', args, step, Math.max(this.deps.timeoutMs ?? APP_PHONE_TIMEOUT_MS, end + 8_000))
      .catch(tooOldFor('gesture', `${NEEDS_RECORD_APP} Nothing was touched.`)) as { dark?: unknown } | undefined;
    return result?.dark === true ? { dark: true } : {};
  }

  fileStep(serial: string | undefined, args: Record<string, unknown>, step?: PhoneStepOptions, limitMs?: number): Promise<unknown> {
    const cleanup = args.action === 'abort' || args.action === 'pause';
    const begin = args.action === 'pull' || args.action === 'push';
    return this.ask(this.pick(serial), 'files', args, { by: step?.by, signal: step?.signal }, limitMs ?? (cleanup ? 3_000 : begin ? 90_000 : undefined));
  }

  /** phone.status / phone.logcat over the link (app-maintenance.ts): read-only, nothing shown on the phone; let_through (prompt-over-adb.ts) names its agent, like the touches it is for; with a `job` the person's ✕ stops it and 'done' reaches the phone like for every step. */
  maintainStep(serial: string | undefined, op: 'status' | 'logcat' | 'let_through', args: Record<string, unknown>, step?: PhoneStepOptions): Promise<unknown> {
    return this.ask(this.pick(serial), op, args, { ...(op === 'let_through' ? { by: step?.by } : {}), signal: step?.signal, job: step?.job });
  }

  async notifyStep(serial: string | undefined, op: 'notifications' | 'notification_action', args: Record<string, unknown>, step?: PhoneStepOptions): Promise<{ serial: string; answer: unknown }> { const device = this.pick(serial); return { serial: device, answer: await this.ask(device, op, args, step) }; }
  async codeStep(serial: string | undefined, args: Record<string, unknown>, limitMs: number, step?: PhoneStepOptions): Promise<{ serial: string; answer: unknown }> { const device = this.pick(serial); return { serial: device, answer: await this.ask(device, 'code', args, step, limitMs) }; }
  async moon(serial: string | undefined, args: Record<string, unknown>, step?: PhoneStepOptions): Promise<unknown> { return this.ask(this.pick(serial), 'moon', args, step).catch(tooOldFor('moon', NEEDS_MOON_APP)); }

  // ---------------------------------------------------------------- internals

  private pick(serial: string | undefined): string {
    if (serial && !this.attached.has(serial)) throw phoneAway(serial);
    if (serial) return serial;
    const all = this.serials();
    if (all.length === 1) return all[0];
    if (all.length > 1) throw new WorkforceError('conflict', `Several phones are connected (${all.join(', ')}); pass one as device.`);
    throw phoneAway();
  }

  /** One step on the phone: the request on the bus, its answer (or the timeout – `limitMs`, else the step limit – / the run's cancel). */
  private ask(deviceId: string, op: PhoneUseOp, args: Record<string, unknown>, step?: PhoneStepOptions, limitMs?: number): Promise<unknown> {
    const off = this.deps.devices().find((device) => device.id === deviceId && device.commOnly);
    if (off) return Promise.reject(new WorkforceError('forbidden', `${off.name} has agents off: ${PHONE_SWITCH}. ${NOT_SENT}`));
    const moon = this.moonJobs.get(deviceId);
    // A reconnected phone may now be on a different screen. Never resume the old job's touches.
    if (moon?.lost && moon.job === step?.job) return Promise.reject(new WorkforceError('unavailable', phoneGone(false)));
    if (moon && moon.job !== step?.job && takesBubble(op, args.passive)) {
      return Promise.reject(new WorkforceError('conflict', 'The person is using Moonwalk on this phone. Wait until it ends.'));
    }
    const by = step?.by; // bubbleName (step.ts) is the one rule for it; the phone cuts it again for an older PC
    const deadline = limitMs ?? this.deps.timeoutMs ?? APP_PHONE_TIMEOUT_MS;
    return this.steps.call((id) => {
      if (step?.job) { this.used(step.job, deviceId); if (takesBubble(op, args.passive)) this.inputs.hold(step.job, deviceId, { agent: step.agent, by, room: step.room }); this.unidle(step.job); }
      this.deps.bus.emit('phoneUse.request', { deviceId, id: id as string, op, args, deadlineMs: deadline, ...(step?.job ? { job: step.job } : {}), ...(by ? { by } : {}), ...(step?.chat ? { chat: step.chat } : {}) }); // goes with the first phone-use minApp ≥ 0.3.49: chat in the request (an older app sends the line there)
    }, {
      id: `pu_${randomBytes(8).toString('hex')}`, meta: { deviceId, ...(step?.job ? { job: step.job } : {}), drops: this.drops.get(deviceId) ?? 0, files: op === 'files', acts: op === 'files' ? args.action === 'finish' && typeof args.sha256 === 'string' : !READS.has(op) && (op !== 'moon' || args.act !== undefined) },
      deadline, signal: step?.signal, stopped: () => new WorkforceError('cancelled', 'Cancelled.'),
    });
  }

  /** A run is `over`, or did without a phone for a while: every phone it used hears 'done' (no answer awaited – an older app's refusal goes nowhere). */
  private finished(job: string | undefined, over = false): void {
    if (!job) return;
    const devices = new Set([...(this.jobs.get(job) ?? []), ...(over ? this.held.over(job) : [])]);
    this.unidle(job);
    this.jobs.delete(job);
    for (const deviceId of devices) {
      if (this.attached.has(deviceId)) this.deps.bus.emit('phoneUse.request', { deviceId, id: `pu_${randomBytes(8).toString('hex')}`, op: 'done', args: over ? { over: true } : {}, job });
    }
  }

  /** One life sign of `job` (relock.ts). No step of it: its meta names no run, so neither the bubble nor 'done' follows from it. */
  private async alive(deviceId: string, job: string): Promise<boolean | undefined> {
    if (!this.attached.has(deviceId)) return undefined;
    if (this.deps.devices().some((device) => device.id === deviceId && device.commOnly)) return false;
    const answer = await this.steps.call<{ relock?: unknown } | undefined>((id) => { this.deps.bus.emit('phoneUse.request', { deviceId, id: id as string, op: 'alive', args: {}, job }); }, {
      id: `pu_${randomBytes(8).toString('hex')}`, meta: { deviceId, drops: this.drops.get(deviceId) ?? 0, acts: false }, deadline: ALIVE_MS,
    });
    return answer?.relock === true;
  }

  private used(job: string, deviceId: string): void {
    const devices = this.jobs.get(job) ?? new Set<string>();
    devices.add(deviceId);
    this.jobs.delete(job);
    this.jobs.set(job, devices); // newest last: the oldest drops out first
    if (this.jobs.size > JOBS_KEPT) this.jobs.delete(this.jobs.keys().next().value as string);
  }

  private unidle(job: string): void {
    const handle = this.idle.get(job);
    if (handle === undefined) return;
    this.idle.delete(job);
    (this.deps.timers ?? realTimers).clear(handle);
  }

  /** A step of this run ended: when no other step of it waits and none follows within PHONE_IDLE_MS, the phone hears 'done'. */
  private idleSoon(job: string): void {
    this.unidle(job);
    if ([...this.moonJobs.values()].some((one) => one.job === job) || this.steps.waiting().some(({ meta }) => meta.job === job)) return;
    this.idle.set(job, (this.deps.timers ?? realTimers).set(() => {
      this.idle.delete(job);
      // A personal job reaches idle only after release and its last bubble line. No run.upserted will end its relock hold.
      const personal = job.startsWith('moonwalk:');
      if (personal) this.inputs.finished(job);
      this.finished(job, personal);
    }, this.deps.idleMs ?? PHONE_IDLE_MS));
  }

  private answer(reply: PhoneUseReply & { deviceId: string }): void {
    const asked = this.steps.metaOf(reply?.id);
    if (!asked || asked.deviceId !== reply.deviceId) return; // only the phone that was asked answers its request
    if (reply.error) {
      const code = reply.error.code === 'off' ? 'unavailable' : KNOWN.has(reply.error.code) ? reply.error.code : 'conflict';
      // 'off' keeps the phone's own reason (no consent yet, a build without phone use) – only its bare "off" becomes PHONE_USE_OFF.
      const said = typeof reply.error.message === 'string' ? reply.error.message.trim() : '';
      const obsolete = this.steps.metaOf(reply.id)?.files && (/^Phone use is off|phone-use disclosure|Unknown step files/i.test(said));
      const message = obsolete ? 'This version of Autark cannot use shared files on this phone.' : reply.error.code === 'off'
        ? (!said || said.startsWith('Phone use is off') ? PHONE_USE_OFF : said.slice(0, 300))
        : String(reply.error.message ?? 'The phone refused this step.').slice(0, 300);
      this.steps.refuse(reply.id, new WorkforceError(code as ErrorCode, message, reply.error.code === 'off' ? { details: { filesOff: true } } : reply.error.code === 'ended' || reply.error.code === 'paused' ? { details: { [reply.error.code]: true } } : {}));
      return;
    }
    const { deviceId, job } = asked;
    if (job && (reply.result as { relock?: unknown } | undefined)?.relock === true) this.held.hold(deviceId, job, () => this.alive(deviceId, job));
    this.steps.answer(reply.id, reply.result);
  }

  private attach(event: PhoneUseAttach & { deviceId: string; on: boolean }): void {
    this.revision++;
    const current = this.attached.get(event.deviceId);
    if (!event.on) {
      if (!current) return;
      current.sockets--;
      this.drops.set(event.deviceId, (this.drops.get(event.deviceId) ?? 0) + 1); // a waiting step's timeout names the drop
      if (current.sockets > 0) return;
      this.disconnected.set(event.deviceId, current.model);
      this.attached.delete(event.deviceId);
      const moon = this.moonJobs.get(event.deviceId);
      if (moon) moon.lost = true;
      this.steps.close((step) => new WorkforceError('unavailable', phoneGone(step.acts)), (step) => step.deviceId === event.deviceId && !step.files);
      return;
    }
    this.disconnected.delete(event.deviceId);
    this.attached.set(event.deviceId, {
      model: event.model ?? current?.model, screen: event.screen ?? current?.screen, ready: event.ready ?? current?.ready ?? false, sockets: (current?.sockets ?? 0) + 1,
    });
  }
}

/** Text cut to `max`; a pair half left at the end (cut here or already on the phone) goes. */
const str = (value: unknown, max = 300) => (typeof value === 'string' ? value.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') || undefined : undefined);
const woke = (value: unknown): { woke?: true } => ((value as { woke?: unknown } | undefined)?.woke === true ? { woke: true } : {});
const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);

/** One node of the phone's tree (apps/android phoneuse/ScreenTree) as uiautomator.ts renders it: order and parents checked. */
export function safeNode(value: unknown, index: number): PhoneNode {
  const node = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const parent = Number.isInteger(node.parent) && (node.parent as number) >= 0 && (node.parent as number) < index ? node.parent as number : -1;
  const b = Array.isArray(node.bounds) && node.bounds.length === 4 && node.bounds.every((n) => Number.isFinite(n)) ? node.bounds.map((n) => Math.round(n as number)) : undefined;
  const out: PhoneNode = { index, depth: Number.isInteger(node.depth) ? Math.max(0, node.depth as number) : 0, parent };
  const fields: Array<[keyof PhoneNode, unknown]> = [
    ['text', str(node.text)], ['desc', str(node.desc)], ['id', str(node.id, 200)], ['cls', str(node.cls, 80)], ['pkg', str(node.pkg, 200)],
    ['clickable', flag(node.clickable)], ['scrollable', flag(node.scrollable)], ['checkable', flag(node.checkable)], ['checked', flag(node.checked)],
    ['enabled', flag(node.enabled)], ['focused', flag(node.focused)], ['selected', flag(node.selected)], ['password', flag(node.password)],
  ];
  for (const [key, field] of fields) if (field !== undefined) (out as unknown as Record<string, unknown>)[key] = field;
  if (b && b[2] > b[0] && b[3] > b[1]) out.bounds = [b[0], b[1], b[2], b[3]];
  return out;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}
