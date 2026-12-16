// Round 46, H and J: saving a skill keeps its mode keys as written, and a skill named like a note file opens from its own
// search hit. Real SkillLibrary, KnowledgeStore and SQLite on temp folders.
// Owns: these assertions only. Never: production paths.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-r46-small-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const h = setup();
  const { services, clock, db } = h;
  const skills = services.skills = new SkillLibrary({ paths: { workspace, resources: path.join(root, 'resources') }, clock, home: '' });
  const knowledge = services.knowledge = new KnowledgeStore({ db, clock, root: path.join(root, 'notes'), services: () => services });
  return { workspace, skills, knowledge, agent: ctxFor(h).agent };
}

test('a saved skill stays in its mode, also when the key reads like a number or null', t => {
  const f = fixture(t);
  for (const key of ['007', 'null', '12', 'true', 'video']) {
    const info = f.skills.save({ name: `skill-${key}`, description: 'Use', body: 'Steps.', ownerAgentId: f.agent.id, modes: [key] });
    assert.deepEqual(info.modes, [key]);
    assert.ok(f.skills.indexFor({ ...f.agent, skills: [] }, { key, skills: [] } as never).some(entry => entry.name === info.name), key);
  }
  const mixed = f.skills.save({ name: 'mixed', description: 'Use', body: 'Steps.', ownerAgentId: f.agent.id, modes: ['web', '007'] });
  assert.deepEqual(mixed.modes, ['web', '007']);
});

test('a discovered skill whose name ends in .md opens from its search hit; note ids stay notes', async t => {
  const f = fixture(t);
  const dir = path.join(f.workspace, 'skills', 'manual');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: manual.md\ndescription: Help\n---\n\nNimbusguide');
  const hit = (await f.knowledge.search('Nimbusguide', 10, { agentId: f.agent.id }))[0];
  assert.equal(hit.id, 'skill:manual.md');
  assert.match(f.knowledge.open(f.agent.id, hit.id).text, /Skill manual\.md, loaded[\s\S]*Nimbusguide/);
  // A bare .md path and `note:` are still a note, never the skill of that name.
  for (const id of ['manual.md', 'note:manual.md']) assert.throws(() => f.knowledge.open(f.agent.id, id), (error: unknown) => (error as { code?: string }).code === 'not_found', id);
});
