// What the screens know of this device's My ID, kept between two openings of the profile menu so that the bar stands at once.
// It asks again each time something changed; an answer that was on its way while a button was pressed is thrown away, so an
// old state never comes back over a new one. A failed question keeps what stood there; before the first answer there is
// nothing, and the menu looks as it does without My ID.
// Owns: the last state, when the two digits came, the QR code while the menu shows it, a tap that waits for the menu, whether
// the person has left a request that is still on its way. Never: a call past the door (door.ts).

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { MyId, MyIdQr } from '../../../shared/model/my-id.ts';
import { askMyId, myIdHere, onMyIdChange, onShowRequest, scanMyId } from './door.ts';

export const myId = signal<MyId | null>(null);
/** When the digits that stand now were first shown here (ms): "Nothing arrives?" counts from it, also over a closed menu. */
export const digitsSince = signal(0);
export const myIdQr = signal<MyIdQr | null>(null);
/** True while the code could not be had: the QR view says so in its place. */
export const qrFailed = signal(false);
/** A tap on "A new PC wants to join" outside the menu, until the menu has opened with that request (menu.tsx). */
export const requestWanted = signal(false);

/** Opens the profile menu with the request of a new device (a notification's tap). After a cold start the tap comes before
 *  this page knows whether My ID is here, so it is kept; requestWaits says when it can be followed. */
export function showMyIdRequest(): void { requestWanted.value = true; }
/** Whether such a tap still waits for the menu. A screen without the menu makes room for it (MobileShell.tsx). */
export const requestWaits = (): boolean => requestWanted.value && myIdHere();
/** Hears the tap on the phone app's own notice, from the page's start on and whichever screen is open. */
export function startMyIdRequests(): void { onShowRequest(showMyIdRequest); }

let watching = false;
let turn = 0; // goes up with every pressed button: an answer asked for before it is old
let loading: Promise<void> | null = null;
let again = false;

function put(next: MyId): void {
  const digits = next.joining?.digits;
  if (digits && digits !== myId.peek()?.joining?.digits) digitsSince.value = Date.now();
  myId.value = next;
  void refreshQr();
}

async function ask(): Promise<void> {
  do {
    again = false;
    const at = turn;
    const next = await askMyId('myId.get').catch(() => null);
    if (at !== turn) again = true;
    else if (next) put(next);
  } while (again);
}

/** Asks this device for its My ID, one question at a time; done once the newest answer stands. */
export function loadMyId(): Promise<void> {
  if (!myIdHere()) return Promise.resolve();
  if (loading) again = true;
  return loading ??= ask().finally(() => { loading = null; });
}

async function change(ask: () => Promise<MyId | null>): Promise<MyId | null> {
  turn++;
  try {
    const next = await ask();
    turn++;
    if (next) put(next);
    return next;
  } finally { void loadMyId(); }
}

/** "Yes": the first device. `instead`: this device gives up the My ID it has. */
export const beFirst = (instead: boolean) => change(() => askMyId('myId.first', instead ? { instead } : {}));

/** The device's first user: the name, the picture, and with them My ID. */
export const createUser = (name: string, picture?: string) => change(() => askMyId('myId.newUser', { name, ...(picture ? { picture } : {}) }));

/** The last press that asks another device, until its answer is here; `left` once the person went back meanwhile. */
let press = { left: false, done: true };

/** An answer can take half a minute. Whoever goes back in that time has ended the request, so it is ended once more when the
 *  answer shows that it began after all; and after a newer press the older answer counts for nothing. */
async function join(ask: () => Promise<MyId | null>): Promise<MyId | null> {
  const mine: typeof press = { left: false, done: false };
  press = mine;
  try {
    return await change(async () => {
      const next = await ask();
      if (mine !== press) return null;
      return mine.left && next?.joining && !next.joining.proved ? askMyId('myId.cancel') : next;
    });
  } finally { mine.done = true; }
}
export const connectTo = (number: string, instead: boolean) => join(() => askMyId('myId.connect', { number, ...(instead ? { instead } : {}) }));
export const scanTo = (instead: boolean) => join(() => scanMyId(instead));
export const newNumbers = () => join(() => askMyId('myId.again'));

/** Whether the person went back from a press whose answer is still on its way: what it brings opens no view by itself. */
export const hasLeft = (): boolean => press.left && !press.done;
/** Back out of the view of an own request: ends it, also one that is only on its way. One that is proved goes on. */
export function leaveRequest(): void {
  const joining = myId.peek()?.joining;
  if (joining?.proved || (press.done && !joining && myId.peek()?.home?.begin !== 'connect')) return; // a first start remembers the way it took
  if (!press.done) press.left = true;
  void change(() => askMyId('myId.cancel')).catch(() => undefined);
}

/** A step whose answer is not the state itself; the state is asked for after it. */
export async function andLoad<T>(step: Promise<T>): Promise<T> {
  try { return await step; } finally { turn++; void loadMyId(); }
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

/** Which size of the code stands on the screen; null once the menu is closed, so that the value in it runs out. */
export function showQr(size: 'small' | 'large' | null): void {
  if (shown === size) return;
  const was = shown;
  shown = size;
  if (size) { void refreshQr(true); return; }
  shownFor = '';
  qrTurn++;
  myIdQr.value = null;
  qrFailed.value = false;
  if (was) void askMyId('myId.qrClosed').catch(() => undefined);
}

// ------------------------------------------------------------------- for screens

/** This device's My ID, kept up to date while a screen shows it; null where there is none to show. */
export function useMyId(): MyId | null {
  const here = myIdHere();
  useEffect(() => {
    if (!here) return;
    if (!watching) { watching = true; onMyIdChange((anew) => { if (anew) shownFor = ''; void loadMyId(); }); } // anew: a code from before may be dead
    void loadMyId();
  }, [here]);
  return here ? myId.value : null;
}

/** Whether the menu shows the new number: from then on the old My ID row leaves Team's window. */
export function useNumberShown(): boolean {
  const state = useMyId();
  return state?.is === 'in' && !!state.number;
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
