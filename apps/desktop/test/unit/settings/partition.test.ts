// Owns: synthetic JSONC proofs of the settings homes preview. Never: loads a settings file or starts a store.

import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { parseText, previewSettingsHomes, SECTIONS, type KeyDef } from '../../../src/runtime/settings/schema.ts';
import { partitionSettings, recomposeSettings } from '../../../src/shared/settings/partition.ts';

function preview(text: string) {
  const { partition } = previewSettingsHomes(text);
  assert.ok(partition);
  assert.deepEqual(recomposeSettings(partition, SECTIONS), parseText(text).data);
  return partition;
}

test('raw JSONC preview separates fields within sections and retains explicit values', () => {
  const parts = preview(`{
    // Invented settings with defaults, nulls and unknown siblings
    "$schema": "./settings.schema.json",
    "preferences": { "theme": "system", "openAtLogin": false, "keepPcAwake": null,
      "sidebarWidth": 288, "future": ["//literal", false], },
    "routing": { "costMode": "balanced", "allowPaidFallback": false },
    "lifecycle": { "retention": { "traceDays": 0, "historyDays": 2, "extra": {} } },
    "providers": { "example": { "theme": "dark" } },
    "future": /* untouched */ { "openAtLogin": true },
  }`);
  assert.deepEqual(parts, {
    company: {},
    user: { preferences: { theme: 'system' } },
    device: { preferences: { openAtLogin: false, keepPcAwake: null } },
    unresolved: {
      $schema: './settings.schema.json',
      preferences: { sidebarWidth: 288, future: ['//literal', false] },
      routing: { costMode: 'balanced', allowPaidFallback: false },
      lifecycle: { retention: { traceDays: 0, historyDays: 2, extra: {} } },
      providers: { example: { theme: 'dark' } },
      future: { openAtLogin: true },
    },
  });
});

test('every schema leaf except the three proposed preferences stays unresolved', () => {
  function sample(keys: readonly KeyDef[]): Record<string, unknown> {
    return Object.fromEntries(keys.map((def) => [def.key, def.keys ? sample(def.keys) : null]));
  }
  const raw = Object.fromEntries(SECTIONS.map((section) => [section.key, sample(section.keys)]));
  const { company, user, device } = preview(JSON.stringify(raw));
  assert.deepEqual(company, {});
  assert.deepEqual(user, { preferences: { theme: null } });
  assert.deepEqual(device, { preferences: { openAtLogin: null, keepPcAwake: null } });
});

test('literal keys, empty containers and unexpected section shapes stay unresolved', () => {
  for (const text of [
    '{"preferences.theme":1,"preferences":{"__proto__":null,"constructor":0,"toString":""},"__proto__":{"theme":1}}',
    '{"preferences":{},"lifecycle":{"retention":{}},"routing":null}',
    '{"preferences":[{"theme":"dark"}],"lifecycle":{"retention.traceDays":1},"routing":false}',
    '// empty',
  ]) {
    assert.deepEqual(preview(text), { company: {}, user: {}, device: {}, unresolved: parseText(text).data });
  }
});

test('preview forwards parser errors without a partial partition', () => {
  for (const text of ['{"preferences":', '[]', 'null']) {
    assert.deepEqual(previewSettingsHomes(text), { whole: parseText(text).whole });
  }
});

test('only explicit homes on the leaf itself count', () => {
  const inherited = Object.assign(Object.create({ home: 'company' }), { key: 'example' });
  assert.deepEqual(partitionSettings({ example: false }, [inherited]).unresolved, { example: false });
});

test('recomposition rejects overlapping fields even within shared sections', () => {
  const parts = preview('{"preferences":{"theme":""}}');
  parts.device.preferences = { theme: null };
  assert.throws(() => recomposeSettings(parts, SECTIONS), /Conflicting settings key: theme/);
});

test('disjoint object contents cannot mask duplicate ownership of a leaf', () => {
  for (const key of ['theme', 'invented', '__proto__']) {
    const parts = preview(JSON.stringify({ preferences: { [key]: { a: 1 } } }));
    parts.device.preferences = { [key]: { b: 2 } };
    assert.throws(() => recomposeSettings(parts, SECTIONS), { message: `Conflicting settings key: ${key}` });
  }
});

test('free sections, unknown objects and explicit empty sections cannot be merged', () => {
  for (const key of ['providers', 'future', 'preferences']) {
    const parts = preview(JSON.stringify({ [key]: key === 'preferences' ? {} : { a: 1 } }));
    parts.device[key] = { b: 2 };
    assert.throws(() => recomposeSettings(parts, SECTIONS), { message: `Conflicting settings key: ${key}` });
  }
});

test('recomposition follows declared nested containers down to the conflicting leaf', () => {
  const parts = preview('{"lifecycle":{"retention":{"first":0}}}');
  parts.device.lifecycle = { retention: { second: 1 } };
  assert.deepEqual(recomposeSettings(parts, SECTIONS), { lifecycle: { retention: { first: 0, second: 1 } } });
  parts.device.lifecycle = { retention: { first: 1 } };
  assert.throws(() => recomposeSettings(parts, SECTIONS), /Conflicting settings key: first/);
});
