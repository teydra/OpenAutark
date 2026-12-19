// Owns: paired controls for current caller verification and the v1 source policy.
// Never: bypass the resolver in a positive case or inspect historical output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { matchesRunInitiator } from '../../../src/runtime/store/run-initiator.ts';
import { mayRestoreHistory, resolveVerifiedCaller, type RestoreContext, type RestoreEntryRef } from '../../../src/runtime/people/restore-history.ts';
import { restoreRig } from './restore-rig.ts';

test('a current authenticated member can read an independent capture, without opening payloads', async t => {
  const { db, ctx, entry } = await restoreRig(t);
  const ref = entry();
  const gets = t.mock.method(db, 'get');
  const lists = t.mock.method(db, 'all');
  db.tx(() => {
    const caller = resolveVerifiedCaller(ctx);
    assert.ok(caller);
    assert.equal(mayRestoreHistory(caller, ref), true);
  });
  let checks = 0;
  for (const { arguments: [sql, params] } of [...gets.mock.calls, ...lists.mock.calls]) {
    assert.doesNotMatch(sql, /\brun_items\b/);
    // Only #733 may hash the current input. The historical message stays unopened.
    if (/JOIN initiator_insertions\b/.test(sql)) {
      assert.doesNotMatch(sql, /\bcontext_items\b/);
      assert.ok(Array.isArray(params));
      const { messageId, conversationId, messageSeq, memberId } = ctx.initiator;
      assert.deepEqual(params.slice(0, 4), [messageId, conversationId, messageSeq, memberId]);
      checks++;
      continue;
    }
    if (/\b(messages|context_items)\b/.test(sql)) assert.doesNotMatch(sql, /\b(body|attachments|meta|title|condensed)\b|SELECT\s+\*/i);
  }
  assert.equal(checks, 2);
});

// Give another running row the same complete attribution, even the same input.
function seedDecoy(db: RestoreContext['services']['db'], runId: string) {
  assert.equal(db.run(`INSERT INTO runs (id, agent_id, conversation_id, trigger, status, started_at,
      initiator_person_id, initiator_message_id, initiator_message_seq, initiator_content_hash)
    SELECT 'parallel', agent_id, conversation_id, trigger, status, started_at,
      initiator_person_id, initiator_message_id, initiator_message_seq, initiator_content_hash
    FROM runs WHERE id = ?`, [runId]).changes, 1);
}

test('the exact captured initiating message must still verify before any history lookup', async t => {
  const { ctx, db, entry, bus } = await restoreRig(t);
  const { initiator, runId } = ctx;
  const ref = entry();
  const messages = new MessageRepo(db);
  const original = messages.get(initiator.messageId)!;
  seedDecoy(db, runId);
  const decoy = { ...initiator, runId: 'parallel' };
  assert.ok(matchesRunInitiator(db, decoy.runId, decoy));
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const gets = t.mock.method(db, 'get');
  const lists = t.mock.method(db, 'all');
  const events = t.mock.method(bus, 'emit');
  const peer = t.mock.fn(async () => { throw new Error('unexpected peer call'); });
  ctx.services.devices = { call: peer, online: () => false, list: () => [], self() { throw new Error('no device'); } };
  function noHistory() {
    for (const { arguments: [sql] } of [...gets.mock.calls, ...lists.mock.calls]) {
      assert.doesNotMatch(sql, /\b(context_items|run_items|members)\b/);
      if (/\bmessages\b/.test(sql)) assert.match(sql, /JOIN initiator_insertions\b/);
    }
    assert.equal(events.mock.callCount(), 0);
    assert.equal(peer.mock.callCount(), 0);
  }
  for (const source of [undefined, decoy, { ...initiator, contentHash: '' }, { ...initiator, messageSeq: 1.5 }]) {
    assert.equal(resolveVerifiedCaller({ ...ctx, initiator: source }), undefined);
  }
  noHistory();
  const edits: [string, () => void][] = [
    ['missing', () => messages.delete(original.id)],
    ['edited', () => db.run("UPDATE messages SET body = 'Edited' WHERE id = ?", [original.id])],
    ['identical replacement', () => {
      messages.delete(original.id);
      messages.insert(original);
      assert.deepEqual(messages.get(original.id), original);
    }],
    ['missing insertion', () => db.run('DELETE FROM initiator_insertions WHERE message_id = ?', [original.id])],
    ['partial binding', () => db.run('UPDATE runs SET initiator_message_seq = NULL WHERE id = ?', [runId])],
    ['person ID alone', () => {
      db.run(`UPDATE runs SET initiator_message_id = NULL, initiator_message_seq = NULL,
        initiator_content_hash = NULL WHERE id = ?`, [runId]);
      assert.equal(db.get('SELECT initiator_person_id FROM runs WHERE id = ?', [runId])?.initiator_person_id, ctx.restoreScope.personId);
      assert.ok(matchesRunInitiator(db, decoy.runId, decoy));
    }],
  ];
  for (const [name, edit] of edits) {
    assert.equal(mayRestoreHistory(caller, ref), true, name);
    db.exec('SAVEPOINT initiating');
    edit();
    gets.mock.resetCalls();
    lists.mock.resetCalls();
    assert.equal(resolveVerifiedCaller(ctx), undefined, name);
    assert.equal(mayRestoreHistory(caller, ref), false, name);
    noHistory();
    db.exec('ROLLBACK TO initiating; RELEASE initiating');
  }
  assert.equal(mayRestoreHistory(caller, ref), true);
});

