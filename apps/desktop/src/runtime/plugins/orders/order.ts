// What travels between PCs so that a plugin gets onto several of them, as two kinds of row (devices/sync/kinds):
// - an order: "install, pause, continue or remove this store plugin once", for one PC, for all PCs of a person or for the
//   whole company. Its key says where, what and who ordered it, so nobody overwrites somebody else's, and a removal of the
//   row (a cancel) still says whose it was. It carries no code and no words: the version is the commit and the hash the
//   orderer saw, and the PC itself looks that version up in the store (orders/rules.ts says who may). One more want sets
//   the icon bar of one device on the PCs it is for;
// - a report: "this is how it is here", with one writer, the PC whose key it names. `own` is for the PCs of the same person
//   and says what they need to show and set its plugins and bars; `company` names only what the company ordered and is for
//   the CEOs' PCs.
// Both arrive from another PC: every field is checked here, and what is not known here is left out.
// Owns: the shape and the keys of the two rows. Never: who may send or take one (rules.ts), or doing what one says.

import { createHash } from 'node:crypto';
import type { PluginDevices } from '../../../shared/api/methods-plugins.ts';
import type { PluginParts } from '../../../shared/model/plugin-access.ts';
import { isStoreId, nameOf } from '../store/list.ts';

/** The names of the two kinds. */
export const ORDERS = 'plugin_orders';
export const REPORTS = 'plugin_reports';

/** Where an order holds: one PC by its public key, all PCs of a person by their record id, or every PC of the company. */
export type Scope = { on: 'device'; key: string } | { on: 'user'; ref: string } | { on: 'company' };
export const WANTS = ['install', 'pause', 'resume', 'remove', 'bar'] as const;
export type Want = (typeof WANTS)[number];

/**
 * What the key of an order says. `plugin`: its name in the store, or `barOf` a device when its icon bar is meant.
 * `orderer`: the record id of the person, which stays when a user's number moves.
 */
export interface Address { scope: Scope; plugin: string; orderer: string }

/** The version the orderer saw. The store lists what else belongs to it. */
export interface Pin { commit: string; hash: string }

/** One device's icon bar: the folder names the person unticked, and their order, as the settings keep them. */
export interface Bar { off: string[]; order: string[] }

/** What an install says. */
export interface Install {
  /** The version, and what it could access as the orderer was shown it. */
  pin: Pin;
  access: PluginParts;
  /**
   * The public keys of the devices its dashboard shows on, when the person chose them one by one. Absent: on every device.
   * It counts only from the person themselves (worker.ts).
   */
  show?: string[];
}

/** An install by the name of the order that said it. */
export interface First extends Install { id: string }

export interface Order extends Address, Partial<Install> {
  /** Its own name: ordered again, it is another one. A PC notes by it what it has done. */
  id: string;
  want: Want;
  /** The public key of the PC it was ordered on. */
  device: string;
  /** For one PC: the record id of the person whose PC it was then. Given to somebody else, that PC is not meant any more. */
  whose?: string;
  /**
   * With `pause` and `resume`: the install it stands on. There is one row for each place, so a pause takes the install's: a PC
   * that was off all the time learns from here what it missed.
   */
  first?: First;
  /** With `bar`. */
  bar?: Bar;
}

const KEY = '[A-Za-z0-9_-]{1,100}';
const REF = '[A-Za-z0-9._-]{1,80}';
const ORDER_KEY = new RegExp(`^(?:(company)|device:(${KEY})|user:(${REF}))/([^/]{1,110})/(${REF})$`);
const REPORT_KEY = new RegExp(`^(${KEY})/(own|company)$`);
const BAR = new RegExp(`^bar:(${KEY})$`);
const ORDER_ID = /^[0-9a-f]{16}$/;
const DEVICE_KEY = new RegExp(`^${KEY}$`);
const PERSON = new RegExp(`^${REF}$`);
const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{64}$/;
/** A person may have named a plugin's folder themselves, so nearly anything; the settings keep the same. */
const FOLDER = /^(?!\.)[^\u0000-\u001f/\\]{1,255}$/;
const MAX_NAMES = 200;
const MAX_SHOWN = 100;

const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The icon bar of the device with this public key, as an order names it. No plugin in the store can be called so. */
export const barOf = (key: string): string => `bar:${key}`;
/** The public key of the device whose bar it is; undefined: a plugin is meant. */
export const barIn = (plugin: string): string | undefined => BAR.exec(plugin)?.[1];

