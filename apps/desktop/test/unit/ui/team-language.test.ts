import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { searchSections } from '../../../src/ui/settings/sections.ts';
import { teamLanguageControl } from '../../../src/ui/settings/team-language.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

test('Team language loads English and keeps both existing choices', () => {
  const control = teamLanguageControl({ ai: { language: 'english' } }, false, () => assert.fail('unexpected save'));
  assert.equal(control.value, 'english');
  assert.deepEqual(control.options, [
    { value: 'same', label: 'Same as with you' },
    { value: 'english', label: 'English inside the team' },
  ]);
  control.onChange('english');
});

test('an editor can persist Team language across a restart without changing parts at once', (t) => {
  const temp = tempDir();
  const db = memoryDb();
  const open = () => new SettingsStore({
    db, dataDir: temp.dir, bus: recordingBus().bus, clock: clock(), env: { locale: 'en-US', timezone: 'UTC' },
  });
  let store = open();
  t.after(() => { store.close(); temp.cleanup(); });
  store.update({ ai: { partsAtOnce: 4 } });
  const control = teamLanguageControl(store.get(), false, (patch) => {
    assert.deepEqual(patch, { ai: { language: 'english' } });
    store.update(patch);
  });
  assert.equal(control.value, 'same');
  assert.equal(control.disabled, false);
  control.onChange('english');
  store.close();
  store = open();
  assert.deepEqual(store.get().ai, { language: 'english', partsAtOnce: 4 });
});

test('noneditors see the saved choice disabled and cannot save through the callback', () => {
  const control = teamLanguageControl({ ai: { language: 'english' } }, true, () => assert.fail('locked save'));
  assert.equal(control.value, 'english');
  assert.equal(control.disabled, true);
  control.onChange('same');
});

test('General alone exposes the gated control and AI keeps the language text editor', () => {
  const page = (name: string) => readFileSync(new URL(`../../../src/ui/settings/${name}Page.tsx`, import.meta.url), 'utf8');
  const general = page('General');
  const ai = page('Ai');
  assert.equal((general.match(/<Segmented label="Team language"/g) ?? []).length, 1);
  assert.match(general, /can\('texts.company'\) && \(\s*<Row label="Team language">/);
  assert.match(general, /const locked = !canEditOwnerSettings\(\)/);
  assert.match(general, /teamLanguageControl\(value, locked,[^}]*updateSettings\(patch\)/);
  assert.doesNotMatch(ai, /label="Team language"|teamLanguageControl/);
  assert.ok(ai.includes("block('language')"));
});

test('Team language searches find General and language instructions still find AI', () => {
  for (const query of ['Team language', 'Same as with you', 'English inside the team']) {
    assert.deepEqual(searchSections(query).map(({ id }) => id), ['general'], query);
  }
  assert.deepEqual(searchSections('language instructions').map(({ id }) => id), ['ai']);
});
