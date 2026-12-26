// Typed RPC client for the runtime. Three transports, one API:
//   desktop     – MessagePort posted by the preload after `window.workforce.connect()`, owner scope
//   phone app   – identity-sync P8: the link's frames (pwa/phone-link.ts – the Android or iPhone app
//                 hold the channel): no Hello, no token, objects in and out; a device's call to this phone (the sync's
//                 window, pwa/units.ts) is answered by what `serve` registered
//   browser     – WebSocket to `/ws`, first frame is a Hello with the device token
// Re-subscribes topics, rejects pending calls on disconnect. A socket the runtime closes on purpose (4401: token refused, this
// device is no longer paired, 4403: this device was removed) is remembered in `refused` until the runtime answers again, so the app
// can say so instead of showing "offline"; a later 4401 for a token the runtime revoked stays 4403, also after a reload
// (lib/refusal.ts). A PC that does not know this phone's token at all closes with 4404 (runtime/http/ws.ts), kept in `refused` like 4401.
// Reconnecting (owner 27.11.2026: "when the link drops for a moment it simply reconnects fast by itself"; the one waiting
// rule, shared/flow/again.ts – Einfach-Runde 29.11.2026): after a close the first attempt goes out at once, then
// retryDelay's steps – PACE.front (0.5 s doubling to 2 s) while the page is in front, PACE.page (0.5 s doubling to 10 s)
// while it is hidden or the PC refuses this device; any frame from the runtime starts the steps over. On desktop
// also as soon as the bridge reports the runtime 'up' again after a restart. A socket gets OPEN_LIMIT_MS to open (a dead
// phone tunnel would leave it 'connecting' for minutes). When the phone/browser page comes back (visible, pageshow,
// online, a push, the Android app's `resume`), checkAlive connects a
// socket that is not open at once (replacing an attempt older than OPEN_LIMIT_MS, whose timer a sleeping phone froze)
// and gives an open one 3 s to answer a ping (events.subscribe of no topic), else replaces it as half-open – never one
// under a file's bytes (MOVING). refresh() (pull-down) does the same and reloads everything once a live socket answers. A call made while not open waits up to 8 s
// for the connection (rpc-queue.ts; the desktop window's before its runtime first answered: until it does), then rejects
// 'unavailable' with NOT_SENT – none of it went out (D6, 19.11.).
// Liveness of an open socket (browser, Android, iPhone): the PC sends it a frame at least every 15 s (its beat,
// runtime/http/keepalive.ts – a page cannot see pings). A call that got no answer for ANSWER_QUIET_MS – one deadline for
// all calls, only an answer clears it (a beat or an event proves the way in only) – sends the one probe (3 s for the ping), so a half-open socket under a waiting call
// is replaced within seconds, never minutes; an idle socket that hears nothing for SILENT_MS (shared/api/protocol.ts) is
// replaced too. While a file's bytes are on the way (MOVING) nothing is probed, and bytes on their way down (READING) get
// MOVING_LIMIT silent minutes. The new socket reloads everything (rpc.open). The desktop port reports its own end. The waits, longer on a slow line: line-waits.ts.
// The PC's version (owner 27.11.2026: the phone app carries its own interface): a socket's first ask, right behind the
// Hello, is system.info, and the socket counts as open only once its PC names a version this interface works with
// (lib/pc-floor.ts) – queued calls, subscriptions and loads wait for that. An older PC gets nothing more: its name stays in
// `outdated` (the quiet state says "Update Autark on <PC>"), the socket closes and it is asked again every
// OUTDATED_RETRY_MS. `turnedAway` counts the sockets that opened and were sent off – refused by their PC (4401/4403/4404)
// or found too old – so the phone app can move the page to the company's next PC (pwa/native.ts reportRefusals).
// Pages of <data>/pages (25.12.2026): rpc.page is their side of this line, marked both ways (rpc-listeners.ts).
// A phone's link can change its way under the open connection, without a close: what was lost with the old way is found by rpc-way.ts.
// Owns: framing, request ids, the event fan-out, connection status, the reconnect steps and the socket's liveness checks.
// Never: holds app state (see store.ts) or retries calls itself (callers decide; effects must never be blindly repeated).

