// Starting Autark on a PC of mine that this page cannot reach (23.12.2026, CEO: "when they say it's off, then it must give a
// button to wake it on, like Wake-on-LAN, but only the app, not the whole PC"). One answer and one start per PC, shared by every
// view that names such a PC: the chat's line (chat/PcOff.tsx), its row in Settings › Devices (DevicesGroup.tsx) and a phone's
// connection line (shell/connection-line.ts).
// - What is known: devices.waiting – the PC is on and only Autark is closed there, or nothing answers. Asked when a view
//   shows the PC, once more after LOOK_AGAIN_MS, after a reconnect and when the window is looked at again later. "It is on" is a
//   claim: while it stands in a view somebody can see, it is asked again every FRESH_MS; anything else is never asked in a loop.
//   An answer older than FRESH_MS is dropped before the next ask. Going from chat to chat asks at most once per PC in ASK_PAUSE_MS:
//   the meeting server answers ten such questions a minute for all devices behind one address.
// - Start: the one way of device-wake.ts wakePc, "Starting…" until the PC is online, at most ONLINE_WAIT_MS; then one
//   sentence with the reason and the button again. One start per PC at a time, whichever view it was pressed in. When only a
//   wake-up packet could go out, the sentence names the PCs that sent it; when none of them is in that PC's network, it comes at once.
// Owns: these answers and starts, and the words of a start that brought nothing. Never: starts by itself, says a PC is off
// (nobody can know that from here), or draws anything.

import { effect, signal, type Signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Device } from '../../shared/model/devices.ts';
import { andList } from '../calls/in-call-model.ts';
import { deviceList } from '../lib/devices.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { useLoad } from '../lib/use-load.ts';
import { canWake, liveDeps, ownWay, wakePc, wakesFromHere, type WakeDeps } from './device-wake.ts';

/** The one word for it in the whole app, and the button while it runs. */
export const START = 'Start';
export const STARTING = 'Starting…';
/** How long a started PC may take until it is online. */
export const ONLINE_WAIT_MS = 90_000;
/** An answer or a failed start older than this is not shown any more once the page asks again. */
export const FRESH_MS = 60_000;
/** The one second look after an answer that found nobody (a PC that is just closing puts its helper up a little later). */
export const LOOK_AGAIN_MS = 30_000;
/** A view that comes up asks nothing when the PC was asked about this recently. */
export const ASK_PAUSE_MS = 15_000;

interface Answer { waiting: boolean; at: number }
interface Start { busy: boolean; error?: string; at: number }
const answers = signal<ReadonlyMap<string, Answer>>(new Map());
const starts = signal<ReadonlyMap<string, Start>>(new Map());

function put<T>(into: Signal<ReadonlyMap<string, T>>, id: string, value: T | undefined): void {
  if (value === undefined && !into.peek().has(id)) return;
  const next = new Map(into.peek());
  if (value === undefined) next.delete(id); else next.set(id, value);
  into.value = next;
}

/** What a view shows for a PC. */
export interface StartView {
  /** Show the button: Start, or at rest "Starting…" while `busy`. */
  button: boolean;
  busy: boolean;
  /** true: the PC is on, only Autark is closed there; false: nothing answered; undefined: not known (yet). */
  waiting?: boolean;
  /** Why the last start brought nothing. */
  error?: string;
}

/** The view of `device` now (read it while rendering: it follows the answers, the start and the connection). */
export function startView(device: Device): StartView {
  const open = rpc.status.value === 'open';
  const may = canWake(device) && wakesFromHere(open, ownWay()) && can('devices.wake');
  const start = starts.value.get(device.id);
  const waiting = open && canWake(device) ? answers.value.get(device.id)?.waiting : undefined;
  if (start?.busy) return { button: true, busy: true, ...(waiting === undefined ? {} : { waiting }) };
  return { button: may, busy: false, ...(waiting === undefined ? {} : { waiting }), ...(may && start?.error ? { error: start.error } : {}) };
}

const asking = new Map<string, Promise<boolean | undefined>>();
/** When each PC was asked about last, also when nobody could tell. */
const askedAt = new Map<string, number>();

/** Asks once whether Autark on that PC waits to be started; views that ask meanwhile share the answer. undefined: no way to know. */
export function askWaiting(id: string): Promise<boolean | undefined> {
  const running = asking.get(id);
  if (running) return running;
  if (rpc.status.peek() !== 'open' || !can('devices.waiting')) return Promise.resolve(undefined);
  askedAt.set(id, Date.now());
  const ask = rpc.call('devices.waiting', { id }).then(
    ({ waiting }) => { put(answers, id, { waiting, at: Date.now() }); return waiting; },
    () => {
      if (rpc.status.peek() !== 'open') askedAt.delete(id); // the connection went, not the PC: the next one asks at once
      put(answers, id, undefined);
      return undefined;
    },
  ).finally(() => asking.delete(id));
  asking.set(id, ask);
  return ask;
}

/** Lets go of why a start failed, once it no longer says anything about now. */
export function forgetFailure(id: string): void {
  if (starts.peek().get(id)?.busy === false) put(starts, id, undefined);
}

/** Drops what is too old to show and asks again. */
function look(id: string): void {
  const now = Date.now();
  if (starts.peek().get(id)?.busy) return; // the start asks itself when it ends
  if (now - (answers.peek().get(id)?.at ?? now) >= FRESH_MS) put(answers, id, undefined);
  if (now - (starts.peek().get(id)?.at ?? now) >= FRESH_MS) forgetFailure(id);
  if (now - (askedAt.get(id) ?? -Infinity) >= ASK_PAUSE_MS) void askWaiting(id);
}

