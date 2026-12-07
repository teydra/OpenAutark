// Calls rebuilt (DESIGN 07.12.2026 §9.1): fixed live states of a call for the screens' unit and window tests and for a
// look at the screens without a running call (dev): two agents in, ten listening and one knocking; the same call stopped;
// a quiet voice; the call floor (who is next, who wants to speak); a ringing agent's call; recent calls. Names are the tests' usual ones (Ava, Ben …), never real people.
// A window shows one of them when localStorage 'autark.demoCall' names it (call-live-store.ts) – nothing else reads them.
// Owns: these values. Never: reaches the runtime, starts audio.

import type { CallLiveState, RecentCall, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import type { LiveCall } from '../../shared/model/call.ts';

/** The demo's chat: callers pass the open chat's id so the screens show in it. */
export const DEMO_CHAT = 'demo-chat';
const T0 = Date.UTC(2026, 11, 7, 14, 0, 0);

const LISTENERS = ['Cleo', 'Dan', 'Eva', 'Fay', 'Gil', 'Hana', 'Ivo', 'Jo', 'Kim', 'Lia'];

function base(conversationId: string, now: number): CallLiveState {
  return {
    callId: 'demo-call',
    conversationId,
    scope: 'chat',
    state: 'running',
    startedAt: now - 192_000,
    lead: 'agent-ava',
    agents: [
      { agentId: 'agent-ava', name: 'Ava', role: 'in', by: 'start', since: now - 192_000, doing: 'running tests · 2m', working: true, speaking: true },
      { agentId: 'agent-ben', name: 'Ben', role: 'in', by: 'gate', why: "it's about Instagram", since: now - 60_000 },
      ...LISTENERS.map((name, index) => ({ agentId: `agent-${name.toLowerCase()}`, name, role: 'listening' as const, by: 'start' as const, since: now - 192_000 + index })),
      { agentId: 'agent-noel', name: 'Noel', role: 'knocking', by: 'agent:agent-noel', why: 'I built that page', since: now - 8_000 },
    ],
    people: [],
    voice: { engine: 'codex-live', model: 'gpt-live-1.1-codex', transport: 'webrtc', account: 'Codex plan', paid: 'plan', unofficial: true, mode: 'live', wordsSpoken: 312 },
    gate: { pending: false },
    caption: [
      { at: now - 9_000, from: 'person', name: 'You', text: 'Nimm den Server, nicht Linux.', source: 'person-mic' },
      { at: now - 6_000, from: 'voice:agent-ava', name: 'Ava', text: 'Okay, auf dem Server. Ich sag es Ben gleich.', heardChars: 21 },
      { at: now - 1_000, from: 'person', name: 'You', text: 'Und dann', partial: true, source: 'person-mic' },
    ],
    media: { leg: 'device', holder: '/device:pc', transport: 'webrtc' },
    seq: 1,
  };
}

/** The demo states by name (localStorage 'autark.demoCall'). */
export const DEMO_STATES = ['normal', 'stopped', 'quiet', 'api', 'floor'] as const;
export type DemoState = (typeof DEMO_STATES)[number];

/** A running call in `conversationId` as `name` shows it, its clock `now`. */
export function fakeLive(name: DemoState, conversationId: string = DEMO_CHAT, now = T0): CallLiveState {
  const state = base(conversationId, now);
  if (name === 'stopped') {
    state.agents = state.agents.map((agent) => (agent.agentId === 'agent-ava' ? { ...agent, held: true, working: false, speaking: false } : agent));
    state.stop = { at: now - 4_000, by: 'word', agents: ['agent-ava'], doing: { 'agent-ava': 'running tests' } };
    state.caption = [{ at: now - 4_000, from: 'person', name: 'You', text: 'Stop. Nein, stop.', source: 'person-mic' }, { at: now - 3_000, from: 'voice:agent-ava', name: 'Ava', text: 'Gestoppt.' }];
    state.seq = 2;
  }
  if (name === 'quiet') {
    state.voice = { ...state.voice!, mode: 'quiet' };
    state.agents = state.agents.filter((agent) => agent.role !== 'knocking').map((agent) => ({ ...agent, speaking: false }));
    state.gate = { pending: true };
    state.seq = 3;
  }
  if (name === 'floor') { // the call floor (F2): Ava speaks, Ben is next, Cleo and Dan want to speak
    state.agents = state.agents.filter((agent) => agent.role !== 'knocking');
    state.floor = {
      next: { agentId: 'agent-ben', why: 'bid', about: 'Die Mail sagt der 22.', at: now - 2_000 },
      queue: [
        { agentId: 'agent-cleo', about: 'Der Preis hat sich geändert', at: now - 1_500, expiresAt: now + 18_500 },
        { agentId: 'agent-dan', about: 'Server ist frei ab Montag', at: now - 1_000, expiresAt: now + 19_000 },
      ],
      aiChain: 1,
    };
    state.seq = 5;
  }
  if (name === 'api') {
    state.voice = { engine: 'gpt-live', model: 'gpt-live-1.1', transport: 'webrtc', account: 'OpenAI key', paid: 'api', mode: 'live', wordsSpoken: 98, costUsd: 0.21 };
    state.seq = 4;
  }
  return state;
}

/** The engines a call could use now (calls.engines' answer), the plan voice first. */
export const FAKE_ENGINES: VoiceEngineOffer[] = [
  { id: 'codex-live', model: 'gpt-live-1.1-codex', label: 'ChatGPT Live · your plan', paid: 'plan', unofficial: true, available: true },
  { id: 'gpt-live', model: 'gpt-live-1.1', label: 'GPT-Live · API key', paid: 'api', perMinuteUsd: 0.05, available: false, why: 'paid use is off' },
  { id: 'talker', model: 'gpt-6-luna', label: 'Free voice (slower)', paid: 'free', available: true },
];

/** An agent's ring as calls.live lists it. */
export function fakeRing(conversationId: string = DEMO_CHAT, now = T0, alert: 'sound' | 'display' = 'sound'): LiveCall & { alert: 'sound' | 'display'; also: string[]; say: string } {
  return { callId: 'demo-ring', rowId: 'demo-ring-row', conversationId, state: 'ringing', agentName: 'Ava', why: 'The build is ready – which PC should sign it?', until: now + 40_000, alert, also: ['Ben'], say: 'Hi! Kurze Frage zum Build.' };
}

/** Recent calls for the Calls page: one missed, one with an outcome, one older. */
export function fakeRecent(conversationId: string = DEMO_CHAT, now = T0): RecentCall[] {
  return [
    { callId: 'r1', conversationId, title: 'Ava', startedAt: now - 25 * 60_000, state: 'missed', agents: ['Ava'] },
    { callId: 'r2', conversationId, title: 'Leadership', startedAt: now - 3 * 3600_000, endedAt: now - 3 * 3600_000 + 262_000, state: 'ended', agents: ['Ava', 'Ben'], outcome: 'Ava: moves the build to the server' },
    { callId: 'r3', conversationId, title: 'Ben', startedAt: now - 26 * 3600_000, endedAt: now - 26 * 3600_000 + 64_000, state: 'ended', agents: ['Ben'] },
  ];
}
