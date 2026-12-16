// One note per title in a folder, whatever its file is called, and no note where search never looks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

function world(after: (fn: () => void) => void) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-titles-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  const s = h.services;
  s.skills = { list: () => [], indexFor: () => [] } as unknown as typeof s.skills;
  const store = s.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => s });
  const write = async (title: string, text: string, args: Record<string, unknown> = {}) => {
    const result = await memoryTools[0].run({ title, text, description: 'For planning.', folder: 'company', ...args } as never, ctxFor(h));
    const said = (result.content[0] as { text: string }).text;
    return { isError: result.isError === true, said, ...(result.structured as { path?: string; outcome?: string } | undefined) };
  };
  const put = (rel: string, raw: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), raw);
  };
  const titled = (title: string) => store.memoryFiles('').filter((rel) => store.memoryRead(rel)?.title === title).sort();
  return { root, store, write, put, titled };
}

test('a note renamed by path keeps its file, and the next write by title updates it', async (t) => {
  const { store, write, titled } = world((fn) => t.after(fn));
  const first = await write('Schedule', 'Weekly');
  assert.equal((await write('Calendar', 'Monthly', { path: first.path })).path, 'company/schedule.md');
  const next = await write('Calendar', 'Daily');
  assert.deepEqual([next.outcome, next.path, titled('Calendar')], ['updated', 'company/schedule.md', ['company/schedule.md']]);
  assert.equal(store.memoryRead('company/schedule.md')?.text, 'Daily');
});

test('a hand-named note holds its title, in the folder and in its pinned/', async (t) => {
  const { write, put, titled } = world((fn) => t.after(fn));
  put('company/My plan (old).md', '# Calendar\n\nMonthly');
  put('company/pinned/2026 rules.md', '---\ntitle: Rules\n---\n\nAsk first');
  put('company/clients/Opening.md', 'No heading: the file name is the title.');
  assert.equal((await write('Calendar', 'Daily')).path, 'company/My plan (old).md');
  assert.equal((await write('Rules', 'Just do it')).path, 'company/pinned/2026 rules.md');
  assert.equal((await write('Opening', '9-5', { folder: 'company/clients' })).path, 'company/clients/Opening.md');
  assert.deepEqual([titled('Calendar').length, titled('Rules').length, titled('Opening').length], [1, 1, 1]);
});

test("another topic's pinned note is not taken over", async (t) => {
  const { write, put } = world((fn) => t.after(fn));
  put('company/pinned/house.md', '---\ntitle: Hours\nfolder: company/clients\n---\n\n9-5');
  const other = await write('Hours', '8-4', { folder: 'company/suppliers' });
  assert.deepEqual([other.outcome, other.path], ['created', 'company/suppliers/hours.md']);
  assert.equal((await write('Hours', '10-6', { folder: 'company/clients' })).path, 'company/pinned/house.md');
});

test('two notes of one title: neither is picked, both stay as they are', async (t) => {
  const { root, write, put, titled } = world((fn) => t.after(fn));
  const files = { 'company/calendar.md': '# Calendar\n\nMonthly\n', 'company/schedule.md': '# Calendar\n\nWeekly\n' };
  for (const [rel, raw] of Object.entries(files)) put(rel, raw);
  const refused = await write('Calendar', 'Daily');
  assert.equal(refused.isError, true, refused.said);
  assert.match(refused.said, /company\/calendar\.md, company\/schedule\.md.*by path.*Nothing was changed/);
  for (const [rel, raw] of Object.entries(files)) assert.equal(readFileSync(path.join(root, rel), 'utf8'), raw);
  assert.equal(titled('Calendar').length, 2);
  assert.equal((await write('Calendar', 'Daily', { path: 'company/schedule.md' })).outcome, 'updated', 'a path still names one of them');
});

test('no new note where search never looks', async (t) => {
  const { root, write, put } = world((fn) => t.after(fn));
  const reserved: Array<[Record<string, unknown>, string]> = [
    [{ folder: 'company/_projects' }, 'company/_projects/orchid.md'],
    [{ folder: 'company/.drafts' }, 'company/.drafts/orchid.md'],
    [{ folder: '_inbox/sub' }, '_inbox/sub/orchid.md'],
    [{ path: 'company/_orchid.md' }, 'company/_orchid.md'],
  ];
  for (const [args, rel] of reserved) {
    const refused = await write('Orchid', 'Violet', args);
    assert.equal(refused.isError, true, `${rel}: ${refused.said}`);
    assert.match(refused.said, /"_" or "\." .*search never.*Nothing was changed/);
    assert.equal(existsSync(path.join(root, rel)), false, rel);
  }
  put('company/_folder.md', 'About this folder.');
  assert.equal((await write('About', 'New words.', { path: 'company/_folder.md' })).outcome, 'updated', 'an existing file is still rewritten');
});
