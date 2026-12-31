// RPC contract part (B-078, D5/D6): the owner's Android phone as a member of the company and as hands for agents.
// Pairing: the phone opens the QR's link (PHONE_PAIR_LINK + a code of the company, shared/company/codes.ts) or types the
// code, then the one pairing flow runs (runtime/remote). Phone use (identity-sync P8: on the phone's one link, no second
// socket): the app (apps/android phoneuse/UseLink) calls phoneUse.attach – the answer lists my PCs, so the phone tunnels to
// another one that is online when this one is off – and then answers the PC's call `phoneUse.request` (only on its own
// link: runtime/devices/phones). The app reads
// nothing until a request asks (AccessibilityService); its bubble names the agent of the step (`by`) and shows the AI's
// line or question (op 'say', feedback 16.11.2026 F16). On the PC the request, its answer (phoneUse.reply) and
// phoneUse.attached are bus events only (phone/app-driver.ts). An iPhone says its push token with phone.ringToken. phone.forget
// removes the phone's own row when the person taps Forget there; phone.pass gives it two logins at a company PC that passes on.
// Handlers: runtime/rpc/handlers/phone-use.ts. Merged into Methods/EventMap by module augmentation.
// Owns: these shapes and the pair link's prefix. Never: behaviour.

import type { Pass } from '../link/find/messages.ts';

/**
 * The QR of a code carries this, the company's key and the code's 9 digits (codeLink); Android App Links open the app for it,
 * else the site's pair page shows the ID. B-084: the site is openautark.com; the old Meta Jarvis address forwards there (fragment kept) and
 * the Android app still reads QR codes of older PCs.
 */
export const PHONE_PAIR_LINK = 'https://openautark.com/pair/#';

