// 20.11.2026 the ⋯ beside each company in the profile menu (owner: "ein Drei-Punkte-Menü ... neben der Firma ... wie
// Account-Einstellung"): the menu model (src/ui/settings/company-actions.ts) – the open company's name and logo, Export…,
// then (CEO 17.12.2026: no Leave or Delete by role) one "Delete…", also for the only company – and its wiring in
// shell/ProfileMenu.tsx and lib/popover.tsx (sources: a .tsx file cannot run under node --test). Settings has no
// companies group any more: the profile menu is the one place. Stanislaus 21.12.2026: Delete… asks from this
// device, or the person leaves it everywhere (deleteQuestion), the phone's list the same (phoneDeleteQuestion); test/ui/company-leave-menu.test.mjs clicks it.
// Owns: these assertions only. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { companyMenu } from '../../../src/ui/settings/company-actions.ts';
import type { CompanyEntry } from '../../../src/shared/model/companies.ts';

const entry = (extra: Partial<CompanyEntry>): CompanyEntry => ({ id: 'company-2', label: 'Side Shop', folder: 'company-2', current: false, ...extra });
const actions = (rows: ReturnType<typeof companyMenu>) => rows.map((row) => row.action);
const OPTS = { canExport: true };

test('the company open here: only its actions, Export… and Delete… – whatever its role or links', () => {
  assert.deepEqual(actions(companyMenu(entry({ current: true }), OPTS)), ['export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true, linkedPcs: [{ name: 'Tower', online: false }] }), OPTS)), ['export', 'delete']);
  assert.deepEqual(actions(companyMenu(entry({ current: true }), { canExport: false })), ['delete'], 'no folder picker: no Export…');
});

test('27.12.2026 – the open company: its name and logo first, with the right to them; a phone app that cannot leave has no Delete…', () => {
  const open = companyMenu(entry({ current: true }), { canExport: true, canEdit: true });
  assert.deepEqual(actions(open), ['edit', 'export', 'delete']);
  assert.equal(open[0]!.label, 'Name and logo…');
  assert.deepEqual(actions(companyMenu(entry({ current: true }), { canExport: false, canEdit: true, canDelete: false })), ['edit']);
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
