// Round 46 F and I: an in-place save keeps the author's other front matter, and search follows a corrected SKILL.md even
// when its timestamp (and size) did not change.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { ManualClock } from '../fakes.ts';
import { memoryDb } from '../store/helpers.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-r46-meta-'));
  const workspace = path.join(root, 'workspace');
  const clock = new ManualClock();
  const skills = new SkillLibrary({ paths: { workspace, resources: path.join(root, 'resources') }, clock, home: '' });
  const put = (name: string, head: string, body: string) => {
    const file = path.join(workspace, 'skills', name, 'SKILL.md');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `---\nname: ${name}\ndescription: Help\n${head}---\n\n${body}\n`);
    return file;
  };
  return { root, clock, skills, put };
}

const AUTHOR = [
  'license: MIT',
  'compatibility: >',
  '  Needs git.',
  '',
  '  And node.',
  'allowed-tools:',
  '- Read',
  'metadata:',
  '  version: 3',
  '  author:',
  '    name: Ada',
  '  modes: [video]',
  '  always: true',
  '',
].join('\n');

test('F: an in-place save keeps licence, version and the other fields it does not write', () => {
  const { root, skills, put } = fixture();
  try {
    const file = put('briefing', AUTHOR, 'Steps');
    skills.save({ name: 'briefing', description: 'New words', body: 'Revised' });
    const first = readFileSync(file, 'utf8');
    const { data, body } = parseFrontMatter(first);
    assert.equal(data.license, 'MIT');
    assert.equal(data.compatibility, 'Needs git. And node.');
    assert.match(first, /\nallowed-tools:\n- Read\n/);
    assert.deepEqual(data.metadata, { version: 3, author: { name: 'Ada' }, modes: ['video'], always: true });
    assert.equal(data.description, 'New words');
    assert.equal(body, 'Revised');
    skills.save({ name: 'briefing', description: 'New words', body: 'Revised' });
    assert.equal(readFileSync(file, 'utf8'), first, 'saving again changes nothing');
    skills.save({ name: 'briefing', description: 'New words', body: 'Revised', modes: [] });
    assert.deepEqual(parseFrontMatter(readFileSync(file, 'utf8')).data.metadata, { version: 3, author: { name: 'Ada' }, always: true });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('F: CRLF files and one-line metadata keep their fields too; an own copy takes over no foreign header', () => {
  const { root, skills, put } = fixture();
  try {
    const file = put('layout', 'license: MIT\nmetadata: {"version": "2", "modes": ["video"]}\n', 'Steps');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/\n/g, '\r\n'));
    skills.save({ name: 'layout', description: 'Help', body: 'Revised' });
    const { data } = parseFrontMatter(readFileSync(file, 'utf8'));
    assert.equal(data.license, 'MIT');
    assert.deepEqual(data.metadata, { version: '2', modes: ['video'] });

    const own = skills.save({ name: 'layout', description: 'Help', body: 'Mine', ownerAgentId: 'tom' });
    assert.equal(own.path, path.dirname(file), 'the shared copy is edited where it is');
    skills.save({ name: 'mine-only', description: 'Help', body: 'Mine', ownerAgentId: 'ada' });
    const copy = skills.save({ name: 'mine-only', description: 'Help', body: 'Copy', ownerAgentId: 'tom' });
    assert.doesNotMatch(readFileSync(path.join(copy.path, 'SKILL.md'), 'utf8'), /license/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('I: search follows a corrected skill although timestamp and size stayed the same', async () => {
  const { root, clock, skills, put } = fixture();
  try {
    const services = { skills } as Record<string, unknown>;
    const knowledge = new KnowledgeStore({ db: memoryDb(), clock, root: path.join(root, 'notes'), services: () => services as never });
    const stamp = new Date(Date.UTC(2026, 0, 1));
    const edit = (body: string) => utimesSync(put('atlas', '', body), stamp, stamp);
    const hits = async (word: string) => (await knowledge.search(word, 10, { agentId: 'tom' })).filter(hit => hit.id === 'skill:atlas').length;
    for (const [before, after] of [['Zephyr', 'Cobalt'], ['Cobalt', 'Longer procedure']]) {
      edit(before);
      clock.advance(5000);
      assert.equal(await hits(before), 1);
      await wait(50); // file times tick coarsely
      edit(after);
      clock.advance(5000);
      assert.equal(await hits(before), 0, `${before} is gone`);
      assert.equal(await hits(after.split(' ')[0]), 1, `${after} is found`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
