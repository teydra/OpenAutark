// Research 46 A–C: a save never writes over another skill's SKILL.md (a folder held by a differently named one, a title
// changed on disk while the list was still cached) and never empties a skill. Real files, a manual clock, no home scan.
// Owns: these assertions. Never: production paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { ManualClock } from '../fakes.ts';

const conflict = { code: 'conflict' };

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-r46-skill-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const skills = new SkillLibrary({ paths: { workspace, resources: path.join(root, 'resources') }, clock: new ManualClock(), home: '' });
  const put = (folder: string, text: string) => {
    const dir = path.join(workspace, 'skills', folder); mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'SKILL.md'); writeFileSync(file, text); return file;
  };
  return { skills, put, read: (file: string) => readFileSync(file, 'utf8') };
}

test('A: a new skill never writes over a folder that holds a differently named one', t => {
  const f = fixture(t);
  const held = '---\nname: billing\ndescription: Help\n---\n\nManual checks';
  const file = f.put('invoices', held);
  assert.throws(() => f.skills.save({ name: 'invoices', description: 'New', body: '# Invoices' }), conflict);
  assert.equal(f.read(file), held);
  assert.equal(f.skills.get('billing')?.body, 'Manual checks');
});

test('A: a hand-written folder without a name keeps its text when the new name differs only in case', t => {
  const f = fixture(t);
  const file = f.put('Invoices', 'Manual checks');
  try { f.skills.save({ name: 'invoices', description: 'New', body: '# Invoices' }); } catch (error) { assert.equal((error as { code?: string }).code, 'conflict'); }
  assert.equal(f.read(file), 'Manual checks'); // Windows and macOS: the same folder (refused); Linux: a folder of its own
});

test('B: a title changed on disk while the list is cached is not replaced by the old name', t => {
  const f = fixture(t);
  f.put('ledger', '---\nname: ledger\n---\n\nOriginal');
  f.skills.list();
  const changed = '---\nname: payroll\n---\n\nPayroll process';
  const file = f.put('ledger', changed);
  assert.throws(() => f.skills.save({ name: 'ledger', description: 'Books', body: 'Ledger revision' }), conflict);
  assert.equal(f.read(file), changed);
  assert.equal(f.skills.get('payroll')?.body, 'Payroll process', 'the next read sees the new title at once');
  // the agent's next try finds no shared 'ledger' any more: it gets a copy of its own
  assert.notEqual(f.skills.save({ name: 'ledger', description: 'Books', body: 'Ledger revision', ownerAgentId: 'ag_a' }).path, path.dirname(file));
  assert.equal(f.read(file), changed);
});

test('C: a blank update is refused and the instructions stay; a heading alone (Settings › New skill) saves', t => {
  const f = fixture(t);
  const info = f.skills.save({ name: 'taxes', description: 'Taxes', body: '# Taxes' });
  f.skills.save({ name: 'taxes', description: 'Taxes', body: 'Important' });
  for (const body of ['', '   ', '\n\t \n']) assert.throws(() => f.skills.save({ name: 'taxes', description: 'Taxes', body }), { code: 'bad_request' });
  assert.equal(f.skills.get('taxes')?.body, 'Important');
  assert.match(f.read(path.join(info.path, 'SKILL.md')), /\nImportant\n$/);
});

test('B, on delete: removing by a title the cached list still shows leaves the renamed skill alone', t => {
  const f = fixture(t);
  f.put('ledger', '---\nname: ledger\n---\n\nOriginal');
  f.skills.list();
  const changed = '---\nname: payroll\n---\n\nPayroll process';
  const file = f.put('ledger', changed);
  assert.throws(() => f.skills.remove('ledger'), conflict);
  assert.equal(f.read(file), changed);
});
