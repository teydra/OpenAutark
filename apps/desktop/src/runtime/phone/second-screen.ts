// The layer that lets an agent work on a second screen of an Android phone while the person keeps theirs (2.1.98; owner 22.12.2026: "Somit
// könnte die KI auf dem Handy arbeiten, ohne den User zu nerven"). In front of the merged driver (drivers.ts); a step follows
// the last phone.open by that agent in that chat. Where there is no second screen, the app opens in front of the person with
// the reason in the answer, unless the agent required a second screen.
// Needs Android 14 and ADB via the phone's Autark app or this PC (drivers.ts adbLink). Even locked, the phone keeps its
// display off (measured on Android 14, 16 and 17). Nothing here can unlock it.
// The rules, because a step that lands on the wrong screen types into the person's work:
//  - A step never slides over to the person's screen by itself. When the second screen ended (cable, idle, crash, stopped run), the next
//    acting step is refused; a reading one says so once. With screen "second" no step reverts to main in this turn.
//  - Only the agent moves them there: phone.open with screen "main", or the key wake on a locked phone, whose lock screen it wants to see.
//  - The person ended it from its notification: this run keeps off the phone.
//  - Their switches (agents off, phone use off) are asked before each step here as before any other.
//  - Only in Trust AI (Full Autark is that too). In Secure mode, or when the mode cannot be read, an agent has no second screen: on their own
//    screen the person sees it and can stop it (owner, 23.12.2026). The mode is the company's whose agent works, asked again at every step.
//  - Autark's own app runs there as any other. The display's name says whose agent it is (companySign): the app shows that company only.
// Owns: which step goes to which screen, one screen per agent and chat, its end. Never: the wire to the helper, or how a phone is found.

import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { idleStop, type IdleStop } from '../../shared/flow/lazy.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { AdbPhone } from './adb.ts';
import type { PhoneApp, PhoneDriver, PhoneEntry, PhoneOpened, PhoneOpenTarget, PhoneSecondScreen, PhoneShot, PhoneState, PhoneStepOptions, PhoneTree } from './driver.ts';
import type { PhoneAdbLink } from './drivers.ts';
import { phoneLink } from './link.ts';
import { OWN_APP } from './old-app.ts';
import { secondOnly } from './second-only.ts';
import { openEntry, type EntryOpened } from './second-screen-entry.ts';
import { helperFile, PhoneDisplay } from './second-screen-helper.ts';
import { keyThere, PHONE_KEYS, point } from './second-screen-input.ts';
import { parseDump, renderDump, screenOf } from './uiautomator.ts';

/** Android 14: the first that can leave the person's screen on top and in focus (OWN_FOCUS, STEAL_TOP_FOCUS_DISABLED). On 13 the same
 *  display would take the keyboard from under their fingers. */
const MIN_SDK = 34;
const IDLE_MS = 10 * 60_000;
/** A phone whose second screen did not start is not asked again at every open. */
const REST_MS = 5 * 60_000;
/** Text arrives key by key: on an emulator a letter took 55 ms at rest and half a second while it drew the person's screen (23.12.2026). */
const LETTER_MS = 600;
const SHOT_EDGE = 1600;
/** Through the meeting server, whose day is limited: about half the bytes, and text still reads. */
const SHOT_EDGE_FAR = 1120;
/** Ended screens whose reason nobody has read yet. */
const KEPT = 100;

const WHERE = 'the agent\'s second screen, not the one the person holds';
const AGAIN = 'phone.open opens the app again.';
const SECURE = 'In Secure mode an agent works only on the screen the person holds, where they see it and can stop it.';
const SECURE_NOW = 'The second screen was closed: the company is in Secure mode now, and there an agent works only on the screen the person holds.';
const OLD_APP = 'The Autark app on this phone needs its update first: from then on it runs on a second screen too.';
const DISMISSED = 'The person ended the second screen from its notification. I leave the phone alone for the rest of this turn and tell them what is still open.';
const NO_ADB = 'A second screen needs ADB to this phone. The person switches on Full access in the settings of the Autark app on the phone, once; then it works from anywhere. This PC has no certain ADB link of its own to it either (USB or wireless debugging).';
const PROTECTED = 'This app is protected: on a second screen Android shows it black and lets no touch or key into it. phone.ui_tree still reads it; phone.open with screen "main" opens it in front of the person.';

