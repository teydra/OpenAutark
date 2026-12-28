// Which screen a device without a company shows (ui/onboarding/home-model.ts), told from what My ID says of it.
// Owns: these assertions only. Never: a DOM, signals or the runtime's side (test/unit/person/new-user.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectLine, homeStage, isHome, isUnknown, joinHolds, resumeSetup, NAME_MAX, typedName } from '../../../src/ui/onboarding/home-model.ts';
import type { MyId } from '../../../src/shared/model/my-id.ts';

const state = (part: Partial<MyId>): MyId => ({ is: 'none', devices: [], ...part }) as unknown as MyId;
const joining = (part: object = {}) => ({ ...part }) as unknown as NonNullable<MyId['joining']>;

test('switched off or in a company it stays the first start of before', () => {
  assert.equal(homeStage(false, state({ home: {} }), false), 'today', 'switched off: no home, whatever My ID says');
  assert.equal(homeStage(false, null, true), 'today', 'switched off: nobody asks My ID');
  assert.equal(homeStage(true, state({}), false), 'today', 'a company folder');
});

test('without an answer it is neither a company nor a home: the window waits, or offers to ask again', () => {
  assert.equal(homeStage(true, null, false), 'waiting');
  assert.equal(homeStage(true, null, true), 'away', 'a failed question never opens the first start of a company');
  assert.equal(homeStage(true, null, true, 'create'), 'away');
  assert.deepEqual((['waiting', 'away', 'today', 'who', 'home'] as const).filter(isUnknown), ['waiting', 'away']);
});

test('first who uses the device, then the way that was pressed, and Back asks again', () => {
  const fresh = state({ home: {} });
  assert.equal(homeStage(true, fresh, true), 'who');
  assert.equal(homeStage(true, fresh, true, 'create'), 'create');
  assert.equal(homeStage(true, fresh, true, 'connect'), 'connect');
  assert.equal(homeStage(true, fresh, true, 'who'), 'who');
});

test('a start in the middle opens the same screen again, and Back stands over what the device remembers', () => {
  assert.equal(homeStage(true, state({ home: { begin: 'new' } }), true), 'create');
  assert.equal(homeStage(true, state({ home: { begin: 'connect' } }), true), 'connect');
  assert.equal(homeStage(true, state({ home: {}, joining: joining() }), true), 'connect', 'a request runs');
  assert.equal(homeStage(true, state({ home: { begin: 'connect' } }), true, 'who'), 'who');
  assert.equal(homeStage(true, state({ home: { begin: 'connect' }, joining: joining({ proved: true }) }), true, 'who'), 'connect', 'proved: the user is on the way, no other is begun');
});

test('once there is a user the menu stands, whatever was pressed before', () => {
  assert.equal(homeStage(true, state({ home: { name: 'Ada', begin: 'new' } }), true, 'create'), 'home');
  assert.equal(homeStage(true, state({ home: { begin: 'connect' }, is: 'in' }), true, 'connect'), 'home', 'connected, the name has not come over yet');
});

test('only the home\'s own screens take the frame away', () => {
  assert.deepEqual((['waiting', 'away', 'today', 'who', 'create', 'connect', 'home'] as const).filter(isHome), ['who', 'create', 'connect', 'home']);
});

test('a name is saved without spaces around it and never empty or too long', () => {
  assert.equal(typedName('  Ada Lovelace '), 'Ada Lovelace');
  assert.equal(typedName('   '), undefined);
  assert.equal(typedName('x'.repeat(200))?.length, NAME_MAX);
});

test('a request to join a company holds the folder from the first look until it ended', () => {
  assert.equal(joinHolds(undefined, true), 'starts', 'the company is still looked for: nothing to cancel yet');
  assert.equal(joinHolds({ status: 'declined' }, true), 'starts', 'the outcome of the request before it');
  assert.equal(joinHolds({ status: 'waiting' }, true), 'open');
  assert.equal(joinHolds({ status: 'waiting' }, false), 'open');
  assert.equal(joinHolds({ status: 'confirm' }, false), 'open', 'an agent asked, and the person has not said yes yet');
  assert.equal(joinHolds({ status: 'accepted' }, false), 'joins');
  for (const status of ['declined', 'expired', 'failed'] as const) assert.equal(joinHolds({ status }, false), undefined, status);
  assert.equal(joinHolds(null, false), undefined);
});

test('the connect row says how the request stands', () => {
  assert.equal(connectLine(undefined, false), 'Enter its Company ID');
  assert.equal(connectLine(undefined, true), 'Looking for the company');
  assert.equal(connectLine({ status: 'waiting' }, false), 'Waiting for the company');
  assert.equal(connectLine({ status: 'confirm' }, false), 'Waiting for your yes');
  assert.equal(connectLine({ status: 'accepted' }, false), 'Joining the company');
});

test('only an explicitly requested New company resumes after My ID confirms and no company is joining', () => {
  const home = { begin: 'connect', setup: true } as const;
  const linked = state({ home, is: 'in' });
  assert.equal(resumeSetup(null, true), false);
  assert.equal(resumeSetup(state({ home, joining: joining({ proved: true }) }), true), false);
  const unnamed = state({ home: { ...home, needsName: true }, is: 'in' });
  assert.equal(homeStage(true, unnamed, false, 'who'), 'create');
  assert.equal(resumeSetup(unnamed, true), false);
  assert.equal(resumeSetup(linked, false), false);
  assert.equal(resumeSetup(linked, true, 'joins'), false);
  assert.equal(resumeSetup(linked, true), true);
  assert.equal(resumeSetup(state({ home: { begin: 'connect' }, is: 'in' }), true), false);
  assert.equal(resumeSetup(state({ home: {}, is: 'in' }), true), false);
});
