// CEO 22.12.2026: the built-in skill team explains how a good team is set up and how an agent writes and decides like one
// person, and the one search finds both pages from the words a person would use, over every skill Autark ships. What such
// a double learned from private chats stays with it: no colleague's search offers its notes or a personal assistant's, nor
// the notes of an agent that works for another person.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { teammates } from '../../../src/runtime/knowledge/acl.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

type Row = { id: string; manager?: string; person?: string; template?: string; mode?: string };

function world(t: { after(fn: () => void): void }, rows: Row[]) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-team-pages-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.skills = new SkillLibrary({ paths: { workspace: root, resources: RESOURCES }, clock: h.clock, home: '' }) as unknown as RuntimeServices['skills'];
  const now = h.clock.now();
  for (const row of rows) {
    h.db.run(`INSERT OR REPLACE INTO agents (id, name, avatar, manager_id, person_manager_id, template, mode, created_by, created_at, updated_at)
      VALUES (?, ?, '{}', ?, ?, ?, ?, 'human', ?, ?)`, [row.id, row.id, row.manager ?? null, row.person ?? null, row.template ?? null, row.mode ?? 'general', now, now]);
  }
  return { h, knowledge, skills: services.skills };
}

test('the next search finds the corrected method by its own words and no longer finds the discarded one', async (t) => {
  const { knowledge, skills } = world(t, [{ id: 'ag_head' }, { id: 'ag_else' }]);
  const by = { agentId: 'ag_head' };
  const id = 'skill:team/handover';
  const page = { name: 'team', page: 'handover', ownerAgentId: by.agentId,
    lesson: { when: 'Resuming interrupted assignments', except: 'A new project kickoff', check: 'A second reader finished without a question.' } };
  const saved = skills.savePage!({ ...page, text: 'Start with the trailhead.' });
  const hits = async (term: string, reader = by) => (await knowledge.search(term, 8, reader)).map(hit => hit.id);
  assert.ok((await hits('trailhead')).includes(id));
  assert.ok(!(await hits('trailhead', { agentId: 'ag_else' })).includes(id), 'not another branch’s overlay');
  const hint = (text: string, reader = by) => knowledge.hint(text, { ...reader, conversationId: 'test' });
  assert.ok((await hint('resuming interrupted assignments'))?.includes(id));
  assert.ok(!(await hint('resuming interrupted assignments', { agentId: 'ag_else' }))?.includes(id));
  assert.ok(!(await hint('new project kickoff'))?.includes(id), 'exception is not a trigger');
  assert.ok(!(await hint('second reader finished'))?.includes(id), 'the check is not a trigger');
  const next = { ...page.lesson, revises: saved.lessonRevision, when: 'Continuing paused migrations' };
  skills.savePage!({ ...page, text: 'Start with the checkpoint.', lesson: next });
  assert.ok(!(await hits('trailhead')).includes(id));
  assert.ok((await hits('checkpoint')).includes(id));
  assert.ok(!(await hint('resuming interrupted assignments'))?.includes(id), 'old scope retired');
  assert.ok((await hint('continuing paused migrations'))?.includes(id));
  assert.match(knowledge.open(by.agentId, id).text, /A new project[\s\S]*checkpoint[\s\S]*A second reader/);
});

test('the two team pages are found from the words a person would use', async (t) => {
  const { knowledge } = world(t, [{ id: 'ag_boss', template: 'manager', mode: 'manager' }]);
  const first = async (query: string) => (await knowledge.search(query, 8, { agentId: 'ag_boss' })).slice(0, 3).map((hit) => hit.id);
  for (const query of ['Team aufsetzen', 'how many agents do we need', 'set up a good team']) {
    const hits = await first(query);
    assert.ok(hits.includes('skill:team/setting-up-a-team'), `${query}: ${hits.join(', ')}`);
  }
  for (const query of ['answer my WhatsApp like me', 'antworte auf WhatsApp wie ich', 'digital twin']) {
    const hits = await first(query);
    assert.ok(hits.includes('skill:team/personal-double'), `${query}: ${hits.join(', ')}`);
  }
});

test('teammates: the agents of two people share no notes, and the notes of an assistant or a double are offered to no colleague beside it', (t) => {
  const { h } = world(t, [
    { id: 'ag_boss', template: 'manager', mode: 'manager' },
    { id: 'ag_head', template: 'head', mode: 'manager', person: 'human' },
    { id: 'ag_doer', manager: 'ag_head' },
    { id: 'ag_double', template: 'double' },
    { id: 'ag_switched', template: 'double', mode: 'manager' },
    { id: 'ag_assistant', mode: 'secretary' },
    { id: 'ag_helper', manager: 'ag_double' },
    { id: 'ag_anna', mode: 'manager', person: 'per_anna' },
    { id: 'ag_annas', template: 'double', person: 'per_anna' },
  ]);
  const of = (id: string) => [...teammates(h.db, id).keys()].filter((mate) => mate !== 'ag_tom').sort();
  assert.deepEqual(of('ag_boss'), ['ag_head'], 'the CEO\'s own agents, written with and without his id, still find each other');
  assert.deepEqual(of('ag_head'), ['ag_boss', 'ag_doer'], 'its reports and the manager beside it, not the CEO\'s doubles or assistant, whatever mode they work in');
  assert.deepEqual(of('ag_double'), ['ag_boss', 'ag_head', 'ag_helper'], 'the double itself still finds what the team knows');
  assert.deepEqual(of('ag_helper'), ['ag_double'], 'a helper of the double works from its notes');
  assert.deepEqual(of('ag_anna'), [], 'nothing of the CEO\'s agents, nothing of her double');
  assert.deepEqual(of('ag_annas'), ['ag_anna']);
});
