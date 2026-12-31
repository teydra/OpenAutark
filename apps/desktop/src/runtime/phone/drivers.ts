// B-078: the phone.* tools' one driver over both ways to a phone – ADB (USB or wireless debugging, adb.ts) and the
// Autark Android app's phone use (app-driver.ts, serial = the phone's device id). phone.status lists both; a step with
// a serial goes to the phone that carries it; without one it goes to the app phone whenever one is attached (the
// person's own link, owner 10.11.2026: "Mach das über das Remote-System"), and to ADB only when no app phone is there.
// say follows the same rule (only the app has a bubble). A linked phone that is only offline (3.1.40) is no case for ADB: its step
// says that and where to read what brings it back (away) instead of asking the person to install or pair ADB.
// The one phone-use rule for an ADB serial (appsFor; every step and every maintenance command goes through it): ADB cannot name its
// phone's app id, so every connected app phone of the same model, or with no model reported, may be this phone. One of them with phone
// use off, or an ADB phone with no model: refused, nothing is sent. All on: a step goes to that app when it is certainly this phone (one
// app phone it may be, of this model, and one ADB phone of the model), so it shows the bubble, obeys Pause and ✕, and no ADB
// uiautomator session unbinds the app's accessibility service; else ADB for steps other than screenshots.
// Maintenance also refuses unknown app models, even with Phone use on. Screenshots also account for disconnected apps.
// 17.12.2026: an app phone whose device switch "Agents may work on this device" is off takes no step, over the app (app-driver.ts ask)
// or over ADB (appsFor) – also while its app is not attached (AppPhones.offModels), with or without a serial.
// Wireless pairing (pair, connect, disconnect, discover) stays ADB's. Maintenance (phone.status, phone.logcat …) asks an app phone
// named or implied for status and Autark's own log over the link; the rest goes to the ADB phone that is certainly the same one
// (adbOf: the one rule read backwards), and without one it is refused (app-maintenance.ts).
// Which phones hang off this PC right now (PhonesHere) says so without asking a phone again: the device caps carry it to
// my other PCs (devices/tools.ts localCaps), so every PC's prompt names the PC a phone is attached to.
// Notifications and their actions (3.1.216 Messages, notifications.ts) work through the Autark app only: an ADB-only phone is refused.
// A second screen (2.1.98, second-screen.ts, the layer in front of this) needs the phone's ADB link also where its steps go to the app:
// adbLink names it, by the same rule, and refuses where a step would be refused.
// That link is the app's own first (app-shell.ts: ADB over the app's link, from anywhere), this PC's cable or wireless debugging second.
// The app's own has a serial too, but it is no phone more: it is in no list, and a step that names it goes to its phone's app.
// Owns: that choice. Never: drives a phone itself.

import type { PhoneDriver, PhoneShot, PhoneStepOptions, PhoneTree, PhoneWireless } from './driver.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { PHONE_SWITCH } from '../devices/comm-only.ts';
import type { AdbReach, PhoneDevice } from './uiautomator.ts';
import type { PhoneFileStep } from './files.ts';
import type { AppPhones } from './app-driver.ts';
import type { AdbPhone } from './adb.ts';
import { pickAdbDevice } from './adb-find.ts';
import type { AppShell, ShellOpened } from './app-shell.ts';
import { phoneAway } from './late.ts';
import type { CheckPhone, MaintainPhone } from './maintenance.ts';
import { appMaintenance, overLink } from './app-maintenance.ts';
import { entryMemory, PhoneRouteRefused } from './entries.ts';
import { isIphone, NO_ADB_ON_IPHONE } from './iphone-entries.ts';
import type { ManageEmulator } from './sdk-tools.ts';
import { NO_MOON } from './old-app.ts';
import { appNoticeAction, appNotices, NEEDS_APP_NOTICES, type NoticePhone } from './notifications.ts';
import { ADB_ONLY, neverRuns, runOnApp, type ScriptPhone } from './script.ts';

/** `adbOf`: the ADB serial of an app phone (its device id), when exactly one ADB phone here is certainly that phone. `adbLink` opens the
 *  one through its app only with `open`; `openShell` opens nothing else. */
export interface MaintenancePhone { adbLink?(serial?: string, open?: boolean): Promise<PhoneAdbLink>; openShell?(deviceId: string): Promise<ShellOpened>; maintenance?: MaintainPhone; emulator?: ManageEmulator; adbOf?(appSerial: string): Promise<string | undefined> }