/** The PC is back: what was known of it while it was away is over, and the next time it goes it is asked about at once. */
function cameBack(id: string): void {
  put(answers, id, undefined);
  askedAt.delete(id);
  forgetFailure(id);
}

/** Keeps the answers for these PCs current while a view shows them (see the header). Returns its stop. */
export function followWaiting(ids: readonly string[]): () => void {
  for (const id of ids) look(id);
  let looked = Date.now();
  const again = setTimeout(() => { for (const id of ids) if (answers.peek().get(id)?.waiting !== true) look(id); }, LOOK_AGAIN_MS);
  const page = typeof document === 'undefined' ? undefined : document;
  const holds = setInterval(() => {
    if (page && page.visibilityState !== 'visible') return;
    const now = Date.now(); // another view may have asked just now: the meeting server takes few questions a minute
    for (const id of ids) if (answers.peek().get(id)?.waiting && !starts.peek().get(id)?.busy && now - (askedAt.get(id) ?? 0) >= LOOK_AGAIN_MS) void askWaiting(id);
  }, FRESH_MS);
  const seen = () => {
    if (page?.visibilityState !== 'visible' || Date.now() - looked < FRESH_MS) return;
    looked = Date.now();
    for (const id of ids) look(id);
  };
  page?.addEventListener('visibilitychange', seen);
  return () => { clearTimeout(again); clearInterval(holds); page?.removeEventListener('visibilitychange', seen); };
}

/** The PCs of `list` worth asking about now, as one value (a view's dependency). */
export function askable(list: readonly Device[]): string {
  return rpc.status.value === 'open' && can('devices.waiting') ? list.filter(canWake).map((device) => device.id).join(' ') : '';
}

/** A view shows these devices: what is known about the PCs that are away stays current. `all`: every device it knows, when it shows only those away. */
export function useWaiting(list: readonly Device[], all: readonly Device[] = list): void {
  const ids = askable(list);
  const back = all.filter((device) => device.status === 'online').map((device) => device.id).join(' ');
  useEffect(() => { for (const id of back.split(' ')) cameBack(id); }, [back]);
  useLoad(() => (ids ? followWaiting(ids.split(' ')) : undefined), [ids]);
}

/** Resolves true once this page sees the PC online, false after `waitMs`. */
function comesOnline(id: string, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const release = deviceList.hold();
    // without a connection the list is the one of before: only a newer one says who is online
    const before = rpc.status.peek() === 'open' ? undefined : deviceList.items.peek();
    const end = (online: boolean) => { clearTimeout(timer); stop(); release(); resolve(online); };
    const timer = setTimeout(() => end(false), waitMs);
    const stop = effect(() => {
      const list = deviceList.items.value;
      if (rpc.status.value !== 'open' || list === before) return;
      if (list.some((device) => device.id === id && (device.self || device.status === 'online'))) queueMicrotask(() => end(true)); // after `stop` exists
    });
  });
}

/** What the connected PC says of a start (devices.wake); one with an older Autark names only `packet`, or packet and helper. */
interface Sent { packet?: boolean; helper?: boolean; by?: string[]; there?: false }

/** Why a PC is not online after ONLINE_WAIT_MS. `took`: its helper took the start; else a packet went out, which proves nothing, from the PCs `by`. */
export function lateText(name: string, waiting: boolean | undefined, took: boolean, by: readonly string[] = []): string {
  if (waiting) return `Autark did not start on ${name}. Try again, or open it there.`;
  if (took) return `Autark was started on ${name}, but ${name} has not connected yet.`;
  const late = `did not answer within ${ONLINE_WAIT_MS / 1000} seconds. It may`;
  return by.length ? `${andList(by)} sent a wake-up signal, but ${name} ${late} have no power or network, or not be set up to wake.` : `${name} ${late} be off, asleep or offline.`;
}

/** The packet is heard only in the network it is sent into, and none of the PCs that sent it was last in the one of `name`. */
export const elsewhereText = (name: string, by: readonly string[]): string =>
  `${andList(by)} sent a wake-up signal, but it only works in the same network, and none of your PCs that are on seems to be where ${name} is.`;

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** Starts Autark on `device`; what comes of it stands in startView. A second press meanwhile does nothing. */
export async function startPc(device: Device, deps: WakeDeps = liveDeps(), waitMs: number = ONLINE_WAIT_MS): Promise<void> {
  const { id, name } = device;
  if (starts.peek().get(id)?.busy) return;
  put(starts, id, { busy: true, at: Date.now() });
  let error: string;
  try {
    const said: { sent?: Sent } = {};
    await wakePc(device, { ...deps, call: async (to) => { said.sent = await deps.call(to) as Sent | undefined; } });
    const { helper, packet, by = [], there } = said.sent ?? {};
    const took = helper === true || !packet; // an older PC names only the packet
    if (!took && there === false && by.length) throw new Error(elsewhereText(name, by)); // waiting would bring nothing
    if (await comesOnline(id, waitMs)) {
      cameBack(id);
      put(starts, id, undefined);
      return;
    }
    error = lateText(name, await askWaiting(id), took, by);
  } catch (failed) {
    put(answers, id, undefined); // it was asked for just now, and this is the newer answer
    void askWaiting(id);
    error = sentence(errorText(failed));
  }
  put(starts, id, { busy: false, error, at: Date.now() });
}
