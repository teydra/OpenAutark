// 20.11.2026 the ⋯ beside each company in the profile menu (owner: "ein Drei-Punkte-Menü ... neben der Firma ... wie
// Account-Einstellung"): the menu model (src/ui/settings/company-actions.ts) – the open company's account pages, Export…,
// then (CEO 17.12.2026: no Leave or Delete by role) one "Delete…", also for the only company – and its wiring in
// shell/ProfileMenu.tsx and lib/popover.tsx (sources: a .tsx file cannot run under node --test). Settings has no
// companies group any more: the profile menu is the one place. Stanislaus 21.12.2026: Delete… asks from this
// device, or the person leaves it everywhere (deleteQuestion), the phone's list the same (phoneDeleteQuestion); test/ui/company-leave-menu.test.mjs clicks it.
// Owns: these assertions only. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companyLine, companyMenu, deleteQuestion, phoneDeleteQuestion, removeHereQuestion } from '../../../src/ui/settings/company-actions.ts';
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

test('27.12.2026 – the open company: its name and logo first, with the right to them; a phone app that cannot leave has no Delete…', () => {
  const open = companyMenu(entry({ current: true }), { canExport: true, canEdit: true });
  assert.deepEqual(actions(open), ['edit', 'profile', 'devices', 'models', 'export', 'delete']);
  assert.equal(open[0]!.label, 'Name and logo…');
  assert.deepEqual(actions(companyMenu(entry({ current: true }), { canExport: false, canEdit: true, canDelete: false })), ['edit', 'profile', 'devices', 'models']);
  assert.deepEqual(actions(companyMenu(entry({ current: false }), { canExport: false, canEdit: true })), ['delete'], 'another company is renamed in its own window');
  assert.deepEqual(companyMenu(entry({ current: false }), { canExport: false, canDelete: false }), [], 'nothing to offer: no ⋯');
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
  assert.match(deleteQuestion(only, []).body, / This window closes and an empty Autark opens\.$/);
});

test('the line under the name', () => {
  assert.equal(companyLine(entry({ current: true, linkedPcs: [{ name: 'A', online: true }, { name: 'B', online: false }] })), 'this one · 2 linked PCs');
  assert.equal(companyLine(entry({ running: false, role: 'employee' })), 'not running · employee');
});

