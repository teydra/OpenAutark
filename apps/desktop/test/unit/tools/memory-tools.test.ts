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
  const textAt = (file: string) => services.knowledge.memoryRead(file)?.text;
  return { run, textAt, clock: h.clock as unknown as { advance(ms: number): number } };
}

test('validTo hides a note from that day; a rewrite without it brings it back; a bad date is refused', async (t) => {
  const { run, clock } = world(t);
  assert.equal((await run('memory.write', { title: 'Price', text: '10 EUR.', description: 'Quoting.', validTo: 'soon' })).isError, true);
  await run('memory.write', { title: 'Price', text: '10 EUR.', description: 'Quoting the price.', validTo: '2026-10-20' });
  assert.match(textOf(await run('knowledge.find', { query: 'price' })), /Price/);
  clock.advance(5 * 86_400_000);
  assert.equal(textOf(await run('knowledge.find', { query: 'price' })), 'Nothing fits. Other words may; public: true asks how others do such work.');
  await run('memory.write', { title: 'Price', text: '12 EUR.', description: 'Quoting the price.' });
  assert.match(textOf(await run('knowledge.find', { query: 'price' })), /Price/);
});

test('a new note names similar notes, not itself', async (t) => {
  const { run } = world(t);
  await run('memory.write', { title: 'Export setting', text: 'Always H.264.', description: 'When a video is exported.', tags: ['video'] });
  const made = await run('memory.write', { title: 'Video export codec', text: 'Always H.265.', description: 'When a video is exported.', tags: ['video'] });
  const similar = (made.structured as { similar?: { id: string }[] }).similar ?? [];
  assert.deepEqual(similar.map((hit) => hit.id), ['note:agents:ag_tom:export-setting.md']);
  const again = await run('memory.write', { title: 'Video export codec', text: 'Always AV1.', description: 'When a video is exported.' });
  assert.equal((again.structured as { similar?: unknown }).similar, undefined);
});

test('an update shows the text it replaced, clipped', async (t) => {
  const { run } = world(t);
  const write = async (text: string) => (await run('memory.write', { title: 'Host', text, description: 'Deploying.' })).structured as { replaced?: string; hint?: string };
  assert.equal((await write(`Port 22. ${'x'.repeat(2000)}`)).replaced, undefined);
  const again = await write('Port 2222.');
  assert.equal(again.replaced, `Port 22. ${'x'.repeat(1491)}…`);
  assert.match(again.hint ?? '', /still holds/);
  assert.equal((await write('Port 2222.')).replaced, undefined);
});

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
  assert.equal(textOf(await run('knowledge.find', { query: 'video export' })), 'Nothing fits. Other words may; public: true asks how others do such work.');
  assert.equal((await run('memory.forget', { path: 'agents/ag_tom/export-setting.md' })).isError, true);
});

test('a website folder is stored under its host; pinned moves the note into pinned/', async (t) => {
  const { run } = world(t);
  const made = await run('memory.write', { folder: 'company/websites/GitHub.com', title: 'Login', text: 'Use the key.', description: 'Signing in.' });
  assert.equal((made.structured as { path: string }).path, 'company/websites/github.com/login.md');
  const pinned = await run('memory.write', { title: 'Name', text: 'Call me Toni.', description: 'Every turn.', pinned: true });
  assert.equal((pinned.structured as { path: string }).path, 'agents/ag_tom/pinned/name.md');
});

/** Two titles with one file name: C++ lies pinned at company/pinned/c.md, C# unpinned at company/c.md. */
async function twins(t: { after(fn: () => void): void }) {
  const w = world(t);
  const write = (args: Record<string, unknown>) => w.run('memory.write', { folder: 'company', description: 'Coding.', ...args });
  await write({ title: 'C++', text: 'cpp original', pinned: true });
  await write({ path: 'company/c.md', title: 'C#', text: 'cs original' }); // by path: a write by title takes c-2.md
  const both = () => [w.textAt('company/pinned/c.md'), w.textAt('company/c.md')];
  assert.deepEqual(both(), ['cpp original', 'cs original']);
  return { ...w, write, both };
}

test('a pin that would fail writes nothing: rewrite by path, both directions', async (t) => {
  const { write, both } = await twins(t);
  for (const [file, title, pinned] of [['company/c.md', 'C#', true], ['company/pinned/c.md', 'C++', false]] as const) {
    const out = await write({ path: file, title, text: 'changed', pinned });
    assert.equal(out.isError, true);
    assert.deepEqual(both(), ['cpp original', 'cs original']);
    assert.match(textOf(out), /There already is a note .*c\.md\. Nothing was changed\./);
  }
});

test('a pin that would fail writes nothing: a new note, and a rewrite by title', async (t) => {
  const { write, both, textAt } = await twins(t);
  assert.equal((await write({ path: 'company/tools/c.md', title: 'F#', text: 'new', pinned: true })).isError, true);
  assert.equal(textAt('company/tools/c.md'), undefined);
  assert.equal((await write({ title: 'C++', text: 'changed', pinned: false })).isError, true);
  assert.deepEqual(both(), ['cpp original', 'cs original']);
});

test('a rewrite with a free place writes, then pins or unpins', async (t) => {
  const { run, textAt } = world(t);
  const write = async (text: string, pinned: boolean) => (await run('memory.write', { title: 'Name', text, description: 'Every turn.', pinned })).structured as { path: string };
  for (const [text, pinned, at] of [['Toni.', true, 'pinned/name.md'], ['Tony.', true, 'pinned/name.md'], ['Ton.', false, 'name.md'], ['T.', true, 'pinned/name.md']] as const) {
    assert.equal((await write(text, pinned)).path, `agents/ag_tom/${at}`);
    assert.equal(textAt(`agents/ag_tom/${at}`), text);
  }
});

test('pinned: true takes a free name when another title has it on the pinned shelf', async (t) => {
  const { run, textAt } = world(t);
  await run('memory.write', { title: 'Foo!', text: 'first', description: 'd', pinned: true });
  const made = await run('memory.write', { title: 'Foo?', text: 'second', description: 'd', pinned: true });
  assert.equal((made.structured as { path: string }).path, 'agents/ag_tom/pinned/foo-2.md');
  assert.equal(textAt('agents/ag_tom/pinned/foo.md'), 'first');
  assert.equal(textAt('agents/ag_tom/pinned/foo-2.md'), 'second');
});

test('a pinned note written to a topic folder again stays the one pinned note', async (t) => {
  const { run, textAt } = world(t);
  const write = async (text: string, pinned?: boolean) => (await run('memory.write', { folder: 'company/topic', title: 'Setup', text, description: 'd', pinned })).structured as { path: string };
  assert.equal((await write('one', true)).path, 'company/pinned/setup.md');
  assert.equal((await write('two')).path, 'company/pinned/setup.md');
  assert.equal((await write('three', true)).path, 'company/pinned/setup.md');
  assert.equal(textAt('company/pinned/setup.md'), 'three');
  assert.equal(textAt('company/topic/setup.md'), undefined);
});