test('only the current authenticated invocation can supply the person', async t => {
  const { ctx, scope, dispatcher, controller, entry } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const changes: Partial<RestoreContext>[] = [
    { restoreScope: undefined }, { restoreScope: { kind: 'owner', person: true } },
    { restoreScope: { ...scope, secure: false } }, { restoreScope: { ...scope, tokenId: undefined } },
    { restoreScope: { ...scope, deviceId: 'other' } }, { fromPc: 'peer' },
    { conversationId: undefined }, { runId: 'capture' },
  ];
  for (const change of changes) {
    assert.ok(resolveVerifiedCaller(ctx));
    assert.equal(resolveVerifiedCaller({ ...ctx, ...change }), undefined);
  }
  const [active] = dispatcher.active;
  for (const rows of [[], [active, active], [{ ...active, agentId: 'other' }], [{ ...active, conversationId: 'garden' }]]) {
    dispatcher.active = rows;
    assert.equal(resolveVerifiedCaller(ctx), undefined);
    assert.equal(mayRestoreHistory(caller, entry()), false);
    dispatcher.active = [active];
    assert.equal(mayRestoreHistory(caller, entry()), true);
  }
  controller.abort();
  assert.equal(resolveVerifiedCaller(ctx), undefined);
  assert.equal(mayRestoreHistory(caller, entry()), false);
});

test('neither a matching initiator nor a previously resolved caller survives changed evidence', async t => {
  const { db, ctx, scope, entry, clock } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const edits: [string, ...Array<string | number>][] = [
    ["UPDATE runs SET initiator_person_id = NULL WHERE id = 'run_current'"],
    ["UPDATE runs SET initiator_person_id = 'per_abcdefgh' WHERE id = 'run_current'"],
    ["UPDATE runs SET agent_id = 'other' WHERE id = 'run_current'"],
    ["UPDATE runs SET conversation_id = 'garden' WHERE id = 'run_current'"],
    ["UPDATE runs SET status = 'done' WHERE id = 'run_current'"],
    ["UPDATE runs SET ended_at = 1 WHERE id = 'run_current'"],
    ["UPDATE runs SET split_id = 'part' WHERE id = 'run_current'"],
    ["UPDATE runs SET trigger = 'manual' WHERE id = 'run_current'"],
    ["UPDATE people SET status = 'revoked' WHERE id = ?", scope.personId],
    ["UPDATE people SET status = 'invited' WHERE id = ?", scope.personId],
    ['UPDATE tokens SET revoked_at = 1 WHERE id = ?', scope.tokenId!],
    ['UPDATE tokens SET expires_at = ? WHERE id = ?', clock.now(), scope.tokenId!],
    ['UPDATE tokens SET scope = ? WHERE id = ?', '{"personId":"per_abcdefgh"}', scope.tokenId!],
    ['UPDATE tokens SET scope = ? WHERE id = ?', `{"personId":"${scope.personId}","personId":"${scope.personId}"}`, scope.tokenId!],
    ['UPDATE devices SET allow = ? WHERE id = ?', '{"personId":"per_abcdefgh"}', scope.deviceId],
    ['UPDATE devices SET revoked_at = 1 WHERE id = ?', scope.deviceId],
    ["UPDATE devices SET status = 'revoked' WHERE id = ?", scope.deviceId],
  ];
  for (const [sql, ...args] of edits) {
    assert.equal(mayRestoreHistory(caller, entry()), true, sql);
    db.exec('SAVEPOINT evidence');
    assert.equal(db.run(sql, args).changes, 1, sql);
    assert.equal(resolveVerifiedCaller(ctx), undefined, sql);
    assert.equal(mayRestoreHistory(caller, entry()), false, sql);
    db.exec('ROLLBACK TO evidence; RELEASE evidence');
  }
});

