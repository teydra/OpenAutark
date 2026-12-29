// The one door every My ID call of the screens goes through (shared/model/my-id.ts). My ID belongs to the device the person
// holds. In the PC's own window that is this PC, so the runtime answers. A page on a phone gets its data from a PC, and that
// PC can be another person's: there only the phone app itself may answer, and only once its 'status' says myId:true. A browser,
// an older app and a device where My ID is still off (MY_ID_ON) have no My ID, and none of its views are shown.
// Page → app {t:'myId', id, call, params?}: call is a myId.* method without its 'myId.', or 'scan' (the app opens its camera,
// takes the code by itself and answers with the state, or null when the person closed it). App → page {t:'myId', id, result} or
// {t:'myId', id, error}; companies answers {rows, older, loads} for myId.companies and myId.loads at once; load {key} and loading {key}
// answer {going: true} after 20 s while the company is on its way, and loading then waits on;
// make {name} has one of the person's PCs make a company and loads it here: it ends as load does, or {going, name}; making tells at once
// what became of it, {idle: true} without one; {t:'myId.updated'} when something changed; {t:'myId.show'} after a tap on "A new device of yours".
// {t:'myId.friends', state}, {t:'myId.friendLine', id} and {t:'myId.friendCall', …FriendCalled} tell of friends (shared/model/friends.ts);
// {t:'myId.friendShow', id?} comes after a tap on their notice, and friendScan is the camera for a friend's code. An app that knows
// friends says myIdFriends:true in its status; {t:'myId.friendTalk', on} tells it that the microphone is open for a call with one.
// An app whose status says myIdFour:true knows the digits, links and yes of this version; get {four: true} tells it that this page does too.
// Owns: where a My ID call goes, and what is believed of the app's answers. Never: a call to a PC from a phone's page.

import { signal } from '@preact/signals';
import type { Methods } from '../../../shared/api/methods.ts';
import { MY_ID_ON, MY_ID_QR_ON } from '../../../shared/model/my-id.ts';
import type { MyId } from '../../../shared/model/my-id.ts';
import type { FriendCalled, Friends } from '../../../shared/model/friends.ts';
import { platform } from '../../lib/platform.ts';
import { desktopPort, rpc } from '../../lib/rpc.ts';
import { inNativeApp } from '../../pwa/native.ts';
import { askNative, consumeNative, nativeCan, onNative, sendNative } from '../../pwa/native-port.ts';
import { phoneStatus } from '../../pwa/phone-companies.ts';
import { readFriendCalled, readFriends } from '../friends/answers.ts';
import { readAnswer, readMyId } from './phone-answers.ts';

export type MyIdMethod = Extract<keyof Methods, `myId.${string}`>;

/** Whether My ID is on in this build. A signal, so that a test can turn it on. */
export const myIdOn = signal<boolean>(MY_ID_ON);
/** Whether My ID has a QR code in this build; without it the number is typed everywhere. A signal for the same reason. */
export const qrOn = signal<boolean>(MY_ID_QR_ON);

/** Whether the device this page stands on can show its My ID. */
export function myIdHere(): boolean {
  if (!myIdOn.value) return false;
  if (inNativeApp()) return phoneStatus.value !== null && nativeCan('myId'); // phoneStatus: read so that a new 'status' draws again
  return platform === 'desktop';
}

/** Whether the screens stand on a phone. */
export const onPhone = (): boolean => inNativeApp();
/** Whether this device can scan the code of another one: only the phone app has a camera, and there has to be a code. */
export const canScan = (): boolean => qrOn.value && onPhone();

/** Whether this device knows four digits and the copied link. An older phone app has two digits and the camera alone. */
export const fourHere = (): boolean => !onPhone() || nativeCan('myIdFour');

/** Whether this device knows friends (shell/friends/): every PC with a My ID, a phone only with an app that has them. */
export const friendsHere = (): boolean => myIdHere() && (!onPhone() || nativeCan('myIdFriends'));

/** A PC view belongs to one open port. A phone page gets its answers locally, even while its PC is away. */
export function myIdPort(): symbol | null | undefined {
  if (onPhone()) return undefined;
  return rpc.status.peek() === 'open' ? desktopPort?.peek() ?? null : null;
}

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

let companies: Promise<unknown> | undefined;
/** Rows and notices are one answer of the app: both are read from it. */
const phoneCompanies = (): Promise<unknown> => companies ??= askApp('companies', undefined, ANSWER_MS).finally(() => { companies = undefined; });

/** Until the app says how it ended: a device that wakes up may need minutes. */
async function phoneLoad(call: 'load' | 'loading', key: string): Promise<unknown> {
  let answer = await askApp(call, { key }, ANSWER_MS);
  while ((answer as { going?: unknown } | null)?.going === true) answer = await askApp('loading', { key }, ANSWER_MS);
  return answer;
}

const askPhone = (method: MyIdMethod, params: unknown): Promise<unknown> =>
  method === 'myId.companies' || method === 'myId.loads' ? phoneCompanies()
    : method === 'myId.load' ? phoneLoad('load', (params as Methods['myId.load']['params']).key)
      : askApp(method.slice('myId.'.length), method === 'myId.get' && fourHere() ? { four: true } : params, ANSWER_MS);

/** The end of a load this phone began before this page was here. */
export async function awaitLoad(key: string): Promise<Methods['myId.load']['result']> {
  if (!myIdHere() || !onPhone()) throw new Error('My ID is not available here');
  const read = readAnswer('myId.load', await phoneLoad('loading', key));
  if (read === undefined) throw new Error('Update Autark on this device');
  return read;
}

const MAKING_MS = 1_500;
/** A new company on one of the person's PCs, then on this phone. Without a name: the one already asked for, if there is one.
 *  `going` hears its name while it is made; false: nobody waits for the end any more. */
