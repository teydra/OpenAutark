// B-084 (decision 4) the one channel between the page and the Android app: after every main-frame page load the app
// (NativePort.java) posts the string 'autark-port' with ONE MessagePort to this page's origin (WebView.postWebMessage);
// messages are JSON strings `{t: <type>, ...}` both ways. No addJavascriptInterface: an agent's sandboxed iframe can
// neither receive this port (opaque origin) nor hand the page a fake one (only a message from the top window counts).
// App → page types: companies, status, share, speechDone, saved, resume, shot, crash, feedback {down} (feedback/volume-keys.ts), feedback.open {image?} (feedback/feedback.ts), woken, voice.stop; page → app:
// colors, card, switch, add, forget, pcs, speak, stopSpeech, download, save {url, name, mime} (1.12.: the app fetches
// the stored file itself – its 'status' says save:true; pwa/phone-download.ts), haptic, shot, feedback.closed (the person closed
// the feedback form; feedback/feedback.ts), wake (W 19.11.: settings/device-wake.ts),
// voice.live {on, kind} (19.11.: boot/voice-live.ts – the app keeps voice running in the background; voice.stop ends it all,
// boot/desktop.ts stopAllVoice). Owner 19.11.2026 (the to-do bubble's way back, pwa/bubble-handle.tsx): page → app
// bubble.pull {x?, y?}, bubble.move {x, y}, bubble.drop {x, y} (CSS px of the viewport), bubble.back; app → page bubble.state
// {available, out}. The last 'companies', 'status', 'crash' and 'bubble.state' are
// replayed to a late subscriber – as is 'feedback.open' (18.12.2026: volume up + down on the app's pairing screens or while
// the page loads), which a 'feedback' press nobody listens to yet becomes here –, and the local type 'port' tells a subscriber that a (new) port arrived – right away when
// one is already here. Feedback 16.11.2026: {t:'shot'} asks the Android app for a picture of its own window
// (PixelCopy) and requestNativeShot waits at most SHOT_WAIT_MS for {t:'shot', data} – a JPEG data URL – or {t:'shot',
// error}; the app sends {t:'crash', text} once the person tapped "Report" on its crash screen (the feedback form takes
// it).
// STIMME 21.11.2026: page → app {t:'hear', id, data, mime, language?} – a dictation piece (base64) the app (its
// 'status' says hear:true – nativeCan('hear'); the iPhone app does not) posts to the person's ChatGPT plan itself; app → page {t:'heard', id, text}
// or {t:'heard', id, error} (lib/dictation-direct.ts).
// USAGE 21.12.2026: the Android app's "Count my use anonymously" is the phone's own and covers only its own signal (a PC
// always counts since 0.3.71): app → page {t:'usage', on, own: true, title, text} (replayed), page → app {t:'usage'} (ask)
// and {t:'usage', on, set: true} (the person's tap in Settings › General, lib/phone-usage.ts). The page never sends a value
// of its own: 0.3.71 and 0.3.72 answered an 'off' with {t:'usage', on: true, carried: true}, which the app now ignores
// without answering; an app before 0.3.73 sends no `own` and shows no row here.
// identity-sync P8: page → app {t:'link', f: frame} (the page's RPC frames over the app's channel) and {t:'frame', key, html,
// policy} (an ```app frame for the local entrance); app → page {t:'link', f}, {t:'link.state', up, pc?} (replayed) and
// {t:'frame', key, ok} (pwa/phone-link.ts).
// CALL WATCH (app calls in Meetings): page → app {t:'callWatch', open?}, app → page {t:'callWatch', access, available}
// (replayed; lib/call-watch.ts).
// PHONE AUDIO 28.11.2026: page → app {t:'phoneAudio', on?}, app → page {t:'phoneAudio', on, available, title, text}
// (replayed); a dictation take's mixed source: page → app mix.start {id}, mix.stop {id}; app → page mix.started, mix.pcm,
// mix.failed, mix.alone, mix.lost, each with the take's id (lib/phone-audio.ts).
// HOTWORD 16.12.2026: page → app {t:'hotword', on?}, app → page {t:'hotword', on, available, title, text} (replayed) –
// the phone's "Listen for 'Hey Autark'" switch and, as always? and locked? with their title and text, its two more (lib/hotword.ts); an older app never answers and the row stays hidden.
// AGENTS ON THIS PHONE 22.12.2026: page → app {t:'agentsHere', on?, screen?}, app → page {t:'agentsHere', on, screen} (lib/agents-phone.ts; never from the Lite app)
// MOONWALK 29.12.2026: page → app {t:'moon'} – the moon was tapped: the app steps back and its small bubble listens ('status' says moon:true; workspace/moonwalk.ts).
// PHONE PC 22.12.2026: page → app {t:'phonePc', on?, code?, remove?, licences?}, app → page {t:'phonePc', on, state, joined, …}
// (replayed) – this phone as a PC of its company (lib/phone-pc.ts); an older app and the one from Google Play never answer.
// BETA 19.12.2026: page → app {t:'beta', on}, app → page {t:'beta', on} – the person's "Beta versions" (lib/beta.ts).
// UPDATE: app → page update.idle {id}; page → app update.idle {id, ready}, a fresh readiness reply before a silent update.
// CLIP 01.12.2026: page → app clip {id} (the clipboard's picture, read at a tap), app → page clip {id, name, mime, data} or
// {id, problem}; 'status' says clip:true (pwa/clip-picture.ts).
// 21.1.69: page → app call.pc {pc} (move the page to the PC that rang – the app pins it there for a minute, also across a link
// flap), app → page call.pc {pc, on} (on: the page rides that PC now; false: the app gave up); 'status' says callPc:true
// (calls/accepted-call.ts).
// 23.12.2026: page → app call.opened {}, app → page call.opened {chat, left} – the chat whose call the app's own bubble just opened, once
// ('' when none), and how many ms that bubble still waits for it; 'status' says callOpened:true (calls/accepted-call.ts).
// FILES 08.12.2026: 'status' says saveMax (bytes) – the most one 'download' may bring (pwa/phone-download.ts appSaveMax).
// 18.12.2026: a 'download' of a stored file names it as `file`; 'saved' says it back when the app can open it, and page → app
// open {file} is answered opened {file, error?, gone?} (pwa/phone-download.ts openSaved).
// CALLS: app → page call.native {ids} (replayed) – the rings the app shows itself (chat/call/call-notices.ts ringingHere).
// SCREEN 19.12.2026: page → app screen.start, screen.next, screen.stop; app → page screen.started, screen.frame, screen.failed,
// screen.stopped, each with the share's id; 'status' says screenShare:true (chat/call/phone-screen.ts).
// AI DATA 18.12.2026: page → app ai.consent (the iPhone app shows its AI data question again); its 'status' says aiConsent:true.
// HEY AUTARK 25.12.2026: page → app hey.setup (the iPhone app shows how to set up "Hey Autark"); its 'status' says heyAutark:true (iOS 18+).
// LEAVE 21.12.2026: page → app leave {id, all} – the person asked in the profile sheet's ⋯ (shell/ProfileMenu.tsx): all false
// is "Delete from this phone" (23.12.2026: gone at once, and the app keeps this phone's signed goodbye until a PC of the company
// has it, so that the phone leaves its device list), all true first asks a PC of it to carry the leave (phone.leave); when none
// answers, the company goes from this phone at once, and the app keeps the wish and tells the next PC of it that it
// reaches. The app says how it ended. 'status' says leave:true (no ⋯ on an older app).
// FULL VERSION: 'status' says fullVersion:true only in the Android Lite app that updates itself. Page → app fullVersion {}
// asks Android to start the upgrade on the person's tap in Settings › Devices. Older apps don't offer the button.
// OFFERS 23.12.2026: the companies the person has on their other devices and not on this phone (settings/company-offers.ts).
// 'status' says offers:true; page → app offers {} (look now), app → page offers {list: [{key, name, icon?, on?, off?, ask?, again?}]}
// (replayed, also by itself when it changes); page → app offerAdd {key, join?, shifted?} – the tap; join: the name of a company My ID lists and this phone has to ask for –, app → page offerAdded {key, ok: true, id} |
// {key, asking: true, digits?} (waits until the code is typed on the other device, a last word follows; the app shows the code itself, `digits` came only from 0.3.76-beta.8) | {key, off: true, on} | {key, error}. The app does not switch.
// SIGN-IN 22.12.2026 (2.1.110): page → app signin {id, url, port, path, state, open} – the app listens on the phone's own loopback
// port for the answer of a plan's sign-in page and opens that page in the browser (open:false: it only listens again, a page that
// reloaded); app → page signin.back {id, query, pc?} (replayed until the page says signin.done; pc: the PC the page rode when the
// sign-in began) or signin.back {id, error: 'listen' | 'open'}; page → app signin.done {id} – stop listening and forget the
// answer. 'status' says signIn:true (settings/away-sign-in.ts, settings/sign-in-back.ts). Without a port ('status': signInPage:true)
// the page sends no answer: the app only opens it over itself, and signin.done brings the app to the front again.
// TEXTS 29.12.2026: a line without a link to a PC goes sealed over the public relays: page → app texts {do:'send', id, params} (messages.send's),
// {do:'forget', ids} (settled), {do:'next'} (say what came), {do:'taken', names}; app → page texts {items: [{n, msg}]}, the same again
// until taken. 'status' says texts:true (chat/relay-sends.ts).
// MY ID 23.12.2026: page → app myId {id, call, params?} (call: a myId.* method of shared/model/my-id.ts without 'myId.', or scan
// {instead?}), app → page myId {id, result} | {id, error}, myId.updated, myId.show (replayed); 'status' says myId:true
// (shell/my-id/door.ts).
// UNSENT TASKS 25.12.2026: app → page bubble.tasks {list: [{id, text, files: [{name, kind: 'audio' | 'image' | 'file'}], to?, state:
// 'held' | 'waiting' | 'sending', note?, at, line?: {store, rev}}], away?, gone?} (replayed; at every page load and change) – the tasks the
// to-do bubble has not sent, only of the company on screen; `line`: the agreed line (tasks.draft) a task was, gone once its words
// change; away:true with an empty list: locked or not running, so nothing left, it is only not shown. Page → app bubble.task {id,
// act: 'send' | 'delete' | 'text', text?} – the next list is the answer; for a task on its way or gone the list alone. Page → app
// bubble.took {store, rev} – the page made a task of this agreed line, so the bubble's line loses it; for a task with `line` the
// page does the same. `gone` {store, rev, text?: true, files?: [fileId]}, and page → app bubble.gone with the same fields: what he
// deleted of this agreed line on one side (all its words, those recordings), for the other while the PC is away. 'status' says
// bubbleTasks:true (tasks/unsent-tasks.ts).
// Owns: the port, parsing and dispatch, and SHELL. Never: what a message means (phone-companies.ts, share.ts, … decide).

