// settings.json is never replaced without a way back and never written past its own limit (SettingsStore.write):
// - unusable text is copied to settings.rejected.json before it is replaced; when the copy fails, the save is
//   refused (it says where the original stays) and the text stays as it is;
// - the rendered file (comments and formatting added) must fit SETTINGS_FILE_MAX_BYTES: an automatic reformat of a
//   readable file that would not fit is skipped, an explicit save is refused with a size message.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS_FILE_MAX_BYTES, SettingsStore } from '../../../src/runtime/settings/service.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import { aiOf } from '../../../src/shared/model/system.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

function setup() {
  const temp = tempDir('wf-settings-write-');
  const file = path.join(temp.dir, ROOT_SETTINGS);
  const make = () => new SettingsStore({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), env: { locale: 'en-US', timezone: 'UTC' }, dataDir: temp.dir });
  const settings = make();
  settings.get();
  return { temp, file, settings, make, text: () => readFileSync(file, 'utf8'), done: () => { settings.close(); temp.cleanup(); } };
}

const limit = (s: SettingsStore): number => aiOf(s.get()).taskSpendUsd;

test('unfinished text whose recovery copy cannot be made is not replaced: the save is refused and says where it stays', (t) => {
  const h = setup();
  t.after(h.done);
  const broken = '{"profile":{"name":"Bea"';
  writeFileSync(h.file, broken);
  h.settings.get();
  mkdirSync(path.join(h.temp.dir, 'settings.rejected.json'));
  assert.throws(() => h.settings.update({ ai: { taskSpendUsd: 20 } }), /settings\.rejected\.json.*settings\.json|settings\.json.*settings\.rejected\.json/);
  assert.equal(h.text(), broken);
});

test('unfinished text is still copied to settings.rejected.json and replaced when the copy works', (t) => {
  const h = setup();
  t.after(h.done);
  const broken = '{"profile":{"name":"Bea"';
  writeFileSync(h.file, broken);
  h.settings.get();
  h.settings.update({ ai: { taskSpendUsd: 20 } });
  assert.equal(readFileSync(path.join(h.temp.dir, 'settings.rejected.json'), 'utf8'), broken);
  assert.equal(limit(h.make()), 20);
});

const compactAbove = (size: number): string => JSON.stringify({ ai: { taskSpendUsd: 20 }, extra: { note: 'a'.repeat(size - 100) } });

test('an automatic reformat that would pass the size limit is skipped: the readable file stays and a restart still reads it', (t) => {
  const h = setup();
  t.after(h.done);
  const compact = compactAbove(SETTINGS_FILE_MAX_BYTES - 12000);
  writeFileSync(h.file, compact);
  assert.ok(Buffer.byteLength(compact) <= SETTINGS_FILE_MAX_BYTES);
  const again = h.make();
  t.after(() => again.close());
  assert.equal(limit(again), 20);
  assert.equal(h.text(), compact);
  assert.equal(limit(h.make()), 20);
});

test('an explicit save that would pass the size limit is refused with a size message and the file is left as it is', (t) => {
  const h = setup();
  t.after(h.done);
  const compact = compactAbove(SETTINGS_FILE_MAX_BYTES - 12000);
  writeFileSync(h.file, compact);
  assert.throws(() => h.settings.update({ profile: { name: 'Bea' } }), /larger than 1 MiB/);
  assert.equal(h.text(), compact);
});