export async function makeCompany(name: string | undefined, going: (name: string) => boolean): Promise<Methods['myId.load']['result'] | undefined> {
  if (!myIdHere() || !onPhone()) throw new Error('My ID is not available here');
  let answer = await askApp(name ? 'make' : 'making', name ? { name } : undefined, ANSWER_MS) as { going?: unknown; name?: unknown; idle?: unknown } | null;
  while (answer?.going === true) {
    if (!going(typeof answer.name === 'string' ? answer.name : name ?? '')) return undefined;
    await new Promise((done) => setTimeout(done, MAKING_MS));
    answer = await askApp('making', undefined, ANSWER_MS) as typeof answer;
  }
  if (answer?.idle === true) return undefined;
  const read = readAnswer('myId.load', answer);
  if (read === undefined) throw new Error('Update Autark on this device');
  return read;
}

/** Asks this device's own My ID. Nothing leaves the page when it has none. */
export async function askMyId<K extends MyIdMethod>(method: K, params?: Methods[K]['params']): Promise<Methods[K]['result']> {
  if (!myIdHere()) throw new Error('My ID is not available here');
  const port = myIdPort();
  if (port === null) throw new Error('Wait for Autark to reconnect, then try again.');
  if (port) {
    const next = await (rpc.call as (method: K, params?: Methods[K]['params']) => Promise<Methods[K]['result']>)(method, params);
    if (port !== myIdPort()) throw new Error('Autark reconnected. Check My ID again.');
    return next;
  }
  const read = readAnswer(method, await askPhone(method, params));
  if (read === undefined) throw new Error('Update Autark on this device');
  return read;
}

/** Choose a profile already on this PC. A phone page must never choose a profile on its host PC. */
export async function chooseLocalProfile(profileId: string): Promise<void> {
  if (!myIdHere() || onPhone()) throw new Error('Choose a profile in the desktop app.');
  await rpc.call('profiles.join', { profileId });
}

/** Opens the phone's camera for the other device's QR code; null when the person closed it. */
export async function scanMyId(instead: boolean): Promise<MyId | null> {
  if (!myIdHere() || !canScan()) throw new Error('Only the phone app can scan');
  const answer = await askApp('scan', instead ? { instead } : undefined, SCAN_MS);
  if (answer === null) return null;
  const read = readMyId(answer);
  if (!read) throw new Error('Update Autark on this device');
  return read;
}

/** Opens the phone's camera for a friend's code; null when the person closed it. */
export async function scanFriend(): Promise<Friends | null> {
  if (!friendsHere() || !canScan()) throw new Error('Only the phone app can scan');
  const answer = await askApp('friendScan', undefined, SCAN_MS);
  if (answer === null) return null;
  const read = readFriends(answer);
  if (!read) throw new Error('Update Autark on this device');
  return read;
}

export interface FriendEvents { state: (next: Friends) => void; line: (id: string) => void; call: (step: FriendCalled) => void; show: (id?: string) => void }
/** What this device tells of friends by itself; only a tap on a notice waits for a page that is not there yet. */
export function onFriends(to: FriendEvents): () => void {
  const idOf = (msg: { id?: unknown }) => (typeof msg.id === 'string' && msg.id ? msg.id : undefined);
  const offs = onPhone() ? [
    onNative('myId.friends', (msg) => { const next = readFriends(msg.state); if (next) to.state(next); }),
    onNative('myId.friendLine', (msg) => { const id = idOf(msg); if (id) to.line(id); }),
    onNative('myId.friendCall', (msg) => { const step = readFriendCalled(msg); if (step) to.call(step); }),
    onNative('myId.friendShow', (msg) => { consumeNative('myId.friendShow'); to.show(idOf(msg)); }),
  ] : [
    rpc.on('myId.friends', to.state),
    rpc.on('myId.friendLine', (msg) => to.line(msg.id)),
    rpc.on('myId.friendCall', to.call),
    rpc.on('myId.friendShow', (msg) => to.show(msg.id)),
  ];
  return () => offs.forEach((off) => off());
}
/** The phone app keeps this page awake while the microphone is open for a call with a friend. */
export function friendTalk(on: boolean): void { if (onPhone()) sendNative({ t: 'myId.friendTalk', on }); }

/** Calls `fn` each time this device's My ID may have changed, with true on losing or replacing a PC port. */
export function onMyIdChange(fn: (anew: boolean) => void): () => void {
  if (onPhone()) {
    const offs = [onNative('myId.updated', () => fn(false)), onNative('status', () => fn(false))];
    return () => offs.forEach((off) => off());
  }
  const off = rpc.on('myId.updated', () => fn(false));
  let port = myIdPort();
  const changed = () => {
    const next = myIdPort();
    if (port === next) return;
    port = next;
    fn(true);
  };
  const offPort = desktopPort?.subscribe(changed);
  const offStatus = rpc.status.subscribe(changed);
  return () => { off(); offPort?.(); offStatus(); };
}

/** A tap on the phone's own notice that a new device asks, once each (state.ts startMyIdRequests). */
export function onShowRequest(fn: () => void): () => void {
  return onNative('myId.show', () => { consumeNative('myId.show'); fn(); });
}

/** A pad made by the app. The page names its place and the entry it shows, never the source of a press. */
export const ownPad = (): boolean => myIdHere() && onPhone() && nativeCan('myIdPad');
export const tellPad = (where: Record<string, unknown>) => sendNative({ t: 'myId.pad', ...where });
export const onPad = (fn: (msg: Record<string, unknown>) => void) => onNative('myId.pressed', fn);
/** The app took a new port: it may not know the pad's place yet. */
export const onNewPort = (fn: () => void) => onNative('port', fn);
