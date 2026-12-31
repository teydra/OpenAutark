import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { constants } from 'node:sqlite';
import { peopleRig } from './rig.ts';
import { TestClient, fakeExtras, s1Table } from '../rpc/s1-helpers.ts';
import { boot } from '../integration/world.ts';
import { agent } from '../chat/harness.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { register as people } from '../../../src/runtime/rpc/handlers/people.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import type { WakeQueue } from '../../../src/runtime/contracts.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { matchesRunInitiator } from '../../../src/runtime/store/run-initiator.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';

async function setup(t: TestContext) {
  const r = peopleRig();
  t.after(() => r.cleanup());
  const anna = await r.join('Anna');
  const direct = await anna.client.call<ConversationSummary>('chats.direct', { memberId: 'ag_research' });
  const calls: Parameters<WakeQueue['wake']>[] = [];
  const wake = r.wakes.wake.bind(r.wakes);
  r.wakes.wake = (...args) => { calls.push(args); return wake(...args); };
  return { ...r, anna, direct, calls };
}

test('fresh authenticated member sends reach only the immediate wake with runtime-only evidence', async (t) => {
  const { anna, direct, calls, chats, of } = await setup(t);
  const input = { conversationId: direct.id, body: 'Please check the release notes.', clientId: 'test-plain-1' };
  const msg = await anna.client.call<Message>('messages.send', input);
  assert.equal(msg.authorId, 'human', 'the caller sees their own view, not the canonical member id');
  assert.equal(chats.message(msg.id)?.authorId, anna.person.id);
  assert.equal(calls.length, 1);
  const { contentHash, dbVersion, ...identity } = calls[0][1]!;
  assert.ok(dbVersion);
  assert.match(contentHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(identity, { memberId: anna.person.id, messageId: msg.id, messageSeq: chats.message(msg.id)?.seq });
  for (const value of [msg, chats.message(msg.id), of('message.created').find(m => m.id === msg.id), calls[0][0]]) {
    assert.ok(value);
    assert.ok(!JSON.stringify(value).includes(contentHash));
    assert.ok(!JSON.stringify(value).includes(dbVersion));
    assert.ok(!JSON.stringify(value).includes('"memberId"'), 'no evidence field in persisted or public shapes');
  }
  assert.equal((await anna.client.call<Message>('messages.send', input)).id, msg.id);
  assert.equal(calls.length, 1, 'a deduplicated send is not another evidence source');
});

test('group immediate wakes carry evidence, but an unanswered group nudge does not', async (t) => {
  const { anna, calls, chats } = await setup(t);
  const group = chats.create({ agentIds: ['ag_manager', 'ag_research'], people: [anna.person.id], createdBy: 'human' });
  const msg = await anna.client.call<Message>('messages.send', { conversationId: group.id, body: 'Please check the release notes.' });
  assert.ok(calls.some(([wake]) => wake.reason === 'message'));
  assert.ok(calls.some(([wake]) => wake.reason === 'review'));
  for (const [wake, evidence] of calls) {
    if (wake.reason !== 'message') assert.equal(evidence, undefined);
    else {
      const { contentHash, dbVersion, ...identity } = evidence!;
      assert.ok(dbVersion);
      assert.match(contentHash, /^[a-f0-9]{64}$/);
      assert.deepEqual(identity, { memberId: anna.person.id, messageId: msg.id, messageSeq: chats.message(msg.id)?.seq });
    }
  }
  calls.length = 0;
  await anna.client.call('messages.send', {
    conversationId: group.id, body: 'Please check the dates.', mentions: ['ag_manager', 'ag_research'],
  });
  assert.deepEqual(calls.map(([wake, evidence]) => [wake.agentId, evidence?.memberId]), [
    ['ag_manager', anna.person.id], ['ag_research', anna.person.id],
  ]);
});

test('tokenless and insecure sessions, stored rows, nonplain and live delivery do not carry evidence', async (t) => {
  const { anna, calls, chats, direct, server, delivery, dispatcher } = await setup(t);
  const { tokenId: _token, ...tokenlessScope } = anna.scope;
  const tokenless = new TestClient(server, { ...tokenlessScope, secure: true });
  const insecure = new TestClient(server, { ...anna.scope, secure: false });
  const params = { conversationId: direct.id, body: 'Check the notes.' };
  await tokenless.call('messages.send', params);
  await insecure.call('messages.send', params);
  await anna.client.call('messages.send', { ...params, priority: 'important' });
  await anna.client.call('messages.send', { ...params, silent: true, mentions: ['ag_research'] });
  const fromStore = chats.send({ ...params, authorId: anna.person.id, authorKind: 'human', deliver: false });
  delivery.onMessage(chats.message(fromStore.id)!);
  dispatcher.active.push({ agentId: 'ag_research', runId: 'run_already_live', note: '', startedAt: 0 });
  await anna.client.call('messages.send', params);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(([, evidence]) => evidence === undefined));
});

