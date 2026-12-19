// The Settings pages follow the one scope table (shared/model/settings-scope.ts): a page under "This device" changes only
// values of this PC, one under "This user" only the person's, one under "This company" only the company's; About belongs
// to none and stands last (CEO 18.12.2026). The keys are read from the pages' own source, so a row on the wrong page fails;
// the one exception (a company's row beside what it belongs to) is named here and says whose it is in its row.
// Owns: these assertions only. Never: a DOM or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scopeOf } from '../../../src/shared/model/settings-scope.ts';
import { SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';
import { SCOPES, SECTIONS, searchSections, type SettingsScope } from '../../../src/ui/settings/sections.ts';

const read = (file: string): string => readFileSync(new URL(`../../../src/ui/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ids = (text: string): string[] => searchSections(text).map((section) => section.id);

/** A component of a file: from its declaration to the closing brace at the line start. */
function part(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n}', start));
}

/** The settings keys a source changes, as 'section.key'. */
function changed(source: string): string[] {
  const found = new Set<string>();
  for (const [, section, key] of source.matchAll(/(?:updateSettings|save)\(\{\s*(\w+): \{ (\w+)/g)) found.add(`${section}.${key}`);
  for (const [, key] of source.matchAll(/setPrefs\(\{ (\w+)/g)) found.add(`preferences.${key}`);
  for (const [, key] of source.matchAll(/setNotes\(\{ (\w+)/g)) found.add(`notifications.${key}`);
  for (const [, key] of source.matchAll(/setVoice\(\{ (\w+)/g)) found.add(`voice.${key}`);
  for (const [, key] of source.matchAll(/field="(avatarFileId|logoFileId)"/g)) found.add(`profile.${key}`);
  return [...found].sort();
}

const callVoice = read('settings/CallVoice.tsx');
const PAGES: Readonly<Record<string, { source: string; holds: string[] }>> = {
  general: {
    source: read('settings/GeneralPage.tsx') + part(callVoice, 'AudioPortGroup'),
    holds: ['ai.memoryGb', 'calls.audioPort', 'notifications.computerUse', 'preferences.closeUnused', 'preferences.keepPcAwake', 'preferences.openAtLogin', 'preferences.wakeForWork'],
  },
  profile: {
    source: part(read('settings/ProfilePage.tsx'), 'OwnRows') + part(read('settings/ProfilePage.tsx'), 'ProfilePage'),
    holds: ['notifications.sound', 'preferences.enterSends', 'preferences.theme', 'profile.avatarFileId', 'profile.name', 'usage.count'],
  },
  calendar: { source: read('settings/calendar-sources.tsx'), holds: ['calendar.googleClientId', 'calendar.microsoftClientId', 'day.workStart'] },
  meetings: { source: read('settings/MeetingsPage.tsx'), holds: ['meetings.addresses'] },
  models: { source: callVoice.replace(part(callVoice, 'AudioPortGroup'), '') + read('settings/voice-words.tsx'), holds: ['voice.vocabulary'] },
  skills: { source: read('settings/SkillsPage.tsx'), holds: ['library.publish'] },
};
const FITS: Readonly<Record<SettingsScope, readonly string[]>> = { device: ['device', 'here'], user: ['user'], company: ['company'] };
/** The company's own calendar app stands beside the Connect buttons it is used by, under a row that says it is the company's. */
const COMPANYS: Readonly<Record<string, readonly string[]>> = { calendar: ['calendar.googleClientId', 'calendar.microsoftClientId'] };

test('the pages stand by whose they are – this device, this user, this company – and About is the very last', () => {
  assert.deepEqual(SCOPES.map((scope) => scope.id), ['device', 'user', 'company']);
  assert.deepEqual(SECTIONS.map((section) => [section.id, section.scope]), [
    ['general', 'device'], ['security', 'device'], ['devices', 'device'],
    ['profile', 'user'], ['calendar', 'user'], ['meetings', 'user'],
    ['team', 'company'], ['models', 'company'], ['skills', 'company'], ['secrets', 'company'], ['apps', 'company'],
    ['about', undefined],
  ]);
  assert.deepEqual([...SETTINGS_PAGES], SECTIONS.map((section) => section.id), 'the router holds the same list in the same order');
  const nav = read('settings/SettingsNav.tsx');
  assert.ok(nav.indexOf('!section.scope') > nav.indexOf('SCOPES.map('), 'a page without a group comes after the groups');
});

test('every page changes only settings of its own group', () => {
  for (const [page, { source, holds }] of Object.entries(PAGES)) {
    const group = SECTIONS.find((section) => section.id === page)?.scope;
    assert.ok(group, page);
    const keys = changed(source);
    for (const key of holds) assert.ok(keys.includes(key), `${page} holds ${key} (found: ${keys.join(', ')})`);
    for (const key of keys) {
      const fits = COMPANYS[page]?.includes(key) ? ['company'] : FITS[group];
      assert.ok(fits.includes(scopeOf(key) ?? ''), `${page} is "${group}", but ${key} is "${scopeOf(key)}"`);
    }
  }
  assert.match(PAGES.calendar!.source, /<Row label="Your own Google or Microsoft app" hint="For this company, instead of Autark's">/);
});

test('Security tells this PC from this company on it: who uses the PC and the agents switch above, the mode and its switch below', () => {
  const page = read('settings/SecurityPage.tsx');
  const pc = page.slice(page.indexOf('title={pc ?'), page.indexOf('on this PC`}'));
  const company = page.slice(page.indexOf('on this PC`}'), page.indexOf('<TrustGroups {...shown} />'));
  assert.match(pc, /<AgentsHere \/>[\s\S]*name="pcUse"/);
  assert.doesNotMatch(pc, /<ModeRow|name="feedback"/);
  assert.match(company, /<ModeRow [\s\S]*name="feedback"/);
  assert.doesNotMatch(company, /<AgentsHere|name="pcUse"/);
  assert.equal(scopeOf('security.pcUse'), 'device');
  assert.equal(scopeOf('security.mode'), 'here');
});

