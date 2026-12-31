// The PhoneDriver seam: what phone tools need from whatever drives an Android phone – AdbPhone (adb.ts, USB or
// wireless debugging) and AppPhones (app-driver.ts, the Autark app's phone use; only it has a bubble to say something
// in). Wireless pairing is ADB-specific (PhoneWireless).
// Owns: the interface and its small value types. Never: behaviour.

import type { NearbyPhone } from '../../shared/model/phone.ts';
import type { PhoneSayAnswer } from '../../shared/api/methods-phone.ts';
import type { PhoneDevice, PhoneNode } from './uiautomator.ts';
import type { PromptInput } from './prompt-input.ts';
import type { RawRecording } from '../secrets/input-sequence.ts';
import type { IphoneEntry } from './iphone-entries.ts';

/** What phone.open opens: a link, a package, or the name under an app's icon (`app`, through the Autark app). `screen: 'main'`: in front of
 *  the person instead of on the agent's second screen (second-screen.ts). `second`: no fallback to theirs.
 *  `shortcut`: an entry of the phone's own list (shortcuts.ts), alone.
 *  `iphone`: the id of an entry an iPhone listed (iphone-entries.ts), alone too. */
export interface PhoneOpenTarget { url?: string; package?: string; app?: string; shortcut?: PhoneEntry; iphone?: string; screen?: 'main' | 'second' }

/** One thing the phone listed that can be opened in one step; only shortcuts.ts makes one, out of `PhoneEntries`. `intent`: a shortcut's
 *  own, as the Autark app read it. `page`: the app that shows a settings page. `way`: only ADB listed it, so the Autark app cannot open it. */
export type PhoneEntry = { way?: 'adb' } & (
  | { kind: 'app'; package: string; activity: string }
  | { kind: 'settings'; action: string; page: string; package?: string }
  | { kind: 'shortcut'; package: string; id: string; intent?: string }
  | { kind: 'place'; place: 'home' | 'notifications' | 'quick_settings' });

/** What a phone has to open. A settings page's `package` is the app that shows it; its `app`: it is about one app and needs that app's
 *  package, or takes one. A shortcut's `opens`: the other app it leads to. `cut`: the phone did not answer everything, so entries may be missing. `cached`: read a short while ago (drivers.ts). */
export interface PhoneEntries {
  apps: Array<{ package: string; activity: string; label?: string; way?: 'adb' }>;
  settings: Array<{ action: string; package: string; activity?: string; label?: string; app?: 'needs' | 'takes'; way?: 'adb' }>;
  shortcuts: Array<{ package: string; id: string; label: string; intent?: string; opens?: string; way?: 'adb' }>;
  cut?: true;
  cached?: true;
  /** A search that asks again must ask the same phone, also when the first question named none. */
  serial?: string;
  /** An iPhone's whole list; the three above are empty then. */
  iphone?: IphoneEntry[];
}

export interface PhoneStepOptions {
  /** Ends the step before its next command (a cancelled run). */
  signal?: AbortSignal;
  /** Inspect without presenting an action or granting a typing target. */
  passive?: boolean;
  /** A phone.wait is reading: the app keeps its bubble on the screen while the run waits for the person (3.4.13). */
  waiting?: boolean;
  /** The run the step belongs to: the phone's ✕ ends exactly this job (owner 10.11.2026). */
  job?: string;
  /** The agent acting: the app's bubble names it (feedback 16.11.2026 F16). */
  by?: string;
  /** The agent's id: a line typed into the bubble is told to its running turn (phone/bubble-input.ts). */
  agent?: string;
  /** The person's 1:1 with that agent: an older app (and a line the run ended without reading) sends it there. */
  chat?: string;
  /** The chat the run works in (its task's room or group, else that 1:1): its first visible step on a phone says there who uses which phone (gap b8 G1). */
  room?: string;
  /** Whose second screen this step may use (second-screen.ts): the agent, or its split part, in this chat. Without it the step belongs
   *  to the screen the person holds. */
  screen?: string;
  /** See and reach Autark's own overlays, to check them (the Autark app, which hides them from the AI otherwise):
   *  screenshot and uiTree include its bubble and to-do button, tap lands on the to-do button. ADB hides nothing. */
  bubble?: boolean;
}

