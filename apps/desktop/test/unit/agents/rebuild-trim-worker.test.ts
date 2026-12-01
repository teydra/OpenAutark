// The warm trim through the read-only worker (context/ledger/trim-reader.ts) on a FILE database – the in-memory harness never
// takes this path (prepareTrim needs a location). A write between the snapshot and the probe's end (a Forget, a sync delete)
// must keep the stale snapshot's marks out of the ledger and start no session (agents/rebuild.ts fence checks before the lean
// marks and before engine.rebuild); a trim that pays writes from the prepared view exactly the marks the synchronous path writes.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { TRIM_AT } from '../../../src/runtime/agents/compaction-policy.ts';
import { nativeRebuild, resetRebuildMemory, type NativeRebuildInput } from '../../../src/runtime/agents/rebuild.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { EngineRebuildInput } from '../../../src/runtime/engines/types.ts';
import { tempDir } from '../store/helpers.ts';

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

/** A tool step of `run` with its journal pair: the output is what the view replays. */
function step(db: Db, run: string, itemId: string, order: number, output: string, extra: { state?: string; applied?: string; tokens?: number } = {}): void {
  db.run('INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)',
    [`call_${itemId}`, run, order * 2 - 1, 'tool_call', 'shell.exec', JSON.stringify({ callId: `c_${itemId}`, args: { command: `step ${itemId}` } })]);
  db.run('INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, ?, ?, 0)',
    [`result_${itemId}`, run, order * 2, 'tool_result', 'shell.exec', JSON.stringify({ callId: `c_${itemId}`, output })]);
  db.run(`INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, applied, ref)
    VALUES ('ag', 'main', ?, 'tool', ?, ?, 0, ?, 'step', ?, ?, ?)`,
  [itemId, run, order, extra.tokens ?? Math.ceil(output.length / 3), extra.state ?? 'keep', extra.applied ?? 'keep', `item:result_${itemId}`]);
}

/** The agent's closing words of `run`. */
function words(db: Db, run: string, itemId: string, order: number, text: string): void {
  db.run('INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES (?, ?, ?, ?, NULL, ?, 0)', [`text_${itemId}`, run, order * 2, 'text', JSON.stringify({ text })]);
  db.run(`INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, applied, ref)
    VALUES ('ag', 'main', ?, 'assistant', ?, ?, 0, 3, ?, 'keep', 'keep', ?)`, [itemId, run, order, text, `item:text_${itemId}`]);
}

function runs(db: Db): void {
  db.exec(`INSERT INTO runs(id, agent_id, status, trigger, started_at) VALUES ('run_old', 'ag', 'done', 'message', 0), ('run_newest', 'ag', 'done', 'message', 0);`);
}

/** 40 finished outputs of an older run, then the newest run: the lean history sets most of it aside and pays (rebuild-lean.test.ts). */
function leanShape(db: Db): void {
  runs(db);
  db.tx(() => {
    for (let n = 2; n <= 41; n++) step(db, 'run_old', `t${n}`, n, 'w'.repeat(24_000));
    step(db, 'run_newest', 't50', 50, 'w'.repeat(30_000));
    words(db, 'run_newest', 'a51', 51, 'Built.');
  });
}

/** Marks waiting only (hidden, not yet applied) before a small newest run: the trim pays without lean marks of its own. */
function markedShape(db: Db): void {
  runs(db);
  db.tx(() => {
    for (let n = 1; n <= 10; n++) step(db, 'run_old', `h${n}`, n, 'w'.repeat(600), { state: 'hidden', applied: 'keep', tokens: 50_000 });
    for (let n = 11; n <= 13; n++) step(db, 'run_newest', `t${n}`, n, `ok ${n}`);
    words(db, 'run_newest', 'a14', 14, 'Done.');
  });
}

