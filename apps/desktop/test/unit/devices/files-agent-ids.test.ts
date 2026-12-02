// An agent's home project and browser sign-ins travel for an agent with an old id (`ag_…`) and for one made since
// identity-sync P4, whose id is a stamp (`1.1.5`) – devices/files/roots.ts isAgentId, used by the browser root and the
// home kind's keys. Never a path part that leaves the folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOTS, isAgentId } from '../../../src/runtime/devices/files/index.ts';

test('an old id and a stamp are agent ids; a path part that leaves the folder is not', () => {
  for (const id of ['ag_1m7gdezg', 'agent-1', '1.1.5', '2.3.140']) assert.equal(isAgentId(id), true, id);
  for (const id of ['', '.', '..', '1.1', '1..5', 'a/b', 'a\\b', 'x'.repeat(65)]) assert.equal(isAgentId(id), false, id);
});

test('the browser root carries the sign-ins of an agent with a stamp as its id', () => {
  assert.equal(ROOTS.browser.carries('1.1.5'), true);
  assert.equal(ROOTS.browser.carries('ag_old'), true);
  assert.equal(ROOTS.browser.carries('..'), false);
});
