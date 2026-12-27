// What a plugin can access, in sentences: each part it is made of is named, and nothing else; a program or a page with the
// internet asks for one more tick.
// Owns: which sentence goes with which part. Never: the wording itself (shared/model/plugin-access.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessOf, dashboardReads, needsTick, programCan } from '../../../src/shared/model/plugin-access.ts';

const parts = (dashboard: boolean, program: boolean, internet: boolean): { dashboard: boolean; program: boolean; internet: boolean } => ({ dashboard, program, internet });

test('a dashboard alone: what it reads, and that a click can still send it out', () => {
  const said = accessOf(parts(true, false, false));
  assert.equal(said.length, 2);
  assert.equal(said[0], dashboardReads('this PC'));
  assert.match(said[1] ?? '', /asks for no internet.*could still send out/);
});

test('a dashboard with the internet says so', () => {
  const said = accessOf(parts(true, false, true));
  assert.equal(said.length, 2);
  assert.match(said[1] ?? '', /uses the internet.*can send out what it reads\. It may also reach devices in your home network and other programs on the device/);
});

test('a program comes first and names the PC as the reader calls it', () => {
  const said = accessOf(parts(true, true, false), 'your PC');
  assert.equal(said.length, 3);
  assert.equal(said[0], programCan('your PC'));
  assert.match(said[0] ?? '', /everything on your PC that you can/);
  assert.match(said[0] ?? '', /uses up your AI plan, and in a company you joined that company's\.$/);
  assert.equal(said[1], dashboardReads('your PC'));
  assert.match(said[1] ?? '', /what your PC and Autark's folder on it are called/);
  assert.deepEqual(accessOf(parts(false, true, false)), [programCan('this PC')]);
});

test('one more tick for a program or the internet, none for a page alone', () => {
  assert.deepEqual([parts(true, false, false), parts(true, false, true), parts(false, true, false), parts(true, true, true)].map(needsTick), [false, true, true, true]);
});
