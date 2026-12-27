// Round 55 A + D: a section the store holds back stays what it was. A: the AI section last applied survives a restart
// when the file's AI section is rejected (never over a valid edit or an explicit reset). D: a save that fails keeps
// the sections still held for repair, so a later save writes them back as they were.
// The same for how long old work is kept: whoever chose "keep everything" finds nothing cleaned up because the file broke.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { parseText } from '../../../src/runtime/settings/schema.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { ROOT_SETTINGS } from '../../../src/runtime/root/layout.ts';
import { retentionOf } from '../../../src/shared/model/lifecycle.ts';
import { aiOf } from '../../../src/shared/model/system.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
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
  /** What an older version that ran in between leaves: its own default (`said`) above the days, `count` when they were chosen there, and its record written anew with the two sections it knows. */
  const older = (count?: number, said = 90) => {
    const text = readFileSync(file, 'utf8').replace(/Default: 30(\n\s*"traceDays": )(\d+)/, (_all, between, now) => `Default: ${said}${between}${count ?? now}`);
    assert.match(text, new RegExp(`Default: ${said}\\n\\s*"traceDays": ${count ?? '\\d+'}\\b`));
    writeFileSync(file, text);
    new KvRepo(db).set('settings.security', 'applied', { security: null, ai: null }, 1);
  };
  /** Only older versions ran here: no days were recorded. */
  const noDays = () => { new KvRepo(db).delete('settings.lifecycle', 'applied'); };
  const done = () => { settings.close(); root.stop(); temp.cleanup(); };
  return { db, file, disk, edit, restart, older, noDays, done, store: () => settings };
}

const limit = (s: SettingsStore): number => aiOf(s.get()).taskSpendUsd;
const days = (s: SettingsStore): number => retentionOf(s.get()).traceDays;
const EVERYTHING = { lifecycle: { retention: { traceDays: 0 } } };

