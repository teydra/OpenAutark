// memory.write: a kept note is reported as kept even when the look for similar notes fails, and a knowledge.find hit id
// (note:company:tariff.md) rewrites that note instead of creating a second one.
// Owns: these assertions only. Never: the tools' other behaviour (memory-tools.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ctxFor, setup } from './helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-hits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  const knowledge = services.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => services });
  services.modes = { get: () => ({ key: 'general' }) } as unknown as RuntimeServices['modes'];
  services.skills = { list: () => [], indexFor: () => [] } as unknown as RuntimeServices['skills'];
  const run = async (name: string, args: Record<string, unknown>) => [...memoryTools, ...findTools].find((entry) => entry.name === name)!.run(args as never, ctxFor(h));
  return { run, knowledge };
}

type Written = { ok?: boolean; outcome?: string; path?: string };

test('a failing similar-note search does not turn a kept note into a failed write', async (t) => {
  const { run, knowledge } = world(t);
  knowledge.search = async () => { throw new Error('search unavailable'); };
  const out = await run('memory.write', { path: 'company/tariff.md', title: 'Tariff', text: 'old', description: 'Pricing' });
  assert.notEqual(out.isError, true);
  assert.equal((out.structured as Written).ok, true);
  assert.equal((out.structured as Written).outcome, 'created');
  assert.equal(knowledge.memoryRead('company/tariff.md')?.text, 'old');
});

test('a knowledge.find hit id as path rewrites that note', async (t) => {
  const { run, knowledge } = world(t);
  await run('memory.write', { path: 'company/tariff.md', title: 'Tariff', text: 'old', description: 'Pricing' });
  const found = await run('knowledge.find', { query: 'tariff' });
  const id = /note:company:tariff\.md/.exec((found.content[0] as { text: string }).text)?.[0];
  assert.equal(id, 'note:company:tariff.md');
  const out = await run('memory.write', { path: id, title: 'Tariff', text: 'new', description: 'Pricing' });
  assert.equal((out.structured as Written).outcome, 'updated');
  assert.equal(knowledge.memoryRead('company/tariff.md')?.text, 'new');
  assert.equal(knowledge.memoryRead('note/company/tariff.md'), undefined);
});

test('an ordinary path is left alone', async (t) => {
  const { run, knowledge } = world(t);
  const out = await run('memory.write', { path: 'company/notes/plain.md', title: 'Plain', text: 'ok', description: 'Plain note' });
  assert.equal((out.structured as Written).path, 'company/notes/plain.md');
  assert.equal(knowledge.memoryRead('company/notes/plain.md')?.text, 'ok');
});
