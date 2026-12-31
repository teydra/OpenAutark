// The Autark link's route for the maintenance tools (quest 3.1.31 step 2, PR 1, 09.12.2026): phone.status and phone.logcat on a
// phone linked through the Autark app answer over the app's own encrypted link – no ADB, no cable, works on mobile data. Read-only,
// no new Android permission: the status is what Android's plain APIs give, the log is Autark's own (the phone reads its own
// process's log and masks tokens, keys, passwords, e-mail addresses and phone numbers before a line leaves it). Every other
// maintenance tool needs ADB (through the app, app-shell.ts, or on this PC) and says so. The result keeps the ADB route's shape where the fields overlap; a field the
// app cannot read is left out, not faked. drivers.ts decides which route a call takes; this file only does the link route's part.
// Owns: the link route's requests, answers (shape-checked, bounded again here) and refusal lines. Never: picks ADB or the app, or runs an ADB command.

import { WorkforceError } from '../../shared/errors.ts';
import { LOG_CHARS_MAX, LOG_LINES_MAX, logAsk, tailLines, type Maintenance } from './maintenance.ts';
import type { PhoneStepOptions } from './driver.ts';
import type { PhoneDevice } from './uiautomator.ts';

/** What the link route needs of AppPhones (app-driver.ts). */
export interface LinkPhones {
  devices(): Promise<PhoneDevice[]>;
  maintainStep(serial: string, op: 'status' | 'logcat', args: Record<string, unknown>, step: PhoneStepOptions): Promise<unknown>;
}

export const MAINTENANCE_OFF = 'Phone use is off. Turn on Phone use in the Autark app on that phone. No command was sent.';

const OLD_APP = (what: string) => `This Autark app version cannot ${what} yet – update the Autark app on that phone (it updates itself); no read ran.`;

/** Says in one line what is true for a tool with no link route: it needs ADB, and what gives it. */
export const noLinkRoute = (kind: Maintenance['kind']) => new WorkforceError('unavailable',
  `phone.${kind} needs ADB. The person switches on Full access in the settings of the Autark app on the phone (Settings, Meetings), once; after that it works from anywhere. Else pass the ADB serial from phone.status as device: no ADB phone here is surely this one (knowledge.open devices/adb). No command was sent.`);

/** What the link itself can answer; everything else needs ADB. */
export const overLink = (kind: Maintenance['kind']): boolean => kind === 'status' || kind === 'logcat';

const noTarget = (serial: string | undefined, phones: PhoneDevice[]) => new WorkforceError(serial ? 'not_found' : 'conflict', serial
  ? `Phone ${serial} is not connected through the Autark app right now (app phones: ${phones.map((phone) => phone.serial).join(', ') || 'none'}); pass one of those as device. No command was sent.`
  : phones.length ? `Several phones are connected through the Autark app (${phones.map((phone) => phone.serial).join(', ')}); pass one of those as device. No command was sent.`
    : 'No phone is connected through the Autark app right now. No command was sent.');

export const LOG_SCOPE = `Autark’s own log on this phone only (the Autark app’s process), not the whole phone’s log: other apps and the system need ADB. Tokens, keys, passwords, e-mail addresses and phone numbers show as [redacted]; at most the newest ${LOG_LINES_MAX} lines within ${LOG_CHARS_MAX} characters.`;

const DISPLAYS: ReadonlySet<unknown> = new Set(['on', 'off', 'doze']);
const NETWORKS: ReadonlySet<unknown> = new Set(['wifi', 'mobile', 'ethernet', 'other', 'none']);
const text = (value: unknown, max: number) => (typeof value === 'string' && value ? value.slice(0, max) : undefined);
const flag = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const whole = (value: unknown, max: number) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max ? value : undefined);
const put = (out: Record<string, unknown>, key: string, value: unknown) => { if (value !== undefined) out[key] = value; };

/** The phone's status answer as the ADB route words it where the fields overlap (serial, online, state, display, batteryPercent, androidVersion, model). */
export function statusOf(serial: string, raw: unknown): Record<string, unknown> {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { serial, online: true, state: 'device', via: 'autark-app', phoneUse: 'on' };
  put(out, 'display', DISPLAYS.has(from.display) ? from.display : undefined);
  put(out, 'interactive', flag(from.interactive));
  put(out, 'locked', flag(from.locked));
  put(out, 'covered', from.covered === true ? true : undefined); // Autark's black cover: the display is on and looks black
  put(out, 'batteryPercent', whole(from.batteryPercent, 100));
  put(out, 'charging', flag(from.charging));
  put(out, 'androidVersion', text(from.androidVersion, 80));
  put(out, 'model', text(from.model, 120));
  put(out, 'appVersion', text(from.appVersion, 40));
  put(out, 'network', NETWORKS.has(from.network) ? from.network : undefined);
  put(out, 'freeStorageMb', whole(from.freeStorageMb, 1e9));
  return out;
}

/** The phone's own-log answer, bounded again here the way the ADB route bounds its lines, and saying plainly that it is Autark's log only. */
export function logOf(serial: string, raw: unknown, count: number): Record<string, unknown> {
  const from = (raw && typeof raw === 'object' ? raw : {}) as { lines?: unknown; truncated?: unknown };
  const lines = (Array.isArray(from.lines) ? from.lines : []).filter((line): line is string => typeof line === 'string');
  const bounded = tailLines(lines, count);
  return { serial, via: 'autark-app', scope: LOG_SCOPE, lines: bounded.lines, truncated: bounded.truncated || from.truncated === true };
}

/** One maintenance call on an app phone (drivers.ts calls it when the app phone is the target). */
export async function appMaintenance(app: LinkPhones, serial: string | undefined, op: Maintenance, signal: AbortSignal, job?: string): Promise<unknown> {
  if (op.kind !== 'status' && op.kind !== 'logcat') throw noLinkRoute(op.kind); // overLink, spelled out for the types
  if (op.kind === 'logcat' && op.package !== undefined) throw new WorkforceError('bad_request', 'Over the Autark link phone.logcat reads Autark’s own log only, so it takes no package. Other apps’ logs need ADB. No command was sent.');
  const ask = op.kind === 'logcat' ? logAsk(op) : undefined;
  const phones = await app.devices();
  const target = serial ? phones.find((phone) => phone.serial === serial) : phones.length === 1 ? phones[0] : undefined;
  if (!target) throw noTarget(serial, phones);
  if (target.state === 'phone use off') throw new WorkforceError('unavailable', MAINTENANCE_OFF);
  const args = ask ? { count: ask.count, priority: ask.priority, ...(op.kind === 'logcat' && op.tag ? { tag: op.tag } : {}), ...(ask.since === undefined ? {} : { sinceMs: ask.since }) } : {};
  const answer = await app.maintainStep(target.serial, op.kind, args, { signal, job }).catch((error: unknown) => {
    if (error instanceof WorkforceError && /^Unknown step (?:status|logcat)\b/i.test(error.message)) {
      throw new WorkforceError('unavailable', OLD_APP(op.kind === 'status' ? 'report its status' : 'read its log'));
    }
    throw error;
  });
  return ask ? logOf(target.serial, answer, ask.count) : statusOf(target.serial, answer);
}
