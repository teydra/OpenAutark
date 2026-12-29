// The way a start (START, device-start.ts) takes to a PC whose Autark is closed, and what a phone knows while no PC answers.
// - A wake: through the PC this page is connected to (devices.wake – that PC sends it, runtime/devices/wake.ts); when no PC
//   answers, or that PC has no meeting server, through the phone's own meeting-server link: the Android app or the native iPhone
//   app ({t:'wake'} over its port, answered {t:'woken'} – relay/Wake.java, apps/ios Core/Wake.swift; an app that can says so with
//   `wake: true` in its 'status'). It signs with the phone's own key; the PC's wake
//   helper takes it because the PC pinned my phones (wake.ts wakeFileFor).
// - The kept list: the last live device list (with each PC's wake key) in this device's IndexedDB (DEVICES_KEY), shown
//   while the PC does not answer – as "unreachable": no PC is this page's own or online then, so each can be started. The page
//   writes it while it is open; a phone app that wakes PCs itself also without it (watchKept), so its connection line has the key.
// Owns: the order of the devices of one person (whose they are: device-people.ts), which PC can be woken and the way a wake takes, the kept list and its unreachable view.
// Never: holds a private key or a token (the list carries public keys only), or wakes anything but the PC asked for.

import { effect, signal, untracked } from '@preact/signals';
import type { Device } from '../../shared/model/devices.ts';
import { deviceList } from '../lib/devices.ts';
import { RpcError } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { idbGet, idbSet } from '../pwa/idb.ts';
import { inNativeApp } from '../pwa/native.ts';
import { hasNativePort, onNative, sendNative } from '../pwa/native-port.ts';

/** The list as shown: without removed or pairing rows, but with a removed one its person is asked about (Device.held pair); PCs first, then by name. The PC that answers has no place of its own: a kept list knows none, and the order stays when the connection goes. */
export function shownDevices<T extends Pick<Device, 'kind' | 'name' | 'status' | 'held'>>(list: readonly T[]): T[] {
  return list.filter((device) => (device.status !== 'revoked' || device.held?.pair !== undefined) && device.status !== 'pairing')
    .sort((a, b) => Number(b.kind === 'pc') - Number(a.kind === 'pc') || a.name.localeCompare(b.name));
}

/** My own PC (no employee's, none I joined as an employee) that is offline and sent its wake helper's key. */
export function canWake(device: Pick<Device, 'kind' | 'self' | 'status' | 'personId' | 'joinedAs' | 'outdated' | 'caps'>): boolean {
  return device.kind === 'pc' && !device.self && device.status === 'offline' && !device.personId
    && device.joinedAs !== 'employee' && !device.outdated && Boolean(device.caps.wakeKey);
}

/** The phone's own way to the meeting server: 'android' – the phone app's own port (the Android or the iPhone app). */
export type OwnWay = 'android';

/** The phone app said in its 'status' that it wakes PCs itself (an older app says nothing and is not asked). */
export const androidWakes = signal(false);
let heard = false;

/** This page's own way to wake a PC without any PC's help, or undefined (a browser, an older phone app). */
export function ownWay(): OwnWay | undefined {
  if (inNativeApp()) {
    if (!heard) { heard = true; untracked(() => onNative('status', (msg) => { androidWakes.value = msg.wake === true; })); } // the first ask may come from a computed
    if (androidWakes.value && hasNativePort()) return 'android';
  }
  return undefined;
}

/** Allow for finding the helper (10 s), a direct WebRTC connection (up to 34 s on iOS) and its sealed reply (10 s). */
export const ANDROID_WAKE_MS = 60_000;

/** Asks the Android app to wake `device` with its own key; resolves on {t:'woken', id}, rejects with the app's sentence. */
export function askAndroid(device: Pick<Device, 'id' | 'name'>, key: string, waitMs: number = ANDROID_WAKE_MS): Promise<void> {
  return new Promise((resolve, reject) => {
    let off: () => void = () => undefined;
    const timer = setTimeout(() => { off(); reject(new Error(`The Autark app on this phone did not answer about ${device.name}.`)); }, waitMs);
    off = onNative('woken', (msg) => {
      if (msg.id !== device.id) return;
      clearTimeout(timer);
      off();
      if (typeof msg.error === 'string' && msg.error) reject(new Error(msg.error.slice(0, 300)));
      else resolve();
    });
    if (!sendNative({ t: 'wake', id: device.id, key, name: device.name })) { clearTimeout(timer); off(); reject(new Error('The Autark app on this phone is not ready yet – try again in a moment.')); }
  });
}

