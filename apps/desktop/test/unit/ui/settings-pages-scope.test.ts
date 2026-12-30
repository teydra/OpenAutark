// The Settings pages follow the one scope table (shared/model/settings-scope.ts): a page of the PC changes only values of that
// PC, and on a phone or in a browser it stands under "Your PC", never as the phone's own (CEO 19.12.2026); one under "This user" only the person's, one under "This company" only the company's; About belongs
// to none and stands last (CEO 18.12.2026). The keys are read from the pages' own source, so a row on the wrong page fails;
// the two exceptions (a company's row beside what it belongs to; the person's sound and keyboard under the device they use,
// 27.12.2026) are named here and say whose they are where they stand.
// Owns: these assertions only. Never: a DOM or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scopeOf } from '../../../src/shared/model/settings-scope.ts';
import { SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';
import { pagesAt, resolveVisibleSection, SECTIONS, searchSections, settingsGroups } from '../../../src/ui/settings/sections.ts';
import type { SettingsScope } from '../../../src/shared/model/settings-pages.ts';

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
    source: read('settings/GeneralPage.tsx') + read('settings/PersonPrefs.tsx'),
    holds: ['notifications.sound', 'preferences.enterSends', 'preferences.theme'],
  },
  devices: { source: read('settings/DevicesGroup.tsx'), holds: [] },
  pc: {
    source: read('settings/PcBehavior.tsx') + part(callVoice, 'AudioPortGroup'),
    holds: ['calls.audioPort', 'notifications.computerUse', 'preferences.closeUnused', 'preferences.keepPcAwake', 'preferences.openAtLogin', 'preferences.wakeForWork'],
  },

  calendar: { source: read('settings/calendar-sources.tsx'), holds: ['calendar.googleClientId', 'calendar.microsoftClientId', 'day.workStart'] },
  meetings: { source: read('settings/MeetingsPage.tsx'), holds: ['meetings.addresses'] },
  models: { source: callVoice.replace(part(callVoice, 'AudioPortGroup'), '') + read('settings/voice-words.tsx') + read('settings/SpendGroup.tsx'), holds: ['ai.taskSpendUsd', 'voice.vocabulary'] },
  // its own save() names only the key inside "moonwalk"
  moonwalk: { source: read('settings/Moonwalk.tsx').replace(/\bsave\(\{ (\w+)/g, 'save({ moonwalk: { $1'), holds: ['moonwalk.instructions', 'moonwalk.minutes', 'moonwalk.model', 'moonwalk.panel', 'moonwalk.pointer', 'moonwalk.speed'] },
  skills: { source: read('settings/SkillsPage.tsx'), holds: ['library.publish'] },
};
/** settings.json lies on the PC: a key that counts for one device ('device', 'here') is the PC's, so a phone has none of its own there. */
const FITS: Readonly<Record<SettingsScope, readonly string[]>> = { device: [], pc: ['device', 'here'], user: ['user'], company: ['company'] };
/** The keys that stand on a page of another group, with whose they are. The company's own calendar app stands beside the
 *  Connect buttons it is used by, under a row that says it is the company's. The person's theme, keyboard, sound, ring
 *  tone, what else notifies and quiet hours stand under the device they use (CEO 27.12.2026, no Profile page), in a group that says they count everywhere. */
const ELSEWHERE: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  calendar: { 'calendar.googleClientId': 'company', 'calendar.microsoftClientId': 'company' },
  general: { 'notifications.sound': 'user', 'notifications.ringtone': 'user', 'notifications.pushFor': 'user', 'notifications.quietHours': 'user', 'preferences.enterSends': 'user', 'preferences.theme': 'user' },
};

test('the pages stand by whose they are – this device, this user, this company – and About is the very last', () => {
  assert.deepEqual(settingsGroups('pc').map((group) => group.title), ['This device', 'This user', 'This company']);
  assert.deepEqual(settingsGroups('away').map((group) => group.title), ['This browser', 'Your PC', 'This user', 'This company'], 'a narrow screen: This phone');
  assert.deepEqual(SECTIONS.map((section) => [section.id, section.scope]), [
    ['general', 'device'], ['pc', 'pc'], ['security', 'pc'], ['devices', 'device'],
    ['calendar', 'user'], ['meetings', 'user'],
    ['team', 'company'], ['models', 'company'], ['moonwalk', 'company'], ['skills', 'company'], ['secrets', 'company'], ['apps', 'company'], ['plugins', 'company'],
    ['about', undefined],
  ]);
  assert.deepEqual([...SETTINGS_PAGES], SECTIONS.map((section) => section.id), 'the router holds the same list in the same order');
  const nav = read('settings/SettingsNav.tsx');
  assert.ok(nav.indexOf('!section.scope') > nav.indexOf('settingsGroups().map('), 'a page without a group comes after the groups');
});

test('every page changes only settings of its own group', () => {
  for (const [page, { source, holds }] of Object.entries(PAGES)) {
    const group = SECTIONS.find((section) => section.id === page)?.scope;
    assert.ok(group, page);
    const keys = changed(source);
    for (const key of holds) assert.ok(keys.includes(key), `${page} holds ${key} (found: ${keys.join(', ')})`);
    for (const key of keys) {
      const named = ELSEWHERE[page]?.[key];
      const fits = named ? [named] : FITS[group];
      assert.ok(fits.includes(scopeOf(key) ?? ''), `${page} is "${group}", but ${key} is "${scopeOf(key)}"`);
    }
  }
  assert.match(PAGES.calendar!.source, /<Row label="Your own Google or Microsoft app" hint="For this company, instead of Autark's">/);
  assert.match(read('settings/PersonPrefs.tsx'), /<Group title="Preferences" hint=\{locked \? settingsLockNote\(\) : 'These count in all your companies'\}>/);
});