test('a task thread and a message that answers a waiting task still wake without evidence', async (t) => {
  const { anna, calls, direct, services, tasks } = await setup(t);
  const task = tasks.create({ title: 'Release notes', assigneeKind: 'agent', assigneeId: 'ag_research', createdBy: anna.person.id });
  const room = threadOf(services, task.id);
  calls.length = 0;
  await anna.client.call('messages.send', { conversationId: room.id, body: 'Please check the dates.' });
  assert.ok(calls.length);
  assert.ok(calls.every(([wake, evidence]) => wake.taskId === task.id && evidence === undefined));
  tasks.update(task.id, { status: 'waiting', waitingOn: { on: 'who', who: anna.person.id, why: 'Which date?' } }, 'ag_research');
  calls.length = 0;
  await anna.client.call('messages.send', { conversationId: direct.id, body: 'The date is May 2.' });
  assert.ok(calls.length);
  assert.ok(calls.every(([wake, evidence]) => wake.taskId === task.id && evidence === undefined));
});

test('sync leaves pending and claimed snapshots intact until use, where changed mentions fail', async t => {
  const { anna, direct, chats, services, db, wakes } = await setup(t);
  const welcome = wakes.claim('ag_manager'); // Anna's first device: the manager's wake about her, no message
  assert.deepEqual(welcome.map((wake) => wake.reason), ['event']);
  wakes.done(welcome.map((wake) => wake.id));
  const recipients = ['ag_manager', 'ag_research'];
  const group = chats.create({ agentIds: recipients, people: [anna.person.id], createdBy: 'human' });
  const sent = await anna.client.call<Message>('messages.send', {
    conversationId: group.id, body: 'Check the dates.', mentions: recipients,
  });
  await anna.client.call('messages.send', { conversationId: direct.id, body: 'Check the title.' });
  const claimed = wakes.claim('ag_manager');
  const table = TABLE.get('messages')!;
  const wire = readRow(services, table, sent.id, 'dev_local')!;
  db.tx(() => table.write!({ ...wire, mentions: '[]' }, { s: services, first: false }, true));
  assert.deepEqual(chats.message(sent.id)?.mentions, []);
  const pending = wakes.claim('ag_research');
  assert.equal(claimed.length, 1);
  assert.equal(pending.length, 2);
  for (const wake of [...claimed, ...pending]) {
    const snapshot = wakes.takeRunInitiator([wake.id], () => true)!;
    assert.equal(snapshot.memberId, anna.person.id);
    const run = { id: 'run_' + wake.id, agentId: wake.agentId, conversationId: wake.conversationId!, trigger: 'message' as const };
    const candidate = { ...snapshot, runId: run.id, agentId: run.agentId, conversationId: run.conversationId };
    services.runs.start(run, candidate);
    const attributed = run.conversationId === direct.id;
    assert.equal(matchesRunInitiator(db, run.id, candidate), attributed);
    assert.equal(db.get('SELECT initiator_person_id FROM runs WHERE id = ?', [run.id])?.initiator_person_id, attributed ? anna.person.id : null);
  }
});

