// Settings search (ui/settings/sections.ts searchSections): the words of rows that are still on a page find it. F20
// (16.11.2026): what a page holds finds it too (settings-words.ts – a secret's or an app's name; a page this session may not use stays out, and only the lists it
// may call load), the open page's rows that hold every word get their words marked (search-marks.ts), and a settings page on
// the phone carries the settings search in its top row instead of the palette (shell/views.ts).
// Owns: these assertions only. Never: a DOM or a runtime (rpc.call and the session are stubbed).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECTIONS, searchSections, visibleSections } from '../../../src/ui/settings/sections.ts';
import { holdsAll, pieceRanges } from '../../../src/ui/settings/search-marks.ts';
import { appWords, pluginWords, secretWords, settingsWords, skillWords, wantSettingsWords } from '../../../src/ui/settings/settings-words.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { MODEL_USES } from '../../../src/shared/model/models-uses.ts';
import type { SecretGroup, SecretInfo } from '../../../src/shared/model/security.ts';
import type { ConnectedApp } from '../../../src/shared/model/apps.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';
import type { PluginInfo } from '../../../src/shared/api/methods-plugins.ts';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((section) => section.id);

const secrets = [
  { id: 'sec_gh', label: 'GitHub CI token', kind: 'token', description: 'Releases from CI.', tags: ['deploy'], createdAt: 1 },
  { id: 'sec_app', label: 'Feedback receiver', kind: 'api_key', createdBy: 'system', createdAt: 1 },
  { id: 'sec_f1', label: 'Bank login · password', kind: 'password', group: { id: 'sgr_bank', label: 'Bank login', kind: 'login' }, field: 'password', createdAt: 1 },
] as SecretInfo[];
const groups = [{ id: 'sgr_bank', label: 'Bank login', kind: 'login', description: 'Online banking of Sparkasse', source: 'sparkasse.example', createdAt: 1 }] as SecretGroup[];
const apps = [{ id: 'linear', name: 'Linear', address: 'mcp.linear.app', transport: 'http', status: 'on', tools: 3 }] as unknown as ConnectedApp[];
const skills = [{ name: 'invoice-check', description: 'Checks open invoices', source: 'user', path: '/s' }] as SkillInfo[];
const plugins = [{ id: 'garden-plan', title: 'Garden', about: 'Beds and watering' }] as PluginInfo[];

test('F20: what a page holds finds it – a secret\'s name, purpose or source, an app\'s name or address, a skill – beside the fixed keywords', () => {
  const words = { secrets: secretWords(secrets, groups), apps: appWords(apps), skills: skillWords(skills), plugins: pluginWords(plugins) };
  assert.deepEqual(ids(searchSections('github', SECTIONS, words)), ['secrets', 'apps'], 'the Apps page keeps its keyword github');
  assert.deepEqual(ids(searchSections('sparkasse', SECTIONS, words)), ['secrets'], 'a login\'s purpose and source');
  assert.deepEqual(ids(searchSections('mcp.linear', SECTIONS, words)), ['apps']);
  assert.deepEqual(ids(searchSections('invoice check', SECTIONS, words)), ['skills'], 'a skill by its name\'s words');
  for (const query of ['garden', 'watering', 'garden-plan']) assert.deepEqual(ids(searchSections(query, SECTIONS, words)), ['plugins'], 'a plugin by its title, its folder and what it is');
  assert.deepEqual(ids(searchSections('feedback receiver', SECTIONS, words)), [], 'the app\'s own entry stays out, as on the page');
  assert.doesNotMatch(words.secrets, /bank login · password/, 'a login\'s field rows are no entries of their own');
  const phone = visibleSections((method) => method !== 'secrets.list');
  assert.ok(!ids(searchSections('github', phone, words)).includes('secrets'), 'a page this session may not use stays out');
  assert.ok(ids(searchSections('password', SECTIONS, {})).includes('secrets'), 'the fixed keywords still work');
});

test('F20: the marks – a row counts when it holds every word of two letters or more; each word is marked where it starts a word', () => {
  assert.equal(holdsAll('GitHub CI token · Releases', 'github token'), true);
  assert.equal(holdsAll('GitHub CI token', 'github stripe'), false);
  assert.equal(holdsAll('Anything', 'a'), false, 'one letter marks nothing, so it finds no row');
  assert.deepEqual(pieceRanges(['GitHub ', 'CI token', 'Releases from GitHub'], 'github token'), [[0, 0, 6], [1, 3, 8], [2, 14, 20]]);
  assert.deepEqual(pieceRanges(['Nothing here'], 'github'), []);
});

test('F20: a settings page on the phone carries the settings search in its top row, not the palette', () => {
  const views = readFileSync(path.join(SRC, 'shell/views.ts'), 'utf8');
  assert.match(views, /\{ key: 'settings', body: h\(Settings, null\), pushed, title: settingsSectionTitle\(current\.section\), back: 'settings', header: settingsNavHeader \}/);
  const nav = readFileSync(path.join(SRC, 'settings/SettingsNav.tsx'), 'utf8');
  assert.match(nav, /if \(nextSearchHit\(\)\) return;/, 'Enter goes to the open page\'s next hit first');
  assert.match(nav, /section\.id === current && pageHits\.value > 0/, 'the open page stays listed while it holds hits');
  assert.match(readFileSync(path.join(SRC, 'styles/settings.css'), 'utf8'), /::highlight\(settings-search\) \{ background-color: color-mix\(in srgb, var\(--update\) 22%, transparent\); \}/);
});