import { signal } from '@preact/signals';
import type { EventMap, EventName } from '../../shared/api/events.ts';
import type { MethodName, ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { PACE, againIn } from '../../shared/flow/again.ts';
import { OPEN_LIMIT_MS as OPEN_LIMIT, PROTOCOL_VERSION, TOPICS_PER_CALL, isEvent, isResponse } from '../../shared/api/protocol.ts';
import type { Hello, RpcRequest, Topic } from '../../shared/api/protocol.ts';
import type { SystemInfo } from '../../shared/model/system.ts';
import { phoneSocket, serve, serveCall } from '../pwa/phone-link.ts';
import { isCall } from '../../shared/link/frames.ts';
import { onNative } from '../pwa/native-port.ts';
import { LineWaits, MOVING, MOVING_LIMIT, READING } from './line-waits.ts';
import { pcFits } from './pc-floor.ts';
import { bridge, electronWindow, platform } from './platform.ts';
import { RefusalMemory, type Refusal } from './refusal.ts';
import { Listeners, pageSide, type Listener, type TopicCall } from './rpc-listeners.ts';
import { CallQueue } from './rpc-queue.ts';
import { LOST_TEXT as LOST, NOT_SENT_DESKTOP, NOT_SENT_PHONE, RpcError } from './rpc-error.ts';
import { resetSessionLink, sessionDisconnected } from './session.ts';
import { readToken } from './rpc-token.ts';
import { WayCheck, type Pending } from './rpc-way.ts';
import { RuntimeEpochs, requestPort } from './runtime-port.ts';

export { RpcError, errorText } from './rpc-error.ts';
export type ConnectionStatus = 'connecting' | 'open' | 'closed';

interface Transport {
  send(frame: unknown): void;
  close(): void;
}

const status = signal<ConnectionStatus>('connecting');
/** A fresh identity for each admitted, claimed port. A socket or status alone never supplies one. */
export const desktopPort = electronWindow ? signal<symbol | null>(null) : undefined;
let runtimeGeneration = 0;
/** Close code of the last socket the runtime refused (4401), revoked (4403) or did not know (4404); null once it answers. */
const refused = signal<Refusal | null>(null);
const refusals = new RefusalMemory();
/** The name of the PC whose socket said a version older than this interface works with; null once a fitting PC answered. */
const outdated = signal<string | null>(null);
/** How many sockets opened and were sent off (refused or too old); the phone app moves on at each. */
const turnedAway = signal(0);
/** How often a PC that is too old is asked again (it may be updated meanwhile). */
const OUTDATED_RETRY_MS = 10_000;
const pending = new Map<number, Pending>();
const queue = new CallQueue(); // requests issued while not connected
const listeners = new Listeners();
const pageListeners = new Listeners();
/** Every topic this page holds, with how many holders hold it (Einfach-Runde 29.11.2026: one count here, so no holder drops another's topic). */
const topics = new Map<Topic, number>();
let transport: Transport | null = null;
let nextId = 1;
let failures = 0; // reconnect attempts since the runtime last answered
let answerDue: ReturnType<typeof setTimeout> | undefined; // the one answer deadline: armed by the first call since the last answer
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let started = false;
let connecting = false; // one connect attempt at a time
let attempt = 0; // the current attempt; one that was given up and settles late changes nothing
let attemptAt = 0;
let giveUp: (() => void) | null = null; // ends the current socket attempt now
let probing = false; // one liveness probe at a time
let dead: ReturnType<typeof setTimeout> | undefined; // the probe's wait
const waits = new LineWaits();
let reloadOnAnswer = false; // refresh(): the probe's answer reloads everything
let everOpen = false; // the connection was open once in this page life
const moving = (which = MOVING): boolean => [...pending.values()].some((call) => which.has(call.method));
/** A pending call's error when the connection went away under it (the status line says the rest, never as a line of its own). */
export const LOST_TEXT = LOST;
/** A queued call's error after QUEUE_LIMIT_MS without a connection (also never a line of its own: rpc-error.ts connectionFailure). */
export const NOT_SENT = platform === 'desktop' ? NOT_SENT_DESKTOP : NOT_SENT_PHONE;
const epochs = new RuntimeEpochs();
const way = new WayCheck(pending, () => waits.answer, async () => (transport ? call('events.subscribe', { topics: [] }) : {}), () => { if (transport) onOpen(transport); });

function handleFrame(raw: unknown): void {
  failures = 0; // the runtime answered: this connection was accepted
  if (refused.peek() !== null) { refused.value = null; refusals.answered(); }
  let frame = raw;
  if (typeof raw === 'string') {
    try { frame = JSON.parse(raw); } catch { return; }
  }
  if (isEvent(frame)) {
    if (!frame.page) way.event(frame.event);
    for (const fn of (frame.page ? pageListeners : listeners).of(frame.event)) {
      try { fn(frame.data); } catch (error) { console.error(`[rpc] listener for ${frame.event} failed`, error); }
    }
    return;
  }
  if (isResponse(frame)) {
    const entry = pending.get(frame.id);
    if (!entry) return;
    pending.delete(frame.id);
    clearTimeout(answerDue); answerDue = undefined; // answered: the calls out so far wait without a deadline
    if (probing) awaitProbe(); // the line carries answers: the probe's is behind the others
    waits.answered(!pending.size);
    if (entry.method === 'events.subscribe') way.counted(frame.result as ResultOf<'events.subscribe'> | undefined);
    if (frame.error) entry.reject(new RpcError(frame.error));
    else entry.resolve(frame.result);
  }
}

/** Tells the PC about held or released topics in slices of TOPICS_PER_CALL (a PC refuses a longer list whole); a refused slice is logged, since the page then hears none of it. */
function tell(method: TopicCall, list: Topic[], page?: true): void {
  for (let at = 0; at < list.length; at += TOPICS_PER_CALL) {
    const part = list.slice(at, at + TOPICS_PER_CALL);
    void ask(method, { topics: part }, page).catch((error) => { if ((error as RpcError).code !== 'unavailable') console.warn(`[rpc] ${method} of ${part.length} topics refused`, error); });
  }
}

/** The window's topics, and its pages' while one listens. */
function tellBoth(method: TopicCall, list: Topic[]): void {
  tell(method, list);
  if (pageListeners.any) tell(method, list, true);
}

/** The connection opened, or its page has to start over on the open one (rpc-way.ts). */
function onOpen(next: Transport): void {
  resetSessionLink();
  way.opened();
  transport = next;
  status.value = 'open';
  everOpen = true;
  emitLocal('rpc.opening');
  tellBoth('events.subscribe', [...topics.keys()]);
  for (const request of queue.take()) { watchAnswer(); next.send(request); }
  emitLocal('rpc.open');
}

/** A call went out (phone/browser): unless the one deadline already runs, no answer for ANSWER_QUIET_MS runs the health entry. */
function watchAnswer(): void {
  if (bridge || answerDue) return;
  answerDue = setTimeout(() => { answerDue = undefined; if (pending.size) health(false); }, waits.answer);
}

function onClosed(): void {
  if (!transport && status.value === 'closed') return;
  transport = null;
  sessionDisconnected();
  clearTimeout(answerDue); answerDue = undefined;
  if (desktopPort) desktopPort.value = null;
  status.value = 'closed';
  const error = new RpcError({ code: 'unavailable', message: LOST_TEXT });
  for (const [id, entry] of pending) { pending.delete(id); entry.reject(error); }
  scheduleReconnect();
}

/** The wait before the next attempt: none after a close, then PACE.front (0.5 s doubling to 2 s) – PACE.page (to 10 s) while hidden or refused. */
export function retryDelay(failed: number, slow: boolean): number {
  if (failed <= 0) return 0;
  return againIn(failed, slow ? PACE.page : PACE.front);
}

function scheduleReconnect(): void {
  if (retryTimer) return;
  const slow = refused.peek() !== null || (typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const wait = outdated.peek() !== null ? OUTDATED_RETRY_MS : retryDelay(failures++, slow);
  retryTimer = setTimeout(() => { retryTimer = null; void connect(); }, wait);
}

async function connectPort(): Promise<void> {
  const generation = runtimeGeneration;
  const port = await requestPort();
  if (generation !== runtimeGeneration) { port.close(); throw new Error(LOST); }
  const next: Transport = { send: (frame) => port.postMessage(frame), close: () => port.close() };
  port.onmessage = (event) => {
    if (!desktopPort || (transport === next && generation === runtimeGeneration)) handleFrame(event.data);
  };
  port.start();
  // Chromium fires 'close' on a port whose other end went away (the runtime process exited).
  port.addEventListener('close', () => { if (transport === next) onClosed(); });
  epochs.opened();
  if (desktopPort) desktopPort.value = Symbol();
  onOpen(next);
}

function connectSocket(): Promise<void> {
  return new Promise((resolve, reject) => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    // identity-sync P8: inside a phone app the socket is the link's frames (pwa/phone-link.ts: no Hello, no token, objects
    // in and out); elsewhere the page's own host.
    const link = phoneSocket();
    const onLink = link?.frames === true;
    if (onLink && !everOpen && nextId < 2) nextId = 1 + Math.floor(Math.random() * 2 ** 40); // the app's channel outlives a page: a new page's ids never meet an old one's answers
    const socket = link ? (link as unknown as WebSocket) : new WebSocket(`${scheme}://${location.host}/ws`);
    const write = (frame: unknown) => { if (onLink) (socket as unknown as { send(data: object): void }).send(frame as object); else socket.send(JSON.stringify(frame)); };
    let silent: ReturnType<typeof setTimeout> | undefined;
    let minutes = 0; // silent minutes in a row a file's bytes were given (READING)
    /** SILENT_MS without a frame replaces the socket – unless a file's bytes are on their way here: up to MOVING_LIMIT minutes. */
    const quiet = () => {
      if (transport !== next) return;
      if (moving(READING) && ++minutes < MOVING_LIMIT) silent = setTimeout(quiet, waits.silence);
      else { if (pending.size) waits.gaveUp(); reconnectNow(); }
    };
    /** Heard from the PC (or just opened): the silence wait starts over. */
    const heard = () => {
      minutes = 0;
      clearTimeout(silent);
      silent = setTimeout(quiet, waits.silence);
    };
    const next: Transport = { send: write, close: () => { clearTimeout(silent); socket.onmessage = null; socket.close(); } };
    let opened = false; // the socket opened (its Hello went out)
    let admitted = false; // its PC named a version this interface works with: the connection is open
    let token = '';
    let ask = 0; // the version ask's request id
    const end = (why = 'socket did not open') => {
      clearTimeout(limit);
      clearTimeout(silent);
      pending.delete(ask);
      socket.onopen = socket.onmessage = socket.onclose = null;
      try { socket.close(); } catch { /* never opened */ }
      reject(new Error(why));
    };
    let limit = setTimeout(end, OPEN_LIMIT); // event-armed; open restarts it for the version ask, admission or a close clears it
    giveUp = end;
    /** The version ask's answer: a fitting PC opens the connection, an older one is sent off (an error answer cannot tell: open). */
    const answered = (info: SystemInfo | null) => {
      if (info && !pcFits(info.version)) {
        outdated.value = (typeof info.deviceName === 'string' ? info.deviceName.trim().slice(0, 40) : '') || 'your PC';
        turnedAway.value += 1;
        end('PC too old');
        return;
      }
      clearTimeout(limit);
      admitted = true;
      outdated.value = null;
      onOpen(next);
      resolve();
    };
    socket.onopen = () => {
      clearTimeout(limit);
      opened = true;
      if (!onLink) { // P8: a phone's link names the phone itself – no Hello, no token
        token = readToken();
        const hello: Hello = { protocol: PROTOCOL_VERSION, token, client: 'pwa', deviceName: navigator.userAgent.slice(0, 80) };
        socket.send(JSON.stringify(hello));
      }
      heard();
      limit = setTimeout(() => { waits.gaveUp(); end(); }, waits.probe); // a PC that never says its version is as dead as one that never opens
      ask = nextId++;
      pending.set(ask, { method: 'system.info', resolve: (info) => answered(info as SystemInfo), reject: () => answered(null) });
      write({ id: ask, method: 'system.info' });
    };
    socket.onmessage = (event) => {
      heard();
      if (onLink && isCall(event.data)) { serveCall(event.data, write); return; } // P8: a device's call to this phone (the sync's window)
      handleFrame(event.data);
    };
    socket.onclose = (event) => {
      clearTimeout(limit);
      clearTimeout(silent);
      const refusal = refusals.closed(event.code, token);
      if (refusal !== null) { refused.value = refusal; outdated.value = null; } // the newest PC's word stands
      if (opened && refusal !== null) turnedAway.value += 1;
      if (!admitted) { pending.delete(ask); reject(new Error('socket closed')); }
      else if (transport === next) onClosed();
    };
  });
}

async function connect(): Promise<void> {
  if (connecting) return;
  const mine = ++attempt;
  connecting = true;
  attemptAt = Date.now();
  status.value = 'connecting';
  try {
    if (platform === 'desktop' && bridge) await connectPort();
    else await connectSocket();
  } catch {
    if (mine !== attempt) return;
    status.value = 'closed';
    scheduleReconnect();
  } finally {
    if (mine === attempt) { connecting = false; giveUp = null; }
  }
}

/** Drops the current transport (its pending calls reject, status 'closed') and connects again right away. */
function reconnectNow(): void {
  if (connecting) { // only a socket attempt can be given up (the desktop port reports its own end)
    if (!giveUp) return;
    giveUp();
    connecting = false;
  }
  const stale = transport;
  if (stale) {
    onClosed();
    try { stale.close(); } catch { /* already closed */ }
  }
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  failures = 0;
  void connect();
}

/** Desktop: a restarted runtime closed the old port – drop it and connect again right away. */
function watchRuntime(): void {
  if (platform !== 'desktop' || !bridge) return;
  bridge.onRuntime((runtime) => {
    if (desktopPort && (runtime.state === 'restarting' || runtime.state === 'stopped')) {
      runtimeGeneration++;
      desktopPort.value = null;
    }
    if (epochs.status(runtime, transport !== null) && !connecting) reconnectNow();
  });
}

/**
 * The one health entry. A socket that is not open connects now, unless an attempt younger than OPEN_LIMIT_MS is under
 * way (a resume and a pull alike: one reopen). An open one answers a ping within 3 s (events.subscribe
 * of no topic: every session may call it and the answer is a few bytes – session.info lists every method), or it is
 * half-open (events stopped, calls hang) and is replaced at once; one probe at a time. `reload` (pull-down): the answer
 * reloads everything; the desktop port, which reports its own end, and a socket under a file's bytes (MOVING: never
 * probed, the silence wait holds it to account) only reload then.
 */
function health(reload: boolean): void {
  if (!started) { if (reload) start(); return; }
  if (bridge && !reload) return;
  if (status.peek() !== 'open') { if (!connecting || Date.now() - attemptAt >= OPEN_LIMIT) reconnectNow(); return; }
  if (bridge || moving()) { if (reload) emitLocal('rpc.open'); return; }
  reloadOnAnswer ||= reload;
  if (!probing) probe();
}

/** Phone/browser: visible, pageshow, online, a push (pwa/install.ts), the Android app's `resume`. */
export function checkAlive(): void { health(false); }

function probe(): void {
  probing = true;
  awaitProbe();
  void call('events.subscribe', { topics: [] }).then(() => { if (reloadOnAnswer) emitLocal('rpc.open'); }, () => undefined)
    .finally(() => { clearTimeout(dead); probing = false; reloadOnAnswer = false; });
}

/** The probe's wait, from now: without its answer the socket is replaced (every close rejects the probe first, which clears this). */
function awaitProbe(): void {
  clearTimeout(dead);
  dead = setTimeout(() => { waits.gaveUp(); reconnectNow(); }, waits.probe);
}

/** Pull-down (pwa/pull-refresh.ts): the health entry, and everything reloads. */
export function refresh(): void { health(true); }

function emitLocal(name: string): void {
  for (const fn of [...listeners.of(name), ...pageListeners.of(name)]) fn(undefined);
}

function call<M extends MethodName>(method: M, params?: ParamsOf<M>): Promise<ResultOf<M>> { return ask(method, params); } // a time limit behind the params (shared/voice/conversation.ts) says nothing here
function ask<M extends MethodName>(method: M, params?: ParamsOf<M>, page?: true): Promise<ResultOf<M>> {
  start();
  waits.asked();
  const id = nextId++;
  const request: RpcRequest = { id, method, ...(params === undefined ? {} : { params }), ...(page ? { page } : {}) };
  return new Promise<ResultOf<M>>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, method });
    if (transport && status.value === 'open') {
      try { watchAnswer(); transport.send(request); } catch (error) { pending.delete(id); reject(error); }
    } else {
      const expired = () => { if (pending.delete(id)) reject(new RpcError({ code: 'unavailable', message: NOT_SENT })); };
      queue.add(request, platform !== 'desktop' || everOpen ? expired : undefined); // a desktop cold start waits
    }
  });
}

