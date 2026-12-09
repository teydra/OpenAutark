// F4 (meetings, PR 2): the Meet place in OUR OWN test Meet room, with a real voice: the seat joins through joinMeet, the host lets it
// in, a guest speaks a test sentence, and the call row says "Google Meet" and holds the guest's sentence as a caller line. Needs
// MEET_TEST_URL (our own room; someone must click "Zulassen"), AUTH_FILE (a Codex login's auth.json – read, never printed), Chrome or
// Edge and a display; daytime, on teydra-linux. Opt-in: WORKFORCE_LIVE=1; skipped without them. Joins no room but MEET_TEST_URL.
// Owns: this check. Never: another room, a real person's meeting or a token in its output.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { HUMAN_ID } from '../../src/shared/ids.ts';
import type { Account } from '../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../src/runtime/contracts.ts';
import { CallLog } from '../../src/runtime/calls/call-log.ts';
import { AudioPortServer } from '../../src/runtime/calls/audio-port/server.ts';
import { createLive, setLive } from '../../src/runtime/calls/live/live-wiring.ts';
import { joinMeet, MEET_SOURCE } from '../../src/runtime/calls/meet/meet-place.ts';
import type { RealtimeCalls } from '../../src/runtime/calls/realtime/session.ts';
import { VoiceCalls } from '../../src/runtime/calls/voice/voice-calls.ts';
import { agent, harness } from '../unit/chat/harness.ts';
import { realConnect, realFetch } from './calls-harness.ts';

const auth = process.env.AUTH_FILE;
const url = process.env.MEET_TEST_URL;

test('Meet place: the seat joins our test room, the call row says Google Meet, the guest\'s sentence is a caller line', { skip: process.env.WORKFORCE_LIVE !== '1' || !auth || !url ? 'live: set WORKFORCE_LIVE=1, AUTH_FILE and MEET_TEST_URL' : false, timeout: 1_200_000 }, async () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const data = mkdtempSync(path.join(os.tmpdir(), 'meet-place-live-'));
  const account = { id: 'acc_test', provider: 'codex', label: 'Codex · test', auth: 'oauth', home: path.dirname(auth!), state: 'ok', priority: 1, enabled: true, detected: true, planVoice: true, createdAt: 0 } as unknown as Account;
  Object.assign(h.services, {
    paths: { data },
    settings: { get: () => ({ profile: { name: 'Ben', language: 'de' }, voice: { realtime: 'off', vocabulary: [] }, calls: { audioPort: false, ringNight: 'display' } }) },
    accounts: { list: () => [account], get: () => account, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const live = createLive(services, log);
  setLive(services, live);
  const voice = new VoiceCalls({ services: () => services, log, fetch: realFetch, connect: realConnect, hub: () => live.hub });
  const server = new AudioPortServer({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice, token: async () => 'test-token-123456' });
  try {
    const seat = await joinMeet(services, { url: url!, chatId: chat.id, agentId: 'ag_ava' }, { port: server });
    const until = async (check: () => boolean, what: string, ms: number) => { for (let i = 0; i < ms / 1000 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 1000)); assert.ok(check(), what); };
    await until(() => log.running().length === 1, 'the host let the seat in and the call runs (click "Zulassen" in the test room)', 600_000);
    const rows = () => h.chats.messages(chat.id, { limit: 200 });
    assert.ok(rows().some((message) => JSON.stringify(message).includes('Call from Google Meet')), 'the call row says Google Meet');
    await until(() => rows().some((message) => message.meta.call?.participant === MEET_SOURCE), 'the guest\'s sentence is a caller line (speak into the room)', 300_000);
    seat.cancel();
    await seat.closed;
    assert.equal(log.running().length, 0, 'the call ended with the seat');
  } finally { server.close(); voice.stop(); live.stop(); setLive(services, undefined); rmSync(data, { recursive: true, force: true }); }
});