/** The lowest bridge number of the phone app this interface needs (owner 27.11.2026: an app takes a fetched interface
 *  only when its own number, Android relay/UiUpdate.SHELL, is at least this; scripts/ui-list.mjs writes it into
 *  ui.json). Raised in the change that makes the page need a message or ability of the app that older apps lack. 2: identity-sync
 *  P8 – the page's RPC goes over the app's link ({t:'link'}, {t:'link.state'}, {t:'frame'}; pwa/phone-link.ts), no /ws. */
export const SHELL = 2;

type NativeMessage = Record<string, unknown>;
type Handler = (msg: NativeMessage) => void;

let port: MessagePort | null = null;
let started = false;
const handlers = new Map<string, Set<Handler>>();
const last = new Map<string, NativeMessage>();
const REPLAYED = new Set(['companies', 'status', 'crash', 'feedback.open', 'usage', 'link.state', 'phoneAudio', 'callWatch', 'hotword', 'agentsHere', 'phonePc', 'call.native', 'bubble.state', 'signin.back', 'offers', 'myId.show', 'myId.friendShow', 'bubble.tasks']);

/** True once the app handed the page its port. */
export function hasNativePort(): boolean {
  return port !== null;
}

/** Whether the app's latest 'status' names `feature` (e.g. 'hear'; 'wake') while its port is here. */
export function nativeCan(feature: string): boolean {
  return port !== null && last.get('status')?.[feature] === true;
}

