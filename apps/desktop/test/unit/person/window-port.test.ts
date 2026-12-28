// The real desktop RPC client and in-memory ports. An old press cannot open a decision
// on a new port. Ordinary reads still wait, including through the first start.
// Owns: the desktop transport boundary. Never: starts an app or sends a real number.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MY_ID_ON } from '../../../src/shared/model/my-id.ts';
import { liveChoice } from '../../../src/ui/lib/rpc-queue.ts';
import type { PortConnector } from '../../../src/ui/lib/runtime-port.ts';

const choices = ['myId.first', 'myId.connect', 'myId.again', 'myId.enter', 'myId.remove', 'myId.decline', 'myId.cancel'] as const;

test('only with My ID does joining a profile require the current port', () => {
  assert.equal(liveChoice('profiles.join', false), false);
  assert.equal(liveChoice('profiles.join', true), true);
  assert.deepEqual([false, true].map((myId) => liveChoice('myId.stopLoad', myId)), [false, true]);
  for (const method of choices) assert.equal(liveChoice(method, true), true);
  for (const method of ['myId.get', 'myId.falls', 'myId.qr', 'devices.list'] as const) assert.equal(liveChoice(method, true), false);
});

test('desktop choices never wait for the first port, a restart or a second answer', { timeout: 5000 }, async (t) => {
  const globals = globalThis as Record<string, unknown>;
  const saved = { window: globals.window, document: globals.document };
  const waiting: Array<Parameters<PortConnector>[0]> = [];
  let requested: (() => void) | undefined;
  let runtime!: (status: { state: 'restarting' | 'up' }) => void;
  const workforce = {
    connect: () => { throw new Error('use the claimed port'); },
    claimConnector: (): PortConnector => (done) => { waiting.push(done); requested?.(); },
    onRuntime: (listener: typeof runtime) => { runtime = listener; return () => {}; },
  };
  const page = { workforce, location: { protocol: 'app:', host: 'app' }, addEventListener() {}, removeEventListener() {} };
  globals.window = Object.assign(page, { top: page });
  globals.document = { visibilityState: 'visible', addEventListener() {} };
  const channels: MessageChannel[] = [];
  t.after(() => {
    for (const channel of channels) {
      // Closing the live port would start another connection after the test.
      for (const port of [channel.port1, channel.port2]) (port as unknown as { unref(): void }).unref();
    }
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globals[key]; else globals[key] = value;
    }
  });
  const { claimConnector } = await import('../../../src/ui/lib/runtime-port.ts');
  const { rpc, desktopPort, NOT_SENT, LOST_TEXT } = await import('../../../src/ui/lib/rpc.ts');
  assert.equal(claimConnector(workforce), true);
  assert.ok(desktopPort);
  const sent: string[] = [];
  const open = () => {
    const channel = new MessageChannel();
    channels.push(channel);
    channel.port2.onmessage = ({ data }: MessageEvent<{ method: string; id: number }>) => {
      sent.push(data.method);
      if (data.method !== 'myId.enter') channel.port2.postMessage({ id: data.id, result: {} });
    };
    assert.equal(waiting.length, 1);
    waiting.shift()!(channel.port1);
  };
  const refuse = async () => {
    for (const method of [...choices, ...(MY_ID_ON ? ['profiles.join' as const, 'myId.stopLoad' as const] : [])]) {
      await assert.rejects(rpc.call(method), { code: 'unavailable', message: NOT_SENT });
    }
  };
  await refuse();
  const first = rpc.call('myId.get');
  const profile = MY_ID_ON ? undefined : rpc.call('profiles.join');
  open();
  await Promise.all([first, profile]);
  assert.deepEqual(sent.splice(0), MY_ID_ON ? ['myId.get'] : ['myId.get', 'profiles.join']);
  const lost = assert.rejects(rpc.call('myId.enter'), { code: 'unavailable', message: LOST_TEXT });
  await rpc.call('myId.get'); // FIFO: the previous call reached the old port, but its answer never comes
  runtime({ state: 'restarting' });
  assert.equal(desktopPort.peek(), null);
  await refuse(); // old port has not closed yet
  runtime({ state: 'up' });
  await lost;
  await refuse(); // new port has not arrived
  assert.deepEqual(sent.splice(0), ['myId.enter', 'myId.get']);
  const second = rpc.call('myId.get');
  open();
  await second;
  await rpc.call('myId.decline'); // only a new press on the new port
  assert.deepEqual(sent.splice(0), ['myId.get', 'myId.decline']);

  // No status from main this time: only the peer closes. Let the client request the next port itself.
  const next = Promise.withResolvers<void>();
  requested = next.resolve;
  const unanswered = assert.rejects(rpc.call('myId.enter'), { code: 'unavailable', message: LOST_TEXT });
  await rpc.call('myId.get');
  channels.at(-1)!.port2.close();
  await unanswered;
  assert.equal(desktopPort.peek(), null);
  await refuse();
  await next.promise;
  assert.deepEqual(sent.splice(0), ['myId.enter', 'myId.get']);
  const third = rpc.call('myId.get');
  open();
  await third;
  await rpc.call('myId.cancel');
  assert.deepEqual(sent, ['myId.get', 'myId.cancel']);
});
