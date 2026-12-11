// Calls rebuilt (DESIGN 07.12.2026 §9.1): fixed live states of a call for the screens' unit and window tests and for a
// look at the screens without a running call (dev): two agents in, ten listening and one knocking; the same call stopped;
// a quiet voice; the call floor (who is next, who wants to speak); a ringing agent's call; recent calls. Names are the tests' usual ones (Ava, Ben …), never real people.
// A window shows one of them when localStorage 'autark.demoCall' names it (call-live-store.ts) – nothing else reads them.
// Owns: these values. Never: reaches the runtime, starts audio.

import type { CallAgentState, CallLiveState, CallPersonState, RecentCall, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import type { CallMember, LiveCall } from '../../shared/model/call.ts';
import { FREE_VOICE_LABEL } from '../../shared/model/free-voice.ts';
import { VOICE_NAME } from '../../shared/model/voice-line.ts';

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
    voice: { engine: 'codex-live', model: 'gpt-live-1.1-codex', transport: 'webrtc', account: 'ChatGPT plan', paid: 'plan', unofficial: true, mode: 'live', wordsSpoken: 312 },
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
export const DEMO_STATES = ['normal', 'stopped', 'quiet', 'api', 'floor', 'meeting', 'meeting-away', 'meeting-share'] as const;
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
  if (name === 'meeting' || name === 'meeting-away' || name === 'meeting-share') return meeting(state, name, now);
  if (name === 'api') {
    state.voice = { engine: 'gpt-live', model: 'gpt-live-1.1', transport: 'webrtc', account: 'OpenAI key', paid: 'api', mode: 'live', wordsSpoken: 98, costUsd: 0.21 };
    state.seq = 4;
  }
  return state;
}

/**
 * A room's meeting (3.1.184): this device's person and Cleo, Ava speaking, Ben listening, Noel knocking; 'meeting-away'
 * the same room before joining (Cleo and Dan in, only Ava with them); 'meeting-share' with Cleo's screen shown.
 */
function meeting(state: CallLiveState, name: 'meeting' | 'meeting-away' | 'meeting-share', now: number): CallLiveState {
  const away = name === 'meeting-away';
  const person = (id: string, label: string, here = true): CallPersonState => ({ id, name: label, state: here ? 'in' : 'left', devices: here ? ['PC'] : [] });
  const ava: CallAgentState = { agentId: 'agent-ava', name: 'Ava', role: 'in', by: 'start', since: now - 192_000, doing: 'reading the calendar', working: true, speaking: !away };
  return {
    ...state,
    people: [person('human', 'Mia', !away), person('leg:Cleo', 'Cleo'), ...(away ? [person('leg:Dan', 'Dan')] : [])],
    agents: away ? [ava] : [
      ava,
      { agentId: 'agent-ben', name: 'Ben', role: 'listening', by: 'start', since: now - 190_000 },
      { agentId: 'agent-noel', name: 'Noel', role: 'knocking', by: 'agent:agent-noel', why: 'I built that page', since: now - 8_000 },
    ],
    caption: [
      { at: now - 6_000, from: 'person', name: 'Cleo', text: 'When is the next release?', source: 'person' },
      { at: now - 2_000, from: 'voice:agent-ava', name: 'Ava', text: 'On Friday. I put it in the calendar.' },
    ],
  };
}

/** A demo call's roster as calls.live would list it (LiveCall.members): its own leg under this device's name. */
export function fakeMembers(state: CallLiveState, ownName: string): CallMember[] {
  return [
    ...state.agents.filter((agent) => agent.role === 'in' || agent.role === 'listening').map((agent) => ({ kind: 'agent' as const, id: agent.agentId, name: agent.name })),
    ...state.people.filter((person) => person.state === 'in').map((person) => ({ kind: 'person' as const, name: person.id === 'human' ? ownName : person.name, device: 'PC' })),
  ];
}

