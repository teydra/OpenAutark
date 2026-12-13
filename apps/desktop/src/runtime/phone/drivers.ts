// B-078: the phone.* tools' one driver over both ways to a phone – ADB (USB or wireless debugging, adb.ts) and the
// Autark Android app's phone use (app-driver.ts, serial = the phone's device id). phone.devices lists both; a step with
// a serial goes to the phone that carries it; without one it goes to the app phone whenever one is attached (the
// person's own link, owner 10.11.2026: "Mach das über das Remote-System"), and to ADB only when no app phone is there.
// say follows the same rule (only the app has a bubble).
// The one phone-use rule for an ADB serial (appsFor; every step and every maintenance command goes through it): ADB cannot name its
// phone's app id, so every connected app phone of the same model, or with no model reported, may be this phone. One of them with phone
// use off, or an ADB phone with no model: refused, nothing is sent. All on: a step goes to that app when it is certainly this phone (one
// app phone it may be, of this model, and one ADB phone of the model), so it shows the bubble, obeys Pause and ✕, and no ADB
// uiautomator session unbinds the app's accessibility service; else ADB. A screenshot the app cannot take (Android below 11) is ADB's.
// Maintenance also refuses unknown app models, even with Phone use on. Only connected apps count.
// Wireless pairing (pair, connect, disconnect, discover) stays ADB's. Maintenance (phone.status, phone.logcat …) asks an app phone
// named or implied for status and Autark's own log over the link; the rest needs an ADB serial (app-maintenance.ts).
// Which phones hang off this PC right now (PhonesHere) says so without asking a phone again: the device caps carry it to
// my other PCs (devices/tools.ts localCaps), so every PC's prompt names the PC a phone is attached to.
// Notifications and their actions (3.1.216 Messages, notifications.ts) work through the Autark app only: an ADB-only phone is refused.
// Owns: that choice. Never: drives a phone itself.

import type { PhoneDriver, PhoneShot, PhoneStepOptions, PhoneTree, PhoneWireless } from './driver.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneDevice } from './uiautomator.ts';
import type { PhoneFileStep } from './files.ts';
import { UnsupportedScreenshot, type AppPhones } from './app-driver.ts';
import type { AdbPhone } from './adb.ts';
import type { CheckPhone, MaintainPhone } from './maintenance.ts';
import { appMaintenance } from './app-maintenance.ts';
import type { ManageEmulator } from './sdk-tools.ts';
import { appNoticeAction, appNotices, NEEDS_APP_NOTICES, type NoticePhone } from './notifications.ts';

export interface MaintenancePhone { maintenance?: MaintainPhone; emulator?: ManageEmulator }

type Adb = PhoneDriver & PhoneWireless;

/** Which phones hang off this PC right now: `app` by device id (the Autark app's socket), `adb` by serial; and whether
 *  adb is installed here (phone.* can work then, and says when no phone is on the cable). */
export interface PhonesHere { here(): { app: string[]; adb: string[] }; adbInstalled(): boolean }

