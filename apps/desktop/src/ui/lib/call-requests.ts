// Owns: pending call and answer requests while a window opens. Never: reads a route or starts a call.
import { signal } from '@preact/signals';

/** A spoken choice stays bound while the window loads. An ordinary tap has no prior reference. */
export interface CallRequest { conversationId: string; chatRef?: string }
/** Owner 18.11.2026 (the floating to-do button): the chat whose call starts once its header shows (CallHeader.tsx). */
export const callRequest = signal<CallRequest | null>(null);

/** The chat of an address '?call=1' or '?spoken=<chatRef>', until it is clear that the Android app opened it itself (calls/CallPill.tsx takeCallLink); then callRequest. */
export const callLink = signal<CallRequest | null>(null);

/** Calls rebuilt (P3 Android, 07.12.2026): a ring accepted in the phone's own call screen – the chat, the call, and whether the app already let the page play audio without a tap. */
export interface AnswerRequest { conversationId: string; callId: string; autoAudio: boolean }

/** The accept address the call layer takes (calls/CallPill.tsx takeAnswer): answered only when the Android app confirms it. */
export const answerRequest = signal<AnswerRequest | null>(null);
