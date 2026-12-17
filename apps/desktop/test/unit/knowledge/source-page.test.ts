// Opening a chat hit: the page of the real row, not of a "#3 " quoted in another line; a line that does not exist is not found.
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-source-page-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => h.services });
  h.services.knowledge = store;
  const say = (body: string) => h.chats.send({ conversationId: h.chat.id, body, authorId: HUMAN_ID });
  return { h, store, say };
}

test('the default page of a chat hit follows the real row, even when an earlier line quotes "#3 "', async (t) => {
  const { h, store, say } = world(t);
  say('Start');
  say('Old list:\n#3 Postpone\n' + 'x'.repeat(6500));
  say('Proceed cobalt');
  const id = `chat:${h.chat.id}:3`;
  const page = store.open('ag_tom', id);
  assert.equal(page.page, 2);
  assert.match(page.text, /Proceed cobalt/);
  assert.equal(store.open('ag_tom', id, 1).page, 1, 'an explicit page stays');
});

test('a chat line that does not exist is not found, though lines around it do', async (t) => {
  const { h, store, say } = world(t);
  for (const body of ['one', 'two', 'three']) say(body);
  assert.match(store.open('ag_tom', `chat:${h.chat.id}:3`).text, /#3 Person: three/);
  for (const page of [undefined, 1]) assert.throws(() => store.open('ag_tom', `chat:${h.chat.id}:4`, page), { code: 'not_found' });
});
