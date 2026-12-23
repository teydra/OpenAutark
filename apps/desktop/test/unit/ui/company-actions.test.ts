// 20.11.2026 the ⋯ beside each company in the profile menu (owner: "ein Drei-Punkte-Menü ... neben der Firma ... wie
// Account-Einstellung"): the menu model (src/ui/settings/company-actions.ts) – the open company's account pages, Export…,
// then (CEO 17.12.2026: no Leave or Delete by role) one "Delete…", also for the only company – and its wiring in
// shell/ProfileMenu.tsx and lib/popover.tsx (sources: a .tsx file cannot run under node --test). Settings has no
// companies group any more: the profile menu is the one place. Stanislaus 21.12.2026: Delete… asks only this device or
// all my devices (deleteQuestion), the phone's list the same (phoneDeleteQuestion); test/ui/company-leave-menu.test.mjs clicks it.
// Owns: these assertions only. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companyLine, companyMenu, deleteQuestion, phoneDeleteQuestion } from '../../../src/ui/settings/company-actions.ts';
import type { CompanyEntry } from '../../../src/shared/model/companies.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (...parts: string[]) => readFileSync(path.join(UI, ...parts), 'utf8');
const entry = (extra: Partial<CompanyEntry>): CompanyEntry => ({ id: 'company-2', label: 'Side Shop', folder: 'company-2', current: false, ...extra });
const actions = (rows: ReturnType<typeof companyMenu>) => rows.map((row) => row.action);
const OPTS = { canExport: true };

test('the company open here: its account pages, Export…, then Delete… – whatever its role or links', () => {
  assert.deepEqual(actions(companyMenu(entry({ current: true }), OPTS)), ['profile', 'devices', 'models', 'export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true, linkedPcs: [{ name: 'Tower', online: false }] }), OPTS)), ['profile', 'devices', 'models', 'export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true }), { canExport: false })), ['profile', 'devices', 'models', 'delete'], 'no folder picker: no Export…');
});

test('another company: Export… (off while it does not run) and Delete…, here or on all my devices', () => {
  const remote = companyMenu(entry({ running: true, role: 'employee' }), OPTS);
  assert.deepEqual(actions(remote), ['export', 'delete']);
  assert.deepEqual([remote[1].label, remote[1].description, remote[1].danger], ['Delete…', 'From this device or all your devices', true]);
  const asleep = companyMenu(entry({ running: false }), OPTS);
  assert.deepEqual(asleep.map((row) => [row.action, row.disabled ?? false]), [['export', true], ['delete', false]]);
});

test('the only company on this PC can go too: the same Delete…, and the question says what opens then', () => {
  const only = entry({ current: true });
  const last = companyMenu(only, OPTS).at(-1)!;
  assert.deepEqual([last.action, last.disabled ?? false, last.description], ['delete', false, 'From this device or all your devices']);
  assert.match(deleteQuestion(only, true).body, / This window closes and an empty Autark opens\.$/);
});

test('the line under the name', () => {
  assert.equal(companyLine(entry({ current: true, linkedPcs: [{ name: 'A', online: true }, { name: 'B', online: false }] })), 'this one · 2 linked PCs');
  assert.equal(companyLine(entry({ running: false, role: 'employee' })), 'not running · employee');
});