test('the profile menu: a ⋯ on every company row; Export…, Import and one question before Delete; no companies group in Settings', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  assert.equal(existsSync(path.join(UI, 'settings', 'CompaniesGroup.tsx')), false, 'one place for companies: the profile menu');
  assert.match(menu, /more: \{ label: `More for \$\{companyMenuName\(company\.label, company\.folder\)\}`, onSelect: \(\) => more\(company\) \} \} : \{\}\),/);
  assert.match(menu, /companyItems\(companies\.value, setActing\)/);
  assert.match(menu, /<Menu anchor=\{ref\.current\} open=\{!!acting\}[^\n]*width=\{256\} class="profile-menu"/, 'the same place and width as the profile menu');
  assert.match(menu, /companyMenu\(acting, \{ canExport: !!bridge\?\.files\.pickFolder, canEdit: !!editor \}\)/);
  assert.match(menu, /if \(action === 'edit'\) does\.edit\(\);\n\s*else if \(action === 'profile'\) go\.settings\('team'\);\n\s*else if \(action === 'devices'\) go\.settings\('devices'\);\n\s*else if \(action === 'models'\) go\.settings\('models'\);\n\s*else if \(action === 'export'\) does\.export\(\);\n\s*else does\.remove\(\);/, 'account pages that exist, no new settings');
  assert.match(menu, /edit: \(\) => setEditing\(editor\), export: \(\) => void exportCompany\(acting\), remove: \(\) => void deleteCompany\(acting\),/);
  assert.match(menu, /<CompanyPanel editor=\{editor\} open=\{editing === editor\} onClose=\{\(\) => setEditing\(null\)\} \/>/);
  assert.match(menu, /const questionFor = \(entry: CompanyEntry\) => deleteQuestion\(entry, companies\.value\.filter\(\(other\) => other\.id !== entry\.id\)\);/);
  assert.match(menu, /const where = await choose\(\{ \.\.\.questionFor\(entry\), value: 'here', confirmLabel: 'Delete', danger: true \}\);/, 'one question, "only this device" picked first');
  assert.match(menu, /if \(where === 'all'\) \{\n\s*if \(!await act\(\(\) => rpc\.call\('companies\.leave', \{ id: entry\.id \}\)/, 'all my devices: the leave');
  assert.match(menu, /async function removeFromHere\(entry: CompanyEntry\): Promise<void> \{\n\s*await rpc\.call\('companies\.remove', \{ id: entry\.id \}\);/);
  assert.match(menu, /\} else if \(where === 'here'\) await act\(\(\) => removeFromHere\(entry\), 'Could not remove the company'\);\n\}/, 'only here: the removal; Cancel changes nothing');
  assert.match(menu, /rpc\.call\('companies\.export', \{ id: entry\.id, dir \}\)/);
  assert.match(menu, /async function importCompany\(\): Promise<void> \{[\s\S]*?pick\('restore'\)[\s\S]*?rpc\.call\('companies\.import', \{ path \}\)/);
  assert.match(menu, /\{ label: 'Import a company', icon: '[^']+', description: '[^']+', onSelect: \(\) => \{ void importCompany\(\); \} \}/);
  assert.doesNotMatch(menu, /DeleteDialog|leaveCompany/);
  assert.equal(menu.split('confirm({').length, 2, 'one confirm: the phone asks before the PC writes an export; Delete… asks through choose');
});

test('Stanislaus 21.12.2026 – the phone list: the same ⋯ and question once the app can leave; the app does it', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  assert.match(menu, /canDelete: nativeCan\('leave'\),/, 'an older app has no Delete… (it would not understand the message)');
  assert.match(menu, /\.\.\.\(phoneRows\(company\)\.length \? \{ more: \{ label: `More for \$\{label\}`, onSelect: \(\) => more\(company\) \} \} : \{\}\),/);
  assert.match(menu, /phoneItems\(phoneCompanies\.value, setPhoneActing\)/);
  assert.match(menu, /remove: \(\) => void deletePhoneCompany\(phoneActing\),/);
  // 27.12.2026: the phone's ⋯ offers for the open company what the PC's does – the same rows and rights; its export goes to
  // the PC's Downloads folder, not offered for a company that lives on the phone.
  assert.match(menu, /phoneRows\(phoneActing, !!editor\)/);
  assert.match(menu, /const own = company\.current && canEditOwnerSettings\(\);\n\s*return companyMenu\(\{ current: company\.current \}, \{\n\s*canEdit: own && canEdit, canExport: own && can\('companies\.export'\) && !phonePcOwns\(company\.id\), canDelete: nativeCan\('leave'\),/);
  assert.match(menu, /edit: \(\) => setEditing\(editor\), export: \(\) => void exportFromPhone\(companyMenuName\(phoneActing\.name\)\), remove:/);
  assert.match(menu, /const sure = await confirm\(\{ title: `Export \$\{name\}\?`[\s\S]*?rpc\.call\('companies\.export', \{\}\)/, 'asks first, names no folder');
  assert.match(menu, /choose\(\{ \.\.\.phoneQuestionFor\(company\), value: 'here', confirmLabel: 'Delete', danger: true \}\);\n\s*if \(where\) sendNative\(\{ t: 'leave', id: company\.id, all: where === 'all' \}\);/, 'Cancel sends nothing');
  assert.match(menu, /if \(phonePcOwns\(company\.id\)\) \{ sendNative\(\{ t: 'leave', id: company\.id, all: false \}\); return; \}[^\n]*\n\s*const where = await choose/, 'a company that lives on the phone: only the app asks, no PC keeps it');
});

test('Stanislaus 23.12.2026 – Remove on the device in use: the first choice of its Delete… alone, on the PC and the phone', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  const pc = removeHereQuestion('Side Shop', deleteQuestion(entry({ current: true, linkedPcs: [] }), [entry({ id: 'other' })]));
  assert.deepEqual(pc, { title: 'Remove this device from Side Shop?', body: 'No other PC has its files, so use Export… first to keep a copy. Its agents, chats, tasks and files on this device go to the recycle bin. This window closes and another company opens.', yes: 'Remove' });
  const phone = removeHereQuestion('Side Shop', phoneDeleteQuestion('Side Shop', 'Kim Berger', { pc: false, again: true }));
  assert.equal(phone.body, 'Your other devices keep it. If they run a current Autark, you can add it to this device again. Its unsent messages and drafts on this device go too.');
  assert.match(menu, /if \(phonePcOwns\(mine\.id\)\) leave\(\);/, 'a company that lives on the phone: only the app asks, no other device keeps it');
  assert.match(menu, /platform === 'desktop' && can\('companies\.remove'\) \? companies\.value\.find\(\(company\) => company\.current\) : undefined;/, 'only the open company');
});

test('the question: from this device, or the person by name leaves the company; each in one plain sentence', () => {
  const profile = { id: 'p1', name: 'Kim Berger' } as CompanyEntry['profile'];
  const tower = [{ name: 'Tower', online: true }];
  const own = deleteQuestion(entry({ role: 'owner', running: true, linkedPcs: tower, profile }), [entry({ id: 'other', linkedPcs: tower })]);
  assert.equal(own.title, 'Delete Side Shop?');
  assert.deepEqual(own.choices.map((choice) => [choice.value, choice.label]), [['here', 'Delete from this device'], ['all', 'Remove Kim Berger from Side Shop']]);
  assert.equal(own.choices[0].hint, 'Your other devices keep it. If they run a current Autark, you can add it again in the profile menu.');
  assert.equal(own.choices[1].hint, 'You leave it on all your PCs and phones; one that is off now deletes it when it next connects');
  assert.equal(own.body, 'Its agents, chats, tasks and files on this device go to the recycle bin.');
  const here = (over: Partial<CompanyEntry>, others: CompanyEntry[] = []) => deleteQuestion(entry(over), others).choices[0].hint;
  assert.equal(here({ linkedPcs: tower }), 'Your other devices keep it.', 'no other company here is linked with that PC: nothing would offer it again');
  assert.equal(here({ linkedPcs: tower }, [entry({ id: 'other', linkedPcs: [{ name: 'Laptop', online: true }] })]), 'Your other devices keep it.');
  assert.equal(here({ linkedPcs: [] }), 'No other PC has its files, so use Export… first to keep a copy.');
  const colleague = [{ name: 'Tower', online: true, others: true as const }];
  assert.equal(here({ linkedPcs: colleague }, [entry({ id: 'other', linkedPcs: colleague })]), 'No other PC of yours has it, so use Export… first to keep a copy.', 'another person\'s PC keeps it for them and offers it to nobody else');
  assert.equal(here({ linkedPcs: [...colleague, { name: 'Laptop', online: false }] }, [entry({ id: 'other', linkedPcs: colleague })]), 'Your other devices keep it.', 'only the colleague\'s PC is in the other company too');
  assert.equal(here({ running: false }), 'Other devices that have it keep it.', 'its PCs are not known: nothing is promised');
  assert.equal(deleteQuestion(entry({}), []).choices[1].label, 'Remove yourself from Side Shop', 'no name known');
  const workspace = deleteQuestion(entry({ id: null, current: true }), [entry({})]);
  assert.equal(workspace.body, 'Its agents, chats, tasks and files on this device go to the recycle bin. Its workspace folder in your user folder stays. This window closes and another company opens.');
  const phone = phoneDeleteQuestion('Side Shop', 'Kim Berger', { pc: false, again: true });
  assert.deepEqual(phone.choices.map((choice) => [choice.value, choice.label]), [['here', 'Delete from this device'], ['all', 'Remove Kim Berger from Side Shop']]);
  assert.equal(phone.choices[0].hint, 'Your other devices keep it. If they run a current Autark, you can add it to this device again.');
  assert.equal(phone.choices[1].hint, own.choices[1].hint);
  assert.doesNotMatch(phone.body, /Linux/);
  const older = phoneDeleteQuestion('Side Shop', undefined, { pc: true, again: false });
  assert.equal(older.choices[0].hint, 'Your other devices keep it.', 'an older app cannot add it again');
  assert.match(older.body, /every file agents kept there go too\.$/, 'the phone as a PC goes with it');
});

test('nothing shifts: the ⋯ slot is always kept; the dots show on hover or keyboard focus, always on touch', () => {
  const popover = read('lib', 'popover.tsx');
  assert.match(popover, /<div class="menu-row" key=\{key\}>/);
  assert.match(popover, /class="icon-button small menu-more" aria-label=\{more\.label\}/);
  assert.match(popover, /onClick=\{\(\) => \{ props\.onClose\?\.\(\); more\.onSelect\(\); \}\}/);
  const css = read('styles', 'overlays.css');
  assert.match(css, /\.menu \.menu-row > \.menu-item \{ padding-right: 40px; \}/, 'the slot is reserved on every such row');
  assert.match(css, /\.menu-row > \.menu-more \{ position: absolute;[^}]*opacity: 0;/);
  assert.match(css, /\.menu-row:hover > \.menu-more, \.menu-row:has\(:focus-visible\) > \.menu-more \{ opacity: 1; \}/);
  assert.match(css, /@media \(hover: none\) \{ \.menu-row > \.menu-more \{ opacity: 1; \} \}/);
});
