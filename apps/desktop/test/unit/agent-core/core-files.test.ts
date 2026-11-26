// SYSTEM.md in <data>/agents/<id>/ is the one place an agent's instructions live (Schlank 26.11.2026: no copy in a row).
// - a hire gets its folder with its first text; start only looks at every folder (archived agents too) and writes nothing;
// - an edit in the app writes SYSTEM.md before the row is saved; an edit without new instructions leaves it alone;
//   a folder that cannot be written refuses the edit (nothing saved);
// - an edit on disk is simply the new text: org.instructions reads it at once, the person's bytes stay;
// - too large, binary, non-UTF-8 or unreadable files keep the text read last in use with a quiet notice; fixing clears
//   it; the app replacing such a file keeps it once as SYSTEM.rejected.md;
// - a deleted SYSTEM.md keeps the text read last while the app runs (with a notice) and is written again from it when the
//   watcher hands the removal over (never dropped); removed while the app was closed there is none until the file is
//   back, and the standard comment is not written into its place (it would be the newer file on every linked PC);
//   an empty file means no instructions; the old agents.instructions column is never read;
// - the data folder watcher hands SYSTEM.md and Main Skill changes under agents/ over (temporary files ignored).
// Owns: these assertions only. Never: real timers beyond a debounce of 1 ms, or the person's folders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REJECTED_FILE } from '../../../src/runtime/agent-core/service.ts';
import { classify } from '../../../src/runtime/agent-core/watch.ts';
import { syncStandard } from '../../../src/runtime/org/standard.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { coreFixture, fakeWatch, skillMd } from './fixture.ts';

const code = (expected: string) => (error: unknown) => error instanceof WorkforceError && error.code === expected;
const read = (file: string) => readFileSync(file, 'utf8');

