import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markStaleFileReads } from '../../../src/runtime/context/ledger/stale-files.ts';
import type { ContextLedger } from '../../../src/runtime/contracts/ledger.ts';
import type { LedgerMark } from '../../../src/shared/model/context-ledger.ts';

test('native Claude Read of an externally changed image is marked stale', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stale-file-'));
  try {
    const path = join(dir, 'IMG_2052.jpg');
    writeFileSync(path, 'new image');
    const at = Date.now() - 10_000;
    utimesSync(path, new Date(at + 5000), new Date(at + 5000));
    const marks: LedgerMark[] = [];
    // Gabi's journal: name Read, own true, args JSON containing file_path.
    const ledger = {
      items: () => [{ itemId: 't3', state: 'keep', createdAt: at }],
      view: () => [{ itemId: 't3', call: { name: 'Read', own: true, ok: true, args: { file_path: path } } }],
      mark: (_a: string, _t: string, m: LedgerMark[]) => marks.push(...m),
    } as unknown as ContextLedger;
    assert.equal(markStaleFileReads(ledger, 'gabi', 'main'), 1);
    assert.equal(marks[0].itemId, 't3');
    assert.equal(marks[0].by, 'stale');
    assert.match(marks[0].condensed!, /out of date/);
    utimesSync(path, new Date(at), new Date(at));
    assert.equal(markStaleFileReads(ledger, 'gabi', 'main'), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('blocked rebuild carries the pending stale mark until it is applied', async () => {
  const { ledgerSetup } = await import('./ledger-fixture.ts');
  const { pendingStaleNotice } = await import('../../../src/runtime/context/ledger/stale-files.ts');
  const h = ledgerSetup();
  try {
    const row = h.ledger.record(h.tom.id, 'main', { kind: 'tool', title: 'read', tokens: 10, ref: 'item:read' });
    const warning = 'The file /tmp/example changed; open it again.';
    h.ledger.mark(h.tom.id, 'main', [{ itemId: row.itemId, state: 'condensed', by: 'stale', reason: 'file changed', condensed: warning }]);
    // No rebuilt() call: the rebuild was blocked and the old session remains.
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), `## Files changed since I read them\n${warning}`);
    h.ledger.rebuilt(h.tom.id, 'main', row.order);
    assert.equal(pendingStaleNotice(h.ledger, h.tom.id, 'main'), undefined);
  } finally { h.cleanup(); }
});

test('unrelated retained entries do not evict an older file read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stale-many-'));
  try {
    const path = join(dir, 'file.txt');
    writeFileSync(path, 'changed');
    const at = Date.now() - 10_000;
    utimesSync(path, new Date(at + 5000), new Date(at + 5000));
    const marks: LedgerMark[] = [];
    const extras = Array.from({ length: 250 }, (_, i) => ({ itemId: `other${i}`, state: 'keep', createdAt: at + i }));
    const ledger = {
      items: () => [{ itemId: 'read', state: 'keep', createdAt: at }, ...extras],
      view: () => [{ itemId: 'read', call: { name: 'files.read', ok: true, args: { path } } }, ...extras.map(x => ({ itemId: x.itemId }))],
      mark: (_a: string, _t: string, m: LedgerMark[]) => marks.push(...m),
    } as unknown as ContextLedger;
    assert.equal(markStaleFileReads(ledger, 'agent', 'main'), 1);
    assert.equal(marks[0].itemId, 'read');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