export interface WakeDeps {
  /** The page's connection to a PC is open. */
  open(): boolean;
  /** devices.wake on that PC. */
  call(id: string): Promise<unknown>;
  own: OwnWay | undefined;
  android(device: Device, key: string): Promise<void>;
}

export const liveDeps = (): WakeDeps => ({
  open: () => rpc.status.peek() === 'open',
  call: (id) => rpc.call('devices.wake', { id }),
  own: ownWay(),
  android: (device, key) => askAndroid(device, key),
});

/** True when a Start pressed here has a way to go: an open connection to a PC, or the phone's own link. */
export const wakesFromHere = (open: boolean, own: OwnWay | undefined): boolean => open || own !== undefined;

/**
 * Wakes `device`: through the connected PC first; when it cannot ('unavailable' – no meeting server there, or the
 * connection went), got no answer in time or no PC answers, through the phone's own link. Returns the way it went; rejects with a sentence:
 * the PC's own when all my PCs tried and the phone could not either (`tried`, runtime/devices/sync/wake-near.ts), for it says more.
 */
export async function wakePc(device: Device, deps: WakeDeps = liveDeps()): Promise<'pc' | OwnWay> {
  const key = device.caps.wakeKey;
  const own = key ? deps.own : undefined;
  let tried: RpcError | undefined;
  if (deps.open()) {
    try {
      await deps.call(device.id);
      return 'pc';
    } catch (error) {
      if (!own || !(error instanceof RpcError && (error.code === 'unavailable' || error.code === 'timeout'))) throw error;
      if (error.data.details?.tried === true) tried = error;
    }
  }
  if (!own || !key) throw new Error(`${device.name} can be started from here only while one of your PCs is reachable.`);
  try { await deps.android(device, key); } catch (error) { throw tried ?? error; }
  return own;
}

// ------------------------------------------------------------------ the kept list

/** The IndexedDB key of the kept device list (pwa/idb.ts; next to D1's offline copy). */
export const DEVICES_KEY = 'devices';
const KINDS = new Set(['pc', 'phone', 'browser']);

/** A stored value as the kept list, or undefined (only rows with the parts the page reads). */
export function readDevicesCopy(value: unknown): Device[] | undefined {
  const o = value as { v?: unknown; list?: unknown } | null;
  if (!o || typeof o !== 'object' || o.v !== 1 || !Array.isArray(o.list)) return undefined;
  return (o.list as Array<Partial<Device> | null>).filter((row): row is Device => Boolean(row && typeof row.id === 'string'
    && typeof row.name === 'string' && KINDS.has(row.kind as string) && typeof row.status === 'string'
    && row.caps && typeof row.caps === 'object' && typeof row.fingerprint === 'string')).slice(0, 200);
}

/** Keeps a live list (never throws). */
export const keepDevices = (list: readonly Device[], now: number = Date.now()): Promise<void> =>
  idbSet(DEVICES_KEY, { v: 1, at: now, list }).catch(() => undefined);

/** The kept list, if there is one. */
export const keptDevices = (): Promise<Device[] | undefined> => idbGet<unknown>(DEVICES_KEY).then(readDevicesCopy, () => undefined);

/** What a start needs to know of a list: when none of it changed, the kept one is good. */
const kept = (list: readonly Device[]): string => JSON.stringify(list.map((device) =>
  [device.id, device.name, device.kind, device.self, device.caps.wakeKey, device.personId, device.joinedAs, device.status === 'revoked']));

/** Keeps the list for a phone app that wakes PCs itself, whenever a live one changed in what a start needs. Returns its stop. */
export function watchKept(keep: (list: readonly Device[]) => unknown = keepDevices): () => void {
  let last = '';
  return effect(() => {
    if (!ownWay() || rpc.status.value !== 'open' || !deviceList.loaded.value || !can('devices.list')) return;
    const list = deviceList.items.value;
    if (kept(list) === last) return;
    last = kept(list);
    void keep(list);
  });
}

/** The list while no PC answers this page: no PC is its own or online from here. */
export function unreachableView(list: readonly Device[]): Device[] {
  return list.map((device) => (device.kind !== 'pc' ? device
    : { ...device, self: false, status: device.status === 'online' || device.status === 'connecting' ? 'offline' : device.status }));
}
