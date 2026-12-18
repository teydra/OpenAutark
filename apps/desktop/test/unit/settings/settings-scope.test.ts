// Every setting has exactly one declared scope (shared/model/settings-scope.ts), and the table names no key that is gone.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS } from '../../../src/runtime/settings/schema.ts';
import { KEPT_PER_COMPANY, SETTINGS_SCOPE, scopeOf, sharedHere } from '../../../src/shared/model/settings-scope.ts';

const SCOPES = ['company', 'user', 'device', 'here'];

test('every key of settings.json has a scope', () => {
  for (const section of SECTIONS) {
    if (section.free) { assert.ok(SCOPES.includes(scopeOf(section.key) ?? ''), section.key); continue; }
    for (const def of section.keys) assert.ok(SCOPES.includes(scopeOf(`${section.key}.${def.key}`) ?? ''), `${section.key}.${def.key} has no scope`);
  }
});

test('the table names only keys settings.json has', () => {
  const sections = new Map(SECTIONS.map((section) => [section.key as string, section]));
  for (const [name, entry] of Object.entries(SETTINGS_SCOPE)) {
    const section = sections.get(name);
    assert.ok(section, `${name} is no section`);
    if (typeof entry === 'string') continue;
    const known = new Set(section.keys.map((def) => def.key));
    for (const key of Object.keys(entry)) assert.ok(known.has(key), `${name}.${key} is no key`);
  }
});

test('a company\'s own calendar app and its secret are the company\'s: its connected calendars hang on them', () => {
  for (const key of ['googleClientId', 'googleSecretId', 'microsoftClientId']) {
    assert.equal(scopeOf(`calendar.${key}`), 'company', key);
    assert.equal(sharedHere(`calendar.${key}`), false, key);
  }
});

test('what each company keeps for itself is the person\'s, and is not shared on the PC', () => {
  for (const path of Object.keys(KEPT_PER_COMPANY)) {
    assert.equal(scopeOf(path), 'user', path);
    assert.equal(sharedHere(path), false, path);
  }
  assert.equal(sharedHere('preferences.openAtLogin'), true);
  assert.equal(sharedHere('preferences.theme'), true);
  assert.equal(sharedHere('security.mode'), false);
  assert.equal(sharedHere('profile.company'), false);
  assert.equal(scopeOf('preferences.nothing'), undefined);
  assert.equal(scopeOf('constructor'), undefined);
});
