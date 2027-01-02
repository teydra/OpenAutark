// Settings › Models says whose plans it shows (src/ui/settings/plan-place.ts, 28.12.2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ON_THIS_PC, planPlace, signedOutHint, type PlanPlaceFacts } from '../../../src/ui/settings/plan-place.ts';

const PHONE = { name: 'Galaxy S23 (Linux)', here: true, own: false, on: true, ready: true, kept: true };
const at = (more: Partial<PlanPlaceFacts>) => planPlace({ desktop: false, away: false, pc: 'Studio', scannedOnPhone: false, phone: null, ...more });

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