test('one live source only, even when both chats are readable and the revision is fresh', async t => {
  const { ctx, db, entry, scope, at } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const allowed = () => mayRestoreHistory(caller, entry());
  // The destination chat would independently pass mayReadMessage.
  db.run('UPDATE members SET joined_at = ? WHERE conversation_id = ? AND member_id = ?', [at, ctx.conversationId, scope.personId]);
  const edits: [string, ...Array<string | number>][] = [
    ["UPDATE context_items SET run_id = NULL"],
    ["UPDATE context_items SET run_id = 'missing'"],
    ["UPDATE runs SET agent_id = 'other' WHERE id = 'capture'"],
    ["UPDATE runs SET conversation_id = NULL WHERE id = 'capture'"],
    ["UPDATE messages SET conversation_id = ?, seq = 500 WHERE id = 'line1'", ctx.conversationId],
    ["UPDATE messages SET created_at = created_at + 1 WHERE id = 'line1'"],
    ["UPDATE messages SET state = 'streaming' WHERE id = 'line1'"],
    ["UPDATE messages SET kind = 'status' WHERE id = 'line1'"],
    ["DELETE FROM messages WHERE id = 'line1'"],
    ["UPDATE conversations SET settings = 'bad' WHERE id = 'garden'"],
    ["UPDATE conversations SET settings = '[]' WHERE id = 'garden'"],
    ["UPDATE conversations SET settings = ? WHERE id = 'garden'", '{"history":"full","history":"full"}'],
    ["UPDATE context_items SET pruned_at = 1"],
    ["UPDATE context_items SET mark_reason = 'deleted by its author'"],
    ["UPDATE context_items SET pc = 'away'"],
    ["UPDATE context_items SET ref = NULL"],
    ["UPDATE context_items SET ref = 'bad:line1'"],
    ["UPDATE context_items SET ref = 'item:line1'"],
    ...['tool', 'skill', 'file', 'reasoning', 'assistant', 'checkpoint'].map(kind =>
      ['UPDATE context_items SET kind = ?', kind] as [string, string]),
    [`INSERT INTO context_items (agent_id, conversation_id, item_id, kind, run_id, "order", created_at, ref)
      SELECT agent_id, conversation_id, 'm2', kind, run_id, 2, created_at, ref FROM context_items`],
  ];
  for (const [sql, ...args] of edits) {
    assert.equal(allowed(), true, sql);
    db.exec('SAVEPOINT source');
    assert.equal(db.run(sql, args).changes, 1, sql);
    assert.equal(allowed(), false, sql);
    db.exec('ROLLBACK TO source; RELEASE source');
  }
});

test('a complete row in another ledger or under a non-message key is not this invocation’s source', async t => {
  const { ctx, db, entry } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  for (const sql of [
    "UPDATE context_items SET conversation_id = 'split:part'",
    "UPDATE context_items SET agent_id = 'other'; UPDATE runs SET agent_id = 'other' WHERE id = 'capture'",
    "UPDATE context_items SET item_id = 't1'",
    "UPDATE context_items SET item_id = 'm0'",
    "UPDATE context_items SET ref = 'msg:'; UPDATE messages SET id = '' WHERE id = 'line1'",
    "UPDATE context_items SET run_id = ''; UPDATE runs SET id = '' WHERE id = 'capture'",
  ]) {
    assert.equal(mayRestoreHistory(caller, entry()), true);
    db.exec('SAVEPOINT scope');
    db.exec(sql);
    const other = db.get<RestoreEntryRef>('SELECT agent_id, conversation_id, item_id, run_id, ref, changed FROM context_items')!;
    assert.equal(mayRestoreHistory(caller, other), false, sql);
    db.exec('ROLLBACK TO scope; RELEASE scope');
  }
});

