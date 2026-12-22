// The employees' push rule (pwa/person-push.ts): a person.notice (chat/delivery.ts notifyHumans, tasks/give.ts) reaches that
// person's devices; a person's device subscribes under its own device id (pwa/service.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from '../../../src/runtime/bus.ts';
import { pushPeopleMessages } from '../../../src/runtime/pwa/person-push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

const ADA = 'per_ada0000001';

function rig(clock = { now: () => 0 }) {
  const bus = new Bus();
  const sent: Array<{ personId: string; kind: string; title: string; body: string }> = [];
  const stop = pushPeopleMessages({ bus, clock, log: { warn: () => undefined } } as never, { sendToPerson: async (personId, message) => { sent.push({ personId, kind: message.kind, title: message.title, body: message.body }); return 1; } });
  return { bus, sent, stop };
}

test('a person.notice reaches that person\'s devices until the rule stops', () => {
  const r = rig();
  r.bus.emit('person.notice', { personId: ADA, kind: 'reply', title: 'Launch', body: 'Draft is ready' });
  r.bus.emit('person.notice', { personId: ADA, kind: 'important', title: 'Launch', body: 'Build broken' });
  assert.deepEqual(r.sent, [
    { personId: ADA, kind: 'reply', title: 'Launch', body: 'Draft is ready' },
    { personId: ADA, kind: 'important', title: 'Launch', body: 'Build broken' },
  ]);
  r.stop();
  r.bus.emit('person.notice', { personId: ADA, kind: 'reply', title: 'Launch', body: 'later' });
  assert.equal(r.sent.length, 2, 'stopped');
});
test("a question to an employee rings once: its to-do, not its line in the task's chat right after (22.12.2026)", () => {
  let now = 1000;
  const r = rig({ now: () => now });
  const line = (taskId: string) => r.bus.emit('person.notice', { personId: ADA, kind: 'reply', title: 'Tom · Which date?', body: 'Which date?', taskId });
  r.bus.emit('person.notice', { personId: ADA, kind: 'todo', title: 'Tom: Which date?', body: '', taskId: '2.1.7' });
  line('2.1.7');
  assert.deepEqual(r.sent.map((note) => note.kind), ['todo']);
  line('2.1.8');
  now += 60_000;
  line('2.1.7');
  assert.deepEqual(r.sent.map((note) => note.kind), ['todo', 'reply', 'reply'], "another task's line and a later one ring");
});
test('a person\'s device subscribes under its own device id, only at a browser push service, a few per device', () => {
  const calls: Array<{ how: string; deviceId?: string; keep?: number }> = [];
  const service = Object.create(PwaService.prototype) as PwaService;
  Object.assign(service, {
    deps: {
      push: {
        subscribe: (_sub: unknown, deviceId?: string) => { calls.push({ how: 'plain', deviceId }); },
        subscribeKeeping: (_sub: unknown, deviceId: string, keep: number) => { calls.push({ how: 'keeping', deviceId, keep }); },
      },
    },
    emit: async () => undefined,
  });
  const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 5).toString('base64url') };
  const person: ClientScope = { kind: 'person', personId: ADA, deviceId: 'dev_ada', tokenId: 'tok', secure: true };
  service.pushSubscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }, person);
  assert.throws(() => service.pushSubscribe({ endpoint: 'https://192.168.1.5/push', keys }, person), /push service/);
  service.pushSubscribe({ endpoint: 'https://fcm.googleapis.com/fcm/send/def', keys }, { kind: 'owner' });
  assert.deepEqual(calls, [{ how: 'keeping', deviceId: 'dev_ada', keep: 3 }, { how: 'plain', deviceId: undefined }], 'never stored as the owner\'s');
});