/** What a second screen's name says of the company whose agent works there: a hash of its own of the company key's public half. The Autark app
 *  knows its companies by it (Companies.java bySign; second-screen.test.ts and CompaniesTest.java hold the same example). */
export const companySign = (pub: string): string => createHash('sha256').update(`autark-second-screen|${pub}`).digest('hex').slice(0, 16);

type Phones = PhoneDriver & { adbLink?(serial?: string, open?: boolean): Promise<PhoneAdbLink> };
type Over = { reason: string; dismissed: boolean; job?: string };

/** One agent's place on one phone. It is kept while its screen is open, or until somebody has read why it ended. */
interface Seat {
  owner: string;
  adb: string;
  shown?: string;
  /** Its bytes go through the meeting server. */
  relay?: boolean;
  display?: PhoneDisplay;
  opening?: Promise<PhoneDisplay>;
  /** The last open went to the person's screen: the steps follow it there; the second screen waits. */
  main: boolean;
  over?: Over;
  job?: string;
  idle: IdleStop;
}

export interface SecondScreenDeps<P extends Phones> {
  phones: P;
  adb: Pick<AdbPhone, 'startDisplay' | 'startEntry'>;
  /** The helper's file, outside the app archive: adb reads it. */
  jar: string;
  log: Logger;
  bus: Pick<Bus, 'on'>;
  /** The company of these agents is in Trust AI. False in Secure mode and when the mode cannot be read. */
  trust(): boolean;
  /** Its companySign; undefined while its key is not read yet: Autark's own app stays on the person's screen then. */
  sign(): string | undefined;
  timers?: Timers;
  now?: () => number;
}

