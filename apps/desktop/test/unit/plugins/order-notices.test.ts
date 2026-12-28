// Where the notice of a done order leads (runtime/plugins/orders/notices.ts).
// Owns: these assertions. Never: when a notice is said (order-worker.test.ts), or how the page reads the address (ui/plugins-page.test.ts).

import assert from 'node:assert/strict';
import test from 'node:test';
import { doneNotice, type Changed } from '../../../src/runtime/plugins/orders/notices.ts';
import { COMPANY, order } from './order-helpers.ts';

const route = (folder: string | undefined, changed: Changed = 'installed') =>
  doneNotice({ key: 'one', order: order(COMPANY, 'human'), at: 1 }, changed, folder, { me: 'human', person: (ref) => ref }).route;

test('it leads to the plugin, also when the folder is named like the page Discover', () => {
  assert.equal(route('clock'), '#/settings/plugins/clock');
  assert.equal(route('discover'), '#/settings/plugins/%2Fdiscover');
});

test('with no plugin left to go to, it leads to the page', () => {
  assert.equal(route('clock', 'removed'), '#/settings/plugins');
  assert.equal(route(undefined), '#/settings/plugins');
});
