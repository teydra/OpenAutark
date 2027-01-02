// Incoming phone and app calls in Meetings: the report a linked phone sends, the person's switch per app and what can be done
// with such a call from its meeting. The sound of such a call stays on the phone – Android gives an ordinary app no access to
// it. The one exception is the owner's AI talking on it through a shell-rights helper (Full access); nothing here carries audio.
// Owns: these shapes and their limits. Never: behaviour.

export const APP_CALL_MODES = ['off', 'private', 'company', 'agent'] as const;
export type AppCallMode = (typeof APP_CALL_MODES)[number];

/** The one choice for incoming calls: 'off', 'me' (only the person), or the id of the agent that takes them. */
export type AppCallChoice = 'off' | 'me' | (string & {});

/** The person's word about one caller, by the name their phone shows. It never lets in an app that is off. */
export interface AppCallCaller { name: string; mode: AppCallMode }

export const APP_CALL_STATES = ['ringing', 'active', 'ended'] as const;
export type AppCallState = (typeof APP_CALL_STATES)[number];

/** What the person can do with a call from its meeting; which of them the phone can say per call (Android's call-style notices). */
export const APP_CALL_ACTIONS = ['answer', 'decline', 'hangup'] as const;
export type AppCallAction = (typeof APP_CALL_ACTIONS)[number];

/** On an answered call whose meeting has the owner's chosen agent: let that AI talk on it, or talk oneself again. */
export const APP_CALL_TALK = ['talk', 'myself'] as const;
export type AppCallTalkAction = (typeof APP_CALL_TALK)[number];

/** Lengths in characters; `apps`, `callers`: how many are remembered per person. */
export const APP_CALL_MAX = { key: 200, call: 64, app: 200, label: 80, caller: 120, title: 120, apps: 50, callers: 50 } as const;

/** How a call's id begins when the phone app can answer about its buttons (PhoneStep 'call'). An older app knows no such step,
 *  and asking it would look to it like an agent's step, so it is never asked. */
export const APP_CALL_ACTS = 'b-';

export interface AppCallReport {
  /** The call notification's key: stable for one call, but an app may use it again for the next. */
  key: string;
  /** Made by the phone when it first sees a call, so two calls under one key stay two. */
  call: string;
  /** The Android package. */
  app: string;
  /** The app's name. */
  label: string;
  /** What the phone's call notification shows ('' = nothing). Sent only when the PC asked for it (wantsCaller). */
  caller?: string;
  state: AppCallState;
  /** The phone saw this call ringing. Only such a call gets a meeting: an outgoing one never rings here. */
  incoming?: boolean;
}

export interface AppCallRule {
  app: string;
  label: string;
  mode: AppCallMode;
  /** Seen on the phone, never configured. Old Off entries without this flag stay Off. */
  discovered?: true;
  /** The person's own meeting name; with it no caller name or number is stored or shown. */
  title?: string;
  /** With mode 'agent': the person switched the app on for this agent in the settings, so it answers the app's calls. */
  agentId?: string;
  /** With agentId: the whole company sees the call's meeting. Absent: only the person and that agent. */
  company?: true;
  /** Only in appCalls.list: Android's own call service, where no AI can answer; an app or a phone whose call sound Android keeps back. */
  phone?: true;
  unheard?: true;
}

/** What keeps an agent from talking on the calls of the person's phone, the first that applies: no phone reachable from here; its
 *  screen and apps, or agents, off there; no adb on this PC; Full access off, or on but not running; an app from before it; a phone
 *  that cannot have it; Android before 13. */
export type AppCallMissing = 'away' | 'screen' | 'agents' | 'adb' | 'off' | 'waiting' | 'old' | 'none' | 'android';

/** `wantsCaller`: nothing was made yet; the phone sends the same report again with `caller`. */
export interface AppCallResult { shown: boolean; meetingId?: string; wantsCaller?: true }

/** Where a meeting's call comes from (ConversationSettings.source). `named`: its title is the caller as the phone shows them. */
export interface AppCallSource { kind: 'phone' | 'whatsapp' | 'discord' | 'other' | 'forwarded'; label?: string; named?: true; can?: AppCallAction[]; talk?: 'ready' | 'connecting' | 'talking' }
