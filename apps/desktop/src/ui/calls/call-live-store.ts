// Calls rebuilt (DESIGN 07.12.2026 §5.1, §9.1): the screens' copy of each running call's live state – the one value the
// PC that holds the call writes (runtime/calls/live/hub.ts) and sends as the event 'calls.state' on the call's chat. It
// keeps the newest `seq` per call (an older state that arrives late is dropped), loads a running call's state once when
// calls.live names it (calls.state), and forgets a call when calls.live no longer lists it. The screens' actions go
// through here: Stop (calls.stop), Continue (calls.resume), the person's role taps (calls.role) and + Add (calls.invite),
// and the engines a call could use (calls.engines – before the voice package answers it, today's one voice).
// Dev and tests: localStorage 'autark.demoCall' = {"state":"normal"|"stopped"|"quiet"|"api","chat":"<id>","ring":"sound"|"display","recent":true}
// shows a fixed state of fake-live.ts in that chat (no audio, no runtime); its actions change only that copy.
// Owns: that signal, its loading and the actions' calls. Never: decides roles, stops or engines (the runtime does).

import { computed, effect, signal } from '@preact/signals';
import type { CallLiveState, CallRole, CallScope, RecentCall, VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import { rpc } from '../lib/rpc.ts';
import { settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { todayEngines } from './call-sheet-model.ts';
import type { RingingCall } from './calls-page-model.ts';
import { DEMO_STATES, fakeLive, fakeRecent, fakeRing, FAKE_ENGINES, type DemoState } from './fake-live.ts';

// ------------------------------------------------------------------ the demo (dev and tests)

interface Demo { state?: DemoState; chat?: string; ring?: 'sound' | 'display'; recent?: boolean }

function readDemo(): Demo | null {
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

// ------------------------------------------------------------------ loading

let watching = false;
/** Set once calls.state answered "unknown method": this runtime has no live states yet (before the bridge package). */
let noLiveState = false;
const asked = new Set<string>();

/** Follows the live states (idempotent): the event, and a load of each running call calls.live names. */
export function watchLive(): void {
  if (watching || demo) return;
  watching = true;
  rpc.on('calls.state', putLive);
  effect(() => {
    const running = liveCalls.value.filter((call) => call.state === 'running');
    const ids = new Set(running.map((call) => call.callId));
    for (const state of states.peek().values()) if (!ids.has(state.callId)) dropLive(state.callId);
    for (const call of running) {
      if (noLiveState || asked.has(call.callId)) continue;
      asked.add(call.callId);
      void rpc.call('calls.state', { callId: call.callId }).then(putLive).catch((error: unknown) => {
        asked.delete(call.callId);
        if (/unknown method|not found|method/i.test(String((error as Error)?.message ?? error))) noLiveState = true;
      });
    }
  });
}

/** The rings to show (calls.live; the demo's ring when it has one). */
export const rings = computed<RingingCall[]>(() => {
  if (demo?.ring) return [fakeRing(demo.chat, Date.now(), demo.ring)];
  return liveCalls.value as RingingCall[];
});

/** Recent calls (calls.recent – the ring package); [] until the runtime answers it. */
export async function loadRecent(limit = 30): Promise<RecentCall[]> {
  if (demo?.recent) return fakeRecent(demo.chat, Date.now());
  if (demo) return [];
  try {
    return (await rpc.call('calls.recent', { limit })).calls;
  } catch {
    return [];
  }
}

/** The engines a call in `conversationId` could use now; `offered`: the runtime answered (so a pick may go into calls.start). */
export async function loadEngines(conversationId: string): Promise<{ engines: VoiceEngineOffer[]; auto?: VoiceEngineId; offered: boolean }> {
  if (demo) return { engines: FAKE_ENGINES, auto: 'codex-live', offered: false };
  try {
    const answer = await rpc.call('calls.engines', { conversationId });
    return { engines: answer.engines, auto: answer.auto, offered: true };
  } catch {
    return { engines: todayEngines(settings.peek()?.voice?.realtime), offered: false };
  }
}

/** The engine this device picked last (null: Auto). */
export const ENGINE_KEY = 'autark.callEngine';
export function pickedEngine(): string | null {
  try { return localStorage.getItem(ENGINE_KEY); } catch { return null; }
}
export function pickEngine(id: VoiceEngineId | null): void {
  try { if (id) localStorage.setItem(ENGINE_KEY, id); else localStorage.removeItem(ENGINE_KEY); } catch { /* private mode: not remembered */ }
}

// ------------------------------------------------------------------ actions

/** How this device starts talking in a chat's call – the chat header's start (chat/call/CallHeader.tsx registers it). */
let talkIn: (conversationId: string, callId?: string) => Promise<void> = async () => { throw new Error('Calls are not ready yet.'); };
export function setTalkIn(start: typeof talkIn): void { talkIn = start; }

/**
 * The sheet's main button: a call of this chat starts as today (this device talks in it); a pick or a whole-system call
 * opens first (calls.start with its scope – the runtime picks its chat, the standing "Calls" chat for the whole system),
 * then this device talks in that call. Returns the chat the call lives in.
 */
export async function startScoped(params: { conversationId: string; scope?: CallScope; engine?: VoiceEngineId }): Promise<string> {
  if (demo) {
    // the demo starts nothing; it shows what would go to calls.start (the UI tests read it)
    document.documentElement.dataset.demoCallStart = JSON.stringify(params);
    return params.conversationId;
  }
  if (!params.scope && !params.engine) { await talkIn(params.conversationId); return params.conversationId; }
  const opened = await rpc.call('calls.start', params);
  if (opened.live) putLive(opened.live);
  const home = opened.live?.conversationId ?? params.conversationId;
  await talkIn(home, opened.callId);
  return home;
}

function change(callId: string, edit: (state: CallLiveState) => CallLiveState): void {
  const kept = states.peek().get(callId);
  if (kept) putLive({ ...edit(kept), seq: kept.seq + 1 });
}

/** The Stop button: the in-call agents' turns stop and hold (DESIGN §5.5). */
export function stopCall(callId: string): void {
  if (demo) {
    change(callId, (state) => {
      const working = state.agents.filter((agent) => agent.role === 'in' && agent.working);
      return {
        ...state,
        agents: state.agents.map((agent) => (working.includes(agent) ? { ...agent, held: true, working: false, speaking: false } : { ...agent, speaking: false })),
        stop: { at: Date.now(), by: 'button', agents: working.map((agent) => agent.agentId), doing: Object.fromEntries(working.map((agent) => [agent.agentId, agent.doing ?? 'working'])) },
      };
    });
    return;
  }
  void rpc.call('calls.stop', { callId }).catch((error: unknown) => toastError(error, 'Not stopped'));
}

/** Continue after a stop. */
export function resumeCall(callId: string): void {
  if (demo) {
    change(callId, (state) => ({ ...state, stop: undefined, agents: state.agents.map((agent) => (agent.held ? { ...agent, held: false, working: true } : agent)) }));
    return;
  }
  void rpc.call('calls.resume', { callId }).catch((error: unknown) => toastError(error, 'Not continued'));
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
  void rpc.call('calls.invite', { callId, ...who }).catch((error: unknown) => toastError(error, 'Not added'));
}
