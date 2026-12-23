// Sources that stood behind checked results rank a little higher (knowledge/opened.ts ProvenSources, 3.1.34): counted from the
// opens the runs keep and how their tasks ended, held against the average, for near ties only.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { MemoryTree } from '../../../src/runtime/knowledge/memory-tree.ts';
import { ProvenSources } from '../../../src/runtime/knowledge/opened.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

const by = { agentId: 'ag_tom' };

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-proven-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const store = () => new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  const now = h.clock.now();
  h.db.run(`INSERT OR IGNORE INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_tom', 'Tom', '{}', 'human', ?, ?)`, [now, now]);
  let count = 0;
  /** A task that ended so, and what was opened in it: by the agent in the task, or by a split part of a run elsewhere. */
  const ended = (how: { status?: string; verification?: string; title?: string; part?: boolean; at?: number }, ...opened: string[]) => {
    const n = ++count, at = how.at ?? now - 1000;
    h.db.run(`INSERT INTO tasks (id, title, status, result, created_by, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, 'human', ?, ?, ?)`,
      [`tk_${n}`, how.title ?? 'Work', how.status ?? 'done', JSON.stringify({ summary: 's', verification: how.verification }), at, at, at]);
    if (how.part) {
      h.db.run(`INSERT INTO split_groups (id, agent_id, parent_run_id, task_id, thread, goal, created_at) VALUES (?, 'ag_tom', 'run_0', ?, 'main', 'Plan', ?)`, [`g_${n}`, `tk_${n}`, at]);
      h.db.run(`INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES (?, ?, 'ag_tom', 1, 'Look', 'b', ?)`, [`s_${n}`, `g_${n}`, at]);
    }
    h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at, task_id, split_id) VALUES (?, 'ag_mia', 'chat', 'done', ?, ?, ?)`,
      [`run_${n}`, at, how.part ? null : `tk_${n}`, how.part ? `s_${n}` : null]);
    opened.forEach((id, seq) => h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, 'tool_call', 'knowledge.open', ?, ?)`,
      [`ri_${n}_${seq}`, `run_${n}`, seq + 1, JSON.stringify({ callId: `c${seq}`, args: JSON.stringify({ id }) }), at]));
  };
  const proofs = () => new ProvenSources(h.db, new MemoryTree(() => root)).read(now);
  return { h, store, ended, proofs, now };
}

test('among equals the source behind checked results comes first and says so; a clearly better match stays first', async (t) => {
  const { store, ended } = world(t);
  const knowledge = store();
  for (const name of ['alpha', 'beta']) knowledge.memoryWrite({ folder: 'company', title: `Quay ${name}`, text: 'The quay closes at six.' });
  knowledge.memoryWrite({ folder: 'company', title: 'Quay crane', text: 'The quay crane is booked; crane hours on the quay.' });
  const [first, second] = (await knowledge.search('quay', 8, by)).filter((hit) => /alpha|beta/.test(hit.title));
  for (let i = 0; i < 3; i++) { ended({ verification: 'verified', title: 'Secret merger' }, second.id); ended({ verification: 'claimed_by_agent' }, first.id); }
  const again = store();
  const hits = await again.search('quay', 8, by);
  const ties = hits.filter((hit) => /alpha|beta/.test(hit.title));
  assert.deepEqual(ties.map((hit) => [hit.id, hit.checked]), [[second.id, 3], [first.id, undefined]]);
  assert.doesNotMatch(JSON.stringify(hits), /Secret merger/, 'a count, never which task');
  assert.equal((await again.search('quay crane', 8, by))[0].title, 'Quay crane');
});

test('a source counts by how its tasks ended, against the average: opened everywhere gains nothing, one good end little', (t) => {
  const { ended, proofs, now } = world(t);
  for (let i = 0; i < 6; i++) ended({ verification: i < 3 ? 'verified' : 'claimed_by_agent' }, 'chats', ...(i < 3 ? ['skill:good'] : ['skill:bad']));
  ended({ verification: 'reported_by_human', part: true }, 'skill:part');
  ended({ status: 'dropped' }, 'skill:bad');
  ended({ verification: 'verified', at: now - 100 * 24 * 3600_000 }, 'skill:old');
  const read = proofs();
  assert.equal(read.get('skill:chats')?.lift, 0, 'opened in good and bad ends alike');
  assert.equal(read.get('skill:good')?.checked, 3);
  assert.equal(read.get('skill:part')?.checked, 1, 'a part\'s open counts for the task its group worked on');
  assert.ok(read.get('skill:good')!.lift > 2 * read.get('skill:part')!.lift, 'three good ends say more than one');
  assert.ok(read.get('skill:good')!.lift < 1);
  assert.equal(read.has('skill:bad'), false);
  assert.equal(read.has('skill:old'), false, 'older than 90 days');
});

test('a task whose result nobody can read proves nothing and takes the proof from no other', (t) => {
  const { h, ended, proofs } = world(t);
  for (let i = 0; i < 6; i++) ended({ verification: i < 3 ? 'verified' : 'claimed_by_agent' }, i < 3 ? 'skill:good' : 'skill:bad');
  ended({ verification: 'verified' }, 'skill:broken');
  assert.equal(proofs().get('skill:good')?.checked, 3);
  h.db.run(`UPDATE tasks SET result = '{cut' WHERE id = (SELECT id FROM tasks ORDER BY rowid DESC LIMIT 1)`);
  assert.equal(proofs().get('skill:good')?.checked, 3);
  assert.equal(proofs().has('skill:broken'), false);
});
