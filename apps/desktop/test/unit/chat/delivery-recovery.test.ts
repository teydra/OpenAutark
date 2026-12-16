// Crash boundaries of chat delivery, plus the 143 → 144 cutover.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { deliveryMessage, queueDelivery } from '../../../src/runtime/chat/delivery-recovery.ts';
import { agent, harness } from './harness.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);

test('cancelKey withdraws only the unclaimed row under its key and reports a change', () => {
  const h = harness();
  const changes: string[] = [];
  h.wakes.onChange((change) => changes.push(change.agentId));
  h.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: 'ch_1', coalesceKey: 'pick:ch_1', dueAt: T0 + 5000 });
  h.wakes.wake({ agentId: 'ag_tom', reason: 'message', conversationId: 'ch_1', coalesceKey: 'chat:ch_1' });
  h.wakes.wake({ agentId: 'ag_mara', reason: 'message', conversationId: 'ch_1', coalesceKey: 'pick:ch_1' });
  changes.length = 0;
  assert.equal(h.wakes.cancelKey('ag_tom', 'pick:ch_1'), true);
  assert.deepEqual(changes, ['ag_tom']);
  assert.deepEqual(h.wakeRows().map((row) => [row.agent_id, row.due_at]), [['ag_mara', T0], ['ag_tom', T0]]);
  assert.equal(h.wakes.cancelKey('ag_tom', 'pick:ch_1'), false, 'nothing left under that key');
  h.wakes.claim('ag_mara');
  assert.equal(h.wakes.cancelKey('ag_mara', 'pick:ch_1'), false, 'a claimed wake keeps running');
  assert.equal(h.wakes.list('ag_mara').length, 1);
});

test('the message and pending id commit together; a failed second wake rolls back the entire group route', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-restart-'));
  const path = join(dir, 'chat.db');
  const open = () => {
    const h = harness({ db: new Db(path) });
    h.org.add(agent('ag_tom', 'Tom'));
    h.org.add(agent('ag_mara', 'Mara', { managerId: 'ag_tom' }));
    return h;
  };
  let h = open();
  t.after(() => { h.db.close(); rmSync(dir, { recursive: true, force: true }); });
  const chat = h.chats.create({ agentIds: ['ag_tom', 'ag_mara'], createdBy: HUMAN_ID, lead: 'ag_tom' });
  const send = () => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Who can help?', clientId: 'phone-retry' });
  const lines = () => h.chats.messages(chat.id).filter(m => m.kind === 'text').map(m => m.id);
  h.db.exec("CREATE TEMP TRIGGER cut BEFORE INSERT ON pending_deliveries BEGIN SELECT RAISE(ABORT, 'cut'); END");
  assert.throws(send, /cut/);
  assert.deepEqual(lines(), []);
  h.db.exec("DROP TRIGGER cut; CREATE TEMP TRIGGER fail BEFORE INSERT ON wakes WHEN NEW.reason='review' BEGIN SELECT RAISE(ABORT, 'cut'); END");
  const { id } = send();
  assert.deepEqual(h.wakeRows(), [], 'the first wake must not escape');
  h.db.close();
  h = open();
  h.clock.advance(4 * 86_400_000);
  assert.deepEqual(lines(), [id]);
  assert.equal(send().id, id, 'reconnect retries the same id');
  assert.equal(h.delivery.recover(), 1);
  assert.deepEqual(h.wakeRows().map(r => [r.agent_id, r.reason]), [['ag_tom', 'message'], ['ag_tom', 'review']]);
  h.wakes.done(h.wakes.claim('ag_tom').map(w => w.id));
  h.db.close();
  h = open();
  assert.equal(h.delivery.recover(), 0, 'a completed route does not depend on a run or read receipt');
  assert.deepEqual(h.dueRows(), []);
  assert.deepEqual(lines(), [id]);
});

