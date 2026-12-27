// The one door every My ID call of the screens goes through (shared/model/my-id.ts). My ID belongs to the device the person
// holds. In the PC's own window that is this PC, so the runtime answers. A page on a phone gets its data from a PC, and that
// PC can be another person's: there only the phone app itself may answer, and only once its 'status' says myId:true. A browser,
// an older app and a device where My ID is still off (MY_ID_ON) have no My ID, and none of its views are shown.
// Page → app {t:'myId', id, call, params?}: call is a myId.* method without its 'myId.', or 'scan' (the app opens its camera,
// takes the code by itself and answers with the state, or null when the person closed it). App → page {t:'myId', id, result} or
// {t:'myId', id, error}; {t:'myId.updated'} when something changed; {t:'myId.show'} after a tap on "A new PC wants to join".
// Owns: where a My ID call goes, and what is believed of the app's answers. Never: a call to a PC from a phone's page.

import { signal } from '@preact/signals';
import type { Methods } from '../../../shared/api/methods.ts';
import { MY_ID_ON } from '../../../shared/model/my-id.ts';
import type { MyId } from '../../../shared/model/my-id.ts';
import { platform } from '../../lib/platform.ts';
import { rpc } from '../../lib/rpc.ts';
import { inNativeApp } from '../../pwa/native.ts';
import { askNative, consumeNative, nativeCan, onNative } from '../../pwa/native-port.ts';
import { phoneStatus } from '../../pwa/phone-companies.ts';
import { readAnswer, readMyId } from './phone-answers.ts';

export type MyIdMethod = Extract<keyof Methods, `myId.${string}`>;

/** Whether My ID is on in this build. A signal, so that a test can turn it on. */
export const myIdOn = signal<boolean>(MY_ID_ON);

/** Whether the device this page stands on can show its My ID. */
export function myIdHere(): boolean {
  if (!myIdOn.value) return false;
  if (inNativeApp()) return phoneStatus.value !== null && nativeCan('myId'); // phoneStatus: read so that a new 'status' draws again
  return platform === 'desktop';
}

/** Whether the screens stand on a phone: only the phone app has a camera to scan with. */
export const onPhone = (): boolean => inNativeApp();

/** The digits' own answer waits up to five seconds for the other device, a connection somewhat longer. */
const ANSWER_MS = 30_000;
/** The camera is open for as long as the person needs. */
const SCAN_MS = 10 * 60_000;
const NO_ANSWER = 'The app did not answer. Try again.';

let calls = 0;
const page = Math.random().toString(36).slice(2); // an answer to a page that was reloaded is not this page's

async function askApp(call: string, params: unknown, waitMs: number): Promise<unknown> {
  const id = `${page}:${++calls}`;
  const answer = await askNative<Record<string, unknown>>('myId', { t: 'myId', id, call, ...(params ? { params } : {}) }, waitMs, { error: NO_ANSWER },
    (msg) => (msg.id === id ? msg : undefined));
  if (answer.error !== undefined) throw new Error(typeof answer.error === 'string' && answer.error ? answer.error.slice(0, 200) : NO_ANSWER);
  return answer.result;
}

/** Asks this device's own My ID. Nothing leaves the page when it has none. */
export async function askMyId<K extends MyIdMethod>(method: K, params?: Methods[K]['params']): Promise<Methods[K]['result']> {
  if (!myIdHere()) throw new Error('My ID is not available here');
  if (!onPhone()) return (rpc.call as (method: K, params?: Methods[K]['params']) => Promise<Methods[K]['result']>)(method, params);
  const read = readAnswer(method, await askApp(method.slice('myId.'.length), params, ANSWER_MS));
  if (read === undefined) throw new Error('Update Autark on this device');
  return read;
}

/** Opens the phone's camera for the other device's QR code; null when the person closed it. */
export async function scanMyId(instead: boolean): Promise<MyId | null> {
  if (!myIdHere() || !onPhone()) throw new Error('Only the phone app can scan');
  const answer = await askApp('scan', instead ? { instead } : undefined, SCAN_MS);
  if (answer === null) return null;
  const read = readMyId(answer);
  if (!read) throw new Error('Update Autark on this device');
  return read;
}

/** Calls `fn` each time this device's My ID may have changed, with true when the runtime was away: it may be a new one. */
export function onMyIdChange(fn: (anew: boolean) => void): () => void {
  if (onPhone()) {
    const offs = [onNative('myId.updated', () => fn(false)), onNative('status', () => fn(false))];
    return () => offs.forEach((off) => off());
  }
  const off = rpc.on('myId.updated', () => fn(false));
  let open = rpc.status.peek() === 'open';
  const offStatus = rpc.status.subscribe((now) => { const opened = now === 'open' && !open; open = now === 'open'; if (opened) fn(true); });
  return () => { off(); offStatus(); };
}

/** A tap on the phone's own notice that a new device asks, once each (state.ts startMyIdRequests). */
export function onShowRequest(fn: () => void): () => void {
  return onNative('myId.show', () => { consumeNative('myId.show'); fn(); });
}
