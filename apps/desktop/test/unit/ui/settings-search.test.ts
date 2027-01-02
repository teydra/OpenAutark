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