test('A: a rejected AI section keeps the last applied values across a restart and stays held for correction', (t) => {
  const h = setup();
  t.after(h.done);
  h.store().update({ ai: { taskSpendUsd: 20 } });
  h.edit({ ai: { taskSpendUsd: -1 } });
  assert.equal(limit(h.store()), 20);
  const again = h.restart();
  assert.equal(limit(again), 20, 'the threshold is still the last good one after a restart');
  assert.deepEqual(again.held(), ['ai']);
  assert.equal(h.disk().ai.taskSpendUsd, -1, 'the text to correct stays in the file');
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

for (const [how, text] of [['a file that is no JSON', '{ "lifecycle": '], ['a part that is not valid', JSON.stringify({ lifecycle: { retention: { traceDays: -5 } } })]] as const) {
  test(`keep everything: ${how} says nothing about old work, and the choice outlives a restart and a later save`, (t) => {
    const h = setup();
    t.after(h.done);
    h.store().update(EVERYTHING);
    assert.ok(h.store().applies('lifecycle'));
    writeFileSync(h.file, text);
    const again = h.restart();
    assert.equal(days(again), 0, 'what was chosen last, not the default days');
    assert.equal(again.applies('lifecycle'), false, 'it only stands in: whoever deletes waits');
    writeFileSync(h.file, text);
    h.store().fromDisk();
    assert.equal(h.store().applies('lifecycle'), false, 'the same while the app runs');
    h.store().update({ preferences: { theme: 'dark' } });
    assert.equal(days(h.restart()), 0, 'saving something else puts no default in its place');
    h.store().update({ lifecycle: { retention: { traceDays: 45 } } }); // chosen anew
    assert.ok(h.store().applies('lifecycle'));
    assert.equal(days(h.restart()), 45);
  });
}

test('keep everything: another part that is not valid holds the clean-up back for its own part only', (t) => {
  const h = setup();
  t.after(h.done);
  h.edit({ preferences: { theme: 'typo' } });
  assert.deepEqual([h.store().applies('preferences'), h.store().applies('lifecycle')], [false, true]);
});

test('the days for old work: with a broken file and nothing recorded yet nobody may delete by them', (t) => {
  const h = setup();
  t.after(h.done);
  h.older();
  h.noDays();
  writeFileSync(h.file, '{');
  const again = h.restart();
  assert.deepEqual([days(again), again.applies('lifecycle')], [30, false]);
  writeFileSync(h.file, JSON.stringify(EVERYTHING)); // repaired
  again.fromDisk();
  assert.deepEqual([days(again), again.applies('lifecycle')], [0, true]);
});

test('the days for old work: an edit or a reset while the app was closed counts, not what was recorded', (t) => {
  const h = setup();
  t.after(h.done);
  h.store().update(EVERYTHING);
  writeFileSync(h.file, JSON.stringify({ ...h.disk(), lifecycle: { retention: { traceDays: 12 } } }));
  assert.equal(days(h.restart()), 12);
  writeFileSync(h.file, JSON.stringify({ ...h.disk(), lifecycle: null }));
  assert.deepEqual([days(h.restart()), h.store().applies('lifecycle')], [30, true]);
});

test('the days for old work: a number an older version may have written counts only once the file could be brought up to date', (t) => {
  const h = setup();
  t.after(h.done);
  const now = readFileSync(h.file, 'utf8');
  const says = (said: number, count: number) => {
    h.noDays();
    const text = now.replace(/(Default: )30(\n\s*"traceDays": )30/, (_all, before, between) => `${before}${said}${between}${count}`);
    writeFileSync(h.file, `${text}\n\n`); // not as the app would write it, so it wants to
  };
  const blocked = `${h.file}.${process.pid}.tmp`; // a folder where the temporary file goes: nothing can be written
  mkdirSync(blocked);
  for (const [said, count, counts] of [[90, 0, true], [0, 0, true], [90, 90, false], [90, 45, true], [30, 0, true], [30, 30, true]] as const) {
    says(said, count);
    assert.equal(h.restart().applies('lifecycle'), counts, `${count} under "Default: ${said}"`);
  }
  says(90, 90);
  assert.equal(h.restart().applies('lifecycle'), false);
  assert.equal(h.restart().applies('lifecycle'), false, 'a guess is not recorded: the next start does not take it for settled');
  rmdirSync(blocked);
  assert.deepEqual([days(h.restart()), h.store().applies('lifecycle')], [30, true], 'written: from here on it says the new default');
  h.edit(EVERYTHING);
  assert.deepEqual([days(h.restart()), h.store().applies('lifecycle')], [0, true]);
});

/** The default the comment above the days names, and the days. */
const says = (file: string): string | undefined => /Default: (\d+)[^\n]*\n\s*"traceDays": (\d+)/.exec(readFileSync(file, 'utf8'))?.slice(1).join(' ');

for (const count of [0, 90]) {
  test(`the days for old work: a ${count} chosen in this version stays after a step back to an older one, and with an older copy of the file`, (t) => {
    const h = setup();
    t.after(h.done);
    h.store().update({ lifecycle: { retention: { traceDays: count } } });
    const stays = [count, true, `30 ${count}`];
    h.older();
    assert.deepEqual([days(h.restart()), h.store().applies('lifecycle'), says(h.file)], stays);
    h.older(); // an older copy put in place while the app runs
    h.store().fromDisk();
    assert.deepEqual([days(h.store()), h.store().applies('lifecycle'), says(h.file)], stays);
    h.older();
    h.noDays(); // even without a record, a zero still means keep
    const expected = count === 0 ? 0 : 30;
    assert.deepEqual([days(h.restart()), says(h.file)], [expected, `30 ${expected}`]);
  });
}

for (const [count, said] of [[0, 90], [90, 90], [0, 0]] as const) {
  test(`the days for old work: the old default goes once, at the update; a ${count} under "Default: ${said}" after that stays`, (t) => {
    const h = setup();
    t.after(h.done);
    const stays = [count, true, `30 ${count}`];
    for (const here of [30, 45]) { // never chosen in this version, and another number chosen
      h.store().update({ lifecycle: { retention: { traceDays: here } } });
      h.older(count, said); // chosen in an older version that ran in between, or that version's file put back
      assert.deepEqual([days(h.restart()), h.store().applies('lifecycle'), says(h.file)], stays, `after ${here}, at a start`);
      h.store().update({ lifecycle: { retention: { traceDays: here } } });
      h.older(count, said);
      h.store().fromDisk();
      assert.deepEqual([days(h.store()), h.store().applies('lifecycle'), says(h.file)], stays, `after ${here}, while the app runs`);
      assert.equal(days(h.restart()), count);
    }
  });
}

test('the days for old work: never chosen, a step back and forward leaves the default', (t) => {
  const h = setup();
  t.after(h.done);
  h.older();
  assert.deepEqual([days(h.restart()), h.store().applies('lifecycle'), says(h.file)], [30, true, '30 30']);
});

test('the days for old work: a choice is recorded before settings.json says it, and not when the file could not be saved', (t) => {
  const h = setup();
  t.after(h.done);
  h.store().update({ lifecycle: { retention: { traceDays: 45 } } });
  const recorded = () => new KvRepo(h.db).get('settings.lifecycle', 'applied');
  const before = recorded();
  assert.deepEqual(before, { lifecycle: { retention: { traceDays: 45 } } });
  const blocked = `${h.file}.${process.pid}.tmp`; // a folder where the temporary file goes: nothing can be written
  mkdirSync(blocked);
  assert.throws(() => h.store().update(EVERYTHING), /could not be saved/);
  assert.deepEqual([recorded(), days(h.store())], [before, 45]);
  rmdirSync(blocked);
  const plain = h.db.tx;
  h.db.tx = () => { throw new Error('the app ends here'); }; // settings.json is written, what follows is not
  h.store().update(EVERYTHING);
  h.db.tx = plain;
  h.older();
  assert.deepEqual([days(h.restart()), h.store().applies('lifecycle')], [0, true]);
});

test('an edit with the same size and timestamp stops cleanup until applied; a missing file cannot authorize it', (t) => {
  const h = setup();
  t.after(h.done);
  const old = readFileSync(h.file, 'utf8');
  const same = new Date('2026-01-02T03:04:05Z');
  utimesSync(h.file, same, same);
  h.store().fromDisk();
  assert.ok(h.store().applies('lifecycle'));
  writeFileSync(h.file, old.replace('"traceDays": 30', '"traceDays":  0'));
  utimesSync(h.file, same, same);
  assert.equal(days(h.store()), 30, 'the watcher has not yet applied the edit');
  assert.equal(h.store().applies('lifecycle'), false);
  assert.equal(days(h.store()), 30, 'checking did not take over settings inside a cleanup');
  h.store().fromDisk();
  assert.equal(days(h.store()), 0);
  assert.ok(h.store().applies('lifecycle'));
  h.store().update({ lifecycle: { retention: { traceDays: 30 } } });
  assert.ok(h.store().applies('lifecycle'));
  rmSync(h.file);
  assert.equal(h.store().applies('lifecycle'), false);
});
