// The one open lifecycle of a realtime session (src/runtime/calls/realtime/open-socket.ts), through both providers' adapters:
// an open settles once – ready, refused, closed, errored, timed out or cancelled – the cancel listener and timer go with it,
// a socket that never became a session is closed, and a message after the end never reaches the session.
// Owns: these assertions only. Never: real sockets.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { GeminiLive } from '../../../src/runtime/calls/realtime/gemini-live.ts';
import { OpenAiRealtime } from '../../../src/runtime/calls/realtime/openai.ts';
import type { VoiceEngine, VoiceEngineConfig, VoiceEngineEvents } from '../../../src/runtime/calls/realtime/engine.ts';
import { fakeConnect, type FakeSocket } from './fake-socket.ts';

const config: VoiceEngineConfig = { model: 'm', instructions: 'be brief', history: [], handOver: false };
const events = (log: string[]): VoiceEngineEvents => new Proxy({}, { get: (_target, name) => (...args: unknown[]) => { log.push(`${String(name)}${args.length ? `:${args[0]}` : ''}`); } }) as VoiceEngineEvents;

const providers: Array<{ name: string; make(connect: ReturnType<typeof fakeConnect>['connect'], timeoutMs?: number): VoiceEngine; ready(socket: FakeSocket): void; refuse(socket: FakeSocket): void }> = [
  { name: 'openai', make: (connect, timeoutMs) => new OpenAiRealtime({ key: 'k', connect, timeoutMs }), ready: (s) => s.message({ type: 'session.created' }), refuse: (s) => s.message({ type: 'error', error: { code: 'invalid_api_key' } }) },
  { name: 'gemini', make: (connect, timeoutMs) => new GeminiLive({ key: 'k', connect, timeoutMs }), ready: (s) => { s.emit('open'); s.message({ setupComplete: {} }); }, refuse: (s) => s.close(1008) },
];

for (const provider of providers) {
  test(`${provider.name}: a cancel before ready rejects once, closes the socket, leaves no listener, and a late ready message does nothing`, async () => {
    const fake = fakeConnect();
    const log: string[] = [];
    const controller = new AbortController();
    const opening = provider.make(fake.connect).open(config, events(log), controller.signal);
    controller.abort();
    await assert.rejects(opening, /cancelled/);
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    assert.notEqual(fake.last().closedWith, undefined, 'the socket that never became a session is closed');
    const sentBefore = fake.last().sent.length;
    provider.ready(fake.last());
    fake.last().message({ serverContent: { turnComplete: true } });
    assert.equal(fake.last().sent.length, sentBefore, 'a late ready message configures nothing');
    assert.deepEqual(log, [], 'and the session reports nothing');
  });

  test(`${provider.name}: a refusal rejects with a safe sentence and the opened session closing later is not reported`, async () => {
    const fake = fakeConnect();
    const log: string[] = [];
    const opening = provider.make(fake.connect).open(config, events(log));
    provider.refuse(fake.last());
    await assert.rejects(opening, /refused|closed/);
    fake.last().emit('close', 1011);
    fake.last().emit('error', new Error('late'));
    assert.deepEqual(log, [], 'after the end nothing reaches the events');
  });

  test(`${provider.name}: ready resolves once, the cancel listener goes, and a normal close then ends the session once`, async () => {
    const fake = fakeConnect();
    const log: string[] = [];
    const controller = new AbortController();
    const opening = provider.make(fake.connect).open(config, events(log), controller.signal);
    provider.ready(fake.last());
    const session = await opening;
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    controller.abort();
    assert.equal(fake.last().closedWith, undefined, 'a cancel after ready does not touch the session');
    fake.last().emit('close', 1000);
    session.close();
    assert.deepEqual(log.filter((line) => line.startsWith('closed')), ['closed:undefined']);
  });

  test(`${provider.name}: a failed setup send rejects instead of returning a closed session`, async () => {
    const fake = fakeConnect();
    const log: string[] = [];
    const opening = provider.make(fake.connect).open(config, events(log));
    fake.last().send = () => { throw new Error('private provider text'); };
    provider.ready(fake.last());
    await assert.rejects(opening, /^Error: The realtime connection closed\.$/);
    assert.notEqual(fake.last().closedWith, undefined);
    assert.deepEqual(log, []);
  });

  for (const end of ['local', 'remote', 'failed send']) {
    test(`${provider.name}: ${end} ends the session once and silences both directions`, async () => {
      const fake = fakeConnect();
      const log: string[] = [];
      const opening = provider.make(fake.connect).open(config, events(log));
      const socket = fake.last();
      provider.ready(socket);
      const session = await opening;
      if (end === 'local') session.close();
      else if (end === 'remote') socket.close(1011);
      else {
        socket.send = () => { throw new Error('private provider text'); };
        session.sendAudio(new Uint8Array(48));
      }
      assert.notEqual(socket.closedWith, undefined);
      socket.emit('error', new Error('late'));
      socket.message({ type: 'input_audio_buffer.speech_started', serverContent: { interrupted: true } });
      socket.send = () => { log.push('late send'); };
      session.sendAudio(new Uint8Array(48));
      session.close();
      assert.equal(log.length, 1);
      assert.match(log[0], end === 'local' ? /^closed(:undefined)?$/ : /^closed:The realtime connection closed\.$/);
    });
  }

  test(`${provider.name}: silence times out once`, async () => {
    const fake = fakeConnect();
    await assert.rejects(provider.make(fake.connect, 20).open(config, events([])), /did not answer/);
    assert.notEqual(fake.last().closedWith, undefined);
  });
}

test('one open path: neither adapter owns a timer or a cancel listener of its own', () => {
  for (const file of ['openai.ts', 'gemini-live.ts']) {
    const source = readFileSync(new URL(`../../../src/runtime/calls/realtime/${file}`, import.meta.url), 'utf8');
    assert.match(source, /openSocketSession\(/, file);
    assert.doesNotMatch(source, /setTimeout|addEventListener\('abort'/, file);
  }
});