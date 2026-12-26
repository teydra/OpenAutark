// Incoming phone and app calls in Meetings: the report a linked phone sends and the person's switch per app. The sound of
// such a call stays on the phone – Android gives an app no access to it, so nothing here carries audio.
// Owns: these shapes and their limits. Never: behaviour.

export const APP_CALL_MODES = ['off', 'private', 'company'] as const;
export type AppCallMode = (typeof APP_CALL_MODES)[number];

export const APP_CALL_STATES = ['ringing', 'active', 'ended'] as const;
export type AppCallState = (typeof APP_CALL_STATES)[number];

/** Lengths in characters; `apps`: how many apps are remembered per person. */
export const APP_CALL_MAX = { key: 200, app: 200, label: 80, caller: 120, title: 120, apps: 50 } as const;

export interface AppCallReport {
  /** Stable for one call on that phone. */
  key: string;
  /** The Android package. */
  app: string;
  /** The app's name. */
  label: string;
  /** What the phone's call notification shows. */
  caller?: string;
  state: AppCallState;
}

export interface AppCallRule {
  app: string;
  label: string;
  mode: AppCallMode;
  /** The person's own meeting name; with it no caller name or number is stored or shown. */
  title?: string;
}

export interface AppCallResult { shown: boolean; meetingId?: string }

/** Where a meeting's call comes from (ConversationSettings.source). */
export interface AppCallSource { kind: 'phone' | 'whatsapp' | 'discord' | 'other'; label?: string }