function on<E extends EventName>(event: E, fn: (data: EventMap[E]) => void): () => void {
  return listeners.add(event, fn as Listener);
}

const page = pageSide(pageListeners, (method, params) => ask(method as MethodName, params as never, true),
  (method) => { if (transport && status.value === 'open') tell(method, [...topics.keys()], true); });

/** Called after every (re)connect – used by the store to reload snapshots. */
const onOpenEvent = (fn: () => void) => listeners.add('rpc.open', fn);
/** Called on every (re)connect before the topics and the queued requests go out: what the PC must know of this page before it acts on them. */
const onOpening = (fn: () => void) => listeners.add('rpc.opening', fn);

/** Holds each topic once more; the PC hears only about topics no one held before. Every subscribe has its one unsubscribe. */
function subscribe(next: Topic[]): void {
  const fresh: Topic[] = [];
  for (const topic of new Set(next)) {
    const held = topics.get(topic) ?? 0;
    topics.set(topic, held + 1);
    if (!held) fresh.push(topic);
  }
  if (transport && status.value === 'open') tellBoth('events.subscribe', fresh);
}

/** Releases one hold of each topic; the PC hears only about topics the last holder released. */
function unsubscribe(next: Topic[]): void {
  const gone: Topic[] = [];
  for (const topic of new Set(next)) {
    const held = topics.get(topic);
    if (held === undefined) continue;
    if (held > 1) topics.set(topic, held - 1);
    else { topics.delete(topic); gone.push(topic); }
  }
  if (transport && status.value === 'open') tellBoth('events.unsubscribe', gone);
}

/** Starts the connection once (idempotent). Reconnects when the network or the page comes back. */
function start(): void {
  if (started) return;
  started = true;
  watchRuntime();
  void connect();
  window.addEventListener('online', () => { if (!bridge) checkAlive(); else if (status.value !== 'open' && retryTimer) reconnectNow(); });
  window.addEventListener('pageshow', checkAlive);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkAlive(); });
  onNative('resume', checkAlive);
}

export const rpc = { call, on, page, subscribe, unsubscribe, onOpen: onOpenEvent, onOpening, start, status, refused, outdated, turnedAway, refresh, serve };
