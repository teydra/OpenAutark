import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { tempDir } from '../store/helpers.ts';

test('file-backed warm trim reads the same ordered ledger, lines and changes off the runtime thread', async () => {
  const temp = tempDir('autark-trim-');
  const file = path.join(temp.dir, 'trim.db');
  const db = new Db(file);
  try {
    migrate(db);
    db.exec(`INSERT INTO runs(id, agent_id, status, trigger, started_at) VALUES ('run', 'ag', 'done', 'message', 0);
      INSERT INTO run_items(id, run_id, seq, kind, name, data, created_at) VALUES
        ('call', 'run', 1, 'tool_call', 'tasks.list', '{"callId":"c1","args":{"n":1}}', 0),
        ('result', 'run', 2, 'tool_result', 'tasks.list', '{"callId":"c1","output":"sk-testsecret"}', 0),
        ('post', 'run', 3, 'text', NULL, '{"messageId":"posted","text":"I posted"}', 0);
      INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, applied, ref)
      VALUES ('ag', 'main', 't1', 'tool', 'run', 1, 0, 100, 'tool', 'keep', 'keep', 'item:result'),
             ('ag', 'main', 'a2', 'assistant', 'run', 2, 0, 7, 'post', 'keep', 'keep', 'item:post'),
             ('ag', 'main', 'm1', 'message', NULL, 3, 0, 8, 'message', 'keep', 'keep', NULL),
             ('ag', 'main', 'a3', 'assistant', 'run', 4, 0, 9, 'old', 'hidden', 'keep', NULL);
    `);
    const events: Array<{ agentId: string; reason: string; consecutive: number }> = [];
    const services = {
      db, chats: { message: () => undefined }, secrets: { redact: (text: string) => text.replace(/sk-testsecret/g, 'secret://test') },
      log: { warn: () => assert.fail('view rendering should not fail'), info: (_event: string, data: typeof events[number]) => events.push(data) },
    } as unknown as RuntimeServices;
    const ledger = new ContextLedgerService({ services: () => services });

    let yielded = false;
    setImmediate(() => { yielded = true; });
    const read = ledger.prepareTrim('ag', 'main');
    assert.ok(read);
    assert.equal(await ledger.prepareTrim('ag', 'main'), null, 'do not start a parallel wide read');
    assert.equal(await ledger.prepareTrim('ag', 'main'), null);
    assert.deepEqual(events.slice(0, 2), [
      { agentId: 'ag', reason: 'reader_busy', consecutive: 1 },
      { agentId: 'ag', reason: 'reader_busy', consecutive: 2 },
    ]);
    const snapshot = await read;
    assert.ok(yielded);
    assert.ok(snapshot);
    assert.ok(snapshot.current());
    assert.ok(snapshot.accept());
    assert.deepEqual(snapshot.view, ledger.view('ag', 'main'));
    assert.deepEqual(snapshot.lines, ledger.lines('ag', 'main', { visibleOnly: true }));
    assert.deepEqual(snapshot.need, ledger.needsRebuild('ag', 'main'));
    assert.deepEqual(snapshot.view[0]?.call, { name: 'tasks.list', callId: 'c1', args: { n: 1 }, output: 'secret://test' });
    assert.deepEqual(snapshot.lines.map((line) => line.itemId), ['a2', 'm1']);
    assert.deepEqual(snapshot.need, { since: 4, reason: '1 hidden since the last rebuild', saves: 9 });

    const stale = ledger.prepareTrim('ag', 'main');
    db.run("UPDATE context_items SET state = 'hidden' WHERE item_id = 't1'");
    assert.equal(await stale, null, 'no pre-Forget snapshot can be used after the runtime writes');
    assert.deepEqual(events.at(-1), { agentId: 'ag', reason: 'fence_changed', consecutive: 1 });
    assert.equal(snapshot.current(), false);

    const refreshed = await ledger.prepareTrim('ag', 'main');
    assert.ok(refreshed);
    assert.ok(refreshed.accept());
    const competing = ledger.prepareTrim('ag', 'main');
    assert.equal(await ledger.prepareTrim('ag', 'main'), null);
    assert.deepEqual(events.at(-1), { agentId: 'ag', reason: 'reader_busy', consecutive: 1 });
    const accepted = await competing;
    assert.ok(accepted?.accept(), 'the competing snapshot is accepted');
    const peer = new Db(file);
    try { peer.run("DELETE FROM context_items WHERE item_id = 'a2'"); } finally { peer.close(); }
    assert.equal(refreshed.current(), false, 'also reject a snapshot after a different connection commits');
    assert.deepEqual(events.at(-1), { agentId: 'ag', reason: 'fence_changed', consecutive: 1 });
    const count = events.length;
    assert.equal(refreshed.current(), false);
    assert.equal(events.length, count, 'a stale snapshot is counted once');
    const location = db.raw.location.bind(db.raw);
    Object.defineProperty(db.raw, 'location', { configurable: true, value: () => path.join(temp.dir, 'missing.db') });
    const failed = ledger.prepareTrim('ag', 'main');
    Object.defineProperty(db.raw, 'location', { configurable: true, value: location });
    await assert.rejects(failed!);
    assert.deepEqual(events.at(-1), { agentId: 'ag', reason: 'reader_error', consecutive: 2 });
  } finally { db.close(); temp.cleanup(); }
});

test('deferrals end only when a fresh snapshot is accepted', async () => {
  const temp = tempDir('autark-trim-');
  const db = new Db(path.join(temp.dir, 'trim.db'));
  try {
    migrate(db);
    db.exec(`INSERT INTO context_items(agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, applied, ref)
      VALUES ('ag', 'main', 'm1', 'message', NULL, 1, 0, 8, 'message', 'keep', 'keep', NULL);`);
    const events: Array<{ reason: string; consecutive: number }> = [];
    const services = {
      db, chats: { message: () => undefined }, secrets: { redact: (text: string) => text },
      log: { warn: () => undefined, info: (_event: string, data: { reason: string; consecutive: number }) => events.push({ reason: data.reason, consecutive: data.consecutive }) },
    } as unknown as RuntimeServices;
    const ledger = new ContextLedgerService({ services: () => services });
    const busy = async () => {
      const first = ledger.prepareTrim('ag', 'main')!;
      assert.equal(await ledger.prepareTrim('ag', 'main'), null);
      assert.equal(await ledger.prepareTrim('ag', 'main'), null);
      return first;
    };

    const unused = await busy();
    assert.deepEqual(events.map((event) => event.consecutive), [1, 2]);
    assert.ok(unused, 'a fresh snapshot the caller never checks again (a trim that does not pay writes nothing)');
    assert.ok(unused.accept(), 'a normally completed no-write trim accepts its snapshot');
    await busy();
    assert.deepEqual(events.slice(2).map((event) => event.consecutive), [1, 2], 'counting starts anew after it');

    const used = await ledger.prepareTrim('ag', 'main');
    assert.ok(used);
    assert.ok(used.accept(), 'accepted and still valid');
    db.run("UPDATE context_items SET title = 'changed' WHERE item_id = 'm1'");
    assert.equal(used.current(), false);
    assert.deepEqual(events.at(-1), { reason: 'fence_changed', consecutive: 1 }, 'a used snapshot ended the run too');
  } finally { db.close(); temp.cleanup(); }
});

