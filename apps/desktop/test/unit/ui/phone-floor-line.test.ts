// Floor hint 0.3.29 (task_vmdqwmrz): the Android app's 'status' names why a PC gives it no channel (floor 'app': the PC
// is newer than this app links with and said so before its close; 'pc': the PC is older) and the connection line says it
// at once – no grace, no "not reachable", in the status line and an open chat's header alike; once the page is open
// again nothing shows. A malformed floor is dropped.
// Owns: these assertions only. Never: a real phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayText, connectionLine, type ConnectionFacts } from '../../../src/ui/shell/connection-line.ts';
import { parseStatus } from '../../../src/ui/pwa/phone-companies.ts';

const facts = (extra: Partial<ConnectionFacts> = {}): ConnectionFacts => ({
  status: 'closed', loaded: false, loadError: null, refused: null, down: false, downSince: null, cachedAt: null, pc: 'Office-PC', outdated: null,
  desktop: false, phoneApp: true, chatOpen: false, lostText: 'Connection to the runtime was lost.', now: Date.now(), ...extra,
});
const act = { pairAgain: () => 'pair' };

test('the app\'s floor comes through its status; anything malformed is dropped', () => {
  assert.deepEqual(parseStatus({ t: 'status', connected: false, floor: 'app', floorPc: 'Office-PC', floorApp: '0.3.29' }).floor, { side: 'app', pc: 'Office-PC', app: '0.3.29' });
  assert.deepEqual(parseStatus({ t: 'status', connected: false, floor: 'pc', floorPc: 'Office-PC', floorApp: '0.3.29' }).floor, { side: 'pc', pc: 'Office-PC' });
  for (const bad of [{ floor: 'app' }, { floor: 'x', floorPc: 'Office-PC' }, { floor: 1, floorPc: 'Office-PC' }, { floorPc: 'Office-PC' }]) {
    assert.equal('floor' in parseStatus({ t: 'status', connected: false, ...bad }), false, JSON.stringify(bad));
  }
});

test('"This app is older than <PC> – update it" at once, in the status line and the chat header; nothing once open', () => {
  const floor = parseStatus({ t: 'status', connected: false, floor: 'app', floorPc: 'Office-PC', floorApp: '0.3.29' }).floor!;
  assert.equal(connectionLine(facts({ floor }), act)?.text, 'This app is older than Office-PC (Autark 0.3.29) – update it', 'no grace (down is false)');
  assert.equal(connectionLine(facts({ floor }), act)?.actions?.length, 0, 'never Pair again');
  assert.equal(awayText(facts({ floor, chatOpen: true })), 'This app is older than Office-PC (Autark 0.3.29) – update it');
  assert.equal(awayText(facts({ floor: { side: 'app', pc: 'Office-PC' } })), 'This app is older than Office-PC – update it');
  assert.equal(awayText(facts({ floor: { side: 'pc', pc: 'Office-PC' } })), 'Update Autark on Office-PC – it is older than this app');
  assert.equal(connectionLine(facts({ floor, status: 'open' }), act), null, 'another PC carries the page: nothing');
  assert.equal(awayText(facts({ floor: null, down: false })), null, 'without a floor the grace still holds');
});