test('a hire gets its folder with its first text; start looks at every folder and writes nothing', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const manager = f.org.ensureSeed()!;
    const writer = f.org.create({ name: 'Writer', role: 'Copywriter', instructions: 'Write short.\r\nNo jargon.  ', createdBy: 'human' });
    const old = f.org.create({ name: 'Old', instructions: 'Old ways.', createdBy: 'human' });
    f.db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('run_1', ?, 'message', 'done')`, [old.id]); // F14: it worked once
    f.org.archive(old.id);
    assert.equal(read(f.file(writer.id)), 'Write short.\nNo jargon.\n');
    assert.ok(read(f.file(manager.id)).includes('personal manager'));
    const label = JSON.parse(read(path.join(f.data, 'agents', writer.id, 'agent.json')));
    assert.deepEqual(label, { format: 'workforce-agent-core', version: 1, id: writer.id, name: 'Writer', role: 'Copywriter' });
    const mtime = statSync(f.file(writer.id)).mtimeMs;
    assert.deepEqual(f.core.start(), { agents: 3, notices: 0 }, 'archived agents keep their folder');
    assert.equal(statSync(f.file(writer.id)).mtimeMs, mtime, 'start writes nothing');
    assert.equal(f.org.instructions(writer.id), 'Write short.\nNo jargon.');
    assert.equal(f.db.get<{ instructions: string }>('SELECT instructions FROM agents WHERE id = ?', [writer.id])!.instructions, '', 'no copy in the row');
    assert.ok(!('instructions' in f.org.get(writer.id)!), 'nor in the agent');
  } finally { f.cleanup(); }
});

test('an edit in the app writes SYSTEM.md first; other edits leave the file alone', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Old.', createdBy: 'human' });
    f.core.start();
    const heard = f.events.of('agentCore.changed').length;
    f.org.update(writer.id, { instructions: 'Be brief.' });
    assert.equal(read(f.file(writer.id)), 'Be brief.\n');
    assert.equal(f.events.of('agentCore.changed').length, heard + 1, 'the agent page reads it again');
    const mtime = statSync(f.file(writer.id)).mtimeMs;
    f.org.update(writer.id, { role: 'Editor', name: 'Wren' });
    f.org.update(writer.id, { instructions: 'Be brief.' });
    assert.equal(statSync(f.file(writer.id)).mtimeMs, mtime, 'the same text writes nothing');
    assert.deepEqual(JSON.parse(read(path.join(f.data, 'agents', writer.id, 'agent.json'))).name, 'Wren', 'agent.json follows a rename');
  } finally { f.cleanup(); }
});

test('a folder that cannot be written refuses the edit; nothing is saved', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Keep me.', createdBy: 'human' });
    f.core.start();
    const folder = path.join(f.data, 'agents', writer.id);
    rmSync(folder, { recursive: true, force: true });
    writeFileSync(folder, 'a file where the folder belongs');
    assert.throws(() => f.org.update(writer.id, { instructions: 'Lost?', role: 'Gone' }), code('unavailable'));
    assert.equal(f.org.get(writer.id)!.role, '', 'the row is not saved either');
    assert.equal(f.org.instructions(writer.id), 'Keep me.', 'the text read last stays in use');
    assert.equal(f.core.info(writer.id, true).inUse, false);
  } finally { f.cleanup(); }
});

test('an edit on disk is the new text at once; the person\'s bytes stay as they are', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Original.', createdBy: 'human' });
    f.core.start();
    writeFileSync(f.file(writer.id), '﻿Use British spelling.\r\n');
    assert.equal(f.org.instructions(writer.id), 'Use British spelling.');
    assert.ok(read(f.file(writer.id)).startsWith('﻿'), 'nothing rewrites the person\'s file');
    f.org.update(writer.id, { instructions: 'Use British spelling.' });
    assert.ok(read(f.file(writer.id)).startsWith('﻿'), 'an edit to what the file already says writes nothing');
  } finally { f.cleanup(); }
});

test('too large, binary, non-UTF-8 files keep the text read last with a quiet notice; fixing clears it', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Good.', createdBy: 'human' });
    f.core.start();
    const cases: Array<[string | Buffer, string]> = [
      ['x'.repeat(60_001), 'too-large'], // B-083: MAX_SYSTEM_MD
      [Buffer.alloc(250 * 1024, 0x61), 'too-large'], // past SYSTEM_MAX_BYTES: not read at all
      [Buffer.from([0x41, 0x00, 0x42]), 'not-text'],
      [Buffer.from([0xff, 0xfe, 0x41]), 'not-text'],
    ];
    for (const [content, problem] of cases) {
      writeFileSync(f.file(writer.id), content);
      const info = f.core.info(writer.id, false);
      assert.equal(info.notice?.problem, problem);
      assert.equal(info.inUse, false);
      assert.equal(info.folder, undefined, 'no path without the owner');
      assert.equal(f.org.instructions(writer.id), 'Good.');
    }
    assert.ok(f.events.of('agentCore.changed').length >= 2, 'the view hears about it');
    writeFileSync(f.file(writer.id), 'Fixed.');
    const fixed = f.core.info(writer.id, true);
    assert.equal(fixed.notice, undefined);
    assert.equal(fixed.inUse, true);
    assert.equal(fixed.folder, path.join(f.data, 'agents', writer.id));
    assert.equal(f.org.instructions(writer.id), 'Fixed.');
    // The app replacing a problem file keeps it once.
    writeFileSync(f.file(writer.id), 'y'.repeat(60_001));
    f.core.info(writer.id, false);
    f.org.update(writer.id, { instructions: 'From the app.' });
    assert.equal(read(f.file(writer.id)), 'From the app.\n');
    assert.equal(read(path.join(f.data, 'agents', writer.id, REJECTED_FILE)), 'y'.repeat(60_001));
    assert.equal(f.core.info(writer.id, false).notice, undefined);
  } finally { f.cleanup(); }
});

test('a deleted SYSTEM.md keeps the text read last while the app runs, with a notice; an empty file means none', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Keep me running.', createdBy: 'human' });
    f.core.start();
    rmSync(f.file(writer.id));
    assert.equal(f.org.instructions(writer.id), 'Keep me running.');
    assert.equal(f.core.info(writer.id, false).notice?.problem, 'missing');
    assert.equal(existsSync(f.file(writer.id)), false, 'nothing writes it from a copy');
    f.org.update(writer.id, { instructions: 'Back.' });
    assert.equal(read(f.file(writer.id)), 'Back.\n', 'an edit writes it again');
    assert.equal(f.core.info(writer.id, false).notice, undefined);
    writeFileSync(f.file(writer.id), '');
    assert.equal(f.org.instructions(writer.id), '', 'an empty file: no instructions');
    // Removed while the app was off: none after the next start, until the file is back.
    f.core.stop();
    rmSync(f.file(writer.id));
    const again = f.restart();
    f.org.setCoreFiles(again);
    assert.deepEqual(again.start(), { agents: 1, notices: 1 });
    assert.equal(f.org.instructions(writer.id), '');
    writeFileSync(f.file(writer.id), 'Restored.');
    assert.equal(f.org.instructions(writer.id), 'Restored.');
    again.stop();
  } finally { f.cleanup(); }
});

test('a SYSTEM.md (or its folder) removed while the app runs is written again from the text read last', () => {
  const fake = fakeWatch();
  const f = coreFixture({ watch: fake.watch });
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Never drop me.', createdBy: 'human' });
    f.core.start();
    rmSync(f.file(writer.id)); // by hand, or the removal a linked PC's file sync brought
    fake.fire(`agents/${writer.id}/SYSTEM.md`);
    f.core.flush();
    assert.equal(read(f.file(writer.id)), 'Never drop me.\n', 'deleting the file never drops the instructions');
    assert.equal(f.core.info(writer.id, false).notice, undefined);
    rmSync(path.join(f.data, 'agents', writer.id), { recursive: true, force: true });
    fake.fire(`agents/${writer.id}`);
    f.core.flush();
    assert.equal(read(f.file(writer.id)), 'Never drop me.\n', 'the whole folder too');
    assert.equal(JSON.parse(read(path.join(f.data, 'agents', writer.id, 'agent.json'))).name, 'Writer');
    // Another folder under agents/ (no agent of this company) is nobody's to write again.
    mkdirSync(path.join(f.data, 'agents', 'ag_gone'), { recursive: true });
    writeFileSync(path.join(f.data, 'agents', 'ag_gone', 'SYSTEM.md'), 'Left over.');
    fake.fire('agents/ag_gone/SYSTEM.md');
    f.core.flush();
    rmSync(path.join(f.data, 'agents', 'ag_gone'), { recursive: true, force: true });
    fake.fire('agents/ag_gone');
    f.core.flush();
    assert.equal(existsSync(path.join(f.data, 'agents', 'ag_gone')), false);
  } finally { f.cleanup(); }
});

test('no usable SYSTEM.md on disk (removed or a problem file while the app was closed, a linked PC\'s still on its way): the standard comment is not written in its place', () => {
  const f = coreFixture();
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Mine.', createdBy: 'human' });
    const s = {
      db: f.db, org: f.org, log: f.log, agentCore: f.core, clock: f.time,
      settings: { get: () => ({ profile: { name: 'Ada' }, permissions: {} }) }, prompts: { text: () => 'The standard.' },
    } as unknown as Parameters<typeof syncStandard>[0];
    rmSync(f.file(writer.id));
    const again = f.restart(); // nothing read in this run
    f.org.setCoreFiles(again);
    again.start();
    Object.assign(s, { agentCore: again });
    assert.equal(again.inUse(writer.id), false);
    assert.equal(syncStandard(s, f.org.require(writer.id)), 'same');
    assert.equal(existsSync(f.file(writer.id)), false, 'a file with only the comment would be the newer one for the file sync');
    assert.equal(again.info(writer.id, false).notice?.problem, 'missing', 'its own folder lost the file: named');
    writeFileSync(f.file(writer.id), 'x'.repeat(60_001)); // grown past the limit while the app was closed
    assert.equal(syncStandard(s, f.org.require(writer.id)), 'same');
    assert.equal(statSync(f.file(writer.id)).size, 60_001, 'the file is not pushed aside for a comment');
    writeFileSync(f.file(writer.id), 'Mine.\n'); // the linked PC's file arrives, the person fixes theirs
    assert.equal(syncStandard(s, f.org.require(writer.id)), 'quiet');
    assert.match(read(f.file(writer.id)), /^Mine\.\n\n<!-- Autark standard: agent · /, 'then the comment follows the real text');
    // An agent without a folder here (a linked PC's files still on their way, a company's agent on an employee's PC): nothing is missing.
    f.org.setCoreFiles(undefined);
    const guest = f.org.create({ name: 'Guest', createdBy: 'human' });
    f.org.setCoreFiles(again);
    assert.equal(f.org.instructions(guest.id), '');
    assert.equal(again.info(guest.id, false).notice, undefined);
    assert.equal(syncStandard(s, f.org.require(guest.id)), 'same');
    assert.equal(existsSync(path.join(f.data, 'agents', guest.id)), false);
    again.stop();
  } finally { f.cleanup(); }
});

test('the folder watcher hands SYSTEM.md and Main Skill changes over; temporary files are ignored', () => {
  const fake = fakeWatch();
  const f = coreFixture({ watch: fake.watch });
  try {
    f.org.setCoreFiles(f.core);
    const writer = f.org.create({ name: 'Writer', instructions: 'Before.', createdBy: 'human' });
    f.core.start();
    assert.deepEqual(fake.targets, [f.data], 'one recursive watch on the data folder');
    const heard = () => f.events.of('agentCore.changed').filter((event) => (event as { agentId: string }).agentId === writer.id).length;
    const start = heard();
    writeFileSync(f.file(writer.id), 'Watched on disk.');
    fake.fire(`agents${path.sep}${writer.id}${path.sep}SYSTEM.md.42.tmp`);
    f.core.flush();
    assert.equal(heard(), start, 'a temporary file hands nothing over');
    fake.fire(`agents${path.sep}${writer.id}${path.sep}SYSTEM.md`);
    f.core.flush();
    assert.equal(heard(), start + 1, 'SYSTEM.md edited on disk: the agent page reads it again');
    assert.equal(f.org.instructions(writer.id), 'Watched on disk.');

    const before = f.events.of('skills.changed').length;
    const skillDir = path.join(f.data, 'agents', writer.id, 'skills', 'house-style');
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(path.join(skillDir, 'SKILL.md'), skillMd('house-style', 'Our house style for every text.'));
    fake.fire(`agents/${writer.id}/skills/house-style/SKILL.md`);
    f.core.flush();
    assert.equal(f.events.of('skills.changed').length, before + 1);
    fake.fire(`agents/${writer.id}/skills/house-style/SKILL.md`);
    f.core.flush();
    assert.equal(f.events.of('skills.changed').length, before + 1, 'an unchanged folder says nothing again');
    fake.fire(null); // no file name: every agent is checked
    f.core.flush();
    assert.ok(existsSync(f.file(writer.id)));
  } finally { f.cleanup(); }
});

test('classify: which agent and part of its folder an event names', () => {
  assert.deepEqual(classify('ag_1\\SYSTEM.md'), { agentId: 'ag_1', change: { system: true, skills: false, all: false } });
  assert.deepEqual(classify('ag_1/skills/a/SKILL.md'), { agentId: 'ag_1', change: { system: false, skills: true, all: false } });
  assert.deepEqual(classify('ag_1'), { agentId: 'ag_1', change: { system: true, skills: true, all: true } });
  assert.deepEqual(classify('ag_1/agent.json'), { agentId: 'ag_1', change: { system: false, skills: false, all: false, manifest: true } }); // B-044: its home
  assert.equal(classify('ag_1/agent.json/x'), undefined);
  assert.equal(classify('ag_1/SYSTEM.md.7.tmp'), undefined);
  assert.equal(classify('../x/SYSTEM.md'), undefined);
});