/** What the app's latest 'status' says under `key` (e.g. 'saveMax') while its port is here. */
export function nativeValue(key: string): unknown {
  return port === null ? undefined : last.get('status')?.[key];
}

/** Sends one message to the app; false when there is no port (a browser, before the app's hello). */
export function sendNative(msg: { t: string } & Record<string, unknown>): boolean {
  if (!port) return false;
  try { port.postMessage(JSON.stringify(msg)); return true; } catch { return false; }
}

/** Calls `fn` for every app message of this type; returns the unsubscribe. */
export function onNative(type: string, fn: (msg: Record<string, unknown>) => void): () => void {
  let set = handlers.get(type);
  if (!set) { set = new Set(); handlers.set(type, set); }
  set.add(fn);
  const seen = type === 'port' ? (port ? { t: 'port' } : undefined) : last.get(type);
  if (seen) call(fn, seen);
  return () => { handlers.get(type)?.delete(fn); };
}

/** Sends `ask` and waits for the app's answer of `type`; `none` without a port or after `waitMs`. `take` gives undefined for a message that is not the answer. */
export function askNative<T>(type: string, ask: { t: string } & Record<string, unknown>, waitMs: number, none: T, take: (msg: NativeMessage) => T | undefined): Promise<T> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let off: () => void = () => undefined;
    const finish = (value: T) => {
      if (done) return;
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      off();
      resolve(value);
    };
    off = onNative(type, (msg) => { const value = take(msg); if (value !== undefined) finish(value); });
    if (done) return;
    timer = setTimeout(() => finish(none), waitMs);
    if (!sendNative(ask)) finish(none);
  });
}