/** What phone.say brought back: the person's answer when it asked. */
/** `wrote`: no answer – the person typed into the bubble instead, and that line reaches the run through phoneUse.line (an older app: the chat, 3.4.13). */
export interface PhoneSaid { serial: string; answer?: PhoneSayAnswer; wrote?: true }

/** `where`: said when it is not the screen the person holds. */
export interface PhoneShot { serial: string; data: Uint8Array; mime: string; width: number; height: number; scale: number; screen: { width: number; height: number }; where?: string; woke?: boolean; off?: boolean }
export interface PhoneTree { serial: string; text: string; count: number; truncated: boolean; nodes: PhoneNode[]; screen?: { width: number; height: number }; where?: string }

export interface PhoneState {
  serial: string;
  interactive: boolean;
  locked: boolean;
  biometric: boolean;
  front?: { pkg: string; title?: string };
  /** A line the person typed into the app's bubble reached Autark since my last step (told once). */
  wrote?: true;
}

/** An app as the security gate names it: its package, its visible name where the phone tells it, `home`: the home screen. */
export interface PhoneApp { pkg: string; label?: string; home?: true }

/** What a touch tells besides being done. `woke` (also of a picture): the display was off, and the phone turned it on for this step under
 *  its black cover (the Autark app). */
export type PhoneTouched = { woke?: boolean; /** It went out, but no change was seen after it (an iPhone controlled from this PC). */ sent?: true } | void;

/** A key, with what the phone tells about it. `dark`: the display is on, but black to whoever stands there. Of lock – `already`: the phone
 *  was locked and dark before; `noCode`: it has no PIN or pattern, so whoever wakes it is in; `open`: its display is off, but it is not locked.
 *  `here`: the agent's steps went from its second screen to the phone's own, which this key woke. */
export type PhonePressed = string | { key: string; dark?: boolean; already?: boolean; noCode?: boolean; open?: boolean; here?: boolean };

/** `behind`: it started behind the lock screen and shows only once the phone is unlocked. `screen`: where it opened, told where a second
 *  screen was tried; `why`: why it is not there but in front of the person. `front`: the app that is in front instead, one it led on to or, where it closed itself, the one from before. */
export type PhoneOpened = string | { opened: string; front?: string; already?: boolean; biometric?: boolean; stateUnknown?: boolean; behind?: boolean; /** An iPhone: Autark is behind it now. */ away?: boolean; /** …or behind something else: iOS never confirmed it. */ unsure?: boolean; screen?: 'second' | 'main'; why?: string };