/**
 * What an agent asks the phone to do (the PhoneDriver's steps; coordinates in screen pixels). 'say' (app 0.3.15+):
 * args `{text (≤ PHONE_SAY_MAX), ask?: true, buttons?: string[]}` – the line stays in the bubble until the next say or
 * the job's end and answers `{ok: true}`; with ask the bubble adds ✓ and ✕, with buttons (owner 19.11.2026) the AI's
 * own labels – small ones beside the line, bigger ones under it – and ✕; it answers `{answer: PhoneSayAnswer}`, or
 * `{wrote: true}` when the person typed into the bubble instead (their line comes to that run with phoneUse.line, 3.4.13). An
 * older app answers bad_request "Unknown step say." and shows buttons as ✓. 'done' (owner 19.11.2026, args `{}`): the
 * PC's run `job` is over, the bubble goes at once; an older app answers bad_request, which nobody waits for.
 * Input secrets (owner 06.12.2026, app 0.3.32+): 'record' (args `{seconds}`) shows the recording state and answers, on the
 * person's ✓, `{screen: {width, height, rotation, density}, pkg, locked, elements: [{cls, id, b, label}], strokes: [{t, d, p:
 * [x, y, ms, element …]}], clickables: [[l, t, r, b] …], changed}` – ✕ answers 'cancelled', no ✓ in time 'timeout'; 'gesture'
 * (args `{strokes: [{t, d, points: [x, y …]}], expect: {pkg?, locked?, width, height, rotation?}}`) replays strokes once when
 * `expect` still holds, else 'conflict' with nothing touched. An older app answers "Unknown step record."
 * Autark's own overlays: 'screenshot' and 'ui_tree' with `{bubble: true}` include them and answer `bubble: true` (an older
 * app ignores the argument); 'bubble_tap' `{x, y}` is a tap the to-do button takes (an older app: "Unknown step bubble_tap.").
 * Maintenance over the link (quest 3.1.31 step 2, 10.12.2026, read-only, no new Android permission, nothing on the screen): 'status'
 * (args `{}`) answers what Android's plain APIs give – `{model, androidVersion, appVersion?, batteryPercent?, charging?, display?:
 * 'on'|'off'|'doze', interactive?, locked?, covered? (true: the black cover is up), network?: 'wifi'|'mobile'|'ethernet'|'other'|'none', freeStorageMb?}`, a field it cannot read
 * left out; 'logcat' (args `{count?, tag?, priority?, sinceMs?}`) answers `{lines, truncated}` – Autark's own log only (its own pid), at
 * most 500 lines and 64 KB, redacted on the phone. An older app answers "Unknown step status." / "Unknown step logcat.".
 * Messages (3.1.216, no new Android permission): while phone use is on, the same AccessibilityService also hears the phone's
 * notifications and keeps the last 50 in memory (never written to disk, gone when phone use goes off; Autark's own left out).
 * 'notifications' (args `{since?}`, read-only) answers `{notices: [{key, at, app, label, title, text, big?, when?, actions: [{label,
 * takesText}]}]}`, those with `at` > since, oldest first; `key` is the buffer's own id (the accessibility event carries no
 * StatusBarNotification key) and `at` the phone's receive time in ms, strictly rising. 'notification_action' (args `{key, action,
 * text?}`) fires that action's own PendingIntent – `text` only for an action with a text input (RemoteInput) – and answers `{ok: true}`,
 * or 'not_found' (the key is gone, or the label is unknown: the message lists them) / 'bad_request' (text on an action without input,
 * or an action that needs text without it). An older app answers "Unknown step notifications." / "Unknown step notification_action.".
 * A phone found locked (2.1.98): a step's answer then carries `relock: true` – the phone locks itself again. From then on the PC sends
 * 'alive' (args `{}`, with `job`) while that run goes on, answered at once with `{relock}` and shown nowhere; after a minute without one
 * the phone locks. A run's real end is 'done' with `{over: true}` (its idle one stays `{}`; an older app takes both alike). The keys
 * 'wake' and 'lock' answer `{key, dark?, already?, noCode?, open?}`, a touch or picture that turned the display on `woke: true`, an
 * 'open' behind the lock screen `behind: true` (what each means: phone/driver.ts).
 * ADB through the app (2.1.145): 'shell' carries the byte stream of a helper on the phone that speaks the phone's side of the ADB protocol
 * (args `{do, …}`). 'state' answers `{state: 'on'|'waiting'|'off'|'none', why?, sdk?}`: it runs (`sdk`: Android's API level); the person switched it on but it waits, after a
 * restart, for a known Wi-Fi; not switched on; this build cannot. 'open' `{stream}` (an id the PC makes) answers `{maxData}`, the most raw
 * bytes of one call, or 'off' / 'unavailable'. 'write' `{stream, seq, data}` (base64, seq from 0) answers `{}` once the helper has taken
 * it. 'read' `{stream, seq, waitMs}` answers `{data}` as soon as there is some, `{data: ''}` after waitMs, `{end: true}` when the stream is
 * over; several wait at once and are filled strictly in the order of their seq, whichever arrives first. 'close' `{stream}` answers `{}`.
 * A call that fails ends the stream; nothing is sent twice. An older app answers "Unknown step shell.".
 * 'code' (args `{code, seconds}`, 24.12.2026): the agent's own JavaScript inside the app, one at a time. It ran: `{ok: true, result, log, ms}`; it
 * failed by its own mistake: `{ok: false, error: {message, line?}, log, ms}`; `cut: true` when the phone shortened the answer to 256 KB.
 * 'off' while the person has the app's own switch for it off, 'unavailable' in an edition without it, 'conflict' while another code
 * runs. The person's time at a permission (75 s at most) does not count. Never sent to an iPhone. An older app: "Unknown step code.".
 * 'let_through' (args `{ms}`, 2.1.74): for that long Autark's own overlays let touches through that come over ADB into Android's
 * prompt (phone/prompt-over-adb.ts); 0 ends it. Refused like a touch. An older app answers "Unknown step let_through.".
 * What the phone can open (phone.shortcuts; read-only, no bubble): 'shortcuts' (args `{actions}`, the settings pages the PC knows) answers
 * `{apps: [{package, activity, label}], settings: [{action, package, activity, label, app?}], shortcuts: [{package, id, label, intent?}],
 * cut?}` – only what the app may start. `app`: the page is about one app and 'needs' its package, or 'takes' one; a page without it refuses
 * one. `intent`: what the app shortcut starts, as Android's intent: text. `cut`: the time was over before the last apps' shortcuts. An
 * older app answers "Unknown step shortcuts.". 'open' takes one of them as `{shortcut}` with nothing beside it: `{kind: 'app', package,
 * activity}`, `{kind: 'settings', action, package?}` or `{kind: 'shortcut', package, id}`, and answers `front` too when the page led on to
 * another app; an older app answers bad_request and opens nothing.
 * A Moonwalk job (18.1.41, phone/moon-run.ts) works the main screen with 'moon' (args `{still?, seen?, act?, row?, x?, y?, toRow?, toX?, toY?,
 * text?, mode?, old?, up?}`): without `act` it only reads. `seen` and `row` name a reading the app still holds and a thing in it; right
 * before the touch the app reads again and touches only what still stands there as it was read. Its answer is `{done, why?, over?, late?,
 * changed?, screen}` with the screen after it, also after a no (`why`: gone, changed, off, over, words, text, enter, end, person, locked).
 * An older app answers "Unknown step moon.".
 * An iPhone (its app reports a model such as iPhone16,1) answers the steps that see and touch while its control part runs (`ready: true`;
 * apps/ios/Runner/COMMANDS.md): 'state', 'screenshot', 'ui_tree', 'tap', 'swipe', 'gesture', 'type', 'key', 'open', 'moon', 'alive'. 'runner'
 * (args `{port, token}`, `{port: 0}` forgets it, `{start: true}` opens it while Autark is in front) sets that part up and answers `{ready}`.
 * Without it (`ready: false`) it answers only 'say', 'done', 'shortcuts' and 'open': 'shortcuts'
 * `{platform: 'ios', entries: [{id, kind: 'app' | 'settings', title, package, words?}]}` – known apps and the settings pages Apple opens
 * to apps –, and 'open' takes `{shortcut: {id}}`, `{package}`, `{app}` or a web `{url}` and answers `{opened, away: true}`: Autark is
 * behind what opened. `unsure: true` beside it: Autark went behind, but iOS has not said that this opened. While Autark is not in front it
 * answers unavailable, because iOS opens nothing for an app behind.
 */
