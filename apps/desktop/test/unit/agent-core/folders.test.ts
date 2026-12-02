// Wave 3 review fixes: the agent core folders stay consistent with the agents and the skill library.
// - an id that cannot name a folder (an old import) has no SYSTEM.md and so no instructions: other edits work, a notice;
// - a SYSTEM.md link is never followed (a notice, the last good text stays in use);
// - agents.core names Main Skills that sit in the wrong folder (an own copy of a shared name hides nothing, B-066) and
//   gives the skills' paths to the owner only.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { realtimeInstructions } from '../../../src/runtime/calls/realtime/setup.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { coreFixture, skillMd } from './fixture.ts';

function setup(hook = true) {
  const f = coreFixture();
  if (hook) f.org.setCoreFiles(f.core);
  return f;
}

const put = (dir: string, text: string) => { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'SKILL.md'), text); };

test('an id that cannot name a folder has no SYSTEM.md: no instructions, other edits work, a notice', () => {
  const f = setup(false);
  try {
    const odd = f.org.create({ name: 'Odd', instructions: 'Old import.', createdBy: 'human' });
    f.db.run('UPDATE agents SET id = ? WHERE id = ?', ['agent one', odd.id]); // an id an older store may have kept
    f.org.setCoreFiles(f.core);
    assert.deepEqual(f.core.start(), { agents: 1, notices: 1 });
    assert.equal(f.org.instructions('agent one'), '');
    assert.throws(() => f.org.update('agent one', { instructions: 'Edited in the app.' }), /no agent folder/);
    assert.equal(f.org.update('agent one', { role: 'Importer' }).role, 'Importer', 'other edits are not refused');
    const info = f.core.info('agent one', true);
    assert.equal(info.notice?.problem, 'no-folder');
    assert.deepEqual([info.inUse, info.folder, info.mainSkills], [false, undefined, []]);
    assert.ok(!existsSync(path.join(f.data, 'agents', 'agent one')));
  } finally { f.cleanup(); }
});

test('a SYSTEM.md link is never followed', (t) => {
  const f = setup();
  try {
    const writer = f.org.create({ name: 'Writer', instructions: 'Mine.', createdBy: 'human' });
    f.core.start();
    const elsewhere = path.join(f.temp.dir, 'elsewhere.md');
    writeFileSync(elsewhere, 'Text from another folder.');
    rmSync(f.file(writer.id));
    try { symlinkSync(elsewhere, f.file(writer.id), 'file'); } catch { t.skip('this system does not allow file links here'); return; }
    assert.equal(f.org.instructions(writer.id), 'Mine.', 'the text read last stays in use');
    const info = f.core.info(writer.id, false);
    assert.equal(info.notice?.problem, 'unreadable');
    f.org.update(writer.id, { instructions: 'Saved in the app.' });
    assert.equal(readFileSync(elsewhere, 'utf8'), 'Text from another folder.', 'never written through the link');
    assert.equal(readFileSync(f.file(writer.id), 'utf8'), 'Saved in the app.\n');
  } finally { f.cleanup(); }
});

test('other readers that act on the instructions read SYSTEM.md: a voice call\'s brief', () => {
  const f = setup();
  try {
    const writer = f.org.create({ name: 'Writer', instructions: 'Cached.', createdBy: 'human' });
    f.core.start();
    writeFileSync(f.file(writer.id), 'From SYSTEM.md, edited on disk.');
    const s = { org: f.org, agentCore: f.core, chats: { get: () => ({ title: 'Plan' }) }, settings: { get: () => ({}) } } as unknown as RuntimeServices;
    const brief = realtimeInstructions(s, writer.id, 'cv_1');
    assert.ok(brief.includes('From SYSTEM.md, edited on disk.') && !brief.includes('Cached.'), brief);
  } finally { f.cleanup(); }
});

test('agents.core names misplaced Main Skills; an own copy of a shared name is no problem (B-066 routes); skill paths only for the owner', () => {
  const f = setup();
  try {
    const one = f.org.create({ name: 'One', instructions: '', createdBy: 'human' });
    const two = f.org.create({ name: 'Two', instructions: '', createdBy: 'human' });
    f.core.start();
    put(path.join(f.resources, 'skills', 'writing-tips'), skillMd('writing-tips', 'A built-in skill.'));
    const [first, second] = [one.id, two.id].sort();
    put(path.join(f.data, 'agents', first, 'skills', 'writing-tips'), skillMd('writing-tips', 'Hides the built-in.'));
    put(path.join(f.data, 'agents', first, 'skills', 'both'), skillMd('both', 'The first agent\'s.'));
    put(path.join(f.data, 'agents', second, 'skills', 'both'), skillMd('both', 'The second agent\'s.'));
    put(path.join(f.data, 'agents', second, 'skills'), skillMd('loose', 'Directly in skills/.'));
    put(path.join(f.data, 'agents', second, 'skills', 'group', 'deep'), skillMd('deep', 'Too deep.'));
    const winner = f.core.info(first, false);
    assert.equal(winner.skillProblems, undefined, 'its own copies are no problem');
    assert.deepEqual(winner.mainSkills.map((skill) => skill.path), ['', ''], 'no paths outside the owner scope');
    assert.ok(f.core.info(first, true).mainSkills.every((skill) => skill.path.startsWith(path.join(f.data, 'agents', first))));
    assert.deepEqual(f.core.info(second, false).skillProblems, [
      { folder: '', problem: 'misplaced' }, { folder: 'group/deep', problem: 'misplaced' },
    ]);
  } finally { f.cleanup(); }
});

test('start-up does not bring back a removed folder of an archived agent: start-up only reads (BA9D73EE)', () => {
  const f = setup();
  try {
    f.org.create({ name: 'Keep', instructions: 'Stays.', createdBy: 'human' });
    const gone = f.org.create({ name: 'Gone', instructions: 'Archived.', createdBy: 'human' });
    f.db.run('PRAGMA foreign_keys = OFF');
    f.db.run("INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at) VALUES ('cv_trace', ?, 'agent', 'member', 0, 1)", [gone.id]); // a trace: archived agents with one stay in the list (store/agents.ts listWithArchived)
    f.org.archive(gone.id);
    assert.ok(existsSync(f.file(gone.id)), 'the hire wrote the folder');
    f.core.start();
    f.core.stop();
    rmSync(path.dirname(f.file(gone.id)), { recursive: true, force: true }); // the person removed the leftover folder
    f.core.start(); // start-up only reads (schlank): nothing is written back
    f.core.stop();
    assert.ok(!existsSync(f.file(gone.id)), 'no folder comes back after a restart');
  } finally { f.cleanup(); }
});
