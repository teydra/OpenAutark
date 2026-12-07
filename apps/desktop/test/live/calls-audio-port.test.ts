// Calls rebuilt (DESIGN.md 07.12.2026 §9.4, package P4): an Audio Port round trip by hand – a clip goes through
// `wf call pipe` (its code, with --url/--token) into the port on 127.0.0.1, the port starts a call in a test chat, the
// runtime's WebRTC leg carries it to codex-live, and the call's audio comes back out of the pipe as a reply WAV; the
// chat gets the heard and said lines. Needs AUTH_FILE (a Codex login's auth.json – read, never printed) and CLIP (a mono
// 24 kHz WAV). Optional REPLY_WAV. Opt-in: WORKFORCE_LIVE=1; skipped without them.

import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { HUMAN_ID } from '../../src/shared/ids.ts';
import type { Account } from '../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../src/runtime/contracts.ts';
import { CallLog } from '../../src/runtime/calls/call-log.ts';
import { AudioPortServer } from '../../src/runtime/calls/audio-port/server.ts';
import type { RealtimeCalls } from '../../src/runtime/calls/realtime/session.ts';
import { VoiceCalls } from '../../src/runtime/calls/voice/voice-calls.ts';
import { parseArgs } from '../../src/runtime/wf-cli/args.ts';
import { callPipe } from '../../src/runtime/wf-cli/call-pipe.ts';
import type { Ctx } from '../../src/runtime/wf-cli/commands.ts';
import { agent, harness } from '../unit/chat/harness.ts';
import { realConnect, realFetch, wavPcm, writeWav } from './calls-harness.ts';

const auth = process.env.AUTH_FILE;
const clip = process.env.CLIP;

test('Audio Port: wf call pipe → port → codex-live → reply audio out of the pipe', { skip: process.env.WORKFORCE_LIVE !== '1' || !auth || !clip ? 'live: set WORKFORCE_LIVE=1, AUTH_FILE and CLIP' : false, timeout: 120_000 }, async () => {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava' });
  const account = { id: 'acc_test', provider: 'codex', label: 'Codex · test', auth: 'oauth', home: path.dirname(auth!), state: 'ok', priority: 1, enabled: true, detected: true, planVoice: true, createdAt: 0 } as unknown as Account;
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ben' }, voice: { realtime: 'off', vocabulary: [] }, calls: { audioPort: true, ringNight: 'display' } }) },
    accounts: { list: () => [account], get: () => account, apiKey: async () => undefined },
    catalog: { list: () => [] },
  });
  const services = h.services as unknown as RuntimeServices;
  const log = new CallLog(() => services);
  const voice = new VoiceCalls({ services: () => services, log, fetch: realFetch, connect: realConnect });
  const server = new AudioPortServer({ services: () => services, log, realtime: {} as RealtimeCalls, voice: () => voice, token: async () => 'test-token-123456' });
  await server.listen(0);
  const reply: Buffer[] = [];
  const notes: string[] = [];
  const controller = new AbortController();
  const ctx = { parsed: parseArgs(['call', 'pipe', '--chat', chat.id, '--url', server.url, '--token', 'test-token-123456', '--tail', '4']), signal: controller.signal } as unknown as Ctx;
  const started = Date.now();
  try {
    await callPipe(ctx, { stdin: Readable.from([Buffer.from(wavPcm(clip!))]), stdout: { write: (chunk: Uint8Array) => reply.push(Buffer.from(chunk)) }, note: (line) => { notes.push(line); console.log(`pipe: ${line}`); } });
  } finally { server.close(); voice.stop(); }
  const audio = Buffer.concat(reply);
  if (process.env.REPLY_WAV) writeWav(process.env.REPLY_WAV, audio);
  const lines = h.chats.messages(chat.id, { limit: 50 }).filter((message) => message.meta?.call && message.kind === 'text').map((message) => `${message.authorKind === 'human' ? 'heard' : 'said'}: ${message.body}`);
  console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), replySeconds: +(audio.byteLength / 48_000).toFixed(1), frames960: audio.byteLength % 960 === 0, notes, chatLines: lines }, null, 1));
  assert.ok(notes.some((line) => line.startsWith('attached')), 'the port attached a call');
  assert.ok(audio.byteLength > 48_000, 'more than a second of reply audio came out of the pipe');
  assert.ok(lines.some((line) => line.startsWith('heard')), 'the chat has the heard line');
  assert.ok(lines.some((line) => line.startsWith('said')), 'the chat has the said line');
});