export type PhoneUseOp = 'state' | 'ui_tree' | 'screenshot' | 'tap' | 'bubble_tap' | 'swipe' | 'type' | 'key' | 'open' | 'say' | 'done' | 'alive' | 'files' | 'record' | 'gesture' | 'let_through' | 'status' | 'logcat' | 'notifications' | 'notification_action' | 'shell' | 'shortcuts' | 'code' | 'call' | 'moon' | 'runner';

/** The longest line the bubble shows. */
export const PHONE_SAY_MAX = 120;

/** The most buttons one question carries, and the longest label (the app keeps the same). */
export const PHONE_SAY_BUTTONS_MAX = 8;
export const PHONE_BUTTON_MAX = 40;

/** The person's answer to a question: 'yes' for ✓, 'no' for ✕, 'none' without a tap within the phone's 60 s, else the
 *  label of the button they tapped. */
export type PhoneSayAnswer = string;

export interface PhoneUseRequest {
  /** The phone the request is for (only that device hears it). */
  deviceId: string;
  id: string;
  op: PhoneUseOp;
  args: Record<string, unknown>;
  /** How long the PC waits for this step; the link waits at least that long (its own cap, 120 s, is for an ordinary step). Not sent to the phone. */
  deadlineMs?: number;
  /** The PC's run this step belongs to; the phone ends exactly this job on the person's ✕ (an older phone ignores it). */
  job?: string;
  /** The agent's name: the bubble reads "<by> is using this phone" (an older phone ignores it). */
  by?: string;
  /** The person's 1:1 with that agent: what they type into the bubble goes there (messages.send, `via: 'phone'`). */
  chat?: string;
}

export interface PhoneUseReply {
  id: string;
  result?: unknown;
  /** 'off' (phone use is not on, or the person has not agreed to it in the app yet), 'paused' (the person tapped Pause
   *  in the bubble), 'ended' (their ✕ ended phone use for this job), 'bad_request' (a step the app does not know), … */
  error?: { code: string; message: string };
}

/** One of my PCs as the phone keeps it (it tunnels to one that is online). */
export interface PhonePc {
  deviceId: string;
  name: string;
  fingerprint: string;
  /** base64url Ed25519 – the key the phone pins at the meeting server and checks in the handshake. */
  publicKey: string;
  /**
   * F29 stage 1: that PC's peer listener addresses (http(s) base URLs – the router's mapped one, LAN, tailnet, IPv6). The
   * Android app dials `<address>/peer/phone` directly and takes the tunnel only when none answers; absent: none known.
   */
  addresses?: string[];
}

