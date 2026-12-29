// VoiceCalls on fake engines, a fake hub and a hand-driven clock, for the tests of a call's voices (voice-mouths, voice-again).
// Owns: that setup only. Never: an assertion.

import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CallLiveState, CallVoiceState, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession, VoiceMouth } from '../../../src/shared/model/call-live.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import type { EngineCandidate } from '../../../src/runtime/calls/voice/engine-choice.ts';
import type { LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { VoiceCalls } from '../../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../chat/harness.ts';
import { fakeConnect } from './fake-socket.ts';
import { ClockTimers, fakeSession } from './live-fixture.ts';

export const plan = { id: 'acc_plan', provider: 'codex', label: 'Codex', auth: 'cli', home: 'h', planVoice: true, state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as unknown as Account;
export const DEVICE = { key: 'pc-1', name: 'PC' };
export const KEY = { id: 'acc_key', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'ok', priority: 1, enabled: true, detected: true, createdAt: 0 } as Account;
export const NEWER = 'gpt-live-9';

/** What the person set for the voice, and how the API behaves toward a call that wants to look (voice-route.test.ts). */
export interface Looks { voice: Record<string, unknown>; refuses?: string; blind?: boolean }
const VIDEO_ANSWER = '\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n';

/** VoiceCalls on a fake engine and a fake hub that records every attach; `account`: the one login there is, or a list a test may add to, `listed`: the models the first one lists; `fetch`: the real engines on that network instead; `looks`: the hub has a state whose looks a test sets. */
export function voices(account: Account | Account[] = plan, listed: string[] = [], fetch?: LiveFetch, looks?: Looks) {
  const accounts = Array.isArray(account) ? account : [account];
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const chat = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Stan' }, voice: { realtime: 'auto', ...looks?.voice }, routing: { allowPaidFallback: true } }) },
    accounts: { list: () => accounts, get: (id: string) => accounts.find((one) => one.id === id), apiKey: async () => 'sk-test' },
    catalog: { list: () => listed.map((model) => ({ provider: accounts[0].provider, model, accounts: [] })) },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const timers = new ClockTimers(h.clock);
  const shown: string[] = []; // the models the hub was told after the attach
  const opened: Array<{ session: LiveVoiceSession & { said: string[] }; events: LiveVoiceEvents; offer?: string; voice?: string; model: string; engine: string }> = [];
  const engine = (candidate: EngineCandidate): LiveVoiceEngine => ({ id: candidate.offer.id as never, open: async (config, events, media) => {
    const model = candidate.models?.find((one) => !voice.refused.has(candidate.account!.id, one)) ?? candidate.model; // a model left out is not opened (newest.ts)
    if (candidate.apiVideo && looks?.refuses) throw new Error(looks.refuses);
    opened.push({ session: fakeSession(), events, offer: media.offer, voice: config.voice, model, engine: candidate.offer.id });
    return { session: opened.at(-1)!.session, answer: `v=0 answer ${opened.length}${candidate.apiVideo && !looks?.blind ? VIDEO_ANSWER : ''}`, model };
  } });
  const attached: Array<{ session: LiveVoiceSession; mouth?: VoiceMouth; closed: Array<string | undefined>; heard: string[] }> = [];
  const routes: CallVoiceState[] = []; // the engines the hub was told after the attach
  const states = new Map<string, CallLiveState>();
  const listeners = new Set<(state: CallLiveState) => void>();
  /** The call's live state changes: what the voice looks at, or that its first picture went out. */
  const put = (callId: string, change: Partial<CallLiveState>) => { const state = { callId, ...states.get(callId), ...change } as CallLiveState; states.set(callId, state); for (const one of [...listeners]) one(state); };
  const seen = looks && { state: (callId: string) => states.get(callId), onChange: (listener: (state: CallLiveState) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  const hub = { ...seen, setVoiceModel: (_callId: string, model: string, route?: CallVoiceState) => { shown.push(model); if (route) routes.push(route); }, attachVoice: (_callId: string, session: LiveVoiceSession, _voice: unknown, mouth?: VoiceMouth) => {
    const one = { session, mouth, closed: [] as Array<string | undefined>, heard: [] as string[] };
    attached.push(one);
    return { heardPartial: () => undefined, heard: (words) => { one.heard.push(words); }, said: () => undefined, speechStarted: () => undefined, answerStarted: () => undefined, answerDone: () => undefined,
      delegated: () => undefined, toolCall: async () => '', usage: () => undefined, error: () => undefined, closed: (reason?: string) => { one.closed.push(reason); } } as LiveVoiceEvents;
  } };
  const voice: VoiceCalls = new VoiceCalls({ services: () => services, log, fetch: fetch ?? (async () => { throw new Error('no network'); }), connect: fakeConnect().connect, engine: fetch ? undefined : engine, timers, hub: () => hub as never });
  const control: Array<Record<string, unknown>> = [];
  h.bus.on('calls.voiceControl' as never, ((data: { event: Record<string, unknown> }) => { control.push(data.event); }) as never);
  const start = async (device = DEVICE) => { const callId = log.start(chat.id, device); await voice.connect(callId, device.key, 'v=0 offer'); return callId; };
  return { h, log, voice, timers, opened, attached, shown, routes, put, listeners, control, start, chat };
}

/** OpenAI's session creation: every model opens; `asked` in order. */
export function liveApi() {
  const asked: string[] = [];
  const fetch: LiveFetch = async (_url, init) => {
    if (init.body) asked.push(String(JSON.parse(init.body).session.model));
    return { status: 201, headers: { get: () => null }, text: async () => JSON.stringify({ session: { id: `sess_${asked.length}` }, transport: { sdp: 'v=0 answer' } }) };
  };
  return { asked, fetch };
}