export function secondScreens<P extends Phones>(deps: SecondScreenDeps<P>): { phone: P & PhoneSecondScreen; stop(): void } {
  const { phones, log } = deps;
  const only = secondOnly();
  const timers = deps.timers ?? realTimers;
  const now = deps.now ?? Date.now;
  let seats: Seat[] = [];
  /** What opens no second screen, with the words for the answer: a phone whose Android is too old, by its name; else the ADB serial it failed on. */
  const refused = new Map<string, { why: string; until: number }>();
  let stopped = false;
  const labels = new Map<string, PhoneApp>();

  const jar = helperFile(deps.jar);

  const nameOf = (seat: Seat): string => seat.shown ?? seat.adb;
  const drop = (seat: Seat): void => { seat.idle.clear(); seats = seats.filter((item) => item !== seat); };

  function ended(seat: Seat, reason: string, dismissed = false): void {
    seat.display = undefined;
    seat.idle.clear();
    log.info('second screen over', { phone: seat.adb, reason });
    // Its steps are on the person's screen already: nothing they meant for this one can go astray.
    if (seat.main && !dismissed) { drop(seat); return; }
    seat.over = { reason, dismissed, job: seat.job };
    const unread = seats.filter((item) => item.over);
    if (unread.length > KEPT) drop(unread[0]);
  }

  /** Closed from here; `reason` undefined: nobody needs to hear of it. */
  function end(seat: Seat, reason?: string): void {
    seat.display?.close();
    if (reason === undefined) { seat.display = undefined; drop(seat); } else ended(seat, reason);
  }

  function place(owner: string, link: { adb: string; shown?: string }): Seat {
    const known = seats.find((seat) => seat.owner === owner && seat.adb === link.adb);
    if (known) return known;
    const seat: Seat = {
      owner, ...link, main: false,
      idle: idleStop({ ms: IDLE_MS, timers, stop: () => end(seat, 'The second screen was closed after 10 minutes without a step.') }),
    };
    seats.push(seat);
    return seat;
  }

  const linkOf = async (serial: string | undefined, open = false): Promise<PhoneAdbLink> => await phones.adbLink?.(serial, open) ?? {};

  /** This agent's place on the phone a step names; without a name the only one it has. */
  async function find(serial: string | undefined, step: PhoneStepOptions | undefined): Promise<Seat | undefined> {
    // `bubble` looks at Autark's own overlays, which are on the person's screen.
    const mine = step?.screen && !step.bubble ? seats.filter((seat) => seat.owner === step.screen) : [];
    if (!mine.length) return undefined;
    const known = serial === undefined ? (mine.length === 1 ? mine[0] : undefined) : mine.find((seat) => seat.adb === serial || seat.shown === serial);
    if (known) return known;
    // The same phone has two names (its ADB serial, its device id), and the app may have come after the cable.
    const link = await linkOf(serial);
    return mine.find((seat) => (link.adb !== undefined && seat.adb === link.adb) || (link.shown !== undefined && seat.shown === link.shown));
  }

  const byPerson = (seat: Seat, step: PhoneStepOptions | undefined): boolean => Boolean(seat.over?.dismissed && seat.over.job !== undefined && seat.over.job === step?.job);

  /** Where a step goes: `seat` with its open screen, or the person's screen of `serial`. */
  async function turn(serial: string | undefined, step: PhoneStepOptions | undefined, kind: 'act' | 'read' | 'look'): Promise<{ seat?: Seat; serial?: string }> {
    const seat = await find(serial, step);
    if (!seat) { only.checkMain(step); return { serial }; }
    if (seat.opening) await seat.opening.catch(() => undefined); // called beside its phone.open: this step belongs on the screen that is coming
    if (seat.display && !deps.trust()) end(seat, SECURE_NOW);
    // The person's switches, asked again now. This throws where any step on that phone would be refused.
    if (!seat.over && !seat.main) {
      const link = await linkOf(nameOf(seat));
      seat.shown = link.shown ?? seat.shown;
      seat.relay = link.relay && link.adb === seat.adb;
    }
    if (seat.over) {
      if (byPerson(seat, step)) throw new WorkforceError('forbidden', DISMISSED);
      only.checkMain(step, seat.over.reason);
      if (kind === 'act') throw new WorkforceError('conflict', `${seat.over.reason} Nothing was sent. ${AGAIN}`);
      if (kind === 'look' || step?.passive) throw new WorkforceError('conflict', `${seat.over.reason} ${AGAIN} phone.ui_tree reads the person's own screen.`);
      drop(seat);
      if (seat.over.job === step?.job) throw new WorkforceError('conflict', `${seat.over.reason} ${AGAIN} Until then my steps go to the person's own screen.`);
      return { serial: nameOf(seat) };
    }
    if (seat.main || !seat.display) { only.checkMain(step); return { serial: nameOf(seat) }; }
    seat.job = step?.job ?? seat.job;
    return { seat, serial: nameOf(seat) };
  }

  /** One request to the seat's screen. It counts as use, and an end under it is told as such. */
  async function use<T>(seat: Seat, kind: 'act' | 'read', run: (display: PhoneDisplay) => Promise<T>): Promise<T> {
    const done = seat.idle.hold();
    try {
      return await run(seat.display!);
    } catch (error) {
      const { over } = seat;
      if (!over || (error instanceof WorkforceError && error.code === 'cancelled')) throw error;
      if (over.dismissed) throw new WorkforceError('forbidden', DISMISSED);
      if (kind === 'act') throw new WorkforceError('unknown_effect', `${over.reason} Whether this step still arrived there is not known. ${AGAIN}`);
      only.checkMain({ screen: seat.owner, job: over.job }, over.reason);
      drop(seat);
      throw new WorkforceError('conflict', `${over.reason} ${AGAIN} Until then my steps go to the person's own screen.`);
    } finally {
      done();
      if (!seat.display) seat.idle.clear();
    }
  }

  async function start(seat: Seat, step: PhoneStepOptions | undefined): Promise<PhoneDisplay> {
    const { sdk, lease } = await deps.adb.startDisplay(seat.adb, await jar(), MIN_SDK, step);
    if (!lease) throw new WorkforceError('unavailable', `A second screen beside the person's needs Android 14 (API level ${MIN_SDK}); this phone ${sdk ? `has ${sdk}` : 'did not say which it has'}.`, { details: { unsupported: true, ...(sdk ? { sdk } : {}) } });
    let display: PhoneDisplay | undefined;
    display = await PhoneDisplay.open({
      lease, log, timers,
      ended: (why) => {
        if (!display || seat.display !== display) return;
        if (why === 'dismissed') ended(seat, 'The person ended the second screen from its notification.', true);
        else ended(seat, 'The second screen has ended: the phone\'s link is gone, or Android closed it.');
      },
    }, {
      // The phone shows the person who works there and lets them end it, as the bubble does on their own screen (Android's texts are English).
      notice: { title: `${step?.by ?? 'An agent'} works on a second screen`, text: 'Your own screen stays yours. Tap here to end it.', channel: 'Second screen' },
      sign: deps.sign(),
    });
    if (stopped || !display.open || !deps.trust()) { display.close(); throw new WorkforceError('unavailable', 'The second screen ended right after its start.'); }
    seat.display = display;
    seat.over = undefined;
    seat.main = false;
    seat.idle.touch();
    log.info('second screen open', { phone: seat.adb, sdk, width: display.width, height: display.height, facts: display.facts });
    return display;
  }

  /** The package a name under an icon stands for; undefined: the phone does not say. */
  async function packageOf(serial: string | undefined, app: string, step: PhoneStepOptions | undefined): Promise<string | undefined> {
    const known = await phones.appFor?.(serial, { app }, step);
    return known && !known.pkg.startsWith('name:') ? known.pkg : undefined;
  }

  async function open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions): Promise<PhoneOpened> {
    const { screen: asked, ...what } = target;
    if (asked === 'second') only.request(step);
    const known = await find(serial, step);
    if (known && byPerson(known, step)) throw new WorkforceError('forbidden', DISMISSED);
    const to = known ? nameOf(known) : serial;
    /** In front of the person; the steps after it follow. */
    const onMain = async (why?: string): Promise<PhoneOpened> => {
      if (asked !== 'main') only.checkMain(step, why, asked === 'second');
      const opened = await phones.open(to, what, step);
      if (asked === 'main') only.release(step);
      if (known?.display) known.main = true;
      else if (known && !known.opening) drop(known);
      return why === undefined ? opened : { ...(typeof opened === 'string' ? { opened } : opened), screen: 'main', why };
    };
    if (!step?.screen) return onMain();
    if (!deps.trust()) {
      if (known?.display) end(known, SECURE_NOW);
      return onMain(asked === 'main' ? undefined : SECURE);
    }
    if (asked === 'main') return onMain();
    // The phone has one microphone and one speaker: a call is never made behind the person's back.
    if (what.url !== undefined && /^\s*tel:/i.test(what.url)) return onMain('A call belongs on the screen the person holds.');
    // A phone whose Android is too old is known by its name: no ADB is opened for it.
    const old = refused.get((await linkOf(to)).shown ?? '');
    if (old) return onMain(old.why);
    const link = await linkOf(to, !known?.display);
    const adb = link.adb ?? (known?.display ? known.adb : undefined);
    if (adb === undefined) return onMain(link.why ?? NO_ADB);
    const no = refused.get(adb);
    if (no && now() < no.until) return onMain(no.why);

    let item: { url: string } | { package: string } | { entry: PhoneEntry };
    if (what.shortcut) {
      const entry = what.shortcut;
      if (entry.kind === 'place' && entry.place !== 'home') return onMain('Notifications and quick settings belong to the phone\'s own screen.');
      const own = (entry.kind === 'app' || entry.kind === 'shortcut') && OWN_APP.test(entry.package);
      if (own && entry.kind === 'shortcut') return onMain('Autark\'s own shortcuts open on the person\'s screen only.');
      // By its package: the helper then sees whether that app is new enough to run there. A start over ADB would go past that look.
      item = own && entry.kind === 'app' ? { package: entry.package } : { entry };
    } else if (what.url !== undefined) item = { url: phoneLink(what.url) };
    else {
      const pkg = what.package?.trim() || (what.app?.trim() ? await packageOf(to, what.app.trim(), step) : undefined);
      if (pkg === undefined && what.app?.trim()) {
        const state = await phones.state(to, step, true).catch(() => undefined);
        if (state && (state.locked || !state.interactive)) {
          throw new WorkforceError('conflict', `The phone is locked or dark and does not say which package "${what.app.trim()}" is. phone.apps lists the packages; phone.open with the package opens it on a second screen, also while the phone is locked.`);
        }
        return onMain(`The phone did not say which package "${what.app.trim()}" is; opened by its package (phone.apps lists them) it runs on a second screen.`);
      }
      if (!pkg) { only.checkMain(step, 'No Android package was named.', asked === 'second'); return phones.open(to, what, step); }
      item = { package: pkg };
    }

    const seat = known ?? place(step.screen, { adb, ...(link.shown === undefined ? {} : { shown: link.shown }) });
    seat.job = step.job ?? seat.job;
    if (!seat.display && !seat.opening) seat.adb = adb; // the phone linked again: ADB may have another name for it
    const fresh = !seat.display && !seat.opening; // of two opens side by side the one that made it
    if (!seat.display) {
      try {
        await (seat.opening ??= start(seat, step).finally(() => { seat.opening = undefined; }));
      } catch (error) {
        if (!seat.over && !seat.display) drop(seat);
        if (step.signal?.aborted || stopped) throw error;
        if (!deps.trust()) return onMain(SECURE); // switched while it started: nothing of the phone's doing, so it rests for nothing
        const { unsupported, sdk } = (error instanceof WorkforceError && error.details as { unsupported?: boolean; sdk?: number } | undefined) || {};
        const why = unsupported ? (error as Error).message : `The second screen did not start (${error instanceof Error ? error.message : 'no reason given'}).`;
        // Its Android stays too old; everything else may be different in a while.
        refused.set(sdk ? link.shown ?? adb : adb, { why, until: sdk ? Infinity : now() + REST_MS });
        return onMain(why);
      }
    }
    /** Nothing of this open is on the second screen: one that was made for it goes again. */
    const undo = () => { if (fresh && seat.display) end(seat); };
    let told: EntryOpened & { busy?: string; update?: string };
    try {
      told = await use(seat, 'act', (display) => ('entry' in item
        ? openEntry(item.entry, { display, start: (...args) => deps.adb.startEntry(...args), adb: seat.adb, state: () => phones.state(to, step, true), timers, step })
        : display.call('open', item, { signal: step.signal })));
    } catch (error) { undo(); throw error; }
    if (told.refused) {
      undo();
      // An agent's own home screen is no reason to send the person to theirs.
      if (what.shortcut?.kind === 'place') throw new WorkforceError('unavailable', `${told.refused} phone.open with screen "main" shows the person's own.`);
      return onMain(told.refused);
    }
    if (told.busy) {
      undo();
      throw new WorkforceError('conflict', `${told.busy} is open in front of the person right now and has only one window, so it stays with them. I wait until they are done with it, or open it on their screen with screen "main" when they agree.`);
    }
    if (told.update) { undo(); return onMain(OLD_APP); }
    if (told.elsewhere) {
      const reason = "This app put itself on the person's screen.";
      if (asked === 'second' || only.required(step)) {
        end(seat, reason);
        throw new WorkforceError('conflict', reason + ' My steps will not follow it there.');
      }
      seat.main = true;
      undo();
      return { opened: told.elsewhere, screen: 'main', why: reason };
    }
    if (!told.opened) {
      undo();
      throw new WorkforceError('unavailable', `${told.nothing ?? 'The app'} opened no window on the second screen. phone.open with screen "main" opens it in front of the person.`);
    }
    seat.main = false;
    return { opened: told.opened, ...(told.front ? { front: told.front } : {}), ...(told.stateUnknown ? { stateUnknown: true } : {}), screen: 'second' };
  }

  const layer: Pick<PhoneDriver, 'open' | 'screenshot' | 'uiTree' | 'state' | 'tap' | 'swipe' | 'gesture' | 'type' | 'key'> & Required<Pick<PhoneDriver, 'appFor'>> & Required<PhoneSecondScreen> = {
    open, requireSecond: only.request,
    async onSecond(serial, step) {
      const seat = await find(serial, step);
      return Boolean(seat?.display && !seat.main);
    },
    async screenshot(serial, step): Promise<PhoneShot> {
      const { seat, serial: to } = await turn(serial, step, 'read');
      if (!seat) return phones.screenshot(to, step);
      const shot = await use(seat, 'read', (display) => display.call<{ jpeg?: string; width: number; height: number; protected?: boolean }>('shot', { edge: seat.relay ? SHOT_EDGE_FAR : SHOT_EDGE }, { signal: step?.signal }));
      if (shot.protected) throw new WorkforceError('unavailable', PROTECTED);
      if (!shot.jpeg) throw new WorkforceError('unavailable', 'The second screen shows no picture yet. Wait a moment and try again.');
      const screen = sizeOf(seat, shot);
      return { serial: nameOf(seat), data: Buffer.from(shot.jpeg, 'base64'), mime: 'image/jpeg', width: shot.width, height: shot.height, scale: screen.width / shot.width, screen, where: WHERE };
    },
    async uiTree(serial, step): Promise<PhoneTree> {
      const { seat, serial: to } = await turn(serial, step, 'read');
      if (!seat) return phones.uiTree(to, step);
      const { xml } = await use(seat, 'read', (display) => display.call<{ xml: string }>('tree', {}, { signal: step?.signal }));
      const nodes = parseDump(xml);
      const where = nodes.length ? WHERE : `${WHERE}; nothing is open on it now – the app closed itself, or the person opened it on theirs. phone.open opens one here; the key wake takes me to a locked phone's own screen`;
      return { serial: nameOf(seat), ...renderDump(nodes), nodes, screen: screenOf(nodes) ?? sizeOf(seat), where };
    },
    async state(serial, step, aside): Promise<PhoneState> {
      // Aside: how the phone itself is (its lock, its light), whoever works where.
      if (aside) { const seat = await find(serial, step); return phones.state(seat ? nameOf(seat) : serial, step, true); }
      const { seat, serial: to } = await turn(serial, step, 'look');
      if (!seat) return phones.state(to, step);
      const told = await use(seat, 'read', (display) => display.call<{ package?: string }>('state', {}, { signal: step?.signal }));
      return { serial: nameOf(seat), interactive: true, locked: false, biometric: false, ...(told.package ? { front: { pkg: told.package } } : {}) };
    },
    async appFor(serial, target, step): Promise<PhoneApp | undefined> {
      const seat = target ? undefined : await find(serial, step);
      if (!target && (!seat || seat.main) && only.required(step)) return undefined;
      if (!seat || seat.main) return phones.appFor?.(seat ? nameOf(seat) : serial, target, step);
      if (!seat.display) return undefined; // the step itself says that it is over
      const { package: pkg } = await use(seat, 'act', (display) => display.call<{ package?: string }>('state', {}, { signal: step?.signal }));
      if (!pkg) return undefined;
      const label = labels.get(pkg) ?? await phones.appFor?.(nameOf(seat), { package: pkg }, step).catch(() => undefined);
      if (label?.pkg !== pkg) return { pkg };
      labels.set(pkg, label);
      return label;
    },
    async tap(serial, x, y, step) {
      const { seat, serial: to } = await turn(serial, step, 'act');
      if (!seat) return phones.tap(to, x, y, step);
      await use(seat, 'act', (display) => { const [px, py] = point(display, x, y); return display.call('tap', { x: px, y: py }, { signal: step?.signal }); });
    },
    async swipe(serial, from, target, durationMs, step, via) {
      const { seat, serial: to } = await turn(serial, step, 'act');
      if (!seat) return phones.swipe(to, from, target, durationMs, step, via);
      const ms = Math.min(10_000, Math.max(50, Math.round(durationMs ?? 300)));
      await use(seat, 'act', (display) => display.call('swipe', { points: [from, ...(via ?? []), target].map((at) => point(display, at.x, at.y)), ms }, { signal: step?.signal, extraMs: ms }));
    },
    // One finger there: a drawing's lines in turn on the second screen, and never on the person's screen instead.
    async gesture(serial, strokes, expect, step) {
      const { seat, serial: to } = await turn(serial, step, 'act');
      if (!seat) {
        if (!phones.gesture) throw new WorkforceError('unavailable', 'draw works through the Autark app with phone use on. Nothing was touched.');
        return phones.gesture(to, strokes, expect, step);
      }
      const inTurn = [...strokes].sort((a, b) => a.t - b.t);
      if (inTurn.some((stroke, i) => i && stroke.t < inTurn[i - 1]!.t + inTurn[i - 1]!.d)) throw new WorkforceError('bad_request', 'The second screen takes one finger: draw its lines without &. Nothing was touched.');
      await use(seat, 'act', async (display) => {
        const placed = inTurn.map((stroke) => ({ ...stroke, points: stroke.points.map((at) => point(display, at.x, at.y)) })); // all checked before the first touch
        let done = 0;
        for (const { t, d, points } of placed) {
          await sleep(Math.max(0, t - done), undefined, { signal: step?.signal });
          const ms = Math.max(50, Math.round(d));
          if (points.length === 1 && d <= 100) await display.call('tap', { x: points[0]![0], y: points[0]![1] }, { signal: step?.signal });
          else await display.call('swipe', { points: points.length === 1 ? [points[0], points[0]] : points, ms }, { signal: step?.signal, extraMs: ms });
          done = t + d;
        }
      });
      return {};
    },
    async type(serial, value, step) {
      const { seat, serial: to } = await turn(serial, step, 'act');
      if (!seat) return phones.type(to, value, step);
      await use(seat, 'act', (display) => display.call('type', { text: value }, { signal: step?.signal, extraMs: value.length * LETTER_MS }));
    },
    async key(serial, name, step) {
      // The light and the lock are the phone's own, whatever runs on the second screen.
      const own = name.trim().toLowerCase();
      if (PHONE_KEYS.has(own)) {
        const seat = await find(serial, step);
        const to = seat ? nameOf(seat) : serial;
        only.checkMain(step, 'This key acts on the phone itself.');
        const pressed = await phones.key(to, name, step);
        if (own === 'lock' || !seat?.display || seat.main) return pressed;
        // Whoever wakes a locked phone wants its lock screen: a PIN typed on the second screen would open nothing.
        if (!(await phones.state(to, step, true).catch(() => undefined))?.locked) return pressed;
        seat.main = true;
        return { ...(typeof pressed === 'string' ? { key: pressed } : pressed), here: true };
      }
      const { seat, serial: to } = await turn(serial, step, 'act');
      if (!seat) return phones.key(to, name, step);
      const key = keyThere(name);
      await use(seat, 'act', (display) => display.call('key', { code: key.code }, { signal: step?.signal }));
      return key.name;
    },
  };

  const sizeOf = (seat: Seat, shot?: { width: number; height: number }): { width: number; height: number } => seat.display
    ? { width: seat.display.width, height: seat.display.height } : { width: shot?.width ?? 0, height: shot?.height ?? 0 };

  // A stopped or broken run leaves nothing at work on the phone; after a finished one the app stays for the next message, until idle.
  const off = deps.bus.on('run.upserted', (run) => {
    if (run && ['done', 'failed', 'interrupted'].includes(run.status)) only.finish(run.id);
    if (run?.status !== 'failed' && run?.status !== 'interrupted') return;
    for (const seat of seats) if (seat.job === run.id && seat.display) end(seat, 'The second screen was closed when my last turn was stopped.');
  });
  // Switched to Secure mode: closed at once, not at the next step.
  const offMode = deps.bus.on('settings.updated', () => {
    if (!seats.some((seat) => seat.display) || deps.trust()) return;
    for (const seat of [...seats]) if (seat.display) end(seat, SECURE_NOW);
  });

  return {
    phone: { ...phones, ...layer },
    stop() {
      stopped = true;
      off();
      offMode();
      for (const seat of [...seats]) end(seat);
    },
  };
}
