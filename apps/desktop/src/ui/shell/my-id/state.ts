// What the screens know of this device's My ID, kept between two openings of the profile menu so that the bar stands at once.
// It asks again each time something changed; an answer that was on its way while a button was pressed is thrown away, so an
// old state never comes back over a new one. A failed question keeps what stood there; before the first answer there is
// nothing, and the menu looks as it does without My ID.
// Owns: the last state, when the digits came, the QR code while the menu shows it, a tap that waits for the menu, whether
// the person has left a request that is still on its way. Never: a call past the door (door.ts).

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { MyId, MyIdQr } from '../../../shared/model/my-id.ts';
import { inTime } from '../../lib/in-time.ts';
import { toastError } from '../../lib/toasts.ts';
import { askMyId, myIdHere, myIdPort, onMyIdChange, onPhone, onShowRequest, scanMyId } from './door.ts';

export const myId = signal<MyId | null>(null);
/** The last question ended without an answer and nothing stands: not the same as a device without My ID, so a screen that
 *  needs the answer offers to ask again (askAgain). */
export const myIdUnread = signal(false);
/** When the digits that stand now were first shown here (ms): "Nothing arrives?" counts from it, also over a closed menu. */
export const digitsSince = signal(0);
export const myIdQr = signal<MyIdQr | null>(null);
/** True since the code could not be had, until it is had or the menu closes: the QR view says so in its place, and a request
 *  offers no code. A view without the code asks for none, so there the last try counts. */
export const qrFailed = signal(false);
/** A tap on "A new device of yours" outside the menu, until the menu has opened with that request (menu.tsx). */
export const requestWanted = signal(false);

/** Opens the profile menu with the request of a new device (a notification's tap). After a cold start the tap comes before
 *  this page knows whether My ID is here, so it is kept; requestWaits says when it can be followed. */
export function showMyIdRequest(): void { requestWanted.value = true; }
/** Whether such a tap still waits for the menu. A screen without the menu makes room for it (MobileShell.tsx). */
export const requestWaits = (): boolean => requestWanted.value && myIdHere();
/** Hears the tap on the phone app's own notice, from the page's start on and whichever screen is open. */
export function startMyIdRequests(): void { onShowRequest(showMyIdRequest); }

/** A new PC connection starts with no pending view, even when the next state looks just the same. */
export const deskRound = signal(0);
let watching = false;
let turn = 0; // goes up with every pressed button: an answer asked for before it is old
let loading: Promise<void> | null = null;
let again = false;
let asked = 0; // goes up with every question for the state

function put(next: MyId): void {
  const digits = next.joining?.digits;
  if (digits && digits !== myId.peek()?.joining?.digits) digitsSince.value = Date.now();
  if (!shown && next.number !== myId.peek()?.number) qrFailed.value = false; // that try was for another number
  myId.value = next;
  myIdUnread.value = false;
  if (leave.peek() === 'failed' && !openRequest(next) && !hasLeft()) leave.value = null; // it ended after all, or it went through
  void refreshQr();
}

async function ask(round: number): Promise<void> {
  do {
    again = false;
    const at = turn;
    const mine = ++asked;
    const answer = askMyId('myId.get').catch(() => null);
    const next = await inTime(answer).catch(() => undefined);
    if (round !== deskRound.peek() || mine !== asked) return;
    if (at !== turn) again = true;
    else if (next) put(next);
    else {
      // No answer yet: the next question may go out. This one still counts while nothing newer was asked or pressed.
      if (next === undefined) void answer.then((late) => { if (late && mine === asked && at === turn && round === deskRound.peek()) put(late); });
      // Silence is said at once, also when somebody has asked again meanwhile: that answer may stay out just as long.
      if ((next === undefined || !again) && !myId.peek()) myIdUnread.value = true;
    }
  } while (again);
}

