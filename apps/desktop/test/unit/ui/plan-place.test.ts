// Settings › Models says whose plans it shows (src/ui/settings/plan-place.ts, 28.12.2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ON_THIS_PC, planPlace, signedOutHint, type PlanPlaceFacts } from '../../../src/ui/settings/plan-place.ts';

const PHONE = { name: 'Galaxy S23 (Linux)', here: true, own: false, on: true, ready: true, kept: true };
const at = (more: Partial<PlanPlaceFacts>) => planPlace({ desktop: false, away: false, pc: 'Studio', scannedOnPhone: false, phone: null, ...more });

test('the PC\'s own window says what it always said', () => {
  assert.deepEqual(at({ desktop: true, away: true }), ON_THIS_PC);
  assert.equal(ON_THIS_PC.plans, 'My plans');
});

test('on a phone the PC\'s plans carry its name, and the phone\'s own stand as the phone\'s', () => {
  assert.deepEqual([at({}).plans, at({}).keys, at({}).away, at({}).note], ['My plans on Studio', 'Keys and local servers on Studio', false, undefined]);
  assert.equal(at({ phone: PHONE }).plans, 'My plans on Studio', 'the phone runs agents too, but the PC answers');
  const own = at({ pc: PHONE.name, scannedOnPhone: true, phone: PHONE });
  assert.deepEqual([own.plans, own.where, own.there, own.away], ['My plans on this phone', 'this phone', 'here', false]);
  assert.equal(at({ pc: PHONE.name, scannedOnPhone: undefined, phone: PHONE }).where, 'this phone', 'also before the first scan');
  assert.equal(at({ pc: 'Pixel (Linux)', scannedOnPhone: true }).plans, 'My plans on Pixel (Linux)', 'another phone\'s runtime is no "this phone"');
  assert.equal(at({ pc: '' }).plans, 'My plans on your PC');
});

test('a PC that is away: whose list it is, since when, and that nothing was signed out', () => {
  const away = at({ away: true, asOf: '14:02' });
  assert.deepEqual([away.plans, away.away, away.none], ['My plans on Studio', true, undefined]);
  assert.equal(away.note, 'Studio is away. This is its list as of 14:02. Nothing was signed out: these plans work again once it is back.');
  assert.match(at({ away: true, pc: '' }).note!, /^Your PC is away\. Nothing was signed out/);
  assert.match(at({ away: true, phone: { ...PHONE, on: false } }).note!, /turn on “Run agents on this phone” under Devices\.$/, 'the phone could work without it');
  assert.doesNotMatch(at({ away: true, phone: { ...PHONE, on: false, ready: false } }).note!, /Run agents/);
});

test('the phone\'s own runtime stands still: its plans are still signed in; once it is removed none is shown as here', () => {
  const off = { ...PHONE, on: false };
  const still = at({ away: true, pc: PHONE.name, scannedOnPhone: true, phone: off });
  assert.deepEqual([still.where, still.none], ['this phone', undefined]);
  assert.match(still.note!, /Nothing was signed out/);
  const gone = at({ away: true, pc: PHONE.name, scannedOnPhone: true, phone: { ...off, kept: false } });
  assert.equal(gone.none, true, 'no entry stays behind');
  assert.match(gone.note!, /no plan is signed in here/);
  const lives = at({ away: true, pc: '', phone: { ...off, own: true, kept: false }, scannedOnPhone: undefined });
  assert.deepEqual([lives.where, lives.none], ['this phone', undefined], 'a company that lives on the phone has no other place');
});

test('a signed-out plan says where, and both ways on', () => {
  assert.equal(signedOutHint({ where: 'Studio', there: 'there' }), 'Not signed in on Studio. Sign in to use it there again, or remove it.');
});
