// What a search hit shows and what counts as opened: a chat line found by its file's name shows the name, and a note opened by its
// path ranks like the same note opened by its hit id.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-hits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  return { h, knowledge, now: h.clock.now() };
}

const by = { agentId: 'ag_tom' };

test('a chat line found by its file shows the file name; a body match keeps its body-only line', async (t) => {
  const { h, knowledge } = world(t);
  const file = { fileId: 'f1', name: 'marigold.pdf', mime: 'application/pdf', size: 1 };
  h.chats.send({ conversationId: h.chat.id, body: 'See attached.', authorId: HUMAN_ID, attachments: [file] });
  h.chats.send({ conversationId: h.chat.id, body: 'The marigold bed is ready.', authorId: HUMAN_ID, attachments: [{ ...file, fileId: 'f2', name: 'plan.pdf' }] });
  const lines = (await knowledge.search('marigold', 8, by)).filter((hit) => hit.kind === 'chat').map((hit) => hit.line).sort();
  assert.deepEqual(lines, ['See attached. [files: marigold.pdf]', 'The marigold bed is ready.']);
});

test('a note opened by its path counts as opened like the hit id', async (t) => {
  const { h, knowledge, now } = world(t);
  for (const title of ['Atlas red', 'Atlas tan']) knowledge.memoryWrite({ folder: 'company', title, text: 'Quay timetable.' });
  const [, later] = await knowledge.search('Atlas', 8, by);
  const opened = later.id.slice(5).replaceAll(':', '/');
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status, started_at) VALUES ('run_o', 'ag_tom', 'chat', 'done', ?)`, [now]);
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_o', 'run_o', 1, 'tool_call', 'knowledge.open', ?, ?)`,
    [JSON.stringify({ callId: 'c1', args: JSON.stringify({ id: opened }) }), now]);
  assert.equal((await knowledge.search('Atlas', 8, by))[0].id, later.id, `opened as ${opened}`);
});