export interface PhoneDriver {
  available(): Promise<boolean>;
  devices(): Promise<PhoneDevice[]>;
  /** Why adb does not work on this PC although Autark repaired it (adb-repair.ts); undefined: nothing is wrong. */
  adbTrouble?(): string | undefined;
  state(serial?: string, step?: PhoneStepOptions, aside?: boolean): Promise<PhoneState>;
  /** The app a step would act in: the one in front, or the one `open` names. undefined: not known (locked, screen off, an older app). */
  appFor?(serial?: string, open?: { app?: string; package?: string }, step?: PhoneStepOptions): Promise<PhoneApp | undefined>;
  screenshot(serial?: string, step?: PhoneStepOptions): Promise<PhoneShot>;
  uiTree(serial?: string, step?: PhoneStepOptions): Promise<PhoneTree>;
  tap(serial: string | undefined, x: number, y: number, step?: PhoneStepOptions): Promise<PhoneTouched>;
  /** `via`: points between `from` and `to` that one unlifted finger passes (a lock pattern; the Autark app only). */
  swipe(serial: string | undefined, from: { x: number; y: number }, to: { x: number; y: number }, durationMs?: number, step?: PhoneStepOptions, via?: Array<{ x: number; y: number }>): Promise<PhoneTouched>;
  /** Types into the focused field; resolves to what the field reads afterwards when the phone tells it (the Autark app). */
  type(serial: string | undefined, value: string, step?: PhoneStepOptions): Promise<string | void>;
  /** Presses a key; returns the key code it sent. */
  key(serial: string | undefined, name: string, step?: PhoneStepOptions): Promise<PhonePressed>;
  /** A link, an app by its package, or (the Autark app) an app by the name under its icon. */
  open(serial: string | undefined, target: PhoneOpenTarget, step?: PhoneStepOptions): Promise<PhoneOpened>;
  /** What the phone has to open: its apps, its settings pages and its apps' own shortcuts. `fresh`: read again now. */
  entries?(serial: string | undefined, step?: PhoneStepOptions, fresh?: boolean): Promise<PhoneEntries>;
  /** My line in the phone's bubble; with `buttons` a question the person answers with one of them or ✕ (waits for it;
   *  ✓ among them answers 'yes'). */
  say(serial: string | undefined, text: string, buttons: string[] | undefined, step?: PhoneStepOptions): Promise<PhoneSaid>;
  /** owner 06.12.2026 (the Autark app only): the phone shows its recording state – a red bar that says what to do and that
   *  the AI sees none of it (its words: RecordOverlay.java) with "✓ Done" and "✕ Cancel" – and records the person's own touches in whatever app is in front, passing each one
   *  on to that app, until ✓ (resolves), ✕ or RECORD_SECONDS (throws 'cancelled' / 'timeout'). */
  record?(serial: string | undefined, step?: PhoneStepOptions): Promise<RawRecording & { serial: string }>;
  /** Replays strokes (phone pixels, `t` ms after the first, `d` ms long) as one finger each, once – only while `expect`
   *  still holds on the phone (the app in front, the screen's size and rotation); the bubble lets them through. `dark`: they unlocked the phone, and
   *  it is open under the black cover. */
  gesture?(serial: string | undefined, strokes: PhoneStroke[], expect: PhoneExpect, step?: PhoneStepOptions): Promise<{ dark?: boolean } | void>;
  /** One step of a Moonwalk job (moon-run.ts): the app finds the thing again, touches it only where it still stands as it was read, and answers with the screen after it. */
  moon?(serial: string | undefined, args: Record<string, unknown>, step?: PhoneStepOptions): Promise<unknown>;
}

/** What the layer with the second screens adds (second-screen.ts). */
export interface PhoneSecondScreen {
  /** Stay off the person's screen for this run, even if opening fails before a display exists. */
  requireSecond?(step: PhoneStepOptions): void;
  /** The next step of `step` on this phone goes to a second screen, not to the one the person holds. */
  onSecond?(serial: string | undefined, step?: PhoneStepOptions): Promise<boolean>;
}

/** Who gets into Android's own unlock prompt over an app (prompt-over-adb.ts): the Autark app (`hidden`: this Android may keep it out all
 *  the same), the phone's ADB link with the prompt as it shows there, or nobody and `why`. */
export type PromptLook = { by: 'app'; hidden: boolean } | { by: 'adb'; width: number; height: number; nodes: PhoneNode[] } | { by: 'nobody'; why: string };
/** What the app itself sees of the prompt: its field; its sheet without one, so Android keeps it out; or neither (a fingerprint's). */
export type PromptSeen = 'field' | 'sheet' | 'nothing';
/** One entry of a recording into that prompt. */
export interface PromptEntry {
  look(seen: PromptSeen): Promise<PromptLook>;
  /** Enters it once on the screen a look showed. */
  enter(input: PromptInput, screen: { width: number; height: number }): Promise<void>;
  close(): void;
}
export interface PhonePromptLink { overPrompt?(serial: string, step?: PhoneStepOptions): PromptEntry }

export interface PhoneStroke { t: number; d: number; points: Array<{ x: number; y: number }> }
/** What the phone compares right before a replayed gesture: the size it was planned for. The package in front, the lock and
 *  the rotation only when named (a PC before 22.12.2026 names them). */
export interface PhoneExpect { pkg?: string; locked?: boolean; width: number; height: number; rotation?: number }

/** Wireless debugging (ADB only): pairing with the phone's code, connecting, phones nearby. */
export interface PhoneWireless {
  pair(address: string, code: string): Promise<{ address: string; name?: string }>;
  connect(address: string): Promise<{ address: string; already: boolean }>;
  /** `own`: it was the ADB through the phone's own app. */
  disconnect(serial: string): Promise<{ serial: string; was: boolean; own?: true }>;
  discover(): Promise<NearbyPhone[]>;
}
