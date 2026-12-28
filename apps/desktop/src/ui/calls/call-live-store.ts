// Calls rebuilt (DESIGN 07.12.2026 §5.1, §9.1): the screens' copy of each running call's live state – the one value the
// PC that holds the call writes (runtime/calls/live/hub.ts) and sends as the event 'calls.state' on the call's chat. It
// keeps the newest `seq` per call (an older state that arrives late is dropped), loads a running call's state once when
// calls.live names it (calls.state), and forgets a call when calls.live no longer lists it. The screens' actions go
// through here: the person's role taps (calls.role) and
// + Add (calls.invite), and the engines a call could use (calls.engines). A linked PC on an older Autark answers 'Unknown
// method' to the newer ones: then (and only then) a screen shows one plain notice naming that PC (runtimeNote) and, for
// engines, today's one voice.
// Dev and test builds only (the desktop window of an app that is not packaged): localStorage 'autark.demoCall' = {"state":"normal"|"quiet"|"api","chat":"<id>","ring":"sound"|"display","recent":true,"recentIn":{"direct":"<id>","other":"<id>","itemId":"<message id>"},"limit":"limit until Thu 08:38"}
// shows a fixed state of fake-live.ts in that chat (no audio, no runtime); its actions change only that copy.
// Owns: that signal, its loading and the actions' calls. Never: decides roles, stops or engines (the runtime does).

import { computed, effect, signal } from '@preact/signals';
import type { CallLiveState, CallRole, CallScope, RecentCall, VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import type { Topic } from '../../shared/api/protocol.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { rpc } from '../lib/rpc.ts';
import { RpcError, errorText } from '../lib/rpc-error.ts';
import { bridge } from '../lib/platform.ts';
import { settings, systemInfo, updateSettings } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { openedTarget, scopeOrigin } from '../chat/call/call-target.ts';
import { leaveCall } from '../chat/call/lost-pc.ts';
import { startCall, startOpened } from '../chat/call/call-start.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { todayEngines } from './call-sheet-model.ts';
import type { LiveCall } from '../../shared/model/call.ts';
import { DEMO_STATES, fakeLive, fakeRecent, fakeRing, FAKE_ENGINES, type DemoState } from './fake-live.ts';

// ------------------------------------------------------------------ the demo (dev and tests)

/** `limit`: ChatGPT Live is at its plan's limit, with these words ("limit until Thu 08:38"). */
interface Demo { state?: DemoState; chat?: string; ring?: 'sound' | 'display'; recent?: boolean; limit?: string; recentIn?: { direct?: string; other?: string; itemId?: string } }

function readDemo(): Demo | null {
  if (!bridge?.development) return null; // an installed app, a phone or a browser never shows the demo (its Accept does nothing)
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem('autark.demoCall');
    if (!raw) return null;
    const demo = JSON.parse(raw) as Demo;
    return demo && typeof demo === 'object' ? demo : null;
  } catch {
    return null;
  }
}

/** The demo this window shows (read once at start – a test sets it, then reloads). */
export const demo: Demo | null = readDemo();

// ------------------------------------------------------------------ the states

const states = signal<ReadonlyMap<string, CallLiveState>>(new Map());

/** Takes a state when it is newer than the one kept (seq grows with every change). */
export function putLive(state: CallLiveState): void {
  const kept = states.peek().get(state.callId);
  if (kept && kept.seq > state.seq) return;
  const next = new Map(states.peek());
  next.set(state.callId, state);
  states.value = next;
}

/** Forgets a call's state (it ended, or the demo hung up). */
export function dropLive(callId: string): void {
  if (!states.peek().has(callId)) return;
  const next = new Map(states.peek());
  next.delete(callId);
  states.value = next;
}

/** Every running call's live state. */
export const liveStates = computed(() => [...states.value.values()]);

/** The running call in this chat, if the runtime sent its live state. */
export function liveInChat(conversationId: string): CallLiveState | undefined {
  return liveStates.value.find((state) => state.conversationId === conversationId && (state.state === 'running' || state.state === 'ringing'));
}

/** The phone's in-call screen is open over the stack for this chat's call (null: the pill shows instead). */
export const inCallOpen = signal<string | null>(null);

if (demo?.state && DEMO_STATES.includes(demo.state)) putLive(fakeLive(demo.state, demo.chat, Date.now()));

/** The demo's person is in this call unless its state says they are not (the meeting demo's "not joined"). */
export function demoHere(state: CallLiveState): boolean {
  return !!demo && !state.people.some((person) => person.id === HUMAN_ID && person.state !== 'in');
}

/** The demo's join and leave of a meeting: only this person's state in that copy. */
export function demoSeat(callId: string, joined: boolean): void {
  change(callId, (state) => ({ ...state, people: state.people.map((person) => (person.id === HUMAN_ID ? { ...person, state: joined ? 'in' : 'left', devices: joined ? ['PC'] : [] } : person)) }));
}

// ------------------------------------------------------------------ loading