/** The phone a step goes to: `adb` its ADB serial when it certainly has one here, `shown` its device id when its app is attached, `relay`
 *  when ADB runs through the meeting server, `why` what kept the app's own ADB from opening. */
export interface PhoneAdbLink { adb?: string; shown?: string; relay?: boolean; why?: string }

type Adb = PhoneDriver & PhoneWireless;

/** Which phones hang off this PC right now: `app` by device id (the Autark app's socket), `adb` by serial; and whether
 *  adb is installed here (phone.* can work then, and says when no phone is on the cable). */
export interface PhonesHere { here(): { app: string[]; adb: string[] }; adbInstalled(): boolean }

/** A phone's model as one comparable word: ADB says "SM S918B", the app "samsung SM-S918B". */
const modelKey = (model: string | undefined): string => (model ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Two model keys name one model; an unknown one names none. */
const sameModel = (a: string, b: string): boolean => Boolean(a && b) && (a.endsWith(b) || b.endsWith(a));

const mayMatch = (appKey: string, adbKey: string): boolean => !appKey || !adbKey || sameModel(appKey, adbKey);

/** The refusal of the one rule; `on`: connected app phones of that model that do have phone use on. */
const useOff = (on: readonly string[]): string => `Phone use is off for a matching Autark app phone. Turn on Phone use in the Autark app on that phone.${on.length ? ` ${on.join(', ')} ${on.length > 1 ? 'have' : 'has'} it on: pass that one as device if it is the phone you mean.` : ''} No command was sent.`;
const AGENTS_OFF = `A matching Autark app phone has agents off: ${PHONE_SWITCH}. No command was sent.`;
const UNMATCHED = 'Could not match this ADB serial to any attached Autark app phone reliably. No command was sent.';

/** Input secrets need the Autark app: an ADB-only phone has no recording state and no bubble to show a replay in. */
const NEEDS_APP = 'Input recordings work through the Autark app with phone use on (knowledge.open devices/input-recordings); this phone is reached over ADB only. Nothing was touched.';

const NEEDS_APP_TOUCH = 'draw and input recordings work through the Autark app with phone use on (knowledge.open devices/phone-app); this phone is reached over ADB only. Nothing was touched.';

/** The keys the Autark app presses (UseService.key); ADB presses more (delete, tab, arrows …). */
const APP_KEYS: ReadonlySet<string> = new Set(['wake', 'wakeup', 'show', 'lock', 'back', 'home', 'recents', 'app_switch', 'notifications', 'quick_settings', 'enter']);

export function mergedPhones(adb: Adb & Pick<AdbPhone, 'attached' | 'installed' | 'screenshot'> & Partial<Pick<AdbPhone, 'runMaintenance' | 'emulator' | 'program' | 'known' | 'repairing' | 'trouble'>>, app: Pick<AppPhones, Exclude<keyof PhoneDriver, 'record' | 'gesture' | 'moon' | 'appFor' | 'entries' | 'adbTrouble'> | 'has' | 'serials' | 'attachmentRevision' | 'disconnectedModels' | 'offModels' | 'offline'> & Partial<Pick<AppPhones, 'appFor' | 'entries' | 'fileStep' | 'record' | 'gesture' | 'moon' | 'hardwareModel' | 'maintainStep' | 'notifyStep' | 'codeStep'>>, shell?: AppShell): Adb & PhonesHere & MaintenancePhone & Required<NoticePhone> & Required<ScriptPhone> & { fileStep?: PhoneFileStep } {
  // This PC's own ADB phones: those through the app are the app's phones, whatever adb lists.
  const adbPhones = async () => (await adb.devices()).filter((device) => !shell?.deviceOf(device.serial));
  /** The one phone-use rule (header; 12.12.2026, S9: status was refused while screenshot ran): the connected app phones this ready ADB
   *  phone may be – those of its model and those with no model reported – all with phone use on (none: ADB's) – else it throws. */
  const appsFor = async (device: PhoneDevice): Promise<Array<{ phone: PhoneDevice; key: string }>> => {
    const key = modelKey(device.model);
    // A paired phone with agents off whose app is not attached may be this one too (its model unknown: any).
    for (const model of app.offModels()) if (mayMatch(modelKey(model), key)) throw new WorkforceError('forbidden', AGENTS_OFF);
    if (!app.serials().length) return [];
    if (!key) throw new PhoneRouteRefused(UNMATCHED);
    // The reported hardware model, never the linked device's name, which the person can change.
    const known = (await app.devices()).map((phone) => ({ phone, key: modelKey(app.hardwareModel?.(phone.serial)) }));
    const attached = app.serials();
    if (!known.length || known.length !== attached.length || attached.some((id) => !known.some(({ phone }) => phone.serial === id))) {
      throw new PhoneRouteRefused(UNMATCHED);
    }
    const may = known.filter((item) => mayMatch(item.key, key));
    if (may.some(({ phone }) => phone.state === 'agents off')) throw new WorkforceError('forbidden', AGENTS_OFF);
    if (may.some(({ phone }) => phone.state !== 'device')) throw new PhoneRouteRefused(useOff(may.filter(({ phone }) => phone.state === 'device').map(({ phone }) => phone.serial)));
    return may;
  };
  /** The app phone a step on this ADB serial goes to: only one it certainly is (one app phone and one ADB phone of that model). */
  const appOf = async (device: PhoneDevice, listed: PhoneDevice[], purpose: 'step' | 'screenshot') => {
    const may = await appsFor(device);
    if (!may.length) return undefined;
    const key = modelKey(device.model);
    // null means ambiguous. Only an empty candidate set permits an ADB screenshot.
    if (may.length !== 1 || !sameModel(may[0].key, key)) return null;
    // For screenshots an unidentified ADB entry could be the app phone, even if it isn't ready.
    const matches = purpose === 'screenshot' ? mayMatch : sameModel;
    return listed.filter((item) => matches(modelKey(item.model), key)).length === 1 ? may[0].phone.serial : null;
  };
  /** The phone a serial made by app-shell.ts stands for. */
  const named = (serial: string | undefined) => shell?.deviceOf(serial) ?? serial;
  const viaApp = (serial: string | undefined) => (serial ? app.has(serial) : app.serials().length > 0);
  /** Throws when the phone meant is a linked one that is offline: named, or none named and ADB is not here or (`listed`) lists no phone. */
  const away = async (serial: string | undefined, listed = true): Promise<void> => {
    if (app.offline(serial) && (serial || !(await adb.available().catch(() => false)) || (listed && !(await adbPhones()).length))) throw phoneAway(serial);
  };
  const route = async (asked: string | undefined): Promise<{ driver: PhoneDriver; serial: string | undefined }> => {
    const serial = named(asked);
    if (viaApp(serial)) return { driver: app, serial };
    await away(serial);
    // Checked with no app attached or no serial too, while a paired phone has agents off.
    if (app.serials().length || [...app.offModels()].length) {
      const listed = await adbPhones();
      const device = serial ? listed.find((item) => item.serial === serial) : pickAdbDevice(listed);
      const match = device?.state === 'device' && await appOf(device, listed, 'step');
      if (match) return { driver: app, serial: match };
    }
    return { driver: adb, serial };
  };
  const adbOf = async (appSerial: string, known?: PhoneDevice[]): Promise<string | undefined> => {
    if (!app.has(appSerial) || !(await adb.available().catch(() => false))) return undefined;
    const listed = known ?? await adbPhones().catch(() => [] as PhoneDevice[]);
    const same: string[] = [];
    // a phone with phone use or agents off throws here: it has no twin, so nothing reaches it this way
    for (const device of listed) if (device.state === 'device' && await appOf(device, listed, 'step').catch(() => null) === appSerial) same.push(device.serial);
    return same.length === 1 ? same[0] : undefined;
  };
  /** ADB through the phone's own app: the one that is open, else, with `open`, a new one. */
  const ownAdb = async (deviceId: string, open: boolean): Promise<ShellOpened> => {
    const serial = shell?.serialOf(deviceId);
    return serial !== undefined || !open || !shell ? { serial } : shell.open(deviceId);
  };
  // Asked before every step on a second screen too, so the person's switches stop it there as they stop any other step.
  const adbLink = async (serial?: string, open = false): Promise<PhoneAdbLink> => {
    const to = await route(serial);
    if (to.driver !== app) return { adb: pickAdbDevice(await adbPhones(), to.serial).serial };
    const shown = to.serial ?? (app.serials().length === 1 ? app.serials()[0] : undefined);
    if (shown === undefined) return {}; // several: the step itself asks for the serial
    const state = (await app.devices()).find((phone) => phone.serial === shown)?.state;
    if (state === 'agents off') throw new WorkforceError('forbidden', AGENTS_OFF);
    // An iPhone never reports phone use as on (its app acts on no other app), and what its app does open needs no ADB.
    if (isIphone(app.hardwareModel?.(shown))) return { shown, why: NO_ADB_ON_IPHONE };
    if (state !== 'device') throw new PhoneRouteRefused(useOff([]));
    const { serial: own, why } = await ownAdb(shown, open);
    if (own !== undefined) return { shown, adb: own, ...(shell!.relayed(shown) ? { relay: true } : {}) };
    const twin = await adbOf(shown);
    return { shown, ...(twin === undefined ? {} : { adb: twin }), ...(why === undefined ? {} : { why }) };
  };
  const entriesOnce = entryMemory();
  // Recheck the same phone after both answers, without opening a new link. A list is not a reason to ignore a changed switch.
  const checkList = async (shown: string | undefined, open: string | undefined) => {
    if (shown !== undefined) {
      const state = (await app.devices()).find((phone) => phone.serial === shown)?.state;
      if (state === 'agents off') throw new WorkforceError('forbidden', AGENTS_OFF);
      if (!state || (state !== 'device' && !isIphone(app.hardwareModel?.(shown)))) throw new PhoneRouteRefused(useOff([]));
    } else if (open === undefined || (await adbLink(open)).adb !== open) {
      throw new PhoneRouteRefused(UNMATCHED);
    }
  };
  // 23.12.2026: phone.status named a phone as "Autark app" alone while its ADB link through the app was open – this list leaves that
  // link's serial out, because the phone is there already –, and an agent waited hours for a line that could not come. So every phone
  // says whether adb reaches it, and that its link is being repaired; the status itself does not wait for that repair.
  const listNow = async (): Promise<PhoneDevice[]> => adb.repairing?.() && adb.known ? adb.known()
    : (await adb.available().catch(() => false)) ? adb.devices().catch(() => []) : [];
  const notApp = (device: PhoneDevice): boolean => !shell?.deviceOf(device.serial);
  const reachOf = (device: PhoneDevice): AdbReach => adb.repairing?.(device.serial) ? 'repairing' : device.state === 'device' ? 'up' : 'off';
  /** The same for a phone with the Autark app: through that app, or as the one ADB phone it certainly is. */
  const appReach = async (id: string, listed: PhoneDevice[]): Promise<AdbReach> => {
    if (adb.repairing?.(id)) return 'repairing';
    const own = shell?.serialOf(id);
    const serial = own !== undefined && listed.some((device) => device.serial === own && device.state === 'device') ? own : await adbOf(id, listed.filter(notApp));
    const device = listed.find((item) => item.serial === serial);
    return device ? reachOf(device) : 'off';
  };
  // One route decision for a maintenance call (quest 3.1.31 step 2): a phone named by its app device id, or any app phone when none is
  // named, answers over the Autark link what the app can – phone.status and phone.logcat (Autark's own log), app-maintenance.ts. Every
  // other tool works over ADB only: it goes to that phone's own ADB link when there certainly is one (adbOf), else it says so. An ADB
  // serial goes to ADB; what the link can answer never falls back to ADB.
  const link = app.maintainStep ? { devices: () => app.devices(), maintainStep: app.maintainStep.bind(app) } : undefined;
  const checkMaintenance: CheckPhone = async (_serial, device) => {
    if (device && (await appsFor(device)).some(({ key }) => !key)) throw new WorkforceError('unavailable', UNMATCHED);
  };

  return {
    maintenance: adb.runMaintenance || link ? async (asked, op, signal, job) => {
      const serial = named(asked);
      if (link && viaApp(serial)) {
        const phone = serial ?? (app.serials().length === 1 ? app.serials()[0] : undefined);
        if (!overLink(op.kind) && adb.runMaintenance && phone !== undefined) {
          const { adb: twin, why } = await adbLink(phone, true);
          if (twin !== undefined && shell?.deviceOf(twin) !== phone) return adb.runMaintenance(twin, op, signal, checkMaintenance);
          if (twin !== undefined) {
            try {
              // Its device id is certain, so no model is compared; its switches are asked again.
              return await adb.runMaintenance(twin, op, signal, async () => { await adbLink(phone); });
            } catch (error) {
              const over = shell?.spent(phone);
              throw over && !shell?.serialOf(phone) ? new WorkforceError('rate_limited', `phone.${op.kind} did not finish. ${over}`) : error;
            }
          }
          if (why !== undefined) throw new WorkforceError('unavailable', `phone.${op.kind} needs ADB. ${why}`);
        }
        const answer = await appMaintenance(link, serial, op, signal, job);
        const { serial: shown } = answer as { serial?: string };
        return op.kind === 'status' && shown !== undefined ? { ...answer as object, adb: await appReach(shown, await listNow()) } : answer;
      }
      if (op.kind === 'status' && !op.waitS && adb.repairing?.(serial)) return { serial, online: false, state: 'the adb link is being repaired, ask again in a few seconds', adb: 'repairing' };
      await away(serial, false); // an empty ADB list stays ADB's: phone.status waitS waits there for a phone that restarts
      if (!adb.runMaintenance) throw new WorkforceError('unavailable', 'ADB maintenance is not set up on this PC.');
      const answer = await adb.runMaintenance(serial, op, signal, checkMaintenance);
      return op.kind === 'status' ? { ...answer as object, adb: (answer as { online?: boolean }).online ? 'up' : 'off' } : answer;
    } : undefined,
    adbOf: async (appSerial) => shell?.serialOf(appSerial) ?? adbOf(appSerial),
    adbLink,
    openShell: shell ? async (deviceId) => {
      const { why } = await adbLink(deviceId); // refuses where a step would be refused
      if (why !== undefined) throw new WorkforceError('unavailable', why);
      const [opened, program] = await Promise.all([shell.open(deviceId), adb.program?.()]);
      return { ...opened, ...(program ? { program } : {}) };
    } : undefined,
    emulator: adb.emulator?.bind(adb),
    available: async () => (await app.available()) || adb.available().catch(() => false),
    devices: async () => {
      const own = await app.devices();
      const listed = await listNow();
      return [
        ...await Promise.all(own.map(async (device) => ({ ...device, adb: await appReach(device.serial, listed) }))),
        ...listed.filter(notApp).map((device) => ({ ...device, adb: reachOf(device) })),
      ];
    },
    adbTrouble: () => adb.trouble?.(),
    screenshot: async (asked?: string, step?: PhoneStepOptions): Promise<PhoneShot> => {
      const serial = named(asked);
      if (viaApp(serial)) return app.screenshot(serial, step);
      const revision = app.attachmentRevision; // before the first await, or a reconnect meanwhile goes unseen
      await away(serial);
      // Select once from a fresh list. Never let a cached serial or a second pick follow a reconnect.
      const listed = await adbPhones();
      const device = { ...pickAdbDevice(listed, serial) };
      const match = await appOf(device, listed, 'screenshot');
      const key = modelKey(device.model);
      // Even a single live match may be the wrong phone. Recheck pairing if ADB waits to run.
      const checkTarget = () => {
        step?.signal?.throwIfAborted();
        if (app.attachmentRevision !== revision) throw new WorkforceError('unavailable', UNMATCHED);
        for (const model of app.disconnectedModels()) {
          if (mayMatch(modelKey(model), key)) throw new WorkforceError('unavailable', UNMATCHED);
        }
      };
      checkTarget();
      if (match === null || listed.filter((item) => item.serial === device.serial).length !== 1) throw new WorkforceError('unavailable', UNMATCHED);
      if (match) return app.screenshot(match, step);
      const { transport } = device;
      if (!transport || !/^[1-9]\d*$/.test(transport) || listed.filter((item) => item.transport === transport).length !== 1) {
        throw new WorkforceError('unavailable', UNMATCHED);
      }
      return adb.screenshot(device.serial, step, { transport, check: checkTarget, ...(device.link === undefined ? {} : { link: device.link }) });
    },
    state: async (serial, step, aside) => { const to = await route(serial); return to.driver.state(to.serial, step, aside); },
    appFor: async (serial, open, step) => { const to = await route(serial); return to.driver.appFor?.(to.serial, open, step); },
    uiTree: async (serial?: string, step?: PhoneStepOptions): Promise<PhoneTree> => { const to = await route(serial); return to.driver.uiTree(to.serial, step); },
    tap: async (serial, x, y, step) => { const to = await route(serial); return to.driver.tap(to.serial, x, y, step); },
    swipe: async (serial, from, to, durationMs, step, via) => { const at = await route(serial); return at.driver.swipe(at.serial, from, to, durationMs, step, via); },
    type: async (serial, value, step) => { const to = await route(serial); return to.driver.type(to.serial, value, step); },
    key: async (serial, name, step) => {
      const to = await route(serial);
      // A key only ADB presses (delete, tab, arrows …) stays with ADB: it changes no service, the bubble of the steps before it still stands.
      if (to.driver === app && serial && !app.has(named(serial)) && !APP_KEYS.has(name.trim().toLowerCase())) return adb.key(serial, name, step);
      return to.driver.key(to.serial, name, step);
    },
    open: async (serial, target, step) => {
      if (target.shortcut?.way === 'adb') {
        const { adb: over } = await adbLink(serial, true);
        if (over === undefined) throw new WorkforceError('unavailable', 'This opens only over ADB (Full access or a cable), and this phone has no ADB link now.');
        return adb.open(over, target, step);
      }
      const to = await route(serial);
      return to.driver.open(to.serial, target, step);
    },
    entries: async (serial, step, fresh) => {
      const { shown, adb: open } = await adbLink(serial); // throws where phone use or agents are off, also for a list read before
      if (shown === undefined && open === undefined) await app.state(serial, step, true); // several phones: it asks which one
      const key = shown !== undefined ? `app:${shown}` : `adb:${open}`;
      const readApp = shown !== undefined && app.entries ? () => app.entries!(shown, step) : undefined;
      const list = await entriesOnce(key, readApp, fresh, async () => {
        if (open !== undefined) return adb.entries?.(open, step);
        if (shown === undefined) return undefined;
        // The default phone can change while opening a link. Ask for the same phone by name.
        const link = await adbLink(shown, true);
        return link.shown === shown && link.adb !== undefined ? adb.entries?.(link.adb, step) : undefined;
      }, step?.signal, () => checkList(shown, open));
      return { ...list, serial: shown ?? open };
    },
    say: async (serial, value, buttons, step) => { const to = await route(serial); return to.driver.say(to.serial, value, buttons, step); },
    // Input secrets (owner 06.12.2026): recording and replay run through the Autark app only – its bubble, its Pause and ✕.
    record: async (serial, step) => { const to = await route(serial); if (!to.driver.record) throw new WorkforceError('unavailable', NEEDS_APP); return to.driver.record(to.serial, step); },
    gesture: async (serial, strokes, expect, step) => { const to = await route(serial); if (!to.driver.gesture) throw new WorkforceError('unavailable', NEEDS_APP_TOUCH); return to.driver.gesture(to.serial, strokes, expect, step); },
    moon: async (serial, args, step) => { const to = await route(serial); if (!to.driver.moon) throw new WorkforceError('unavailable', NO_MOON); return to.driver.moon(to.serial, args, step); },
    // Messages (3.1.216): notifications and their actions exist only through the Autark app; an ADB-only phone is refused, nothing falls back.
    notices: async (serial, since, step) => {
      const to = await route(serial);
      if (to.driver !== app || !app.notifyStep) throw new WorkforceError('unavailable', NEEDS_APP_NOTICES);
      return appNotices({ notifyStep: app.notifyStep.bind(app) }, to.serial, since, step);
    },
    noticeAction: async (serial, action, step) => {
      const to = await route(serial);
      if (to.driver !== app || !app.notifyStep) throw new WorkforceError('unavailable', NEEDS_APP_NOTICES);
      return appNoticeAction({ notifyStep: app.notifyStep.bind(app) }, to.serial, action, step);
    },
    // An agent's own code (24.12.2026): it runs inside the Autark app only; nothing falls back to a shell over ADB.
    noScript: (serial) => neverRuns(app, serial),
    script: async (serial, args, step) => {
      const to = await route(serial);
      if (to.driver !== app) throw new WorkforceError('unavailable', ADB_ONLY);
      return runOnApp(app, to.serial, args, step);
    },
    pair: (address, code) => adb.pair(address, code),
    connect: (address) => adb.connect(address),
    disconnect: async (serial) => {
      const phone = shell?.deviceOf(serial);
      return phone === undefined ? adb.disconnect(serial) : { serial, own: true, was: shell!.serialOf(phone) === serial && await shell!.close(phone) };
    },
    discover: () => adb.discover(),
    fileStep: app.fileStep?.bind(app),
    here: () => ({ app: app.serials(), adb: adb.attached().filter((serial) => !shell?.deviceOf(serial)) }),
    adbInstalled: () => adb.installed(),
  };
}
