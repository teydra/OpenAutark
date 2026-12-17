// Round 55 C + F: an update starts from the file as it is now. C: an edit that keeps size and modification time is not
// undone by an unrelated save. F: an edit taken over by an update that then fails is announced once; a combined success
// announces once; a failed save that took over nothing announces nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { parseText } from '../../../src/runtime/settings/schema.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'UTC' };

function setup() {
  const temp = tempDir('wf-settings-fresh-');
  const file = path.join(temp.dir, ROOT_SETTINGS);
  const recorder = recordingBus();
  const time = clock();
  const root = new RootWatcher({ root: temp.dir, clock: time, watch: false, debounceMs: 1, maxWaitMs: 5 });
  root.start();
  const settings = new SettingsStore({ db: memoryDb(), bus: recorder.bus, clock: time, env, dataDir: temp.dir, root });
  settings.get();
  const disk = () => parseText(readFileSync(file, 'utf8')).data as Record<string, Record<string, unknown>>;
  const edit = (changes: Record<string, unknown>) => writeFileSync(file, JSON.stringify({ ...disk(), ...changes }));
  const events = () => recorder.of('settings.updated').length;
  const done = () => { settings.close(); root.stop(); temp.cleanup(); };
  return { file, settings, disk, edit, events, clear: () => { recorder.events.length = 0; }, done };
}

test('C: an edit that keeps size and modification time is not undone by an unrelated save', (t) => {
  const h = setup();
  t.after(h.done);
  h.settings.update({ profile: { name: 'Bea' } });
  const stamp = 1700000000;
  utimesSync(h.file, stamp, stamp);
  h.settings.fromDisk();
  writeFileSync(h.file, readFileSync(h.file, 'utf8').replace('"Bea"', '"Ada"'));
  utimesSync(h.file, stamp, stamp);
  h.settings.update({ ai: { taskSpendUsd: 20 } });
  assert.equal(h.disk().profile.name, 'Ada');
  assert.equal(h.settings.get().profile.name, 'Ada');
});

test('F: an edit taken over by an update that fails is announced once', (t) => {
  const h = setup();
  t.after(h.done);
  h.clear();
  h.edit({ notifications: { sound: false } });
  assert.throws(() => h.settings.update({ preferences: { theme: 'typo' as never } }));
  assert.equal(h.settings.get().notifications.sound, false);
  assert.equal(h.events(), 1, 'listeners hear the applied edit');
  h.settings.fromDisk(); // the watcher arrives later: nothing new
  assert.equal(h.events(), 1);
});

test('F: an update that takes over an edit and succeeds announces one combined event', (t) => {
  const h = setup();
  t.after(h.done);
  h.clear();
  h.edit({ notifications: { sound: false } });
  h.settings.update({ ai: { taskSpendUsd: 20 } });
  h.settings.fromDisk();
  assert.equal(h.events(), 1);
  assert.equal(h.settings.get().notifications.sound, false);
});

test('F: a failed save that took over nothing announces nothing', (t) => {
  const h = setup();
  t.after(h.done);
  h.clear();
  assert.throws(() => h.settings.update({ preferences: { theme: 'typo' as never } }));
  const blocked = `${h.file}.${process.pid}.tmp`; // a folder where the temporary file goes: the write fails
  mkdirSync(blocked);
  assert.throws(() => h.settings.update({ ai: { taskSpendUsd: 20 } }), /could not be saved/);
  rmdirSync(blocked);
  assert.equal(h.events(), 0);
});