function rig(shape: (db: Db) => void, options: { sync?: boolean } = {}) {
  resetRebuildMemory();
  const temp = tempDir('autark-trim-rebuild-');
  const db = new Db(path.join(temp.dir, 'ledger.db'));
  migrate(db);
  shape(db);
  if (options.sync) Object.defineProperty(db.raw, 'location', { configurable: true, value: () => null }); // the synchronous path
  const deferrals: Array<{ reason: string; consecutive: number }> = [];
  const services = {
    db, clock: { now: () => NOW }, paths: { workspace: temp.dir }, catalog: { get: () => undefined },
    chats: { message: () => undefined }, secrets: { redact: (text: string) => text },
    settings: { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' } }) },
    log: {
      debug() {}, error() {}, warn() {},
      info: (event: string, data: { reason: string; consecutive: number }) => { if (event === 'ledger trim deferred') deferrals.push({ reason: data.reason, consecutive: data.consecutive }); },
    },
  } as unknown as RuntimeServices;
  const ledger = new ContextLedgerService({ services: () => services });
  services.ledger = ledger;
  const seen = { marks: 0, rebuilt: 0, snapshots: 0 };
  const mark = ledger.mark.bind(ledger);
  ledger.mark = (...args) => { seen.marks++; return mark(...args); };
  const rebuilt = ledger.rebuilt.bind(ledger);
  ledger.rebuilt = (...args) => { seen.rebuilt++; return rebuilt(...args); };
  const prepare = ledger.prepareTrim.bind(ledger);
  ledger.prepareTrim = (...args) => {
    const reading = prepare(...args);
    return reading?.then((snapshot) => { if (snapshot) seen.snapshots++; return snapshot; });
  };
  const rebuilds: EngineRebuildInput[] = [];
  const probe: { during?: () => void } = {};
  const engine = {
    id: 'codex', caps: { rebuild: true },
    // No rebuildVersion: the probe is kept in process memory, not in kv – a kv write would itself move the fence.
    async probeRebuild() { probe.during?.(); return { version: 'test', ok: true, at: NOW }; },
    async rebuild(input: EngineRebuildInput) { rebuilds.push(input); return { ref: 'codex-r1', generation: input.generation, items: input.items.length }; },
  };
  const input = {
    plan: { thread: 'main', agent: { id: 'ag' }, memberCursor: 0, mode: { key: 'general' } },
    request: { runId: 'run_trim' },
    engine, account: { id: 'acc' }, route: { modelId: 'codex:sol' }, model: 'sol',
    session: { agentId: 'ag', conversationId: 'main', engine: 'codex', ref: 'warm', generation: 1, updatedAt: NOW, contextTokens: Math.max(TRIM_AT, 150_000), promptKey: 'k' },
    offer: { native: [], names: [] }, prompt: { stable: '', volatile: '' }, promptKey: 'k',
  } as unknown as NativeRebuildInput;
  const rows = () => db.all<{ item_id: string; state: string; applied: string; condensed: string | null }>(
    'SELECT item_id, state, applied, condensed FROM context_items WHERE agent_id = ? ORDER BY "order"', ['ag']);
  return {
    db, ledger, deferrals, seen, rebuilds, probe, rows,
    rebuild: () => nativeRebuild(services, input),
    close: () => { db.close(); temp.cleanup(); },
  };
}

test('a write while the worker reads: the snapshot is dropped before anything is weighed or written', async () => {
  const r = rig(leanShape);
  try {
    const turn = r.rebuild(); // runs synchronously up to the worker read
    r.db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = 't2'"); // a Forget lands meanwhile
    assert.equal(await turn, undefined, 'the warm session goes on');
    assert.equal(r.seen.snapshots, 0);
    assert.deepEqual([r.seen.marks, r.seen.rebuilt, r.rebuilds.length], [0, 0, 0]);
    assert.deepEqual(r.deferrals, [{ reason: 'fence_changed', consecutive: 1 }]);
  } finally { r.close(); }
});

test('a Forget during the probe: the stale snapshot writes no lean marks and starts no session (fence before the marks)', async () => {
  const r = rig(leanShape);
  try {
    r.probe.during = () => { r.db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = 't3'"); };
    assert.equal(await r.rebuild(), undefined);
    assert.equal(r.seen.snapshots, 1, 'the worker path ran and its snapshot was valid when it arrived');
    assert.deepEqual([r.seen.marks, r.seen.rebuilt, r.rebuilds.length], [0, 0, 0], 'no ledger.mark, no ledger.rebuilt, no engine.rebuild');
    assert.equal(r.rows().filter((row) => row.state === 'condensed').length, 0, 'none of the stale lean marks reached the ledger');
    assert.deepEqual(r.deferrals, [{ reason: 'fence_changed', consecutive: 1 }], 'one deferral, counted once');
  } finally { r.close(); }
});

test('two late invalidations count consecutively', async () => {
  const r = rig(leanShape);
  try {
    r.probe.during = () => { r.db.run("UPDATE context_items SET title = title || 'x' WHERE item_id = 't3'"); };
    assert.equal(await r.rebuild(), undefined);
    resetRebuildMemory(); // force a new probe, so the second invalidation also lands at the late fence
    assert.equal(await r.rebuild(), undefined);
    assert.deepEqual(r.deferrals.map((event) => event.consecutive), [1, 2]);
    assert.deepEqual([r.seen.marks, r.rebuilds.length], [0, 0]);
  } finally { r.close(); }
});

test('a Forget during the probe of a trim without lean marks: no session starts from the stale view (fence before engine.rebuild)', async () => {
  const r = rig(markedShape);
  try {
    r.probe.during = () => { r.db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = 't11'"); };
    assert.equal(await r.rebuild(), undefined);
    assert.equal(r.seen.snapshots, 1);
    assert.deepEqual([r.seen.marks, r.seen.rebuilt, r.rebuilds.length], [0, 0, 0]);
    assert.ok(r.rows().filter((row) => row.item_id.startsWith('h')).every((row) => row.applied === 'keep'), 'the waiting marks stay unapplied');
    assert.deepEqual(r.deferrals, [{ reason: 'fence_changed', consecutive: 1 }]);
  } finally { r.close(); }
});

test('a normal no-write trim resets previous deferrals', async () => {
  const r = rig((db) => { runs(db); words(db, 'run_newest', 'a1', 1, 'Done.'); });
  try {
    const pending = r.ledger.prepareTrim('ag', 'main')!;
    assert.equal(await r.ledger.prepareTrim('ag', 'main'), null);
    assert.ok(await pending);
    assert.equal(await r.rebuild(), undefined);
    assert.deepEqual([r.seen.marks, r.rebuilds.length], [0, 0]);
    const next = r.ledger.prepareTrim('ag', 'main')!;
    assert.equal(await r.ledger.prepareTrim('ag', 'main'), null);
    assert.ok(await next);
    assert.deepEqual(r.deferrals.map((event) => event.consecutive), [1, 1]);
  } finally { r.close(); }
});

test('a trim that pays runs from the prepared view and writes the same lean marks and history as the synchronous path', async () => {
  const worker = rig(leanShape);
  const sync = rig(leanShape, { sync: true });
  try {
    assert.ok(await worker.rebuild(), 'the worker path rebuilds');
    assert.equal(worker.seen.snapshots, 1);
    assert.deepEqual(worker.deferrals, []);
    assert.ok(await sync.rebuild(), 'the synchronous path rebuilds');
    assert.equal(sync.seen.snapshots, 0, 'no location: no worker');
    assert.deepEqual([worker.seen.marks, worker.rebuilds.length], [1, 1]);
    assert.deepEqual([sync.seen.marks, sync.rebuilds.length], [1, 1]);
    const condensed = worker.rows().filter((row) => row.state === 'condensed');
    assert.ok(condensed.length > 0, 'the lean history set finished outputs aside');
    assert.deepEqual(worker.rows(), sync.rows());
    const items = (input: EngineRebuildInput) => input.items.map((item) => [item.itemId, item.text]);
    assert.deepEqual(items(worker.rebuilds[0]), items(sync.rebuilds[0]));
  } finally { worker.close(); sync.close(); }
});