test('member RPC delivers once and attributes only an unchanged, verified message', async t => {
  const body = 'Please check the release notes.';
  const replacement = 'Please check the dates.';
  for (const { name, secure = true, updates = [], rollback, duringPlan, denyWrite, attributed } of [
    { name: 'verified token session', attributed: true },
    { name: 'insecure token session', secure: false, attributed: false },
    { name: 'identical sync', updates: [body], attributed: true },
    { name: 'sync rollback', updates: [replacement], rollback: true, attributed: true },
    { name: 'sync replacement', updates: [replacement], attributed: false },
    { name: 'sync change then exact revert', updates: [replacement, body], attributed: true },
    { name: 'unavailable insertion identity', denyWrite: 'identity', attributed: false },
    { name: 'unavailable evidence consumption', denyWrite: 'consume', attributed: false },
    { name: 'unavailable attribution write', denyWrite: 'capture', attributed: false },
    { name: 'sync during planning', duringPlan: 'replace', attributed: false },
    { name: 'deletion during planning', duringPlan: 'delete', attributed: false },
    { name: 'identical recreation during planning', duringPlan: 'recreate', attributed: false },
    { name: 'claim removed during planning', duringPlan: 'missing claim', attributed: false },
    { name: 'identical claim recreated during planning', duringPlan: 'replaced claim', attributed: false },
    { name: 'claimed input changed by the run insert', duringPlan: 'changed claim', attributed: false },
    { name: 'wake revision unreadable at run insertion', duringPlan: 'read error', attributed: false },
    { name: 'unchanged across planning with a reversing clock', duringPlan: 'keep', attributed: true },
  ]) {
    await t.test(name, async () => {
      const w = boot({ agents: [agent('ag_reader', 'Reader')], brain: async () => ({ text: '<idle/>' }) });
      const { services, db, clock, bus } = w;
      services.catalog.list = () => { throw new Error('test router does not use catalog'); };
      const settings = services.settings.get.bind(services.settings);
      services.settings.get = () => ({ ...settings(), routing: { ...settings().routing, allowPaidFallback: true } });
      const svc = new PeopleService({ db, clock, bus, log: services.log, settings: services.settings, services: () => services });
      svc.ensureOwner();
      services.people = svc;
      const table = s1Table();
      people(table);
      const extras = fakeExtras();
      const server = new RpcServer({ services: () => services, extras: () => extras, table, log: services.log });
      try {
        const person = svc.save({ name: 'Anna' });
        const issued = svc.tokens.issue(person.id, 'Test browser');
        svc.joinedWith(person.id, { id: issued.deviceId, name: 'Test browser' });
        const scope = svc.authenticate(issued.token);
        assert.equal(scope?.kind, 'person');
        const client = new TestClient(server, { ...scope, secure });
        const chat = w.chats.create({ agentIds: ['ag_reader'], people: [person.id], createdBy: 'human' });
        if (denyWrite === 'identity') db.exec(`CREATE TEMP TRIGGER unavailable BEFORE INSERT ON initiator_insertions
          BEGIN SELECT RAISE(ABORT, 'identity unavailable'); END;`);
        const sent = await client.call<Message>('messages.send', { conversationId: chat.id, body });
        const original = w.chats.message(sent.id)!;
        const table = TABLE.get('messages')!;
        const wire = readRow(services, table, sent.id, 'dev_local')!;
        for (const text of updates) {
          const sync = () => db.tx(() => {
            table.write!({ ...wire, body: text }, { s: services, first: false }, true);
            if (rollback) throw new Error('test rollback');
          });
          if (rollback) assert.throws(sync, /test rollback/);
          else sync();
        }
        const delivered = rollback ? body : updates.at(-1) ?? body;
        assert.deepEqual(w.chats.message(sent.id), { ...original, body: delivered });
        if (denyWrite === 'consume') {
          assert.ok(db.get('SELECT 1 FROM temp.wake_initiator'));
          db.exec(`CREATE TEMP TRIGGER unavailable BEFORE DELETE ON temp.wake_initiator
            BEGIN SELECT RAISE(ABORT, 'evidence unavailable'); END;`);
        }
        if (denyWrite === 'capture') db.exec(`CREATE TEMP TRIGGER unavailable BEFORE UPDATE OF initiator_person_id ON runs
          BEGIN SELECT RAISE(ABORT, 'metadata unavailable'); END;`);
        // Between planning and the run's insertion: what another writer does then is done as runs.start is called.
        let planning = false;
        let denied = false;
        let failed: unknown;
        if (duringPlan) {
          const start = services.runs.start.bind(services.runs);
          services.runs.start = (run, candidate) => {
            services.runs.start = start;
            planning = true;
            try {
              assert.equal(w.runs.list('ag_reader', 10).length, 0, 'dispatch reserved an ID but the run does not exist');
              assert.equal(db.get('SELECT 1 FROM temp.wake_initiator'), undefined, 'the claim was consumed');
              if (duringPlan === 'replace') db.tx(() => table.write!({ ...wire, body: replacement }, { s: services, first: false }, true));
              if (duringPlan === 'delete') w.chats.removeMessage(sent.id, person.id);
              if (duringPlan === 'recreate') db.tx(() => {
                const messages = new MessageRepo(db);
                messages.delete(original.id);
                messages.insert(original);
                assert.deepEqual(messages.get(original.id), original);
              });
              if (duringPlan === 'keep') clock.advance(-1000);
              if (duringPlan === 'missing claim') {
                const [claim] = w.wakes.list('ag_reader');
                assert.ok(claim.claimedAt);
                w.wakes.done([claim.id]);
              }
              if (duringPlan === 'replaced claim') {
                const before = w.wakes.list('ag_reader');
                assert.equal(db.run('INSERT OR REPLACE INTO wakes SELECT * FROM wakes WHERE claimed_at IS NOT NULL').changes, 1);
                assert.deepEqual(w.wakes.list('ag_reader'), before, 'even the full claim ID and claim time were reused');
              }
              if (duringPlan === 'changed claim') db.exec(`CREATE TEMP TRIGGER change_input AFTER INSERT ON runs
                BEGIN UPDATE wakes SET note = 'Changed input' WHERE agent_id = NEW.agent_id AND claimed_at IS NOT NULL; END;`);
              if (duringPlan === 'read error') db.raw.setAuthorizer((action, table, column) => {
                if (!denied && action === constants.SQLITE_READ && table === 'wakes' && column === 'ROWID') {
                  denied = true;
                  return constants.SQLITE_DENY;
                }
                return constants.SQLITE_OK;
              });
            } catch (error) { failed = error; }
            return start(run, candidate);
          };
        }
        w.start();
        await w.settle();
        if (duringPlan) assert.ok(planning);
        if (failed) throw failed;
        if (duringPlan === 'read error') assert.ok(denied, 'the persisted revision was read again after planning');
        assert.equal(w.turns.length, 1);
        assert.ok(w.wakes.list('ag_reader').every(wake => wake.claimedAt === undefined && wake.reason !== 'message'),
          'the message wake settled, a future check-in may remain');
        if (duringPlan !== 'delete') assert.ok(w.turns[0]!.input.includes(duringPlan === 'replace' ? replacement : delivered));
        const runs = w.runs.list('ag_reader', 10);
        assert.equal(runs.length, 1);
        const runId = runs[0]!.id;
        const row = db.get('SELECT initiator_person_id, initiator_message_id, initiator_message_seq, initiator_content_hash FROM runs WHERE id = ?', [runId])!;
        assert.equal(row.initiator_person_id, attributed ? person.id : null);
        assert.equal(row.initiator_message_id, attributed ? original.id : null);
        assert.equal(row.initiator_message_seq, attributed ? original.seq : null);
        if (attributed) assert.match(String(row.initiator_content_hash), /^[0-9a-f]{64}$/);
        else assert.equal(row.initiator_content_hash, null);
        assert.doesNotMatch(JSON.stringify(w.runs.get(runId)), /initiator|contentHash/i);
      } finally {
        w.crash();
        await w.dispatcher.stop();
        server.close();
        db.close();
      }
    });
  }
});