test('stale or substituted entry handles cannot authorize another row', async t => {
  const { ctx, db, entry, line } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const ref = entry();
  const changes: Partial<RestoreEntryRef>[] = [
    { agent_id: 'other' }, { conversation_id: 'split:part' }, { item_id: 'm2' },
    { run_id: 'run_current' }, { ref: 'msg:line2' }, { changed: ref.changed + 1 },
  ];
  for (const change of changes) {
    assert.equal(mayRestoreHistory(caller, ref), true);
    assert.equal(mayRestoreHistory(caller, { ...ref, ...change }), false);
  }
  line(2);
  db.run("UPDATE context_items SET state = 'keep' WHERE item_id = 'm1'");
  assert.equal(mayRestoreHistory(caller, ref), false);
  assert.equal(mayRestoreHistory(caller, entry()), true);
});

test('member rule applies at read time, on the inclusive cutoff and across rejoin', async t => {
  const { ctx, db, entry, at, scope } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const allowed = () => mayRestoreHistory(caller, entry());
  assert.equal(allowed(), true);
  db.run("UPDATE members SET joined_at = ? WHERE conversation_id = 'garden' AND member_id = ?", [at + 1, scope.personId]);
  assert.equal(allowed(), false);
  db.run("UPDATE conversations SET settings = ? WHERE id = 'garden'", ['{"history":"full"}']);
  assert.equal(allowed(), true);
  db.run("UPDATE members SET left_at = ? WHERE conversation_id = 'garden' AND member_id = ?", [at + 2, scope.personId]);
  assert.equal(allowed(), false);
});

test('reject incomplete context before activity, and require this unsplit run', async t => {
  const { ctx, scope, dispatcher, entry } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const part = { groupId: 'group', idx: 1, of: 2, parentRunId: 'parent', title: 'Part' };
  const split = { ...part, splitId: 'part', parentThread: 'main', context: 'brief' as const, firstTurn: true };
  const deviceScope = { ...scope, kind: 'device' as const };
  const activity = t.mock.method(dispatcher, 'activity');
  for (const change of [
    { split }, { restoreScope: deviceScope }, { restoreScope: { ...scope, tokenId: undefined } },
    { restoreScope: { ...scope, deviceId: '' } }, { restoreScope: { ...scope, personId: 'invalid' } },
    { runId: '' }, { agent: { ...ctx.agent, id: '' } }, { conversationId: undefined },
  ]) {
    assert.equal(resolveVerifiedCaller({ ...ctx, ...change }), undefined);
    assert.equal(activity.mock.callCount(), 0);
  }
  const [active] = dispatcher.active;
  for (const row of [{ ...active, runId: 'other' }, { ...active, split: { ...part, id: 'part' } }]) {
    dispatcher.active = [row];
    assert.equal(resolveVerifiedCaller(ctx), undefined);
    assert.equal(mayRestoreHistory(caller, entry()), false);
    dispatcher.active = [active];
    assert.equal(mayRestoreHistory(caller, entry()), true);
  }
});

test('one source of caller evidence cannot stand in for another', async t => {
  const { ctx, scope, device, db, entry } = await restoreRig(t);
  const second = device(scope.personId, 'Second fixture').scope;
  seedDecoy(db, ctx.runId);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  assert.equal(resolveVerifiedCaller({ ...ctx, restoreScope: { ...scope, deviceId: second.deviceId } }), undefined);
  const duplicate = `{"personId":"${scope.personId}","personId":"${scope.personId}"}`;
  const other = JSON.stringify({ personId: 'per_abcdefgh' });
  for (const edit of [
    () => db.run('UPDATE devices SET allow = ? WHERE id = ?', [duplicate, scope.deviceId]),
    () => db.run("UPDATE tokens SET kind = 'other' WHERE id = ?", [scope.tokenId!]),
    () => db.run("UPDATE runs SET status = 'done' WHERE id = ?", [ctx.runId]),
    () => db.run('UPDATE devices SET revoked_at = 1 WHERE id = ?', [scope.deviceId]),
    () => {
      assert.equal(db.run('UPDATE tokens SET scope = ? WHERE id = ?', [other, scope.tokenId!]).changes, 1);
      assert.equal(db.run('UPDATE devices SET allow = ? WHERE id = ?', [other, scope.deviceId]).changes, 1);
      return db.run("UPDATE runs SET initiator_person_id = 'per_abcdefgh' WHERE id = ?", [ctx.runId]);
    },
  ]) {
    assert.equal(mayRestoreHistory(caller, entry()), true);
    db.exec('SAVEPOINT changed');
    assert.equal(edit().changes, 1);
    assert.equal(resolveVerifiedCaller(ctx), undefined);
    assert.equal(mayRestoreHistory(caller, entry()), false);
    db.exec('ROLLBACK TO changed; RELEASE changed');
  }
});

