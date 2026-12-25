// What travels between PCs so that a plugin gets onto several of them, as two kinds of row (devices/sync/kinds):
// - an order: "install, pause, continue or remove this store plugin once", for one PC, for all PCs of a person or for the
//   whole company. Its key says where, what and who ordered it, so nobody overwrites somebody else's, and a removal of the
//   row (a cancel) still says whose it was. It carries no code and no words: the version is the commit and the hash the
//   orderer saw, and the PC itself looks that version up in the store (orders/rules.ts says who may);
// - a report: "this is how it is here", with one writer, the PC whose key it names. `own` is for the PCs of the same person,
//   `company` names only what the company ordered and is for the CEOs' PCs.
// Both arrive from another PC: every field is checked here, and what is not known here is left out.
// Owns: the shape and the keys of the two rows. Never: who may send or take one (rules.ts), or doing what one says.

import type { PluginParts } from '../../../shared/model/plugin-access.ts';
import { isStoreId } from '../store/list.ts';

/** The names of the two kinds. */
export const ORDERS = 'plugin_orders';
export const REPORTS = 'plugin_reports';

/** Where an order holds: one PC by its public key, all PCs of a person by their record id, or every PC of the company. */
export type Scope = { on: 'device'; key: string } | { on: 'user'; ref: string } | { on: 'company' };
export const WANTS = ['install', 'pause', 'resume', 'remove'] as const;
export type Want = (typeof WANTS)[number];

/** What the key of an order says. `orderer`: the record id of the person, which stays when a user's number moves. */
export interface Address { scope: Scope; plugin: string; orderer: string }

/** The version the orderer saw. The store lists what else belongs to it. */
export interface Pin { commit: string; hash: string }

export interface Order extends Address {
  /** Its own name: ordered again, it is another one. A PC notes by it what it has done. */
  id: string;
  want: Want;
  /** The public key of the PC it was ordered on. */
  device: string;
  /** For one PC: the record id of the person whose PC it was then. Given to somebody else, that PC is not meant any more. */
  whose?: string;
  /** With `install`: the version, and what it could access as the orderer was shown it. */
  pin?: Pin;
  access?: PluginParts;
}

const KEY = '[A-Za-z0-9_-]{1,100}';
const REF = '[A-Za-z0-9._-]{1,80}';
const ORDER_KEY = new RegExp(`^(?:(company)|device:(${KEY})|user:(${REF}))/([^/]{1,100})/(${REF})$`);
const REPORT_KEY = new RegExp(`^(${KEY})/(own|company)$`);
const ORDER_ID = /^[0-9a-f]{16}$/;
const DEVICE_KEY = new RegExp(`^${KEY}$`);
const PERSON = new RegExp(`^${REF}$`);
const COMMIT = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{64}$/;

const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const scopeKey = (scope: Scope): string => (scope.on === 'device' ? `device:${scope.key}` : scope.on === 'user' ? `user:${scope.ref}` : 'company');
export const orderKey = ({ scope, plugin, orderer }: Address): string => `${scopeKey(scope)}/${plugin}/${orderer}`;

export function readOrderKey(key: string): Address | undefined {
  const match = ORDER_KEY.exec(key);
  if (!match || !isStoreId(match[4])) return undefined;
  const scope: Scope = match[1] ? { on: 'company' } : match[2] ? { on: 'device', key: match[2] } : { on: 'user', ref: match[3] };
  return { scope, plugin: match[4], orderer: match[5] };
}

function readAccess(value: unknown): PluginParts | undefined {
  if (!isRecord(value)) return undefined;
  const { dashboard, program, internet } = value;
  return typeof dashboard === 'boolean' && typeof program === 'boolean' && typeof internet === 'boolean' ? { dashboard, program, internet } : undefined;
}

/** What an order's row holds beside its key. */
export function orderState({ id, want, device, whose, pin, access }: Order): Record<string, unknown> {
  return { id, want, device, ...(whose ? { whose } : {}), ...(pin ? { pin: { ...pin } } : {}), ...(access ? { access: { ...access } } : {}) };
}

/** An order as it arrived, or undefined when it is none: neither is an install without its version and its access, nor one for a PC that does not say whose. */
export function readOrder(key: string, state: unknown): Order | undefined {
  const address = readOrderKey(key);
  if (!address || !isRecord(state)) return undefined;
  const { id, want, device, whose, pin } = state;
  if (!matches(id, ORDER_ID) || !matches(device, DEVICE_KEY) || !WANTS.includes(want as Want)) return undefined;
  const order: Order = { ...address, id, want: want as Want, device };
  if (address.scope.on === 'device') {
    if (!matches(whose, PERSON)) return undefined;
    order.whose = whose;
  }
  if (order.want !== 'install') return order;
  const access = readAccess(state.access);
  if (!access || !isRecord(pin) || !matches(pin.commit, COMMIT) || !matches(pin.hash, HASH)) return undefined;
  return { ...order, pin: { commit: pin.commit, hash: pin.hash }, access };
}

/**
 * Why a PC did not do what an order says. `newer`: the store lists another version by now. `out`: the store took it out.
 * `gone`: the store no longer lists it. `changed`: its files were changed on that PC. `more`: it can access more than the
 * orderer was shown. `offline`: the store could not be reached. `space`: no room. `other`: that PC's own page says more.
 */
export const WHYS = ['newer', 'out', 'gone', 'changed', 'more', 'offline', 'space', 'other'] as const;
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
}

const FOLDER = /^[a-z0-9-]{1,40}$/;
const MAX_LINES = 500;

export type ReportFor = 'own' | 'company';
export const reportKey = (device: string, side: ReportFor): string => `${device}/${side}`;
export function readReportKey(key: string): { device: string; side: ReportFor } | undefined {
  const match = REPORT_KEY.exec(key);
  return match ? { device: match[1], side: match[2] as ReportFor } : undefined;
}

function readLine(value: unknown): ReportLine | undefined {
  if (!isRecord(value) || !matches(value.folder, FOLDER) || !PRESENCE.includes(value.is as ReportLine['is'])) return undefined;
  const { order } = value;
  const about = isRecord(order) && matches(order.id, ORDER_ID) && STAGES.includes(order.stage as Stage)
    ? { id: order.id, stage: order.stage as Stage, ...(WHYS.includes(order.why as Why) ? { why: order.why as Why } : {}) } : undefined;
  return {
    folder: value.folder, ...(isStoreId(value.store) ? { store: value.store } : {}), is: value.is as ReportLine['is'],
    ...(matches(value.hash, HASH) ? { hash: value.hash } : {}), ...(about ? { order: about } : {}),
  };
}

/** The lines of a report as it arrived; a line that is none is left out, so a newer app's report still says the rest. */
export function readReport(state: unknown): ReportLine[] | undefined {
  if (!isRecord(state) || !Array.isArray(state.plugins) || state.plugins.length > MAX_LINES) return undefined;
  return state.plugins.map(readLine).filter((line): line is ReportLine => line !== undefined);
}