test('only the freshly inserted run can capture, and later checks still require its exact source', async t => {
  const { anna, direct, services, db, wakes, of } = await setup(t);
  const body = 'Check the title.';
  const sent = await anna.client.call<Message>('messages.send', { conversationId: direct.id, body });
  const run = { id: 'run_bound', agentId: 'ag_research', conversationId: direct.id, trigger: 'message' as const };
  const ids = wakes.claim(run.agentId).map(wake => wake.id);
  const candidate = { ...wakes.takeRunInitiator(ids, () => true)!, runId: run.id, agentId: run.agentId, conversationId: direct.id };
  assert.equal(matchesRunInitiator(db, run.id, candidate, 'capture'), false, 'no run yet');
  const other = { ...run, id: 'run_other' };
  services.runs.start(other, candidate);
  assert.equal(db.get('SELECT initiator_person_id FROM runs WHERE id = ?', [other.id])?.initiator_person_id, null);
  assert.throws(() => services.runs.start(other, { ...candidate, runId: other.id }), { code: 'conflict' });
  const wrongAgent = { ...run, id: 'run_wrong_agent', agentId: 'ag_manager' };
  services.runs.start(wrongAgent, { ...candidate, runId: wrongAgent.id, agentId: wrongAgent.agentId });
  assert.equal(db.get('SELECT initiator_person_id FROM runs WHERE id = ?', [wrongAgent.id])?.initiator_person_id, null);

  // Observe SQL statement order independently of started_at, which can equal the message time.
  db.exec(`CREATE TEMP TABLE steps(step TEXT);
    CREATE TEMP TRIGGER observe_start AFTER INSERT ON runs WHEN new.initiator_person_id IS NULL
      BEGIN INSERT INTO steps VALUES ('bare run'); END;
    CREATE TEMP TRIGGER observe_capture AFTER UPDATE OF initiator_person_id ON runs
      BEGIN INSERT INTO steps VALUES ('capture'); END;`);
  services.runs.start(run, candidate);
  assert.deepEqual(db.all('SELECT step FROM steps ORDER BY rowid').map(row => row.step), ['bare run', 'capture']);
  services.runs.finish(run.id, { status: 'done' });
  wakes.done(ids);
  assert.doesNotMatch(JSON.stringify(of('run.upserted')), /initiator|contentHash/i);
  assert.equal(matchesRunInitiator(db, run.id, candidate), true);
  assert.equal(matchesRunInitiator(db, other.id, candidate), false);
  assert.equal(matchesRunInitiator(db, other.id, { ...candidate, runId: other.id }), false, 'no binding on that run');
  assert.throws(() => db.tx(() => {
    db.run('DELETE FROM runs WHERE id = ?', [run.id]);
    assert.equal(matchesRunInitiator(db, run.id, candidate), false, 'the source still exists but the run is gone');
    services.runs.start(run);
    assert.equal(matchesRunInitiator(db, run.id, candidate), false, 'reusing an ID does not inherit the capture');
    throw new Error('test rollback');
  }), /test rollback/);
  for (const change of [{ runId: other.id }, { agentId: 'ag_manager' }, { conversationId: 'elsewhere' }, { messageSeq: sent.seq + 1 },
    { messageId: 'other' }, { memberId: 'per_different' }, { contentHash: '0'.repeat(64) }]) {
    assert.equal(matchesRunInitiator(db, run.id, { ...candidate, ...change }), false);
  }

  const table = TABLE.get('messages')!;
  const wire = readRow(services, table, sent.id, 'dev_local')!;
  const sync = (text: string) => db.tx(() => table.write!({ ...wire, body: text }, { s: services, first: false }, true));
  sync('Changed after capture.');
  assert.equal(matchesRunInitiator(db, run.id, candidate), false);
  sync(body);
  assert.equal(matchesRunInitiator(db, run.id, candidate), true, 'equality at use, no history of intervening edits');
  services.chats.removeMessage(sent.id, anna.person.id);
  assert.equal(matchesRunInitiator(db, run.id, candidate), false);
  assert.equal(db.get('SELECT initiator_content_hash FROM runs WHERE id = ?', [run.id])?.initiator_content_hash, candidate.contentHash);
});
