// No phone push while the person is at the PC (CEO 16.12.2026, notify/service.ts): the window's toast and the PC's own
// notice go at once; the phones' copy (bus event `to: 'phone'`, web push channels, relay to my other PCs) waits
// PHONE_HOLD_MS and goes only if the chat is still unread then. Away from the PC nothing waits.
// Owns: these assertions only. Never: real timers, OS notifications or push services.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EventMap } from '../../../src/shared/api/events.ts';
import { Notifications, PHONE_HOLD_MS } from '../../../src/runtime/notify/service.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

function setup(atPc: boolean | undefined, read: Set<string>) {
  const db = memoryDb();
  const recorder = recordingBus();
  const time = clock();
  const settings = new SettingsStore({ db, bus: recorder.bus, clock: time, env: { locale: 'en-US', timezone: 'Europe/Berlin' } });
  const here: string[] = [];
  const phones: string[] = [];
  const relayed: string[] = [];
  const service = new Notifications({
    bus: recorder.bus, settings, clock: time, log: new MemoryLogger(),
    host: { notify: async (input: { title: string }) => { here.push(input.title); return false; } },
    relay: (pushed) => relayed.push(pushed.title),
    atPc: atPc === undefined ? undefined : async () => atPc,
    unread: (id) => !read.has(id),
  });
  service.addChannel((pushed) => { phones.push(pushed.title); });
  const events = () => recorder.of('notify').map((note) => `${(note as EventMap['notify']).title}:${(note as EventMap['notify']).to}`);
  return { service, here, phones, relayed, events, settings, time };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test('at the PC: the phones wait 2 minutes; a chat read meanwhile is dropped, an unread one goes then', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const read = new Set<string>();
  const f = setup(true, read);
  f.service.notify({ kind: 'important', title: 'seen', body: '', conversationId: 'ch_seen' });
  f.service.notify({ kind: 'important', title: 'missed', body: '', conversationId: 'ch_missed' });
  await settle();
  assert.deepEqual(f.here, ['seen', 'missed'], "this PC's own notice at once");
  assert.deepEqual(f.events(), ['seen:pc', 'missed:pc'], 'the window toasts at once; no phone copy yet');
  assert.deepEqual([f.phones, f.relayed], [[], []]);
  read.add('ch_seen'); // the person read it at the PC
  t.mock.timers.tick(PHONE_HOLD_MS - 1);
  assert.deepEqual(f.phones, [], 'still held one ms before');
  t.mock.timers.tick(1);
  assert.deepEqual(f.events(), ['seen:pc', 'missed:pc', 'missed:phone']);
  assert.deepEqual([f.phones, f.relayed], [['missed'], ['missed']], 'web push and my other PCs get only the unread one');
});

test('away from the PC: the phones get it at once; a notice without a chat is held, then sent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const away = setup(false, new Set());
  away.service.notify({ kind: 'todo', title: 'ask', body: '', conversationId: 'ch_a' });
  await settle();
  assert.deepEqual(away.events(), ['ask:pc', 'ask:phone']);
  assert.deepEqual([away.phones, away.relayed], [['ask'], ['ask']]);
  const atPc = setup(true, new Set());
  atPc.service.notify({ kind: 'todo', title: 'task only', body: '', taskId: 'task_1' });
  await settle();
  t.mock.timers.tick(PHONE_HOLD_MS);
  assert.deepEqual(atPc.phones, ['task only'], 'no chat to read: delayed, never dropped');
});

test('a reply that does not push still reaches the phone app later (bus), with no web push', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = setup(true, new Set());
  f.service.notify({ kind: 'reply', title: 'r', body: '', conversationId: 'ch_r' });
  await settle();
  t.mock.timers.tick(PHONE_HOLD_MS);
  assert.deepEqual(f.events(), ['r:pc', 'r:phone']);
  assert.deepEqual([f.here, f.phones], [[], []]);
});

test('a notice may name its way (11.1.30): the phones at once, web push to this PC\'s phones only, or no web push', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = setup(true, new Set());
  f.service.notify({ kind: 'important', title: 'all', body: '', tag: 'task:1' }, { now: true });
  f.service.notify({ kind: 'important', title: 'own', body: '', tag: 'task:2' }, { now: true, push: 'own' });
  f.service.notify({ kind: 'important', title: 'none', body: '', tag: 'task:3' }, { now: true, push: 'none' });
  await settle();
  assert.deepEqual(f.events(), ['all:undefined', 'own:undefined', 'none:undefined'], 'one event for windows and phones alike, nothing held');
  assert.deepEqual([f.here, f.phones, f.relayed], [['all', 'own', 'none'], ['all', 'own'], ['all']]);
  t.mock.timers.tick(PHONE_HOLD_MS);
  assert.equal(f.events().length, 3, 'and no second copy later');
  f.service.notify({ kind: 'important', title: 'held', body: '', tag: 'task:4' }, { push: 'own' });
  await settle();
  assert.deepEqual(f.phones, ['all', 'own'], 'without `now` the hold stays');
  t.mock.timers.tick(PHONE_HOLD_MS);
  assert.deepEqual([f.phones, f.relayed], [['all', 'own', 'held'], ['all']]);
});

test('PC only: the window and local push filters still work; no phone path, even with now or without an activity check', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const active of [undefined, true, false]) {
    const f = setup(active, new Set());
    f.service.notify({ kind: 'important', title: 'here', body: '' }, { pcOnly: true, now: true });
    f.service.notify({ kind: 'reply', title: 'reply', body: '' }, { pcOnly: true });
    await settle();
    t.mock.timers.tick(PHONE_HOLD_MS);
    assert.deepEqual(f.events(), ['here:pc', 'reply:pc']);
    assert.deepEqual([f.here, f.phones, f.relayed], [['here'], [], []]);
  }
});

test('a PC-only notice held overnight stays out of the phone summary', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const f = setup(undefined, new Set());
  f.settings.update({ notifications: { quietHours: { from: '10:30', to: '12:00' } } }); // 11:00 Berlin
  f.service.notify({ kind: 'todo', title: 'here', body: '', taskId: 'task_1' }, { pcOnly: true });
  f.service.notify({ kind: 'todo', title: 'all', body: '', taskId: 'task_2' });
  assert.deepEqual(f.events(), []);
  f.time.advance(60 * 60_000);
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual(f.events(), ['all:undefined', 'here:pc']);
  assert.deepEqual([f.here, f.phones, f.relayed], [['all', 'here'], ['all'], ['all']]);
});
