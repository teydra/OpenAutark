// What a plugin can access, in sentences: each part it is made of is named, and nothing else; a program or a page with the
// internet asks for one more tick.
// Owns: which sentence goes with which part. Never: the wording itself (shared/model/plugin-access.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accessOf, dashboardReads, needsTick, programCan } from '../../../src/shared/model/plugin-access.ts';

const parts = (dashboard: boolean, program: boolean, internet: boolean): { dashboard: boolean; program: boolean; internet: boolean } => ({ dashboard, program, internet });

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
