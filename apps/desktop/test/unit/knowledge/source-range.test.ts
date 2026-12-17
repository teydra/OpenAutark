// The tagger: a repeated range writes nothing, and a cut line never leaves half a character in the helper prompt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from '../tools/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { Tagger } from '../../../src/runtime/knowledge/tagger.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

/** A chat of 30 lines (the first one `first`), a helper that answers with `ranges`, and the tagger. */
function tagging(t: { after(fn: () => void): void }, first: string, ranges: Array<[number, number]>) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-range-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices & { splitHelper?: (request: { prompt: string }) => Promise<unknown> };
  const knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, bus: h.bus, root, services: () => services });
  services.knowledge = knowledge;
  services.skills = { list: () => [], every: () => [], indexFor: () => [], get: () => undefined } as unknown as RuntimeServices['skills'];
  h.chats.send({ conversationId: h.chat.id, body: first, authorId: HUMAN_ID });
  for (let line = 2; line <= 30; line++) h.chats.send({ conversationId: h.chat.id, body: `Entry ${line}`, authorId: HUMAN_ID });
  const prompts: string[] = [];
  services.splitHelper = async (request) => {
    prompts.push(request.prompt);
    return { structured: { ranges: ranges.map(([from, to], i) => ({ from, to, title: `Cargo ${i}`, summary: `Summary ${i}`, tags: ['cargo'] })) }, text: '' };
  };
  return { prompts, notes: () => knowledge.memoryFiles(`chats/${h.chat.id}`), tag: () => new Tagger(() => services).tag(h.chat.id) };
}

test('two summaries for the same lines write no file and report none, so the batch is retried', async (t) => {
  const { notes, tag } = tagging(t, 'Entry 1', [[1, 30], [1, 30]]);
  assert.equal(await tag(), 0);
  assert.deepEqual(notes(), []);
});

test('ranges that follow each other still write one note each', async (t) => {
  const { notes, tag } = tagging(t, 'Entry 1', [[1, 10], [11, 30]]);
  assert.equal(await tag(), 2);
  assert.equal(notes().length, 2);
});

test('a line cut inside a parcel emoji leaves the prompt well-formed and the next line whole', async (t) => {
  const { prompts, tag } = tagging(t, `${'a'.repeat(599)}📦`, [[1, 30]]);
  assert.equal(await tag(), 1);
  assert.ok(prompts[0].isWellFormed());
  assert.ok(prompts[0].includes('#1 Person: ' + 'a'.repeat(599) + '\n#2 Person: Entry 2'));
});