/** How long a picture of the app's window may take before the report goes without one. */
export const SHOT_WAIT_MS = 2000;
/** The longest picture taken (a 1600 px JPEG is far smaller). */
const SHOT_MAX_CHARS = 8 * 1024 * 1024;

/**
 * A picture of the Android app's window as a JPEG data URL; null without a port, on the app's error, for anything that
 * is not an image, or after `waitMs`. Several requests at once share the next answer.
 */
export function requestNativeShot(waitMs: number = SHOT_WAIT_MS): Promise<string | null> {
  return askNative('shot', { t: 'shot' }, waitMs, null, (msg) => {
    const data = msg.data;
    return typeof data === 'string' && data.length <= SHOT_MAX_CHARS && /^data:image\/(?:jpeg|png|webp);base64,/.test(data) ? data : null;
  });
}

/** Forgets the replayed message of `type` once it was handled (a crash report is taken once). */
export function consumeNative(type: string): void {
  last.delete(type);
}

function call(fn: Handler, msg: NativeMessage): void {
  try { fn(msg); } catch (error) { console.error('[native-port] handler failed', error); }
}

function deliver(msg: NativeMessage): void {
  const type = msg.t;
  if (typeof type !== 'string' || !type || type === 'port') return; // 'port' is only ever local
  if (REPLAYED.has(type)) last.set(type, msg);
  const now = [...(handlers.get(type) ?? [])];
  if (type === 'feedback' && msg.down === true && !now.length) { deliver({ t: 'feedback.open' }); return; }
  for (const fn of now) call(fn, msg);
}

/** One app message (a JSON string; an object is taken as it is). */
export function parseNative(data: unknown): NativeMessage | null {
  let value: unknown = data;
  if (typeof data === 'string') { try { value = JSON.parse(data); } catch { return null; } }
  return value && typeof value === 'object' && !Array.isArray(value) && typeof (value as NativeMessage).t === 'string' ? value as NativeMessage : null;
}

/** Keeps the newest port (a reload or a new page load hands a new one; the old one is closed). */
export function adoptPort(next: MessagePort): void {
  if (port === next) return;
  port?.close();
  port = next;
  next.onmessage = (event: MessageEvent) => { if (port === next) { const msg = parseNative(event.data); if (msg) deliver(msg); } };
  for (const fn of [...(handlers.get('port') ?? [])]) call(fn, { t: 'port' });
}

/** Whether a window message is the app's hello: exactly 'autark-port' with a port, not from a frame inside the page. */
export function isPortHello(event: Pick<MessageEvent, 'data' | 'ports' | 'source'>, top: unknown): boolean {
  if (event.data !== 'autark-port' || !event.ports?.[0]) return false;
  return event.source === null || event.source === top; // postWebMessage has no source window; an iframe always has one
}

/** Listens for the app's hello (once; main.tsx). A page framed by another site never takes a port: the app's page is
 *  always the top window, and a framing site must not pose as the app (it would get downloads and spoken text). */
export function startNativePort(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (window.top !== window) return;
  window.addEventListener('message', (event) => { if (isPortHello(event, window)) adoptPort(event.ports[0]!); });
}

/** Tests only: forget the port, the handlers and the replayed messages. */
export function resetNativePort(): void {
  port?.close();
  port = null;
  handlers.clear();
  last.clear();
}