/** The meeting demo's pictures: Cleo's camera, and with `share` her screen – drawn on a canvas, no real camera or screen. */
export function fakePictures(share: boolean): { pictures: Array<{ callId: string; personId: string; kind: 'camera' | 'screen'; stream: MediaStream }>; stop(): void } {
  const timers: ReturnType<typeof setInterval>[] = [];
  const draw = (width: number, height: number, paint: (context: CanvasRenderingContext2D) => void): MediaStream => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d')!;
    paint(context);
    const stream = canvas.captureStream(5);
    timers.push(setInterval(() => paint(context), 400)); // a captured canvas sends a frame when it is drawn
    return stream;
  };
  const camera = draw(640, 360, (c) => {
    const sky = c.createLinearGradient(0, 0, 0, 360);
    sky.addColorStop(0, '#6d7f99'); sky.addColorStop(1, '#2f3a4a');
    c.fillStyle = sky; c.fillRect(0, 0, 640, 360);
    c.fillStyle = '#d9b08c'; c.beginPath(); c.arc(320, 160, 72, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#3d6b57'; c.beginPath(); c.ellipse(320, 380, 170, 130, 0, Math.PI, 0); c.fill();
  });
  const pictures: Array<{ callId: string; personId: string; kind: 'camera' | 'screen'; stream: MediaStream }> = [{ callId: 'demo-call', personId: 'leg:Cleo', kind: 'camera', stream: camera }];
  if (share) {
    pictures.push({ callId: 'demo-call', personId: 'leg:Cleo', kind: 'screen', stream: draw(1280, 800, (c) => {
      c.fillStyle = '#f7f7f5'; c.fillRect(0, 0, 1280, 800);
      c.fillStyle = '#1a1c1f'; c.font = 'bold 56px sans-serif'; c.fillText('Release plan', 80, 130);
      c.font = '34px sans-serif';
      ['Monday: build', 'Wednesday: test on both PCs', 'Friday: ship'].forEach((line, index) => c.fillText(line, 110, 240 + index * 80));
      c.fillStyle = '#367d55'; c.fillRect(80, 560, 1120, 16);
    }) });
  }
  return { pictures, stop: () => { for (const timer of timers) clearInterval(timer); } };
}

/** The engines a call could use now (calls.engines' answer), the plan voice first. */
export const FAKE_ENGINES: VoiceEngineOffer[] = [
  { id: 'codex-live', model: 'gpt-live-1.1-codex', label: `${VOICE_NAME['codex-live']} · your plan`, paid: 'plan', unofficial: true, available: true },
  { id: 'gpt-live', model: 'gpt-live-1.1', label: `${VOICE_NAME['gpt-live']} · API key`, paid: 'api', perMinuteUsd: 0.05, available: false, why: 'paid use is off' },
  { id: 'talker', model: 'gpt-6-luna', label: FREE_VOICE_LABEL, paid: 'free', available: true },
];

/** An agent's ring as calls.live lists it. */
export function fakeRing(conversationId: string = DEMO_CHAT, now = T0, alert: 'sound' | 'display' = 'sound'): LiveCall & { alert: 'sound' | 'display'; also: string[]; say: string } {
  return { callId: 'demo-ring', rowId: 'demo-ring-row', conversationId, state: 'ringing', agentName: 'Ava', why: 'The build is ready – which PC should sign it?', until: now + 40_000, alert, also: ['Ben'], say: 'Hi! Kurze Frage zum Build.' };
}

/**
 * Recent calls for the Calls page: in the group (`conversationId`) one with an outcome and an older one, in `direct` (a 1:1)
 * a missed ring, and in `other` one from yesterday – each in the group's chat when not given. `itemId`: the group's newest
 * call's row (a window test names a real line, so the jump to it can be seen).
 */
export function fakeRecent(conversationId: string = DEMO_CHAT, now = T0, chats: { direct?: string; other?: string; itemId?: string } = {}): RecentCall[] {
  const day = 24 * 3600_000;
  return [
    { callId: 'r1', conversationId: chats.direct ?? conversationId, title: 'Ava', startedAt: now - 25 * 60_000, state: 'missed', agents: ['Ava'], ring: { until: now - 25 * 60_000 + 45_000 } },
    { callId: 'r2', conversationId, title: 'Leadership', startedAt: now - 3 * 3600_000, endedAt: now - 3 * 3600_000 + 262_000, state: 'ended', agents: ['Ava', 'Ben'], outcome: 'Ava: moves the build to the server', ...(chats.itemId ? { itemId: chats.itemId } : {}) },
    { callId: 'r3', conversationId: chats.other ?? conversationId, title: 'Ben', startedAt: now - day - 2 * 3600_000, endedAt: now - day - 2 * 3600_000 + 64_000, state: 'ended', agents: ['Ben'] },
    { callId: 'r4', conversationId, title: 'Leadership', startedAt: now - 3 * day, endedAt: now - 3 * day + 48_000, state: 'ended', agents: ['Ava'] },
  ];
}
