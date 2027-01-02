// The settings as settings/schema.ts describes them and as the app takes them: known keys, options and both ends of a range are
// accepted, the value just outside is refused, and the defaults named are the ones the app starts with.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { pcOf } from '../../../src/runtime/settings/read.ts';
import { SECTIONS, defaultOf, type KeyDef } from '../../../src/runtime/settings/schema.ts';
import { checkPatchShape } from '../../../src/runtime/settings/validate.ts';
import { clock, recordingBus } from '../store/helpers.ts';
import { MAX_SCOPE_ITEMS, securityDefaults } from '../../../src/shared/model/security-settings.ts';

const env = { locale: 'de-DE', timezone: 'Europe/Berlin' };
const defaults = defaultSettings(env);
const pc = pcOf(defaults);
const store = () => new SettingsStore({ bus: recordingBus().bus, clock: clock(), env });

/** Every leaf key with its patch (`value` put at its place). */
function leaves(): Array<{ path: string; def: KeyDef; patch: (value: unknown) => Record<string, unknown> }> {
  const out: Array<{ path: string; def: KeyDef; patch: (value: unknown) => Record<string, unknown> }> = [];
  for (const section of SECTIONS) {
    for (const def of section.keys) {
      if (!def.keys) { out.push({ path: `${section.key}.${def.key}`, def, patch: (value) => ({ [section.key]: { [def.key]: value } }) }); continue; }
      for (const inner of def.keys) out.push({ path: `${section.key}.${def.key}.${inner.key}`, def: inner, patch: (value) => ({ [section.key]: { [def.key]: { [inner.key]: value } } }) });
    }
  }
  return out;
}

test('every defined key is a known key; every option and both range ends are accepted, just outside is refused', () => {
  for (const section of SECTIONS) for (const def of section.keys) checkPatchShape({ [section.key]: { [def.key]: null } });
  for (const { path, def, patch } of leaves()) {
    if (def.type === 'array' && def.options) store().update(patch(def.options) as never);
    else for (const option of def.options ?? []) store().update(patch(option) as never);
    if (def.type === 'integer') {
      store().update(patch(def.min) as never);
      store().update(patch(def.max) as never);
      assert.throws(() => store().update(patch(def.min! - 1) as never), new RegExp(path.replace(/\./g, '\\.')), path);
      assert.throws(() => store().update(patch(def.max! + 1) as never), new RegExp(path.replace(/\./g, '\\.')), path);
    }
  }
});

test('2.1.100: routing.notes takes one line of text per model, one can be taken out alone, and anything else is refused', () => {
  const settings = store();
  settings.update({ routing: { notes: { 'Claude Opus 5.6': 'for code', 'openai/gpt-6.3-astra': 'for songs' } } });
  settings.update({ routing: { notes: { 'Claude Opus 5.6': null } } } as never);
  assert.deepEqual(settings.get().routing.notes, { 'openai/gpt-6.3-astra': 'for songs' });
  for (const notes of ['text', ['text'], { a: '' }, { a: '  ' }, { a: 7 }, { a: 'two\nlines' }, { a: 'x'.repeat(201) }, { ' ': 'text' }, Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`m${i}`, 'text']))]) {
    assert.throws(() => settings.update({ routing: { notes } } as never), /routing\.notes/, JSON.stringify(notes).slice(0, 40));
  }
  assert.deepEqual(settings.get().routing.notes, { 'openai/gpt-6.3-astra': 'for songs' }, 'a refused one changes nothing');
  settings.update({ routing: { notes: null } } as never);
  assert.equal(settings.get().routing.notes, undefined, 'none by default');
});

test('the defaults the comments name are the defaults the app starts with', () => {
  for (const section of SECTIONS) {
    const actual = (defaults as unknown as Record<string, Record<string, unknown> | undefined>)[section.key];
    assert.equal(actual === undefined, Boolean(section.optional), `${section.key}: optional sections have no defaults`);
    for (const def of section.keys) if (actual && !def.keys) assert.deepEqual(actual[def.key], defaultOf(def, pc), `${section.key}.${def.key}`);
  }
  assert.equal(SECTIONS[0].keys.some((def) => def.key === 'language'), false, 'CEO 20.12.2026: no language setting');
});

for (const key of ['deviceUse', 'companyNote'] as const) {
  test(`profile.${key}: no initial advice, multiline text up to 4000 characters and explicit reset`, () => {
    const s = store();
    const set = (value: unknown) => s.update({ profile: { [key]: value } } as never).profile[key];
    assert.equal(s.get().profile[key], '');
    assert.equal(set('Phone: shared\r\nLaptop: mine'), 'Phone: shared\nLaptop: mine');
    assert.equal(set('x'.repeat(4000))?.length, 4000);
    for (const value of ['x'.repeat(4001), 'bell \u0007', 'lone\rreturn', 42]) {
      assert.throws(() => set(value), new RegExp(`profile\\.${key}`));
    }
    assert.equal(set(null), '');
  });
}

test('owner 19.11.2026: the section security starts as Trust AI mode; lists take absolute folders and app names, each once', () => {
  assert.deepEqual(defaults.security, securityDefaults('trust'));
  assert.ok(!('pcAccess' in defaults.profile) && !('forEveryAgent' in defaults.profile), 'the two old keys are gone');
  assert.throws(() => checkPatchShape({ profile: { pcAccess: 'careful' } }), /profile\.pcAccess/);
  const s = store();
  const secure = s.update({ security: { ...securityDefaults('secure'), readFolders: [' C:\\Users\\Ada\\Docs\\ ', 'C:\\Users\\Ada\\Docs', '/home/ada/notes/', 'D:\\'], computerApps: ['Excel.EXE', 'excel', ' Chrome '] } }).security!;
  assert.equal(secure.mode, 'secure');
  assert.deepEqual(secure.readFolders, ['C:\\Users\\Ada\\Docs', '/home/ada/notes', 'D:\\'], 'trimmed, no trailing separator but a root, once');
  assert.deepEqual(secure.computerApps, ['excel', 'chrome'], 'lower case, without .exe, once');
  assert.throws(() => s.update({ security: { writeFolders: ['Documents'] } }), /security\.writeFolders/, 'a relative folder');
  assert.throws(() => s.update({ security: { readFolders: Array.from({ length: MAX_SCOPE_ITEMS + 1 }, (_, i) => `C:\\f${i}`) } }), /security\.readFolders/);
  assert.throws(() => s.update({ security: { computer: 'all' as never } }), /security\.computer/);
  assert.throws(() => s.update({ security: { mode: 'paranoid' as never } }), /security\.mode/);
  assert.throws(() => s.update({ security: { computerApps: ['ex\u0007cel'] } }), /security\.computerApps/);
  assert.equal(s.update({ security: { money: 'ask' } }).security?.readFolders.length, 3, 'a patch of one switch keeps the lists');
  assert.equal(s.update({ security: { mode: null as never } }).security?.mode, 'trust', 'null: the default');
});
