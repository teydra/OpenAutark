// A2A inbound (S2(a), 05.12.2026): the Agent Card offers only skills whose colleague (`agent` in a2a.json) exists and is not archived.
// A skill with an unknown or archived colleague is left out of the Card (and so out of what the core takes), with one log line when
// that set changes; 'team' and a skill without `agent` stay. Without the change the second and third cases are red: the Card then
// lists a skill the company cannot hand work for.
// Owns: these assertions only. Never: opens a socket or starts a runtime (test/e2e/a2a-inbound.test.mjs does, with a real archive). All data is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { agentCard, offeredConfig, readConfig } from '../../../src/runtime/a2a/config.ts';

function fixture(skills: unknown[]) {
  const dir = mkdtempSync(path.join(tmpdir(), 'a2a-offer-'));
  writeFileSync(path.join(dir, 'a2a.json'), JSON.stringify({ name: 'Example team', skills }));
  const lines: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const live = new Set<string>(['ag_live']); // ag_gone: archived; ag_never: unknown
  const offer = offeredConfig(() => readConfig(dir), (id) => live.has(id), () => ({ warn: (message, data) => { lines.push({ message, data }); } }));
  return { dir, lines, live, offer, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const SKILLS = [
  { id: 'plain', name: 'Plain', description: 'No colleague named.', tags: ['a'] },
  { id: 'named', name: 'Named', description: 'A live colleague.', tags: ['b'], agent: 'ag_live' },
  { id: 'crew', name: 'Crew', description: 'The whole team.', tags: ['c'], agent: 'team' },
  { id: 'archived', name: 'Archived', description: 'Its colleague is archived.', tags: ['d'], agent: 'ag_gone' },
  { id: 'unknown', name: 'Unknown', description: 'Its colleague never existed.', tags: ['e'], agent: 'ag_never' },
];
const ids = (config: { skills: Array<{ id: string }> }) => config.skills.map((skill) => skill.id);

test('a skill with a live colleague, with team or with none stays on the Card', () => {
  const f = fixture(SKILLS.slice(0, 3));
  try {
    assert.deepEqual(ids(f.offer()), ['plain', 'named', 'crew']);
    assert.equal(f.lines.length, 0, 'nothing to say when nothing is left out');
  } finally { f.done(); }
});

test('a skill whose colleague is archived or unknown is not on the Card, and one line says which', () => {
  const f = fixture(SKILLS);
  try {
    const config = f.offer();
    assert.deepEqual(ids(config), ['plain', 'named', 'crew']);
    const card = agentCard(config, 'http://127.0.0.1:1/a2a') as { skills: Array<{ id: string }> };
    assert.deepEqual(ids(card), ['plain', 'named', 'crew'], 'the Card, not only the config');
    assert.ok(!JSON.stringify(card).includes('ag_gone') && !JSON.stringify(card).includes('ag_never'), 'no agent id on the Card');
    assert.equal(f.lines.length, 1);
    assert.deepEqual(f.lines[0].data, { skills: ['archived', 'unknown'], agents: ['ag_gone', 'ag_never'] });
    f.offer(); f.offer();
    assert.equal(f.lines.length, 1, 'the same set is told once, not on every card request');
  } finally { f.done(); }
});

test('archiving a colleague later takes the skill off the Card, restoring brings it back', () => {
  const f = fixture(SKILLS.slice(0, 2));
  try {
    assert.deepEqual(ids(f.offer()), ['plain', 'named']);
    f.live.delete('ag_live');
    assert.deepEqual(ids(f.offer()), ['plain']);
    assert.equal(f.lines.length, 1);
    f.live.add('ag_live');
    assert.deepEqual(ids(f.offer()), ['plain', 'named']);
  } finally { f.done(); }
});

test('when every skill is left out the Card offers none (no invented default skill)', () => {
  const f = fixture([SKILLS[3]]);
  try {
    assert.deepEqual(ids(f.offer()), []);
  } finally { f.done(); }
});