test('"Count my use" is the last row of Profile, and the speech models of this PC are the last group of General', () => {
  const profile = part(read('settings/ProfilePage.tsx'), 'ProfilePage');
  assert.equal(profile.lastIndexOf('<Row label='), profile.indexOf('<Row label={COUNT_LABEL}'));
  const settings = read('settings/Settings.tsx');
  assert.match(settings, /general: \(\) => <><GeneralPage \/>\{can\('calls\.audioPort'\) && <AudioPortGroup \/>\}<SpeechModelRows \/><\/>,/);
  assert.equal(settings.split('<SpeechModelRows />').length, 2, 'on one page only');
});

test('the search finds each moved row on its new page and no row that is gone', () => {
  for (const words of ['theme', 'dark', 'enter sends', 'sound', 'notifications']) {
    assert.ok(ids(words).includes('profile'), words);
    assert.ok(!ids(words).includes('general'), words);
  }
  for (const words of ['remove model', 'parakeet']) {
    assert.ok(ids(words).includes('general'), words);
    assert.ok(!ids(words).includes('models'), words);
  }
  assert.ok(ids('speech models').includes('general'));
  assert.ok(ids('speech model').includes('models'), 'which model hears speech is still chosen on Models');
  assert.deepEqual(ids('auto-download'), [], 'updates have no such switch any more');
  assert.equal(settingsPage('notifications'), 'profile');
});

test('a connection shows its maker\'s mark, a key or a server its own sign', () => {
  const row = read('settings/AccountRow.tsx');
  assert.match(row, /label=\{<>\{cli \? <EngineIcon provider=\{account\.provider\} size=\{16\} \/> : <Icon name=\{account\.auth === 'api_key' \|\| account\.auth === 'env' \? 'key' : 'plugs'\} size=\{16\} \/>\}<span>\{title\}<\/span>/);
});
