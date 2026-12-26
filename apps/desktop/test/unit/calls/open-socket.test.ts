// The one open lifecycle of a realtime session (src/runtime/calls/realtime/open-socket.ts), through both providers' adapters:
// an open settles once – ready, refused, closed, errored, timed out or cancelled – the cancel listener and timer go with it,
// a socket that never became a session is closed, and a message after the end never reaches the session. Also which failures are
// the model's (ModelRefused: a call goes on with the next one, realtime/newest.ts) and which would meet every model alike.
// Owns: these assertions only. Never: real sockets.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { GeminiLive } from '../../../src/runtime/calls/realtime/gemini-live.ts';
import { OpenAiRealtime } from '../../../src/runtime/calls/realtime/openai.ts';
import { ModelRefused, type VoiceEngine, type VoiceEngineConfig, type VoiceEngineEvents } from '../../../src/runtime/calls/realtime/engine.ts';
import { fakeConnect, type FakeSocket } from './fake-socket.ts';

const config: VoiceEngineConfig = { model: 'm', instructions: 'be brief', history: [] };
const events = (log: string[]): VoiceEngineEvents => new Proxy({}, { get: (_target, name) => (...args: unknown[]) => { log.push(`${String(name)}${args.length ? `:${args[0]}` : ''}`); } }) as VoiceEngineEvents;

const providers: Array<{ name: string; make(connect: ReturnType<typeof fakeConnect>['connect'], timeoutMs?: number): VoiceEngine; ready(socket: FakeSocket): void; refuse(socket: FakeSocket): void }> = [
  { name: 'openai', make: (connect, timeoutMs) => new OpenAiRealtime({ key: 'k', connect, timeoutMs }), ready: (s) => { s.message({ type: 'session.created' }); s.message({ type: 'session.updated' }); }, refuse: (s) => s.message({ type: 'error', error: { code: 'invalid_api_key' } }) },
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

  const failsBy = async (play: (socket: FakeSocket) => void, timeoutMs?: number): Promise<Error> => {
    const fake = fakeConnect();
    const opening = provider.make(fake.connect, timeoutMs).open(config, events([])).then(() => assert.fail('it opened'), (error: Error) => error);
    play(fake.last());
    return opening;
  };
  const upgrade = (status: number) => (socket: FakeSocket) => socket.emit('error', new Error(`Unexpected server response: ${status}`));

  test(`${provider.name}: an answer about the model is the model's: a status other than 401, a close, silence on an open socket`, async () => {
    for (const status of [400, 403, 404, 429, 500, 503]) assert.ok(await failsBy(upgrade(status)) instanceof ModelRefused, String(status));
    for (const code of [1007, 1008, 1011]) assert.ok(await failsBy((socket) => { socket.emit('open'); socket.emit('close', code, 'unknown model'); }) instanceof ModelRefused, String(code));
    const silent = await failsBy((socket) => socket.emit('open'), 20);
    assert.ok(silent instanceof ModelRefused);
    assert.match(silent.message, /did not answer/);
  });

  test(`${provider.name}: a refused key, no way there or a broken line is no model's`, async () => {
    const key = await failsBy(upgrade(401));
    assert.ok(!(key instanceof ModelRefused));
    assert.match(key.message, /refused the API key/);
    for (const play of [
      (socket: FakeSocket) => socket.emit('error', new Error('getaddrinfo ENOTFOUND')),
      (socket: FakeSocket) => { socket.emit('open'); socket.emit('close', 1006, ''); },
      (socket: FakeSocket) => { socket.emit('open'); socket.emit('close', 1008, 'API key not valid.'); },
    ]) assert.ok(!(await failsBy(play) instanceof ModelRefused));
    assert.ok(!(await failsBy(() => undefined, 20) instanceof ModelRefused), 'a socket that never opened');
  });
}

test('openai: an error message before the session stands is the key\'s or the model\'s', async () => {
  const fails = async (code: string) => {
    const fake = fakeConnect();
    const opening = new OpenAiRealtime({ key: 'k', connect: fake.connect }).open(config, events([])).then(() => assert.fail('it opened'), (error: Error) => error);
    fake.last().message({ type: 'error', error: { code } });
    return opening;
  };
  assert.ok(!(await fails('invalid_api_key') instanceof ModelRefused));
  for (const code of ['model_not_found', 'invalid_model', 'rate_limit_exceeded', 'invalid_value']) assert.ok(await fails(code) instanceof ModelRefused, code);
});

test('openai: a session stands once its settings are taken; a model that refuses them is left for the next one', async () => {
  const refusing = fakeConnect();
  const refused = new OpenAiRealtime({ key: 'k', connect: refusing.connect }).open(config, events([])).then(() => assert.fail('it opened'), (error: Error) => error);
  refusing.last().message({ type: 'session.created' });
  assert.equal((refusing.last().sent[0] as { type?: string }).type, 'session.update');
  refusing.last().message({ type: 'error', error: { code: 'invalid_value' } });
  assert.ok(await refused instanceof ModelRefused);
  assert.notEqual(refusing.last().closedWith, undefined);

  const server = fakeConnect(); // an OpenAI-compatible server may never say session.updated
  const opening = new OpenAiRealtime({ key: 'k', baseUrl: 'http://127.0.0.1:9/v1', connect: server.connect }).open(config, events([]));
  server.last().message({ type: 'session.created' });
  (await opening).close();
});

test('openai: its regional addresses are its own too: a model refused there is left for the next one', async () => {
  for (const baseUrl of [undefined, 'https://eu.api.openai.com/v1', 'https://us.api.openai.com/v1']) {
    const server = fakeConnect();
    const opening = new OpenAiRealtime({ key: 'k', baseUrl, connect: server.connect }).open(config, events([])).then(() => 'open', (error: Error) => error);
    server.last().message({ type: 'session.created' });
    server.last().message({ type: 'error', error: { code: 'invalid_value' } });
    assert.ok(await opening instanceof ModelRefused, String(baseUrl));
  }
  const elsewhere = fakeConnect(); // a server that only sounds like it
  const opening = new OpenAiRealtime({ key: 'k', baseUrl: 'https://api.openai.com.example.org/v1', connect: elsewhere.connect }).open(config, events([]));
  elsewhere.last().message({ type: 'session.created' });
  (await opening).close();
});

test('one open path: neither adapter owns a timer or a cancel listener of its own', () => {
  for (const file of ['openai.ts', 'gemini-live.ts']) {
    const source = readFileSync(new URL(`../../../src/runtime/calls/realtime/${file}`, import.meta.url), 'utf8');
    assert.match(source, /openSocketSession\(/, file);
    assert.doesNotMatch(source, /setTimeout|addEventListener\('abort'/, file);
  }
});