test('19.12.2026: a phone offers no setting of the PC as its own, and the PC none of a phone', () => {
  // every page of the phone's own group is checked above: none may be missing there
  const own = SECTIONS.filter((section) => section.scope === 'device').map((section) => section.id);
  for (const id of own) assert.ok(PAGES[id], `${id} stands in the phone's own group: its source belongs into PAGES`);
  assert.doesNotMatch(read('settings/GeneralPage.tsx'), /updateSettings|lib\/store/, 'General holds what the phone or browser keeps itself');
  assert.match(read('settings/Settings.tsx'), /general: \(\) => <><GeneralPage \/><PersonPrefs \/>\{PLACE === 'pc' && <PcPage \/>\}<\/>,\n  pc: PcPage,/);
  const PC_WORDS = ['start with windows', 'keep awake', 'audio port', 'speech models', 'desktop broker'];
  const at = (place: 'pc' | 'away', words: string) => searchSections(words, pagesAt(place)).map((section) => section.id);
  for (const words of PC_WORDS) {
    assert.ok(at('away', words).includes('pc') && !at('away', words).includes('general'), `${words}: the PC's page on a phone`);
    assert.ok(at('pc', words).includes('general'), `${words}: General in the PC's window`);
  }
  assert.deepEqual(at('away', 'phone audio'), ['general']);
  assert.deepEqual(at('pc', 'phone audio'), [], 'is no setting of the PC\'s window');
  assert.deepEqual(at('pc', 'hey autark'), ['general', 'moonwalk'], 'the PC switch and the spoken start');
  assert.deepEqual(at('away', 'hey autark'), ['pc', 'moonwalk'], 'the switch belongs to the PC, not the phone');
  for (const words of ['secrets', 'codex', 'theme']) assert.deepEqual(at('away', words), at('pc', words), `${words} counts for the whole account: the same everywhere`);
  assert.deepEqual(pagesAt('pc').map((section) => section.id), SECTIONS.map((section) => section.id).filter((id) => id !== 'pc'));
  assert.ok(pagesAt('pc').every((section) => section.scope !== 'pc'), 'in its own window the PC is this device');
  assert.equal(resolveVisibleSection('pc', () => true, 'pc').id, 'general', 'a link to the page opens General there');
  assert.equal(resolveVisibleSection('pc', () => true, 'away').id, 'pc');
  assert.equal(settingsPage('audio-port'), 'pc');
});

test('Security tells this PC from this company on it: who uses the PC and the agents switch above, the mode and its switch below', () => {
  const page = read('settings/SecurityPage.tsx');
  const pc = page.slice(page.indexOf('title={pcTitle(pc)}'), page.indexOf('title={`${company} on ${thePc}`}'));
  const from = page.indexOf('title={`${company} on ${thePc}`}');
  const company = page.slice(from, page.indexOf('<TrustGroups {...shown} />', from)); // 2.1.83: a member PC's section stands above
  assert.match(pc, /<AgentsHere \/>[\s\S]*name="pcUse"/);
  assert.doesNotMatch(pc, /<ModeRow|name="feedback"/);
  assert.match(company, /<ModeRow [\s\S]*name="feedback"/);
  assert.doesNotMatch(company, /<AgentsHere|name="pcUse"/);
  assert.equal(scopeOf('security.pcUse'), 'device');
  assert.equal(scopeOf('security.mode'), 'here');
});

test('there is no "Count my use" row (20.12.2026: every install counts), and the speech models of the PC are the last group of its rows', () => {
  assert.ok(!/COUNT_LABEL|Count my use/.test(read('settings/PersonPrefs.tsx')));
  const settings = read('settings/Settings.tsx');
  assert.match(settings, /return <><PcBehavior \/>\{can\('calls\.audioPort'\) && <AudioPortGroup \/>\}<SpeechModelRows \/><\/>;/);
  assert.equal(settings.split('<SpeechModelRows />').length, 2, 'on one page only');
});

test('the search finds each moved row on its new page and no row that is gone', () => {
  for (const words of ['theme', 'dark', 'enter sends', 'sound', 'notifications']) {
    assert.ok(ids(words).includes('general'), words);
    assert.ok(!ids(words).includes('profile'), words);
  }
  for (const words of ['remove model', 'parakeet']) {
    assert.ok(ids(words).includes('pc'), words);
    assert.ok(!ids(words).includes('models'), words);
  }
  assert.ok(ids('speech models').includes('pc'));
  assert.ok(ids('speech model').includes('models'), 'which model hears speech is still chosen on Models');
  assert.deepEqual(ids('auto-download'), [], 'updates have no such switch any more');
  assert.equal(settingsPage('notifications'), 'general');
  assert.equal(settingsPage('profile'), 'general', 'a kept link to the Profile page opens This device');
});

test('a connection shows its maker\'s mark, a key or a server its own sign', () => {
  const row = read('settings/AccountRow.tsx');
  assert.match(row, /const icon = cli \? <EngineIcon provider=\{account\.provider\} size=\{16\} \/> : <Icon name=\{account\.auth === 'api_key' \|\| account\.auth === 'env' \? 'key' : 'plugs'\} size=\{16\} \/>;/);
  assert.equal(row.match(/label=\{<>\{icon\}<span>\{title\}<\/span>/g)?.length, 2);
});