test('restart routes only pending ids, not later lines, explicit no-wake decisions or suppressed sends', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], people: ['per_anna'], createdBy: HUMAN_ID });
  const write = { conversationId: chat.id, authorId: 'ext:tg:42:Ana', authorKind: 'external' as const, body: 'Report?' };
  h.db.exec("CREATE TEMP TRIGGER fail BEFORE INSERT ON wakes BEGIN SELECT RAISE(ABORT, 'cut'); END");
  h.chats.send(write);
  h.db.exec('DROP TRIGGER fail');
  const notices = h.notified.length;
  assert.ok(notices);
  h.chats.archive(chat.id);
  h.chats.send({ ...write, authorId: HUMAN_ID, authorKind: 'human', body: 'Just a note', deliver: false });
  assert.equal(h.delivery.recover(), 1);
  assert.equal(h.notified.length, notices);
  assert.equal(h.wakes.list('ag_tom').length, 1);
  h.wakes.done(h.wakes.claim('ag_tom').map(w => w.id));
  h.chats.send({ ...write, authorId: 'per_anna', authorKind: 'human', mentions: [HUMAN_ID] });
  assert.equal(h.delivery.recover(), 0);
  assert.deepEqual(h.wakeRows(), []);
});

test('a scoped company line is admitted while unread and last visible; status lines after it are no reason to drop it', () => {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const scoped = (body: string) => {
    const { id } = h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, deliver: false });
    queueDelivery(h.db, id, h.clock.now());
    return id;
  };
  const kept = scoped('Still open?');
  for (let i = 0; i < 60; i++) h.chats.status(chat.id, { type: 'note', text: `step ${i}` }); // more than the old 50-line page
  assert.equal(deliveryMessage(h, kept, true)?.id, kept);
  const older = scoped('First');
  h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body: 'Second', deliver: false });
  assert.equal(deliveryMessage(h, older, true), undefined, 'a newer visible line takes its place');
  const read = scoped('Seen already');
  h.db.run("UPDATE members SET read_seq=? WHERE conversation_id=? AND member_id='ag_tom'", [h.chats.message(read)!.seq, chat.id]);
  assert.equal(deliveryMessage(h, read, true), undefined, 'an agent has read it');
  const rows = h.db.all<{ message_id: string; scoped: number }>('SELECT message_id, scoped FROM pending_deliveries');
  assert.deepEqual(rows.map(r => [r.message_id, r.scoped]), [[kept, 0]], 'admitted: a plain pending id now');
});

test('143 → 144 imports legacy unanswered lines once, never stopped, seen, queued, answered or old ones', () => {
  const db = new Db(':memory:');
  migrate(db, { until: 143 });
  const now = Date.now();
  for (const id of ['lost', 'stopped', 'seen', 'queued', 'answered', 'old']) {
    db.run("INSERT INTO conversations(id,title,created_by,created_at,updated_at,last_seq) VALUES(?,?,'human',0,0,1)", [id, id]);
    db.run("INSERT INTO members(conversation_id,member_id,kind,read_seq,joined_at) VALUES(?,'ag_tom','agent',?,0)", [id, Number(id === 'seen')]);
    db.run("INSERT INTO messages(id,conversation_id,seq,author_id,author_kind,created_at) VALUES(?,?,1,'human','human',?)",
      [id, id, id === 'old' ? now - 4 * 86_400_000 : now]);
  }
  db.run("INSERT INTO runs(id,agent_id,conversation_id,trigger,status,started_at) VALUES('r','ag_tom','stopped','message','interrupted',?)", [now]);
  db.run("INSERT INTO wakes(id,agent_id,conversation_id,reason,due_at,created_at) VALUES('w','ag_tom','queued','message',0,0)");
  db.run("INSERT INTO messages(id,conversation_id,seq,author_id,author_kind,created_at) VALUES('a','answered',2,'ag_tom','agent',?)", [now]);
  db.run("INSERT INTO messages(id,conversation_id,seq,author_id,author_kind,created_at,silent) VALUES('q','lost',2,'ag_tom','agent',?,1)", [now]);
  const h = harness({ db });
  assert.equal(h.delivery.recover(), 1);
  assert.deepEqual(h.wakeRows().map(r => r.conversation_id).sort(), ['lost', 'queued']);
  db.run('DELETE FROM wakes');
  migrate(db);
  assert.equal(h.delivery.recover(), 0, 'no second import');
  db.close();
});