/** The runtime answered 'Unknown method': it is older than this screen (a linked PC that was not updated yet). */
export function oldRuntime(error: unknown): boolean {
  return error instanceof RpcError && error.code === 'not_found' && /unknown method/i.test(error.message);
}

/**
 * The one plain line a screen shows when a call method failed: the older-PC notice, else the runtime's own words. 1.4.7679
 * (owner 07.12.2026: "da steht, dass es ein neueres Autark braucht am PC, aber da ist das neueste installiert"): the PC this
 * device talks to is named with its version – a phone links through any PC of the company, not always the one just updated.
 */
export function runtimeNote(error: unknown): string {
  return oldRuntime(error) ? olderPc('this') : errorText(error);
}

/** "teydra-linux runs Autark 0.3.34, which can't do this yet. …" – the PC this device talks to, by name and version. */
function olderPc(what: string): string {
  const info = systemInfo.peek();
  const pc = info?.deviceName?.trim().slice(0, 40) || 'The PC this device talks to';
  return `${pc} runs Autark ${info?.version ?? 'in an older version'}, which can't do ${what} yet. It works once Autark there is updated.`;
}

let watching = false;
/** Set once calls.state answered "unknown method": this PC's runtime is older than the live states. */
let noLiveState = false;

/** The chat topics that carry the live state of these running calls (the event 'calls.state' is sent on its chat's topic). */
export function callTopics(calls: ReadonlyArray<{ conversationId: string; state: string }>): Topic[] {
  return [...new Set(calls.filter((call) => call.state === 'running').map((call): Topic => `chat:${call.conversationId}`))];
}

/**
 * Follows the live states (idempotent): the event, and a load of each running call calls.live names. A phone app follows
 * only the chat it shows, so the call's own chat is followed from any screen while the call runs – else the screen keeps
 * the first state it loaded (the voice not yet connected: "Connecting…") for the whole call.
 */
export function watchLive(): void {
  if (watching || demo) return;
  watching = true;
  rpc.on('calls.state', putLive);
  const held = new Set<Topic>();
  const asked = new Map<string, symbol>();
  effect(() => {
    const wanted = new Set(callTopics(liveCalls.value));
    const gone = [...held].filter((topic) => !wanted.has(topic));
    const fresh = [...wanted].filter((topic) => !held.has(topic));
    for (const topic of gone) held.delete(topic);
    for (const topic of fresh) held.add(topic);
    if (gone.length) rpc.unsubscribe(gone);
    if (fresh.length) rpc.subscribe(fresh);
  });
  effect(() => {
    const running = liveCalls.value.filter((call) => call.state === 'running');
    const ids = new Set(running.map((call) => call.callId));
    for (const state of states.peek().values()) if (!ids.has(state.callId)) dropLive(state.callId);
    for (const id of asked.keys()) if (!ids.has(id)) asked.delete(id);
    for (const id of ids) {
      if (noLiveState || asked.has(id)) continue;
      const request = Symbol();
      asked.set(id, request);
      void rpc.call('calls.state', { callId: id }).then((state) => {
        if (asked.get(id) === request) putLive(state); // ignore late replies after the call left the list
      }).catch((error: unknown) => {
        if (asked.get(id) !== request) return;
        asked.delete(id);
        if (oldRuntime(error)) noLiveState = true;
      });
    }
  });
}

/** The rings to show (calls.live; the demo's ring when it has one). */
export const rings = computed<readonly LiveCall[]>(() => {
  if (demo?.ring) return [fakeRing(demo.chat, Date.now(), demo.ring)];
  return liveCalls.value;
});

/** Recent calls (calls.recent). `note`: why there are none to show – an older PC, or the runtime's own error. */
export async function loadRecent(limit = 30): Promise<{ calls: RecentCall[]; note?: string }> {
  if (demo?.recent) {
    const running = demo.state ? liveStates.peek().filter((state) => state.state === 'running') : []; // the demo's call runs: the page lists it too
    const live: RecentCall[] = running.map((state) => ({ callId: state.callId, conversationId: state.conversationId, title: '', startedAt: state.startedAt, state: 'running', agents: [], devices: 'PC' }));
    return { calls: [...live, ...fakeRecent(demo.chat, Date.now(), demo.recentIn)] };
  }
  if (demo) return { calls: [] };
  try {
    return { calls: (await rpc.call('calls.recent', { limit })).calls };
  } catch (error) {
    return { calls: [], note: runtimeNote(error) };
  }
}

/**
 * The engines a call in `conversationId` could use now and the one Auto takes (calls.engines). Only a PC on an older Autark
 * ('Unknown method') gets today's one voice, with `note` saying so; any other failure shows no engine and the runtime's words.
 */