test('the profile menu: a ⋯ on every company row; Export…, Import and one question before Delete; no companies group in Settings', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  assert.equal(existsSync(path.join(UI, 'settings', 'CompaniesGroup.tsx')), false, 'one place for companies: the profile menu');
  assert.match(menu, /more: \{ label: `More for \$\{companyMenuName\(company\.label, company\.folder\)\}`, onSelect: \(\) => more\(company\) \},/);
  assert.match(menu, /companySections\(companies\.value, setActing\)/);
  assert.match(menu, /<Menu anchor=\{ref\.current\} open=\{!!acting\}[^\n]*width=\{256\} class="profile-menu"/, 'the same place and width as the profile menu');
  assert.match(menu, /companyMenu\(acting, \{ canExport: !!bridge\?\.files\.pickFolder \}\)/);
  assert.match(menu, /if \(action === 'profile'\) go\.settings\('team'\);\n\s*else if \(action === 'devices'\) go\.settings\('devices'\);\n\s*else if \(action === 'models'\) go\.settings\('models'\);\n\s*else if \(action === 'export'\) void exportCompany\(entry\);\n\s*else void deleteCompany\(entry\);/, 'account pages that exist, no new settings');
  assert.match(menu, /const where = await choose\(\{ \.\.\.deleteQuestion\(entry, companies\.value\.length < 2\), value: 'here', confirmLabel: 'Delete', danger: true \}\);/, 'one question, "only this device" picked first');
  assert.match(menu, /if \(where === 'all'\) \{\n\s*if \(!await act\(\(\) => rpc\.call\('companies\.leave', \{ id: entry\.id \}\)/, 'all my devices: the leave');
  assert.match(menu, /\} else if \(where === 'here'\) \{\n\s*if \(!await act\(\(\) => rpc\.call\('companies\.remove', \{ id: entry\.id \}\)/, 'only here: the removal');
  assert.match(menu, /\} else return;\n\s*loadCompanies\(\);/, 'Cancel changes nothing');
  assert.match(menu, /rpc\.call\('companies\.export', \{ id: entry\.id, dir \}\)/);
  assert.match(menu, /async function importCompany\(\): Promise<void> \{[\s\S]*?pick\('restore'\)[\s\S]*?rpc\.call\('companies\.import', \{ path \}\)/);
  assert.match(menu, /\{ label: 'Import a company', icon: '[^']+', description: '[^']+', onSelect: \(\) => \{ void importCompany\(\); \} \}/);
  assert.doesNotMatch(menu, /DeleteDialog|leaveCompany|confirm\(/);
});

test('Stanislaus 21.12.2026 – the phone list: the same ⋯ and question once the app can leave; the app does it', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  assert.match(menu, /const canLeave = nativeCan\('leave'\);/, 'an older app has no ⋯ (it would not understand the message)');
  assert.match(menu, /\.\.\.\(canLeave \? \{ more: \{ label: `More for \$\{label\}`, onSelect: \(\) => more\(company\) \} \} : \{\}\),/);
  assert.match(menu, /phoneSections\(phoneCompanies\.value, setPhoneActing\)/);
  assert.match(menu, /\{ label: 'Delete…', description: 'From this phone or all your devices', danger: true, onSelect: \(\) => \{ void deletePhoneCompany\(phoneActing\); \} \}/);
  assert.match(menu, /choose\(\{ \.\.\.phoneDeleteQuestion\(companyMenuName\(company\.name\), phonePcMayGo\(company\.current\)\), value: 'here', confirmLabel: 'Delete', danger: true \}\);\n\s*if \(where\) sendNative\(\{ t: 'leave', id: company\.id, all: where === 'all' \}\);/, 'Cancel sends nothing');
  assert.match(menu, /if \(phonePcOwns\(company\.id\)\) \{ sendNative\(\{ t: 'leave', id: company\.id, all: false \}\); return; \}[^\n]*\n\s*const where = await choose/, 'a company that lives on the phone: only the app asks, no PC keeps it');
});

test('the question: only this device or all my devices, each in one plain sentence that fits the case', () => {
  const own = deleteQuestion(entry({ role: 'owner', running: true, linkedPcs: [{ name: 'Tower', online: true }] }));
  assert.equal(own.title, 'Delete Side Shop?');
  assert.deepEqual(own.choices.map((choice) => [choice.value, choice.label]), [['here', 'Only this device'], ['all', 'All my devices']]);
  assert.equal(own.choices[0].hint, 'Your other devices keep it. To keep a copy, use Export… first.');
  assert.equal(own.choices[1].hint, 'It goes from all your PCs and phones – one that is off now deletes it when it next connects. The people who work in it keep their copy.');
  assert.equal(own.body, 'Its agents, chats, tasks and files on this PC go to the recycle bin.');
  const member = deleteQuestion(entry({ role: 'employee', running: true }));
  assert.match(member.choices[1].hint, / You leave the company: it takes you off its people\.$/);
  assert.match(deleteQuestion(entry({})).choices[1].hint, /In a company of someone else you leave it; in your own, the people who work in it on a PC of their own keep their copy\./, 'no role known: both cases said');
  const asleep = deleteQuestion(entry({ running: false, role: 'owner' }));
  assert.match(asleep.choices[0].hint, / It does not run, so linked devices are not told – open it first to leave them cleanly\.$/);
  assert.equal(asleep.choices[1].hint, own.choices[1].hint, 'one that does not run is started for it');
  assert.equal(deleteQuestion(entry({ role: 'owner', running: true, linkedPcs: [] })).choices[1].hint, own.choices[1].hint, 'the last PC holds it too');
  const workspace = deleteQuestion(entry({ id: null, current: true }));
  assert.equal(workspace.body, 'Its agents, chats, tasks and files on this PC go to the recycle bin. Its workspace folder in your user folder stays. This window closes and another company opens.');
  const phone = phoneDeleteQuestion('Side Shop');
  assert.deepEqual(phone.choices.map((choice) => [choice.value, choice.label]), [['here', 'Only this phone'], ['all', 'All my devices']]);
  assert.equal(phone.choices[1].hint, 'It goes from all your PCs and phones – one that is off now deletes it when it next connects. In a company of someone else you leave it; in your own, the people who work in it on a PC of their own keep their copy.');
  assert.doesNotMatch(phone.body, /Linux/);
  assert.match(phoneDeleteQuestion('Side Shop', true).body, /every file agents kept there go too\.$/, 'the phone as a PC goes with it');
});

test('nothing shifts: the ⋯ slot is always kept; the dots show on hover or keyboard focus, always on touch', () => {
  const popover = read('lib', 'popover.tsx');
  assert.match(popover, /<div class="menu-row" key=\{key\}>/);
  assert.match(popover, /class="icon-button small menu-more" aria-label=\{more\.label\}/);
  assert.match(popover, /onClick=\{\(\) => \{ props\.onClose\(\); more\.onSelect\(\); \}\}/);
  const css = read('styles', 'overlays.css');
  assert.match(css, /\.menu \.menu-row > \.menu-item \{ padding-right: 40px; \}/, 'the slot is reserved on every such row');
  assert.match(css, /\.menu-row > \.menu-more \{ position: absolute;[^}]*opacity: 0;/);
  assert.match(css, /\.menu-row:hover > \.menu-more, \.menu-row:has\(:focus-visible\) > \.menu-more \{ opacity: 1; \}/);
  assert.match(css, /@media \(hover: none\) \{ \.menu-row > \.menu-more \{ opacity: 1; \} \}/);
});