export interface PhoneUseAttach {
  /** "Pixel 8" – shown in phone.status. */
  model?: string;
  /** Screen size in pixels. */
  screen?: { width: number; height: number };
  /** The AccessibilityService is on (phone use can act now). */
  ready?: boolean;
}

/** `id`: the passage the phone has goes on, or with `end` is over; without it the phone asks for one. */
export interface PhonePassAsk { id?: string; end?: boolean }
/** `logins`: the first is the phone's own, the second the other phone's (shared/link/find/messages.ts). Empty: there is none. */
export interface PhonePass { id?: string; logins?: readonly [Pass, Pass] }

declare module '../api/methods.ts' {
  interface Methods {
    /** The Android app's own socket: phone use is reachable on this connection until it closes; the answer lists my PCs. */
    'phoneUse.attach': { params: PhoneUseAttach; result: { pcs: PhonePc[] } };
    /**
     * 22.12.2026 (2.1.101): the phone's own switch "Agents may work on this phone", said by the phone itself after each attach.
     * `news`: its person changed it there since this PC last heard, so it replaces the flag held here (devices.commOnly);
     * without it a flag set here before stays, and `on` in the answer is what holds then – the phone takes an off over.
     */
    'phoneUse.agents': { params: { on: boolean; news: boolean }; result: { on: boolean } };
    /**
     * 24.12.2026: a phone app on a tunnel of the meeting server asks this runtime, itself on a phone, to open a port for it for
     * `forMs` (runtime/http/door.ts). `nets`: the IPv4 networks the asking phone is in ("192.168.1.0/24"). The answer: where to dial
     * `/peer/phone` ("http://192.168.1.23:41234"), or an empty list – a PC, no network in common, asked too often, any other
     * refusal; only `nets` that cannot be read are a bad_request. An older runtime knows no such method.
     */
    'direct.open': { params: { nets: string[] }; result: { addresses: string[]; forMs?: number } };
    /**
     * 3.4.13: the person's line from the use bubble, for the ONE run that holds this phone (`job` = the run id the bubble was
     * showing; `id` = the app's durable client id, so a resend after a lost answer delivers once). It goes to that run's
     * running turn at once (dispatcher.tell, main lane or part), read at its next step – no chat line; its answer is that run's phone.say. Refused
     * with `not_found` (final) when that run does not hold this phone, is not running on this PC or phone use is off.
     */
    'phoneUse.line': { params: { job: string; id: string; text: string }; result: { ok: true } };
    /** A diagnostic event from the paired phone. */
    'phone.log': { params: { id: string; at: string; event: string; fields: Record<string, string | number | boolean> }; result: { ok: true } };
    /**
     * The paired phone itself ("Delete from this phone"): its own row and push subscriptions end, on every device of the
     * company. `gone` (23.12.2026): its signed goodbye (shared/company/proofs.ts Gone); an older PC refuses the field, and the phone asks without it.
     */
    'phone.forget': { params: { gone?: object } | void; result: { ok: true } };
    /** An iPhone says its push token from Apple, so that a call rings on it while it is locked; null: it takes no rings any more. */
    'phone.ringToken': { params: { token: string | null; env?: 'sandbox' | 'production' }; result: { ok: true } };
    /**
     * 21.12.2026: the paired phone itself: its person leaves this company on every device of theirs
     * (companies.leave's way, runtime/company/leaving.ts). The answer comes once this PC keeps the leave and before it goes;
     * then the phone forgets the company. `at` (22.12.2026): when they asked, for a wish the phone kept while no PC
     * answered it – devices added since then stay.
     */
    'phone.leave': { params: { at?: number } | void; result: { ok: true } };
    /** The phone app asks its PC for a room at a company PC, for its link to another phone that it can't reach directly. */
    'phone.pass': { params: PhonePassAsk | void; result: PhonePass };
  }
}

declare module '../api/events.ts' {
  interface EventMap {
    /** Bus only: a step for one phone – its link (devices/phones) calls the phone with it. */
    'phoneUse.request': PhoneUseRequest;
    /** Bus only: a phone's answer, with the device that sent it. */
    'phoneUse.reply': PhoneUseReply & { deviceId: string };
    /** Bus only: a phone's use socket came (on) or went (off). */
    'phoneUse.attached': PhoneUseAttach & { deviceId: string; on: boolean };
    /** Bus only: an iPhone's push token came, changed or went (runtime/pwa/ring-tokens.ts). */
    'phone.ringToken': { key: string };
  }
}
