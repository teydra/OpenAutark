// A note file the reader rejects (saved as UTF-16 by an editor, or over the size limit) is not a missing one: a write
// never replaces it, and search stops answering with the words it held before.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { memoryTools } from '../../../src/runtime/tools/builtin/memory.ts';
import { ctxFor, setup } from '../tools/helpers.ts';

const UNREADABLE = {
  'UTF-16': Buffer.from('\ufeff# Contract\nNewword: keep this contract.', 'utf16le'),
  'over the size limit': Buffer.from(`# Contract\nNewword ${'x'.repeat(4 * 1024 * 1024)}`),
};

function world(t: TestContext) {
  const h = setup();
  const root = mkdtempSync(path.join(os.tmpdir(), 'unreadable-notes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  h.services.skills = { list: () => [] } as unknown as typeof h.services.skills;
  const store = h.services.knowledge = new KnowledgeStore({ db: h.db, clock: h.clock, root, services: () => h.services as never });
  const write = async (args: Record<string, unknown>) => {
    const result = await memoryTools[0].run({ title: 'Contract', text: 'Oldword', description: 'For planning.', folder: 'company', ...args } as never, ctxFor(h));
    return { isError: result.isError === true, said: (result.content[0] as { text: string }).text, ...(result.structured as { path?: string; outcome?: string } | undefined) };
  };
  const found = async (query: string) => (await store.search(query, 8, { agentId: 'ag_tom' })).some((hit) => hit.kind === 'note');
  return { root, write, found };
}

for (const [kind, bytes] of Object.entries(UNREADABLE)) {
  test(`a note that cannot be read is not replaced (${kind}): its bytes stay and the writer is told`, async (t) => {
    const { root, write } = world(t);
    const first = await write({});
    const file = path.join(root, first.path!);
    writeFileSync(file, bytes);
    const rewrite = await write({ path: first.path, text: 'Summary' });
    assert.equal(rewrite.isError, true, rewrite.said);
    assert.match(rewrite.said, /company\/contract\.md .*cannot be read.*not replaced/);
    assert.ok(readFileSync(file).equals(bytes), 'the exact bytes are still there');
    const byTitle = await write({ text: 'Summary' });
    assert.notEqual(byTitle.path, first.path, 'a write by title takes another file');
    assert.ok(readFileSync(file).equals(bytes), 'and leaves this one alone');
  });

  test(`search forgets the old words of a note that cannot be read (${kind}) and finds it again after a valid save`, async (t) => {
    const { root, write, found } = world(t);
    const file = path.join(root, (await write({})).path!);
    assert.equal(await found('Oldword'), true);
    writeFileSync(file, bytes);
    assert.equal(await found('Oldword'), false, 'the old contract is not recommended');
    writeFileSync(file, '# Contract\nLaterword');
    assert.equal(await found('Laterword'), true);
    assert.equal(await found('Oldword'), false);
  });
}
