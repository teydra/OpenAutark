// B-078: the phone.* tools' one driver over both ways to a phone – ADB (USB or wireless debugging, adb.ts) and the
// Autark Android app's phone use (app-driver.ts, serial = the phone's device id). phone.devices lists both; a step with
// a serial goes to the phone that carries it; without one it goes to the app phone whenever one is attached (the
// person's own link, owner 10.11.2026: "Mach das über das Remote-System"), and to ADB only when no app phone is there.
// say follows the same rule (only the app has a bubble). The same phone over ADB gets the same: an ADB serial whose app
// phone is attached with phone use on goes to the app (appOf), so every agent step on a person's phone shows the bubble and
// obeys Pause and ✕, and no ADB uiautomator session unbinds the app's accessibility service. Wireless pairing (pair, connect, disconnect, discover) stays ADB's. Maintenance (phone.status, phone.logcat …) takes the same
// choice once: an app phone answers status and Autark's own log over the link, the rest needs an ADB serial (app-maintenance.ts).
// Which phones hang off this PC right now (PhonesHere) says so without asking a phone again: the device caps carry it to
// my other PCs (devices/tools.ts localCaps), so every PC's prompt names the PC a phone is attached to.
// Notifications and their actions (3.1.216 Messages, notifications.ts) work through the Autark app only: an ADB-only phone is refused.
// Owns: that choice. Never: drives a phone itself.

import type { PhoneDriver, PhoneShot, PhoneStepOptions, PhoneTree, PhoneWireless } from './driver.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { PhoneDevice } from './uiautomator.ts';
import type { PhoneFileStep } from './files.ts';
import type { AppPhones } from './app-driver.ts';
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

/** Input secrets need the Autark app: an ADB-only phone has no recording state and no bubble to show a replay in. */
const NEEDS_APP = 'Input recordings work through the Autark app with phone use on (skill phone-access); this phone is reached over ADB only. Nothing was touched.';

/** The keys the Autark app presses (UseService.key); ADB presses more (delete, tab, arrows …). */
const APP_KEYS: ReadonlySet<string> = new Set(['wakeup', 'back', 'home', 'recents', 'app_switch', 'notifications', 'quick_settings', 'enter']);

export function mergedPhones(adb: Adb & Pick<AdbPhone, 'attached' | 'installed'> & Partial<Pick<AdbPhone, 'runMaintenance' | 'emulator'>>, app: Pick<AppPhones, Exclude<keyof PhoneDriver, 'record' | 'gesture' | 'appFor'> | 'has' | 'serials'> & Partial<Pick<AppPhones, 'appFor' | 'fileStep' |'record' | 'gesture' | 'hardwareModel' | 'maintainStep' | 'notifyStep'>>): Adb & PhonesHere & MaintenancePhone & Required<NoticePhone> & { fileStep?: PhoneFileStep } {
  /**
   * The app phone that is the same phone as this ADB serial, when its phone use is on – and only then (06.12.2026, S23: no
   * bubble, flicker). Only the app has a bubble, and it carries the person's Pause and ✕. Worse, `uiautomator dump` (every
   * ADB ui_tree, every ADB phone.wait text/gone poll) makes Android unbind the app's accessibility service while it runs:
   * the overlay window is removed and re-added about each second, and the app reports 'phone use off' meanwhile.
   * ADB cannot name its phone's app id, so the match is the model, and only an unambiguous one: one ready app phone, one
   * ADB phone of that model.
   */
  const appOf = async (adbSerial: string): Promise<string | undefined> => {
    if (app.serials().length === 0) return undefined;
    const listed = await adb.devices().catch(() => [] as PhoneDevice[]);
    const key = modelKey(listed.find((device) => device.serial === adbSerial)?.model);
    if (!key || listed.filter((device) => modelKey(device.model) === key).length !== 1) return undefined;
    const same = (await app.devices()).filter((device) => modelKey(device.model).endsWith(key));
    return same.length === 1 && same[0].state === 'device' ? same[0].serial : undefined;
  };
  /** The driver for a step and the serial it is given: the app phone named, or any attached app phone when none is
   *  named; an ADB serial of a phone whose app is ready goes to that app; else ADB. */
  const route = async (serial: string | undefined): Promise<{ driver: PhoneDriver; serial: string | undefined }> => {
    if (serial ? app.has(serial) : app.serials().length > 0) return { driver: app, serial };
    const id = serial ? await appOf(serial) : undefined;
    return id ? { driver: app, serial: id } : { driver: adb, serial };
  };
  // One route decision for a maintenance call (quest 3.1.31 step 2): a phone named by its app device id, or any app phone when none is
  // named, answers over the Autark link what the app can – phone.status and phone.logcat (Autark's own log), app-maintenance.ts – and says
  // for every other tool that it works over ADB, not yet over the link. An ADB serial goes to ADB; nothing falls back from the app to ADB.
  const link = app.maintainStep ? { devices: () => app.devices(), maintainStep: app.maintainStep.bind(app) } : undefined;
  const viaApp = (serial: string | undefined) => (serial ? app.has(serial) : app.serials().length > 0);
  // An ADB serial is refused while the matching app phone has phone use off, or when the two cannot be matched reliably (a model
  // unknown on either side): a command must not reach a phone whose person has not turned phone use on.
  const checkMaintenance: CheckPhone = async (_serial, device) => {
    if (!device || !app.serials().length) return;
    const known = await app.devices();
    const key = modelKey(device.model);
    const models = known.map((phone) => ({ phone, key: modelKey(app.hardwareModel ? app.hardwareModel(phone.serial) : phone.model) }));
    const matches = models.filter(({ key: appKey }) => key && appKey && (appKey.endsWith(key) || key.endsWith(appKey)));
    if (matches.some(({ phone }) => phone.state !== 'device')) {
      throw new WorkforceError('unavailable', 'Phone use is off for a matching Autark app phone. Turn on Phone use in the Autark app on that phone. No command was sent.');
    }
    if (!key || models.some((item) => !item.key)) {
      throw new WorkforceError('unavailable', 'Could not match this ADB serial to any attached Autark app phone reliably. No command was sent.');
    }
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
    screenshot: async (serial?: string, step?: PhoneStepOptions): Promise<PhoneShot> => { const to = await route(serial); return to.driver.screenshot(to.serial, step); },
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