const scopeKey = (scope: Scope): string => (scope.on === 'device' ? `device:${scope.key}` : scope.on === 'user' ? `user:${scope.ref}` : 'company');
export const orderKey = ({ scope, plugin, orderer }: Address): string => `${scopeKey(scope)}/${plugin}/${orderer}`;

export function readOrderKey(key: string): Address | undefined {
  const match = ORDER_KEY.exec(key);
  if (!match || !(isStoreId(match[4]) || (BAR.test(match[4]) && !match[1]))) return undefined; // nobody sets the bars of a whole company
  const scope: Scope = match[1] ? { on: 'company' } : match[2] ? { on: 'device', key: match[2] } : { on: 'user', ref: match[3] };
  return { scope, plugin: match[4], orderer: match[5] };
}

function readAccess(value: unknown): PluginParts | undefined {
  if (!isRecord(value)) return undefined;
  const { dashboard, program, internet } = value;
  return typeof dashboard === 'boolean' && typeof program === 'boolean' && typeof internet === 'boolean' ? { dashboard, program, internet } : undefined;
}

const readNames = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length <= MAX_NAMES
  && value.every((name): name is string => matches(name, FOLDER)) ? [...new Set(value)] : undefined);

function readBar(value: unknown): Bar | undefined {
  if (!isRecord(value)) return undefined;
  const off = readNames(value.off);
  const order = readNames(value.order);
  return off && order ? { off, order } : undefined;
}

const installState = ({ pin, access, show }: Partial<Install>): Record<string, unknown> => ({
  ...(pin ? { pin: { ...pin } } : {}), ...(access ? { access: { ...access } } : {}), ...(show ? { show: [...show] } : {}),
});

/** An install needs its version and its access. */
function readInstall({ pin, access: parts, show }: Record<string, unknown>): Install | undefined {
  const access = readAccess(parts);
  if (!access || !isRecord(pin) || !matches(pin.commit, COMMIT) || !matches(pin.hash, HASH)) return undefined;
  if (show !== undefined && !(Array.isArray(show) && show.length <= MAX_SHOWN && show.every((key) => matches(key, DEVICE_KEY)))) return undefined;
  return { pin: { commit: pin.commit, hash: pin.hash }, access, ...(show === undefined ? {} : { show: [...new Set(show as string[])] }) };
}

/** What an order's row holds beside its key. */
export function orderState({ id, want, device, whose, first, bar, ...install }: Order): Record<string, unknown> {
  return {
    id, want, device, ...(whose ? { whose } : {}), ...installState(install), ...(first ? { first: { id: first.id, ...installState(first) } } : {}),
    ...(bar ? { bar: { off: [...bar.off], order: [...bar.order] } } : {}),
  };
}

/** An order as somebody was shown it: the same name with another version or another access has another mark. */
export const markOf = (order: Order): string => createHash('sha256').update(JSON.stringify([orderKey(order), orderState(order)])).digest('hex');

/** An order as it arrived, or undefined when it is none: one for a single PC says whose that was. */
export function readOrder(key: string, state: unknown): Order | undefined {
  const address = readOrderKey(key);
  if (!address || !isRecord(state)) return undefined;
  const { id, want, device, whose, first } = state;
  if (!matches(id, ORDER_ID) || !matches(device, DEVICE_KEY) || !WANTS.includes(want as Want)) return undefined;
  if ((want === 'bar') !== (barIn(address.plugin) !== undefined)) return undefined;
  const order: Order = { ...address, id, want: want as Want, device };
  if (address.scope.on === 'device') {
    if (!matches(whose, PERSON)) return undefined;
    order.whose = whose;
  }
  if (order.want === 'bar') {
    const bar = readBar(state.bar);
    return bar && { ...order, bar };
  }
  if (order.want === 'install') {
    const install = readInstall(state);
    return install && { ...order, ...install };
  }
  if (order.want === 'remove' || first === undefined) return order;
  const install = isRecord(first) ? readInstall(first) : undefined;
  return install && isRecord(first) && matches(first.id, ORDER_ID) && first.id !== id ? { ...order, first: { id: first.id, ...install } } : undefined;
}

/**
 * Why a PC did not do what an order says. `newer`: the store lists another version by now. `out`: the store took it out.
 * `gone`: the store no longer lists it. `changed`: its files were changed on that PC. `more`: it can access more than the
 * orderer was shown. `offline`: the store could not be reached. `space`: no room. `other`: that PC's log says more.
 * Why it no longer counts there (`ended`): `no`: somebody there said no. `absent`: the plugin is not there, so there is nothing
 * to pause. `own`: the person there installed or paused it themselves. Without one of these another order counts there.
 * With `done` only `own`: an install met what the person there had installed themselves, and it stays theirs.
 */