test('isolate the reference, message lookup and stored ledger keys', async t => {
  const { ctx, db, entry, line } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const ref = entry();
  line(2);
  assert.equal(mayRestoreHistory(caller, ref), true);
  assert.equal(mayRestoreHistory(caller, { ...ref, ref: 'msg:line2' }), false);
  for (const sql of [
    "DELETE FROM messages WHERE id = 'line1'",
    "UPDATE context_items SET conversation_id = 'split:part'",
    "UPDATE context_items SET agent_id = 'other'; UPDATE runs SET agent_id = 'other' WHERE id = 'capture'",
    "UPDATE conversations SET settings = 'true' WHERE id = 'garden'",
    "UPDATE conversations SET settings = '{\"history\":\"full\",}' WHERE id = 'garden'",
  ]) {
    db.exec('SAVEPOINT changed');
    db.exec(sql);
    assert.equal(mayRestoreHistory(caller, { ...ref, changed: entry().changed }), false, sql);
    db.exec('ROLLBACK TO changed; RELEASE changed');
    assert.equal(mayRestoreHistory(caller, ref), true);
  }
});

test('reject invalid metadata before membership lookup', async t => {
  const { ctx, db, entry, at } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  const ref = entry();
  const read = db.get.bind(db);
  let fractional = false;
  const reads = t.mock.method(db, 'get', function<T>(sql: string, params?: Parameters<typeof read>[1]) {
    const row = read<T>(sql, params);
    return fractional && row && /AS createdAt\b/.test(sql) ? { ...row, createdAt: at + 0.5 } : row;
  });
  assert.equal(mayRestoreHistory(caller, { ...ref, changed: ref.changed + 0.5 }), false);
  assert.equal(reads.mock.callCount(), 0);
  assert.equal(mayRestoreHistory(caller, ref), true);
  fractional = true;
  assert.equal(mayRestoreHistory(caller, ref), false);
  fractional = false;
  db.run("UPDATE conversations SET settings = 'null' WHERE id = 'garden'");
  reads.mock.resetCalls();
  assert.equal(mayRestoreHistory(caller, ref), false);
  assert.equal(reads.mock.calls.some(call => call.arguments[0].includes('FROM members')), false);
  db.exec(`INSERT INTO conversations (id, title, created_by, created_at, updated_at)
      SELECT '', title, created_by, created_at, updated_at FROM conversations WHERE id = 'garden';
    INSERT INTO members (conversation_id, member_id, kind, joined_at)
      SELECT '', member_id, kind, joined_at FROM members WHERE conversation_id = 'garden';
    UPDATE messages SET conversation_id = '' WHERE id = 'line1';
    UPDATE runs SET conversation_id = '' WHERE id = 'capture'`);
  assert.equal(mayRestoreHistory(caller, ref), false);
});

test('whitespace is not a message ID', async t => {
  const { ctx, db, entry } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  assert.equal(mayRestoreHistory(caller, entry()), true);
  db.exec("UPDATE context_items SET ref = 'msg: '; UPDATE messages SET id = ' ' WHERE id = 'line1'");
  assert.equal(mayRestoreHistory(caller, entry()), false);
});

test('membership in the destination chat cannot replace source membership', async t => {
  const { ctx, db, entry, at, scope } = await restoreRig(t);
  const caller = resolveVerifiedCaller(ctx);
  assert.ok(caller);
  db.run('UPDATE members SET joined_at = ? WHERE conversation_id = ? AND member_id = ?', [at, ctx.conversationId, scope.personId]);
  assert.equal(mayRestoreHistory(caller, entry()), true);
  assert.equal(db.run("DELETE FROM members WHERE conversation_id = 'garden' AND member_id = ?", [scope.personId]).changes, 1);
  assert.equal(mayRestoreHistory(caller, entry()), false);
});
