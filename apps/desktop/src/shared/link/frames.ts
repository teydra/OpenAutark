// The one frame set of every link (identity-sync P8, 30.11.2026; plan §3.7): what travels inside a SecureChannel – PC ↔ PC
// and phone ↔ PC alike – is JSON in these shapes, nothing else (no HTTP over streams, no stream windows, no second socket):
//   call    {id, method, params?}   an action (RPC); `id` a number unique per direction while it waits
//   answer  {id, result}            its result
//   error   {id, error: {code, message, details?}}
//   cancel  {cancel: id}            the caller stopped a call it made
//   live    {event, data}           what happens now (runtime events for the topics a phone holds, live work) – never stored
//   beat    {t: 'beat'}             a sign of life while nothing else went (a page cannot see pings)
// The sync with a window is two calls (sync.have, sync.units – runtime/devices/sync), file bytes are pieces by call
// (files.piece, phone.uiPiece: at most 1 MiB each, devices/files PIECE). A phone's page and the app it runs in share one
// channel: the page's own calls take positive ids, the app's negative ones (the receiver answers each on the id it got).
// Control frames of the phone link that are no RPC stay `t`-tagged: {t:'enrol'} / {t:'enrolled'} (P5) and {t:'rtc'} (the
// WebRTC way's signalling). The bytes: test/link-vectors/frames-v1.json (desktop and Android check them).
// Owns: the shapes, their guards and the protocol a phone link needs. Never: sends, waits or decides what a call does.

import type { WorkforceErrorData } from '../errors.ts';

/** From this link protocol on a phone speaks frames (identity-sync P8): a phone or PC below it is told to update. */
export const FRAMES_PROTOCOL = 3;

export interface CallFrame { id: number; method: string; params?: unknown }
export interface AnswerFrame { id: number; result: unknown }
export interface ErrorFrame { id: number; error: WorkforceErrorData }
export interface CancelFrame { cancel: number }
export interface LiveFrame { event: string; data: unknown }
export interface BeatFrame { t: 'beat' }
export type Frame = CallFrame | AnswerFrame | ErrorFrame | CancelFrame | LiveFrame | BeatFrame;

export const BEAT: BeatFrame = Object.freeze({ t: 'beat' }) as BeatFrame;

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const idOf = (value: Record<string, unknown>) => typeof value.id === 'number' && Number.isSafeInteger(value.id);

export const isCall = (value: unknown): value is CallFrame => record(value) && idOf(value) && typeof value.method === 'string';
/** An answer or an error (no method): the end of a call this side made. */
export const isReply = (value: unknown): value is AnswerFrame | ErrorFrame => record(value) && idOf(value) && !('method' in value) && ('result' in value || 'error' in value);
export const isCancel = (value: unknown): value is CancelFrame => record(value) && typeof value.cancel === 'number';
export const isLive = (value: unknown): value is LiveFrame => record(value) && typeof value.event === 'string' && !('id' in value);
export const isBeat = (value: unknown): value is BeatFrame => record(value) && value.t === 'beat';
