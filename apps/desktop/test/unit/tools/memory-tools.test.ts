// The four memory tools: memory.write keeps a note (the caller's own folder by default) that knowledge.find finds and
// knowledge.open shows; memory.forget removes it.
// Owns: these assertions only. Never: ranking (knowledge/search.test.ts).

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
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';

const tool = (name: string) => [...memoryTools, ...findTools].find((entry) => entry.name === name)!;
const textOf = (out: ToolOutput) => (out.content[0] as { text: string }).text;

function world(t: { after(fn: () => void): void }) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-memory-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const services = h.services as RuntimeServices;
  services.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => services });
  services.modes = { get: () => ({ key: 'general' }) } as unknown as RuntimeServices['modes'];
  services.skills = { list: () => [], indexFor: () => [] } as unknown as RuntimeServices['skills'];
  const run = async (name: string, args: Record<string, unknown>) => tool(name).run(args as never, ctxFor(h));
  return { run };
}

test('exactly these tools', () => {
  assert.deepEqual([...memoryTools, ...findTools].map((entry) => entry.name), ['memory.write', 'memory.forget', 'knowledge.find', 'knowledge.open']);
});

test('a note is written, found, opened and forgotten', async (t) => {
  const { run } = world(t);
  const made = await run('memory.write', { title: 'Export setting', text: 'Always H.264.', description: 'When a video is exported.', tags: ['video'] });
  assert.equal((made.structured as { path: string }).path, 'agents/ag_tom/export-setting.md');
  const again = await run('memory.write', { title: 'Export setting', text: 'Always H.265.', description: 'When a video is exported.' });
  assert.equal((again.structured as { outcome: string }).outcome, 'updated');
  assert.match(textOf(await run('knowledge.find', { query: 'video export' })), /^- \[note:agents:ag_tom:export-setting\.md\] Export setting \(\d{4}-\d{2}-\d{2}\) – When a video is exported\.$/);
  assert.match(textOf(await run('knowledge.open', { id: 'note:agents:ag_tom:export-setting.md' })), /tags: video[\s\S]*Always H\.265\./);
  assert.equal(textOf(await run('knowledge.find', {})), 'No skills for this mode.');
  assert.equal((await run('memory.forget', { path: 'agents/ag_tom/export-setting.md' })).isError, undefined);
  assert.equal(textOf(await run('knowledge.find', { query: 'video export' })), 'Nothing fits. Other words may.');
  assert.equal((await run('memory.forget', { path: 'agents/ag_tom/export-setting.md' })).isError, true);
});

test('a website folder is stored under its host; pinned moves the note into pinned/', async (t) => {
  const { run } = world(t);
  const made = await run('memory.write', { folder: 'company/websites/GitHub.com', title: 'Login', text: 'Use the key.', description: 'Signing in.' });
  assert.equal((made.structured as { path: string }).path, 'company/websites/github.com/login.md');
  const pinned = await run('memory.write', { title: 'Name', text: 'Call me Toni.', description: 'Every turn.', pinned: true });
  assert.equal((pinned.structured as { path: string }).path, 'agents/ag_tom/pinned/name.md');
});
