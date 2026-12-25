// What the person is told when the store took a plugin out (plugins/compose.ts, offNotice), through the real notification service:
// it reaches them as a to-do does, and at night it waits for the morning.
// Owns: these assertions. Never: a real notice of the system, or why a plugin is taken out (store-out.test.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventMap } from '../../../src/shared/api/events.ts';
import { Notifications } from '../../../src/runtime/notify/service.ts';
import { offNotice } from '../../../src/runtime/plugins/compose.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

const NOTICE = { id: 'dice', title: '“Dice” is switched off', body: 'The store took this plugin out because it does harm.' };

function setup(quietHours: { from: string; to: string }) {
  const { bus, of } = recordingBus();
  const time = clock(); // 11:00 in Berlin
  const settings = new SettingsStore({ db: memoryDb(), bus, clock: time, env: { locale: 'en-US', timezone: 'Europe/Berlin' } });
  settings.update({ notifications: { quietHours } });
  const pushed: string[] = [];
  const service = new Notifications({ bus, settings, clock: time, log: new MemoryLogger(), host: { notify: async ({ title }: { title: string }) => { pushed.push(title); return false; } } });
  return { service, settings, pushed, told: () => of('notify') as EventMap['notify'][] };
}

test('by day it comes at once, and Open leads to the plugin', () => {
  const { service, pushed, told } = setup({ from: '22:00', to: '07:00' });
  service.notify(offNotice(NOTICE));
  assert.deepEqual(pushed, [NOTICE.title]);
  assert.deepEqual(told().map(({ route, body }) => [route, body]), [['#/settings/plugins/dice', NOTICE.body]]);
});

test('in quiet hours it waits, and comes when they end', () => {
  const { service, settings, pushed, told } = setup({ from: '10:30', to: '12:00' });
  service.notify(offNotice(NOTICE));
  assert.deepEqual([pushed, told()], [[], []], 'it is off already: nobody is woken for it');
  settings.update({ notifications: { quietHours: { from: '00:00', to: '00:00' } } });
  service.notify({ kind: 'todo', title: 'Another', body: '' }); // the first notice after them brings it along
  assert.deepEqual(pushed, [NOTICE.title, 'Another']);
});