/** Asks this device for its My ID, one question at a time; done once the newest answer stands. */
export function loadMyId(): Promise<void> {
  if (!myIdHere() || myIdPort() === null) return Promise.resolve();
  if (loading) { again = true; return loading; }
  const read = ask(deskRound.peek()).finally(() => { if (loading === read) loading = null; });
  return loading = read;
}

/** "Try again" after a question without an answer. */
export function askAgain(): void {
  // A refresh may already be waiting on the same silent device. Retry now, not after another timeout.
  loading = null;
  myIdUnread.value = false;
  void loadMyId();
}

async function change(ask: () => Promise<MyId | null>): Promise<MyId | null> {
  const round = deskRound.peek();
  const at = ++turn;
  try {
    const next = await ask();
    if (at !== turn) return null;
    turn++;
    if (next) put(next);
    return next;
  } finally { if (round === deskRound.peek()) void loadMyId(); }
}

/** "Yes": the first device. `instead`: this device gives up the My ID it has. `apart`: the profiles on this PC that have a
 *  My ID and are somebody else's, as the person said. */
export const beFirst = (instead: boolean, apart: string[] = []) => change(() => askMyId('myId.first', { ...(instead ? { instead } : {}), ...(apart.length ? { apart } : {}) }));

/** The device's first user: the name, the picture, and with them My ID. */
export const createUser = (name: string, picture?: string) => change(() => askMyId('myId.newUser', { name, ...(picture ? { picture } : {}) }));

/** On a device without a company its own screen says that going back could not end the request, not a toast. 'asked': the
 *  answer is on its way. It stands until this device has said that no such request is open, also over a new connection. */
const leave = signal<'asked' | 'failed' | 'again' | null>(null);
let leaves = 0; // goes up with every try to end one and every new request: an older try says nothing about the newer
const openRequest = (state: MyId | null): boolean => !!state && !state.joining?.stop && !state.joining?.proved && (!!state.joining || state.home?.begin === 'connect');

/** The last press that asks another device, until its answer is here; `left` once the person went back meanwhile. */
let press = { left: false, done: true };

/** On PC, Back sends one ordered cancellation. A late answer must never cancel a later request. The phone's scanner,
 *  unlike the PC service, can still start a request after Back while its camera was open. */
async function join(ask: () => Promise<MyId | null>): Promise<MyId | null> {
  const mine: typeof press = { left: false, done: false };
  press = mine;
  leaves++;
  leave.value = null; // what could not be cancelled was an older request
  try {
    return await change(async () => {
      const next = await ask();
      if (mine !== press || (mine.left && !onPhone())) return null;
      return mine.left && next?.joining && !next.joining.proved ? askMyId('myId.cancel') : next;
    });
  } finally { mine.done = true; }
}
/** `target`: a typed number, or the link another own device copied as text. */
export const connectTo = (target: string, instead: boolean) => join(() => askMyId('myId.connect', { ...(target.startsWith('https:') ? { url: target } : { number: target }), ...(instead ? { instead } : {}) }));
export const scanTo = (instead: boolean) => join(() => scanMyId(instead));
export const newNumbers = () => join(() => askMyId('myId.again'));

/** Whether the person went back from a press whose answer is still on its way: what it brings opens no view by itself. */
export const hasLeft = (): boolean => press.left && !press.done;
/** Such a request may still be open: going back could not end it. 'again': the next try is on its way. */
export const requestLeft = (): 'failed' | 'again' | undefined => {
  const now = leave.value;
  return now && now !== 'asked' && (openRequest(myId.value) || hasLeft()) ? now : undefined; // or its own answer is still out
};
/** Changing phone users tears down this page and its My ID service. Wait for cancellation
 *  before releasing the slot; proof racing Back wins. */
export async function cancelPhoneJoin(): Promise<boolean> {
  if (myId.peek()?.joining?.proved) return false;
  if (!press.done) press.left = true;
  const next = await change(() => inTime(askMyId('myId.cancel')));
  return !!next && !next.joining?.proved && next.is !== 'in';
}