/** A phone's model as one comparable word: ADB says "SM S918B", the app "samsung SM-S918B". */
const modelKey = (model: string | undefined): string => (model ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Two model keys name one model; an unknown one names none. */
const sameModel = (a: string, b: string): boolean => Boolean(a && b) && (a.endsWith(b) || b.endsWith(a));

/** The refusal of the one rule; `on`: connected app phones of that model that do have phone use on. */
const useOff = (on: readonly string[]): string => `Phone use is off for a matching Autark app phone. Turn on Phone use in the Autark app on that phone.${on.length ? ` ${on.join(', ')} ${on.length > 1 ? 'have' : 'has'} it on: pass that serial if it is the phone you mean.` : ''} No command was sent.`;
const UNMATCHED = 'Could not match this ADB serial to any attached Autark app phone reliably. No command was sent.';

/** Input secrets need the Autark app: an ADB-only phone has no recording state and no bubble to show a replay in. */
const NEEDS_APP = 'Input recordings work through the Autark app with phone use on (skill phone-access); this phone is reached over ADB only. Nothing was touched.';

/** The keys the Autark app presses (UseService.key); ADB presses more (delete, tab, arrows …). */
const APP_KEYS: ReadonlySet<string> = new Set(['wakeup', 'back', 'home', 'recents', 'app_switch', 'notifications', 'quick_settings', 'enter']);

export function mergedPhones(adb: Adb & Pick<AdbPhone, 'attached' | 'installed' | 'screenshot'> & Partial<Pick<AdbPhone, 'runMaintenance' | 'emulator'>>, app: Pick<AppPhones, Exclude<keyof PhoneDriver, 'record' | 'gesture' | 'appFor'> | 'has' | 'serials'> & Partial<Pick<AppPhones, 'appFor' | 'fileStep' |'record' | 'gesture' | 'hardwareModel' | 'maintainStep' | 'notifyStep'>>): Adb & PhonesHere & MaintenancePhone & Required<NoticePhone> & { fileStep?: PhoneFileStep } {
  /** The one phone-use rule (header; 12.12.2026, S9: status was refused while screenshot ran): the connected app phones this ready ADB
   *  phone may be – those of its model and those with no model reported – all with phone use on (none: ADB's) – else it throws. */
  const appsFor = async (device: PhoneDevice): Promise<Array<{ phone: PhoneDevice; key: string }>> => {
    if (!app.serials().length) return [];
    const key = modelKey(device.model);
    if (!key) throw new WorkforceError('unavailable', UNMATCHED);
    // The reported hardware model, never the linked device's name, which the person can change.
    const known = (await app.devices()).map((phone) => ({ phone, key: modelKey(app.hardwareModel?.(phone.serial)) }));
    const attached = app.serials();
    if (!known.length || known.length !== attached.length || attached.some((id) => !known.some(({ phone }) => phone.serial === id))) {
      throw new WorkforceError('unavailable', UNMATCHED);
    }
    const may = known.filter((item) => !item.key || sameModel(item.key, key));
    if (may.some(({ phone }) => phone.state !== 'device')) throw new WorkforceError('unavailable', useOff(may.filter(({ phone }) => phone.state === 'device').map(({ phone }) => phone.serial)));
    return may;
  };
  /** The app phone a step on this ADB serial goes to: only one it certainly is (one app phone and one ADB phone of that model). */
  const appOf = async (adbSerial: string) => {
    if (!app.serials().length) return undefined;
    const listed = await adb.devices(); // a list that fails ends the step: without it the rule cannot be asked
    const device = listed.find((item) => item.serial === adbSerial);
    if (device?.state !== 'device') return undefined; // no ready ADB phone of that serial: ADB says so itself
    const may = await appsFor(device);
    const key = modelKey(device.model);
    return may.length === 1 && sameModel(may[0].key, key) && listed.filter((item) => sameModel(modelKey(item.model), key)).length === 1
      ? { serial: may[0].phone.serial, device: { ...device }, key, appKey: may[0].key } : undefined;
  };
  /** The driver for a step and the serial it is given: the app phone named, or any attached app phone when none is
   *  named; an ADB serial as the one rule says (appOf). */
  const route = async (serial: string | undefined): Promise<{ driver: PhoneDriver; serial: string | undefined; match?: Awaited<ReturnType<typeof appOf>> }> => {
    if (serial ? app.has(serial) : app.serials().length > 0) return { driver: app, serial };
    const match = serial ? await appOf(serial) : undefined;
    return match ? { driver: app, serial: match.serial, match } : { driver: adb, serial };
  };
  // One route decision for a maintenance call (quest 3.1.31 step 2): a phone named by its app device id, or any app phone when none is
  // named, answers over the Autark link what the app can – phone.status and phone.logcat (Autark's own log), app-maintenance.ts – and says
  // for every other tool that it works over ADB, not yet over the link. An ADB serial goes to ADB; nothing falls back from the app to ADB.
  const link = app.maintainStep ? { devices: () => app.devices(), maintainStep: app.maintainStep.bind(app) } : undefined;
  const viaApp = (serial: string | undefined) => (serial ? app.has(serial) : app.serials().length > 0);
  const checkMaintenance: CheckPhone = async (_serial, device) => {
    if (device && (await appsFor(device)).some(({ key }) => !key)) throw new WorkforceError('unavailable', UNMATCHED);
  };

  return {
    maintenance: adb.runMaintenance || link ? async (serial, op, signal, job) => {
      if (link && viaApp(serial)) return appMaintenance(link, serial, op, signal, job);
      if (!adb.runMaintenance) throw new WorkforceError('unavailable', 'ADB maintenance is not set up on this PC.');
      return adb.runMaintenance(serial, op, signal, checkMaintenance);
    } : undefined,
    emulator: adb.emulator?.bind(adb),
    available: async () => (await app.available()) || adb.available().catch(() => false),
    devices: async () => {
      const own = await app.devices();
      const viaAdb = (await adb.available().catch(() => false)) ? await adb.devices().catch(() => [] as PhoneDevice[]) : [];
      return [...own, ...viaAdb];
    },
    screenshot: async (serial?: string, step?: PhoneStepOptions): Promise<PhoneShot> => {
      const to = await route(serial);
      try { return await to.driver.screenshot(to.serial, step); } catch (error) {
        if (!(error instanceof UnsupportedScreenshot) || !serial || !to.match) throw error;
        // The app reply may be late. Require the same app and ADB connection, then pin it through dispatch.
        const transport = to.match.device.transport;
        const current = await appOf(serial);
        if (!current || current.serial !== to.serial || current.key !== to.match.key || current.appKey !== to.match.appKey
          || app.has(serial) || !transport || !/^\d+$/.test(transport) || current.device.transport !== transport) {
          throw new WorkforceError('unavailable', UNMATCHED);
        }
        step?.signal?.throwIfAborted();
        const check = async () => {
          const may = await appsFor(current.device);
          if (app.has(serial) || may.length !== 1 || may[0].phone.serial !== current.serial || may[0].key !== current.appKey) {
            throw new WorkforceError('unavailable', UNMATCHED);
          }
          step?.signal?.throwIfAborted();
        };
        return adb.screenshot(serial, step, { transport, check });
      }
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
      if (to.driver === app && serial && !app.has(serial) && !APP_KEYS.has(name.trim().toLowerCase())) return adb.key(serial, name, step);
      return to.driver.key(to.serial, name, step);
    },
    open: async (serial, target, step) => { const to = await route(serial); return to.driver.open(to.serial, target, step); },
    say: async (serial, value, buttons, step) => { const to = await route(serial); return to.driver.say(to.serial, value, buttons, step); },
    // Input secrets (owner 06.12.2026): recording and replay run through the Autark app only – its bubble, its Pause and ✕.
    record: async (serial, step) => { const to = await route(serial); if (!to.driver.record) throw new WorkforceError('unavailable', NEEDS_APP); return to.driver.record(to.serial, step); },
    gesture: async (serial, strokes, expect, step) => { const to = await route(serial); if (!to.driver.gesture) throw new WorkforceError('unavailable', NEEDS_APP); return to.driver.gesture(to.serial, strokes, expect, step); },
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
    pair: (address, code) => adb.pair(address, code),
    connect: (address) => adb.connect(address),
    disconnect: (serial) => adb.disconnect(serial),
    discover: () => adb.discover(),
    fileStep: app.fileStep?.bind(app),
    here: () => ({ app: app.serials(), adb: adb.attached() }),
    adbInstalled: () => adb.installed(),
  };
}
