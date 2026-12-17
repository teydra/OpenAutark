// Round 55 A + D: a section the store holds back stays what it was. A: the AI section last applied survives a restart
// when the file's AI section is rejected (never over a valid edit or an explicit reset). D: a save that fails keeps
// the sections still held for repair, so a later save writes them back as they were.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { parseText } from '../../../src/runtime/settings/schema.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import { aiOf } from '../../../src/shared/model/system.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'UTC' };

function setup() {
  const temp = tempDir('wf-settings-held-');
  const db = memoryDb();
  const file = path.join(temp.dir, ROOT_SETTINGS);
  const recorder = recordingBus();
  const time = clock();
  const root = new RootWatcher({ root: temp.dir, clock: time, watch: false, debounceMs: 1, maxWaitMs: 5 });
  root.start();
  const open = () => new SettingsStore({ db, bus: recorder.bus, clock: time, env, dataDir: temp.dir, root });
  let settings = open();
  settings.get();
  const disk = () => parseText(readFileSync(file, 'utf8')).data as Record<string, Record<string, unknown>>;
  const edit = (changes: Record<string, unknown>) => { writeFileSync(file, JSON.stringify({ ...disk(), ...changes })); settings.fromDisk(); };
  const restart = () => { settings.close(); settings = open(); return settings; };
  const done = () => { settings.close(); root.stop(); temp.cleanup(); };
  return { file, disk, edit, restart, done, store: () => settings };
}

const limit = (s: SettingsStore): number => aiOf(s.get()).taskSpendUsd;

test('A: a rejected AI section keeps the last applied values across a restart and stays held for correction', (t) => {
  const h = setup();
  t.after(h.done);
  h.store().update({ ai: { taskSpendUsd: 20 } });
  h.edit({ ai: { taskSpendUsd: 20, partsAtOnce: -1 } });
  assert.equal(limit(h.store()), 20);
  const again = h.restart();
  assert.equal(limit(again), 20, 'the threshold is still the last good one after a restart');
  assert.deepEqual(again.held(), ['ai']);
  assert.equal(h.disk().ai.partsAtOnce, -1, 'the text to correct stays in the file');
  h.edit({ ai: { taskSpendUsd: 30 } }); // the correction
  assert.equal(limit(h.store()), 30);
  assert.deepEqual(h.store().held(), []);
  assert.equal(limit(h.restart()), 30, 'a valid edit is never replaced by the older section');
});

test('A: an explicit reset of the AI section stays a reset after a restart', (t) => {
  const h = setup();
  t.after(h.done);
  h.store().update({ ai: { taskSpendUsd: 20 } });
  h.edit({ ai: null });
  assert.equal(limit(h.store()), 0);
  assert.equal(limit(h.restart()), 0);
  h.store().update({ ai: { taskSpendUsd: 20 } });
  h.store().update({ ai: { taskSpendUsd: null as never } });
  assert.equal(limit(h.restart()), 0);
});

test('D: a held section survives a failed repair save and a later unrelated save writes it back as it was', (t) => {
  const h = setup();
  t.after(h.done);
  h.edit({ preferences: { theme: 'typo', sidebarWidth: 300 } });
  assert.deepEqual(h.store().held(), ['preferences']);
  const blocked = `${h.file}.${process.pid}.tmp`; // a folder where the temporary file goes
  mkdirSync(blocked);
  assert.throws(() => h.store().update({ preferences: { theme: 'dark' } }), /could not be saved/);
  rmdirSync(blocked);
  assert.deepEqual(h.store().held(), ['preferences'], 'still held after the failure');
  h.store().update({ ai: { taskSpendUsd: 20 } });
  assert.deepEqual(h.disk().preferences, { theme: 'typo', sidebarWidth: 300 }, 'written back as it was');
  h.store().update({ preferences: { theme: 'dark' } }); // the repair, now it works
  assert.deepEqual(h.store().held(), []);
  assert.equal(h.disk().preferences.theme, 'dark');
});