/** Back out of the view of an own request: ends it, also one that is only on its way. One that is proved goes on. */
export function leaveRequest(): void {
  const { joining, home } = myId.peek() ?? {};
  if (joining?.proved || (press.done && !joining && home?.begin !== 'connect')) return; // a first start remembers the way it took
  if (!press.done) press.left = true;
  if (!home) {
    void change(() => askMyId('myId.cancel')).catch((cause) => { if (!onPhone()) toastError(cause, 'Your My ID request may still be open. Check My ID.'); });
    return;
  }
  const mine = ++leaves;
  leave.value = leave.peek() ? 'again' : 'asked';
  void change(() => inTime(askMyId('myId.cancel'))).then(() => null, () => 'failed' as const).then((end) => { if (mine === leaves) leave.value = end; });
}

/** A step whose answer is not the state itself; the state is asked for after it. */
export async function andLoad<T>(step: Promise<T>): Promise<T> {
  const round = deskRound.peek();
  try { return await step; } finally {
    if (round === deskRound.peek()) { turn++; void loadMyId(); }
  }
}

// ---------------------------------------------------------------- the QR code

let shown: 'small' | 'large' | null = null;
let shownFor = '';
/** What the code depends on, as far as a screen can tell: a new number, or a device that has used it. */
const qrOf = (state: MyId | null): string => (state?.number ? `${state.number}:${state.devices.length}:${state.asking?.scanned ? state.asking.until : ''}` : '');

let qrTurn = 0; // goes up with every question for the code: an older answer is thrown away

async function refreshQr(force = false): Promise<void> {
  const now = qrOf(myId.peek());
  if (!shown || (!force && now === shownFor)) return;
  shownFor = now;
  const mine = ++qrTurn;
  const code = now ? await askMyId('myId.qr', { size: shown }).catch(() => null) : null;
  if (mine !== qrTurn) return;
  myIdQr.value = code;
  qrFailed.value = !!now && !code;
  if (qrFailed.value) shownFor = ''; // the next news of My ID asks for it again
}

/** Which size of the code stands on the screen; null once none does, so that the value in it runs out. */
export function showQr(size: 'small' | 'large' | null): void {
  if (shown === size) return;
  const was = shown;
  shown = size;
  if (size) { void refreshQr(true); return; }
  shownFor = '';
  qrTurn++;
  myIdQr.value = null;
  if (was) void askMyId('myId.qrClosed').catch(() => undefined);
}

// ------------------------------------------------------------------- for screens

/** The menu closed: the next opening knows nothing of a code that failed. */
export function endQr(): void { showQr(null); qrFailed.value = false; }

/** Drop the old port's answers, including a read that may never finish. Never close its QR code on the new port. */
function changed(anew: boolean): void {
  if (anew) {
    turn++;
    loading = null;
    press = { left: false, done: true };
    if (leave.peek()) { leaves++; leave.value = 'failed'; } // nobody heard whether it was ended
    requestWanted.value = false;
    myId.value = null;
    myIdUnread.value = false;
    digitsSince.value = 0;
    shown = null;
    shownFor = '';
    qrTurn++;
    myIdQr.value = null;
    qrFailed.value = false;
    deskRound.value++;
  }
  void loadMyId();
}

/** This device's My ID, kept up to date while a screen shows it; null where there is none to show. */
export function useMyId(): MyId | null {
  const here = myIdHere();
  useEffect(() => {
    if (!here) return;
    if (!watching) { watching = true; onMyIdChange(changed); }
    void loadMyId();
  }, [here]);
  return here ? myId.value : null;
}

/** True once `at` (ms) has passed; draws again at that moment. */
export function usePassed(at: number): boolean {
  const [, draw] = useState(0);
  const left = at - Date.now();
  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => draw((n) => n + 1), left + 20);
    return () => clearTimeout(timer);
  }, [at]);
  return left <= 0;
}
