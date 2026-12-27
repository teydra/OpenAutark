// Whose turn it is to start a voice on this device. A start takes seconds – the PC opens the call, an answered ring is asked
// again, the microphone opens – and nothing is shown of it yet; a hang-up or a newer start meanwhile makes it an old one, and
// its late answer must open no voice any more. One start counts at a time: the one tapped last.
// 7.1.13: a start may wait for a broken link, so the phone's app hears of the call from its tap on (startingChat, reported by
// boot/voice-live.ts): a hang-up outside the page then reaches it. And it waits only so long in all, however many breaks it meets.
// 7.1.30: a call whose live voice ended goes on in the chat's voice conversation by a start of its own (call-start.ts goOn). Until that
// one talks this device is in the call without a voice, and goesOnIn says so: the page and the phone's app keep the call.
// Owns: that turn and its time, which conversations still open their microphone, and that one chat's call is asked for once at a time (startOnce). Never: a call, a
// voice or a microphone (call-start.ts, realtime-call.ts ask here and do the rest).

import { batch, signal, type ReadonlySignal } from '@preact/signals';

let turn = 0;
let hungThrough = 0; // the newest turn a hang-up ended, and with it all before
/** Whether a start still counts: nobody hung up and no newer start came. `hungUp`: the person ended it; one that a newer start in the same chat overtook is not, its call goes on (7.1.19). */
export interface Still { (): boolean; hungUp(): boolean }
const stillAt = (mine: number): Still => Object.assign(() => turn === mine, { hungUp: () => mine <= hungThrough });
const starting = signal<string | null>(null);
/** The chat whose start is on its way now (null: none). */
export const startingChat: ReadonlySignal<string | null> = starting;
// 7.1.38: this start already showed its live leg. Keep End in place while the conversation takes over after a
// failed connection. Unlike goesOnIn, this is still the original start, not a call that was already talking.
const connecting = signal<string | null>(null);
export const connectingIn: ReadonlySignal<string | null> = connecting;
/** Only the start that still owns this turn can keep its call on screen. */
export function keepConnecting(chat: string, still: Still): void {
  if (still() && starting.peek() === chat) connecting.value = chat;
}
const goesOn = signal<string | null>(null);
/** The chat whose start on its way goes on with a call this device is in (null: none). */
export const goesOnIn: ReadonlySignal<string | null> = goesOn;

/** How long after its tap a new call is still asked for when the link broke: as long as a PC keeps a device whose link is down
 *  (DROP_GRACE_MS). A phone's page that just went behind another app needed more than 15 s for one break (24.12.2026). */
export const START_ASK_MS = 30_000;
let began = 0;
let longest = START_ASK_MS;

/** All at once: between them the call would be gone for a moment. */
function show(chat: string | null, inCall = false): void { batch(() => { starting.value = chat; connecting.value = null; goesOn.value = inCall ? chat : null; }); }

/** Runs a start of `conversationId` from its tap. It ends one on its way in another chat like a hang-up there, but never a call that goes on by itself. `askMs`: how long its questions may wait for the link, in all. `inCall`: it goes on with the call this device is in (goesOnIn). */
export async function inTurn<T>(conversationId: string, run: (still: Still) => Promise<T>, askMs = START_ASK_MS, inCall = false): Promise<T> {
  if (starting.peek() !== null && starting.peek() !== conversationId && goesOn.peek() === null) hungThrough = turn;
  const mine = ++turn;
  began = Date.now();
  longest = askMs;
  show(conversationId, inCall);
  try { return await run(stillAt(mine)); } finally { if (turn === mine) show(null); }
}

let opening = 0;
/** Runs the start of a chat's voice conversation: it opens its microphone also when a newer start came meanwhile, so nothing may lift its Mute until it talks or gave up (7.1.30). */
export async function whileOpening<T>(open: () => Promise<T>): Promise<T> {
  opening++;
  try { return await open(); } finally { opening--; }
}
/** A voice conversation here still opens its microphone. */
export const conversationOpens = (): boolean => opening > 0;

/** How long the start on its way may still wait for the link, in ms; a voice that starts outside a turn has START_ASK_MS for each break. */
export function startLeft(): number {
  return starting.peek() === null ? START_ASK_MS : Math.max(0, Math.min(longest, began + longest - Date.now()));
}

/** Whether the start that asks now still counts later, for a step inside it. */
export const sameTurn = (): Still => stillAt(turn);

/** A start of this chat is on its way. */
export function startsNow(conversationId: string): boolean { return starting.peek() === conversationId; }

/** The chats whose call was asked for and has not settled, each with the ask that holds it. */
const asked = new Map<string, object>();

/**
 * A chat's call starts once at a time. With a slow link the start waits for the PC, and until it is there this device is not
 * "talking" yet; the phone bubble asks again through the app after 5 s, and that second request would run beside the first:
 * two voices on one microphone (review of PR 938, 22.12.2026). The second does nothing; a failed start lets the next one in,
 * and so does a hang-up: the start it ended opens no voice any more, so a call asked for after it must run.
 */
export async function startOnce(chatId: string, start: () => Promise<void>): Promise<void> {
  if (asked.has(chatId)) return;
  const mine = {};
  asked.set(chatId, mine);
  try { await start(); } finally { if (asked.get(chatId) === mine) asked.delete(chatId); }
}

/** A hang-up: the start on its way in `conversationId` – without one, in any chat – no longer counts. */
export function cancelStart(conversationId?: string): void {
  if (conversationId === undefined) asked.clear(); else asked.delete(conversationId);
  if (conversationId !== undefined && conversationId !== starting.peek()) return;
  hungThrough = turn++;
  show(null);
}
