// 20.11.2026 the ⋯ beside each company in the profile menu (owner: "ein Drei-Punkte-Menü ... neben der Firma ... wie
// Account-Einstellung"): the menu model (src/ui/settings/company-actions.ts) – the open company's account pages, Export…,
// then (CEO 17.12.2026: no Leave or Delete by role) one "Delete from this device", off for the only company – and its
// wiring in shell/ProfileMenu.tsx and lib/popover.tsx (sources: a .tsx file cannot run under node --test). Settings has
// no companies group any more: the profile menu is the one place.
// Owns: these assertions only. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { companyLine, companyMenu } from '../../../src/ui/settings/company-actions.ts';
import type { CompanyEntry } from '../../../src/shared/model/companies.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (...parts: string[]) => readFileSync(path.join(UI, ...parts), 'utf8');
const entry = (extra: Partial<CompanyEntry>): CompanyEntry => ({ id: 'company-2', label: 'Side Shop', folder: 'company-2', current: false, ...extra });
const actions = (rows: ReturnType<typeof companyMenu>) => rows.map((row) => row.action);
const OPTS = { only: false, canExport: true };

test('the company open here: its account pages, Export…, then Delete from this device – whatever its role or links', () => {
  assert.deepEqual(actions(companyMenu(entry({ current: true }), OPTS)), ['profile', 'devices', 'models', 'export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true, linkedPcs: [{ name: 'Tower', online: false }] }), OPTS)), ['profile', 'devices', 'models', 'export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true }), { only: false, canExport: false })), ['profile', 'devices', 'models', 'delete'], 'no folder picker: no Export…');
});

test('another company: Export… (off while it does not run) and Delete from this device; others keep it', () => {
  const remote = companyMenu(entry({ running: true, role: 'employee' }), OPTS);
  assert.deepEqual(actions(remote), ['export', 'delete']);
  assert.deepEqual([remote[1].label, remote[1].description, remote[1].danger], ['Delete from this device', 'Other devices keep it', true]);
  const asleep = companyMenu(entry({ running: false }), OPTS);
  assert.deepEqual(asleep.map((row) => [row.action, row.disabled ?? false]), [['export', true], ['delete', false]]);
});

test('the only company on this PC: Delete stays in its place, off, and says why', () => {
  const rows = companyMenu(entry({ current: true }), { only: true, canExport: true });
  const last = rows[rows.length - 1];
  assert.deepEqual([last.action, last.disabled, last.description], ['delete', true, 'The only company on this PC']);
});

test('the line under the name', () => {
  assert.equal(companyLine(entry({ current: true, linkedPcs: [{ name: 'A', online: true }, { name: 'B', online: false }] })), 'company-2 · this one · 2 linked PCs');
  assert.equal(companyLine(entry({ running: false, role: 'employee' })), 'company-2 · not running · employee');
});

test('the profile menu: a ⋯ on every company row; Export…, Import and one question before Delete; no companies group in Settings', () => {
  const menu = read('shell', 'ProfileMenu.tsx');
  assert.equal(existsSync(path.join(UI, 'settings', 'CompaniesGroup.tsx')), false, 'one place for companies: the profile menu');
  assert.match(menu, /more: \{ label: `More for \$\{companyMenuName\(company\.label, company\.folder\)\}`, onSelect: \(\) => more\(company\) \},/);
  assert.match(menu, /companySections\(companies\.value, setActing\)/);
  assert.match(menu, /<Menu anchor=\{ref\.current\} open=\{!!acting\}[^\n]*width=\{256\} class="profile-menu"/, 'the same place and width as the profile menu');
  assert.match(menu, /companyMenu\(acting, \{ only: companies\.value\.length < 2, canExport: !!bridge\?\.files\.pickFolder \}\)/);
  assert.match(menu, /if \(action === 'profile'\) go\.settings\('team'\);\n\s*else if \(action === 'devices'\) go\.settings\('devices'\);\n\s*else if \(action === 'models'\) go\.settings\('models'\);\n\s*else if \(action === 'export'\) void exportCompany\(entry\);\n\s*else void deleteCompany\(entry\);/, 'account pages that exist, no new settings');
  assert.match(menu, /confirm\(\{ title: `Delete \$\{entry\.label\} from this device\?`, body, confirmLabel: 'Delete', danger: true \}\)/, 'one question');
  assert.match(menu, /Other devices that have it keep it/);
  assert.match(menu, /rpc\.call\('companies\.remove', \{ id: entry\.id \}\)/);
  assert.match(menu, /rpc\.call\('companies\.export', \{ id: entry\.id, dir \}\)/);
  assert.match(menu, /async function importCompany\(\): Promise<void> \{[\s\S]*?pick\('restore'\)[\s\S]*?rpc\.call\('companies\.import', \{ path \}\)/);
  assert.match(menu, /\{ label: 'Import a company', icon: '[^']+', description: '[^']+', onSelect: \(\) => \{ void importCompany\(\); \} \}/);
  assert.match(menu, /entry\.running === false \? ' It does not run, so linked devices are not told/, 'a company that does not run says plainly that its devices hear nothing');
  assert.doesNotMatch(menu, /DeleteDialog|leaveCompany|'leave'/);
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
