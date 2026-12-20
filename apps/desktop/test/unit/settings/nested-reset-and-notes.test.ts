// Round 55 I + J. I: a patch that resets a nested key (null) works the same on a fresh company, on one that set it
// before and as a section of settings.json. J: the profile note is checked the same with Windows (CRLF) and Unix (LF) line breaks.
// Owns: these two rules only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { retentionOf } from '../../../src/shared/model/lifecycle.ts';
import { NOTES_MAX } from '../../../src/runtime/settings/schema.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { clock, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'de-DE', timezone: 'Europe/Berlin' };
const store = (dataDir: string) => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env, dataDir });
const reset = { lifecycle: { retention: { traceDays: null } } } as never;
const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request';

test('I: resetting retention is accepted on a fresh company, leaves no empty section and survives a restart', (t) => {
  const temp = tempDir('wf-reset-');
  t.after(temp.cleanup);
  const settings = store(temp.dir);
  assert.doesNotThrow(() => settings.update(reset));
  assert.equal(settings.get().lifecycle, undefined);
  assert.equal(retentionOf(store(temp.dir).get()).traceDays, 90);
});

test('I: resetting retention after 30 days were set returns to the default', (t) => {
  const temp = tempDir('wf-reset-');
  t.after(temp.cleanup);
  const settings = store(temp.dir);
  settings.update({ lifecycle: { retention: { traceDays: 30 } } });
  settings.update(reset);
  assert.equal(settings.get().lifecycle, undefined);
  assert.equal(retentionOf(store(temp.dir).get()).traceDays, 90);
});

test('I: a settings.json with the retention key null is applied, not held back', (t) => {
  const temp = tempDir('wf-reset-');
  t.after(temp.cleanup);
  store(temp.dir).get();
  writeFileSync(path.join(temp.dir, 'settings.json'), JSON.stringify({ lifecycle: { retention: { traceDays: null } } }));
  const settings = store(temp.dir);
  assert.deepEqual(settings.held(), []);
  assert.equal(settings.get().lifecycle, undefined);
});

test('I: a nested null still refuses a value that is not resettable (a wrong type stays refused)', (t) => {
  const temp = tempDir('wf-reset-');
  t.after(temp.cleanup);
  assert.throws(() => store(temp.dir).update({ lifecycle: { retention: { traceDays: 'x' } } } as never), refused);
});

test('J: the profile note is accepted with CRLF and LF, stored with LF, and still refuses stray control characters', (t) => {
  const temp = tempDir('wf-notes-');
  t.after(temp.cleanup);
  const settings = store(temp.dir);
  assert.equal(settings.update({ profile: { notes: 'German\r\nUse du' } }).profile.notes, 'German\nUse du');
  assert.equal(settings.update({ profile: { notes: 'German\nUse du' } }).profile.notes, 'German\nUse du');
  assert.throws(() => settings.update({ profile: { notes: 'a\u0001b' } }), refused);
  assert.throws(() => settings.update({ profile: { notes: 'a\rb' } }), refused); // a lone carriage return is no line break
  assert.throws(() => settings.update({ profile: { notes: 'a'.repeat(NOTES_MAX + 1) } }), refused);
  const pairs = 'x\r\n'.repeat(NOTES_MAX / 3); // 600 characters with CRLF, 400 once normalized
  assert.doesNotThrow(() => settings.update({ profile: { notes: pairs } }));
});