test('F20: the words load once a search holds text, only from the lists this session may call – never a value', async (t) => {
  const real = { call: rpc.call, onOpen: rpc.onOpen };
  const before = session.value;
  t.after(() => { Object.assign(rpc, real); session.value = before; });
  const called: string[] = [];
  const opened = new Set<() => void>();
  Object.assign(rpc, { onOpen: (fn: () => void) => { opened.add(fn); return () => { opened.delete(fn); }; } });
  (rpc as unknown as { call: unknown }).call = async (method: string) => {
    called.push(method);
    if (method === 'apps.list') return apps;
    if (method === 'skills.list') return skills;
    throw new Error(`not stubbed: ${method}`);
  };
  session.value = { kind: 'device', capabilities: ['settings'], secure: true, allowedMethods: ['apps.list', 'skills.list'] } as never;
  wantSettingsWords();
  wantSettingsWords(); // once
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(called.sort(), ['apps.list', 'skills.list']);
  assert.match(settingsWords.value.apps ?? '', /linear/);
  assert.match(settingsWords.value.skills ?? '', /invoice check/);
  assert.equal(settingsWords.value.secrets, undefined);
  assert.equal(settingsWords.value.models, undefined, 'the accounts only where the session may detect them');

  // Einfach-Runde 2: the lists the pages show (settings-lists.ts) are held while the search holds text – a reconnect then reads
  // them again; once the search is empty a reconnect reads nothing (round Schlank 26.11.2026), the next search does
  called.length = 0;
  for (const fn of [...opened]) fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(called.sort(), ['apps.list', 'skills.list'], 'a search holds text: a reconnect reads its lists again');
  wantSettingsWords(false);
  called.length = 0;
  for (const fn of [...opened]) fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(called, [], 'nobody searches: a reconnect alone loads no list');
  wantSettingsWords();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(called.sort(), ['apps.list', 'skills.list'], 'the next search reads the lists again');
});

test('F20: a space\'s name finds Team, also in a search before the Team page was ever open', async (t) => {
  const real = rpc.call;
  const before = session.value;
  t.after(() => { wantSettingsWords(false); session.value = before; (rpc as unknown as { call: unknown }).call = real; });
  (rpc as unknown as { call: unknown }).call = async (method: string) => {
    if (method === 'spaces.list') return [{ id: 'sp_1', name: 'Allotment', kind: 'custom', sort: 0, createdAt: 1 }];
    throw new Error(`not stubbed: ${method}`);
  };
  session.value = { kind: 'device', capabilities: ['settings'], secure: true, allowedMethods: ['spaces.list', 'spaces.save'] } as never;
  wantSettingsWords(false); // the test above leaves a search holding text
  wantSettingsWords();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ids(searchSections('allotment', SECTIONS, settingsWords.value)), ['team']);
});

test('"my id" finds the Devices page only while that page leads to it; once My ID is in the profile menu nothing in Settings does', () => {
  assert.deepEqual(ids(searchSections('my id', SECTIONS, {})), [], 'no fixed keyword');
  assert.ok(ids(searchSections('my id', SECTIONS, settingsWords.value)).includes('devices'), 'this page has no My ID of its own, so Devices says where it stands');
  assert.ok(ids(searchSections('company id', SECTIONS, {})).includes('team'), 'the Company ID stands under Team');
  assert.match(readFileSync(path.join(SRC, 'settings/settings-words.ts'), 'utf8'), /myIdHere\(\) \? \[\] : \['my id'\]/);
});

test('Models offers no choice of the model for work or for decisions (owner 18.12.2026): the app picks both itself', () => {
  const page = readFileSync(path.join(SRC, 'settings/Settings.tsx'), 'utf8');
  const areas = [...page.matchAll(/title: '([^']+)', uses: \[([^\]]*)\]/g)].map((match) => [match[1]!, [...match[2]!.matchAll(/'([^']+)'/g)].map((use) => use[1]!)] as const);
  // C17 (19.12.2026): grouped by area, each media use in exactly one
  assert.deepEqual(areas.filter(([, uses]) => uses.length > 0), [
    ['Hearing', ['stt']], ['Speaking', ['tts', 'speech']], ['Images', ['image']], ['Video', ['video']], ['Music and sounds', ['music', 'sound']],
  ]);
  assert.deepEqual(areas.flatMap(([, uses]) => uses).sort(), MODEL_USES.filter((use) => !['work', 'decision', 'voice'].includes(use)).sort(), 'no media use without a row (the voice for calls has its own group, Calling)');
  for (const words of ['hearing', 'speaking', 'sounds']) assert.ok(ids(searchSections(words, SECTIONS, {})).includes('models'), `${words}: the group's name finds the page`);
  for (const words of ['decision models', 'work and decisions', 'work model']) assert.ok(!ids(searchSections(words, SECTIONS, {})).includes('models'), `${words}: no row to find`);
});