export async function loadEngines(conversationId: string): Promise<{ engines: VoiceEngineOffer[]; auto?: VoiceEngineId; note?: string }> {
  if (demo?.limit) return { engines: FAKE_ENGINES.map((offer) => (offer.id === 'codex-live' ? { ...offer, available: false, why: demo.limit } : offer)) };
  if (demo) return { engines: FAKE_ENGINES, auto: 'codex-live' };
  try {
    return await rpc.call('calls.engines', { conversationId });
  } catch (error) {
    return { engines: oldRuntime(error) ? todayEngines(settings.peek()?.voice?.realtime) : [], note: runtimeNote(error) };
  }
}

/**
 * The voice the person picked (null: none yet). One source of truth: the setting Settings → Models shows (voice.engine), which the
 * runtime reads when the call connects – a pick in the sheet is that setting, not a copy of it.
 */
export function pickedEngine(): VoiceEngineId | null {
  return settings.value?.voice?.engine ?? null;
}
export function pickEngine(id: VoiceEngineId): void {
  void updateSettings({ voice: { engine: id, ...(id === 'gpt-live' && pickedEngine() === id ? {} : { apiVideo: false }) } }).catch((error: unknown) => toastError(error, 'Voice not changed'));
}

// ------------------------------------------------------------------ actions

/**
 * The sheet's main button: a call of this chat starts as today (this device talks in it); a pick or a whole-system call
 * opens first (calls.start with its scope – the runtime picks its chat, the standing "Calls" chat for the whole system),
 * then this device talks in that call. Returns the chat the call lives in.
 */
export async function startScoped(params: { conversationId: string; scope?: CallScope }): Promise<string> {
  if (demo) {
    // the demo starts nothing; it shows what would go to calls.start (the UI tests read it)
    document.documentElement.dataset.demoCallStart = JSON.stringify(params);
    return params.conversationId;
  }
  if (!params.scope) { await startCall(params.conversationId); return params.conversationId; }
  const { author, chatRef, roomPublished } = scopeOrigin(params.conversationId);
  const opened = await rpc.call('calls.start', chatRef ? { ...params, chatRef, ...(roomPublished ? { roomPublished } : {}) } : params).catch((error: unknown) => {
    // an older PC refuses `scope` as a bad parameter: say what to do instead of the bare refusal
    if (error instanceof RpcError && error.code === 'bad_request') throw new Error(olderPc('calls to picked agents or everyone'));
    throw error;
  });
  const home = opened.live?.conversationId ?? params.conversationId;
  const target = await openedTarget(home, opened.chatRef, author, roomPublished).catch((error: unknown) => {
    void leaveCall(rpc.call, opened.callId, true).catch(() => undefined);
    throw error;
  });
  if (opened.live) putLive(opened.live);
  await startOpened(home, opened.callId, target);
  return home;
}

function change(callId: string, edit: (state: CallLiveState) => CallLiveState): void {
  const kept = states.peek().get(callId);
  if (kept) putLive({ ...edit(kept), seq: kept.seq + 1 });
}

/** The person's tap on an agent: bring in, send to background, remove, let a knocking agent in (in) or not (out). */
export function setRole(callId: string, agentId: string, role: Exclude<CallRole, 'knocking'>): void {
  if (demo) {
    change(callId, (state) => ({ ...state, agents: state.agents.map((agent) => (agent.agentId === agentId ? { ...agent, role, by: 'person', since: Date.now() } : agent)) }));
    return;
  }
  void rpc.call('calls.role', { callId, agentId, role }).then(putLive).catch((error: unknown) => toastError(error, 'Not changed'));
}

/** "+ Add": agents in, people rung. */
export function invite(callId: string, who: { agents?: string[]; people?: string[] }): void {
  if (demo) {
    for (const agentId of who.agents ?? []) setRole(callId, agentId, 'in');
    return;
  }
  void rpc.call('calls.invite', { callId, ...who }).then((result) => {
    // the runtime says who it did not add and why ("Ava – already in the call"); nothing to say when all went in
    if (result.refused.length) pushToast({ title: 'Not added', body: result.refused.map((one) => `${one.name}: ${one.why}`).join('\n'), tone: 'error' });
  }).catch((error: unknown) => toastError(error, 'Not added'));
}

/** The call floor's "Let speak" (grant) and "Not now" (dismiss) on a waiting agent (FloorQueue.tsx). */
export function floorTap(callId: string, op: 'grant' | 'dismiss', agentId: string): void {
  if (demo) {
    change(callId, (state) => {
      if (!state.floor) return state;
      const queue = state.floor.queue.filter((bid) => bid.agentId !== agentId);
      const bid = state.floor.queue.find((one) => one.agentId === agentId);
      if (op === 'dismiss') return { ...state, floor: { ...state.floor, queue, ...(state.floor.next?.agentId === agentId ? { next: undefined } : {}) } };
      return { ...state, floor: { ...state.floor, queue, next: { agentId, why: 'tap', at: Date.now(), ...(bid?.about ? { about: bid.about } : {}) } } };
    });
    return;
  }
  void rpc.call('calls.floorTap', { callId, op, agentId }).then(putLive).catch((error: unknown) => toastError(error, 'Not changed'));
}