export const WHYS = ['newer', 'out', 'gone', 'changed', 'more', 'offline', 'space', 'other', 'no', 'absent', 'own'] as const;
export type Why = (typeof WHYS)[number];
/** Where an order stands on a PC. `asks`: it waits for a yes there. `ended`: it no longer counts there. */
export const STAGES = ['works', 'asks', 'done', 'failed', 'ended'] as const;
export type Stage = (typeof STAGES)[number];
export const PRESENCE = ['on', 'paused', 'absent'] as const;

export interface ReportLine {
  /** Its folder on that PC, and its name in the store when it came from there. */
  folder: string;
  store?: string;
  is: (typeof PRESENCE)[number];
  /** The version there. */
  hash?: string;
  /** The newest order about it, by its id, and where that stands. */
  order?: { id: string; stage: Stage; why?: Why };
  /** In `own` only, for the list a bar is set in: its title, whether it has a dashboard, and which devices it is for. */
  title?: string;
  dashboard?: true;
  devices?: PluginDevices;
}

/**
 * How a PC is. In `own` only: `bars`, every bar that is kept there, by the public key of its device; `did`, the orders for a
 * bar it is through with, so the others show as waiting.
 */
export interface Report { plugins: ReportLine[]; bars?: Record<string, Bar>; did?: string[] }

const TITLE = /^[^\u0000-\u001f]{1,80}$/;
const MAX_LINES = 500;
export const MAX_BARS = 100;

export type ReportFor = 'own' | 'company';
export const reportKey = (device: string, side: ReportFor): string => `${device}/${side}`;
export function readReportKey(key: string): { device: string; side: ReportFor } | undefined {
  const match = REPORT_KEY.exec(key);
  return match ? { device: match[1], side: match[2] as ReportFor } : undefined;
}

function readLine(value: unknown, side: ReportFor): ReportLine | undefined {
  if (!isRecord(value) || !matches(value.folder, FOLDER) || !PRESENCE.includes(value.is as ReportLine['is'])) return undefined;
  // a person's own plugins are nothing for the company, and a CEO's agents read these lines: no words of that PC in them
  if (side === 'company' && !(isStoreId(value.store) && value.folder === nameOf(value.store))) return undefined;
  const { order, devices } = value;
  const about = isRecord(order) && matches(order.id, ORDER_ID) && STAGES.includes(order.stage as Stage)
    ? { id: order.id, stage: order.stage as Stage, ...(WHYS.includes(order.why as Why) ? { why: order.why as Why } : {}) } : undefined;
  const line: ReportLine = {
    folder: value.folder, ...(isStoreId(value.store) ? { store: value.store } : {}), is: value.is as ReportLine['is'],
    ...(matches(value.hash, HASH) ? { hash: value.hash } : {}), ...(about ? { order: about } : {}),
  };
  if (side === 'company') return line;
  return {
    ...line, ...(matches(value.title, TITLE) ? { title: value.title } : {}), ...(value.dashboard === true ? { dashboard: true } : {}),
    ...(devices === 'pc' || devices === 'phone' ? { devices } : {}),
  };
}

function readBars(value: unknown): Record<string, Bar> | undefined {
  if (!isRecord(value)) return undefined;
  const bars = Object.entries(value).slice(0, MAX_BARS).flatMap(([key, one]): [string, Bar][] => {
    const bar = DEVICE_KEY.test(key) ? readBar(one) : undefined;
    return bar ? [[key, bar]] : [];
  });
  return bars.length ? Object.fromEntries(bars) : undefined;
}

/** A report as it arrived; a line or a bar that is none is left out, so a newer app's report still says the rest. */
export function readReport(side: ReportFor, state: unknown): Report | undefined {
  if (!isRecord(state) || !Array.isArray(state.plugins) || state.plugins.length > MAX_LINES) return undefined;
  const plugins = state.plugins.map((line) => readLine(line, side)).filter((line): line is ReportLine => line !== undefined);
  if (side === 'company') return { plugins };
  const bars = readBars(state.bars);
  const did = Array.isArray(state.did) ? state.did.slice(0, MAX_BARS).filter((id): id is string => matches(id, ORDER_ID)) : [];
  return { plugins, ...(bars ? { bars } : {}), ...(did.length ? { did } : {}) };
}
