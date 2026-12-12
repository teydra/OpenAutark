// Rebuild A step 0 (#716): the Scope type and the row tags of runtime/scope.ts. Tags only – nothing here checks what may be
// seen. A tag is a Scope only where today's audience is every human of the company or exactly one human; everything else is
// undefined, never the company. In-memory databases with hand-made rows; no engines, no timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPANY, heldBy, parseScope, userOfScope, userScope } from '../../../src/shared/model/scope.ts';
import { scopeOf, userScopeOf, type ScopedTask } from '../../../src/runtime/scope.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';

const ANNA = 'per_annaanna'; // an employee, not a CEO
const CEO2 = 'per_ceoceoce'; // a second CEO

type Fixture = { db: Db; owner: number; anna?: number; ceo2?: number };

/** The owner is always there; `with` adds people (an employee, a second CEO) and a few agents. */
function fixture(t: { after: (fn: () => void) => void }, add: { anna?: boolean; ceo2?: boolean } = {}): Fixture {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  const f: Fixture = { db, owner: giveUser(db, 'human', 'human', 1) };
  const person = (id: string, scopes: string) => db.run(`INSERT INTO people (id, name, scopes, status, created_at, updated_at) VALUES (?, ?, ?, 'active', 0, 0)`, [id, id, scopes]);
  if (add.anna) { person(ANNA, '{"role":"employee","spaces":[]}'); f.anna = giveUser(db, ANNA, 'human', 1); }
  if (add.ceo2) { person(CEO2, '{"role":"ceo","spaces":"all"}'); f.ceo2 = giveUser(db, CEO2, 'human', 1); }
  for (const id of ['ag_one', 'ag_two', 'ag_three']) db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, ?, '', 'human', 0, 0)`, [id, id]);
  return f;
}

function chat(db: Db, id: string, members: Array<[string, string, number, number?]>, settings: object = {}, messageAt: number[] = [10]): string {
  db.run(`INSERT INTO conversations (id, title, created_by, settings, created_at, updated_at) VALUES (?, ?, 'human', ?, 0, 0)`, [id, id, JSON.stringify(settings)]);
  for (const [member, kind, joinedAt, leftAt] of members) {
    db.run(`INSERT INTO members (conversation_id, member_id, kind, joined_at, left_at) VALUES (?, ?, ?, ?, ?)`, [id, member, kind, joinedAt, leftAt ?? null]);
  }
  messageAt.forEach((at, i) => db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, created_at) VALUES (?, ?, ?, 'human', 'human', ?)`, [`${id}-${i}`, id, i + 1, at]));
  return id;
}

const GROUP: Array<[string, string, number]> = [['human', 'human', 1], ['ag_one', 'agent', 1], ['ag_two', 'agent', 1]];

test('the type: round trip, and nothing else parses', () => {
  for (const text of [COMPANY, userScope(1), userScope(42)]) assert.equal(parseScope(text), text);
  assert.equal(userOfScope(userScope(3)), 3);
  assert.equal(userOfScope(COMPANY), undefined);
  for (const bad of [undefined, null, '', 'Company', 'user:', 'user:0', 'user:-1', 'user:1.5', 'user:01', 'per_ben', 'agent:1']) assert.equal(parseScope(bad), undefined, String(bad));
  assert.throws(() => userScope(0), RangeError);
  assert.equal(heldBy(COMPANY, 2), true);
  assert.equal(heldBy(userScope(1), 2), false);
  assert.equal(heldBy(userScope(2), 2), true);
});

test('chat: the owner\'s own chat is his; with only CEOs a group is the company\'s', (t) => {
  const f = fixture(t, { ceo2: true });
  chat(f.db, 'own', [['human', 'human', 1], ['ag_one', 'agent', 1]], { direct: true });
  chat(f.db, 'group', GROUP);
  const scope = (id: string) => scopeOf(f.db, { kind: 'chat', id });
  assert.equal(scope('own'), userScope(f.owner)); // a CEO does not read the owner's own chat (companyChat is false)
  assert.equal(scope('group'), COMPANY); // a CEO reads every company chat, so owner and CEO2 are every human here
  assert.equal(scopeOf(f.db, { kind: 'message', conversationId: 'own' }), userScope(f.owner));
  assert.equal(scopeOf(f.db, { kind: 'chat_notes', id: 'group' }), COMPANY);
});

test('chat: companyChat is CEO-only – an employee outside the chat makes it unresolved, a member from the start makes it the company\'s', (t) => {
  const f = fixture(t, { anna: true, ceo2: true });
  chat(f.db, 'without-anna', GROUP);
  chat(f.db, 'with-anna', [...GROUP, [ANNA, 'human', 1]]);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'without-anna' }), undefined);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'with-anna' }), COMPANY);
});

test('chat: history – a reader who sees only part of the stream leaves it unresolved', (t) => {
  const f = fixture(t, { anna: true, ceo2: true });
  chat(f.db, 'late-member', [...GROUP, [ANNA, 'human', 50]], {}, [10, 60]); // Anna joined after the first line
  chat(f.db, 'late-member-full', [...GROUP, [ANNA, 'human', 50]], { history: 'full' }, [10, 60]); // … but the chat shares its history
  chat(f.db, 'no-lines-yet', [...GROUP, [ANNA, 'human', 50]], {}, []);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'late-member' }), undefined);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'late-member-full' }), COMPANY);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'no-lines-yet' }), COMPANY);
  // began as the owner's own, a third member joined later: a CEO reads from that join (companySince), not from the start
  const g = fixture(t, { ceo2: true });
  chat(g.db, 'grown', [['human', 'human', 1], ['ag_one', 'agent', 1], ['ag_two', 'agent', 5]], {}, [2, 6]);
  assert.equal(scopeOf(g.db, { kind: 'chat', id: 'grown' }), undefined);
});

test('chat: members who cannot be placed leave it unresolved – left, bridged, unknown, app-owned, people\'s own, missing', (t) => {
  const f = fixture(t, { ceo2: true });
  chat(f.db, 'left', [...GROUP, [CEO2, 'human', 1, 5]]);
  chat(f.db, 'bridged', [...GROUP, ['ext:telegram:7', 'human', 1]]);
  chat(f.db, 'unknown', [...GROUP, ['per_nobodynow', 'human', 1]]);
  chat(f.db, 'system', GROUP, { system: 'status' });
  chat(f.db, 'two-persons', [[CEO2, 'human', 1], ['ag_one', 'agent', 1]], { peopleChat: true });
  for (const id of ['left', 'bridged', 'unknown', 'system', 'two-persons', 'missing']) assert.equal(scopeOf(f.db, { kind: 'chat', id }), undefined, id);
});

test('chat: an employee\'s PC is another perspective – nothing is resolved there', (t) => {
  const f = fixture(t);
  chat(f.db, 'own', [['human', 'human', 1], ['ag_one', 'agent', 1]], { direct: true });
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'own' }), userScope(f.owner));
  f.db.run(`INSERT INTO devices (id, name, kind, role, fingerprint, self, n, allow) VALUES ('dev_boss', 'Boss PC', 'pc', 'home', 'fp_boss', 0, 2, '{"joinedAs":"employee"}')`);
  assert.equal(scopeOf(f.db, { kind: 'chat', id: 'own' }), undefined);
});

test('task: the one decision is readsTask – owner-only, the company\'s for CEOs, an employee who cannot read it leaves it unresolved', (t) => {
  const f = fixture(t, { anna: true, ceo2: true });
  const task = (over: Partial<ScopedTask> = {}): ScopedTask => ({ id: 'tsk_1', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'human', assignedBy: 'human', createdAt: 100, ...over });
  const scope = (over?: Partial<ScopedTask>) => scopeOf(f.db, { kind: 'task', task: task(over) });
  assert.equal(scope({ assigneeKind: 'human', assigneeId: undefined }), userScope(f.owner)); // the owner's own to-do: CEO2 never reads it
  assert.equal(scope(), undefined); // a CEO reads it, Anna does not: not every human
  assert.equal(scope({ assigneeKind: 'human', assigneeId: ANNA }), COMPANY); // Anna, the owner and (as a CEO) CEO2
  f.db.run(`INSERT INTO conversations (id, title, created_by, settings, created_at, updated_at) VALUES ('tsk_1', 't', 'human', '{}', 0, 0)`);
  f.db.run(`INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('tsk_1', ?, 'human', 1)`, [ANNA]);
  assert.equal(scope(), COMPANY); // Anna is in its room
  f.db.run(`UPDATE members SET left_at = 5 WHERE conversation_id = 'tsk_1'`);
  assert.equal(scope(), undefined); // she read it once and left: the audience over time is unknown
  assert.equal(scope({ createdBy: 'owner' }), undefined); // an id of another perspective
  assert.equal(scope({ createdBy: 'per_nobodynow' }), undefined);
});

test('task: said in the owner\'s own chat it stays his; a CEO\'s company chat at that time is the company\'s', (t) => {
  const f = fixture(t, { ceo2: true });
  chat(f.db, 'own', [['human', 'human', 1], ['ag_one', 'agent', 1]], { direct: true });
  chat(f.db, 'group', GROUP);
  const said = (chatId: string) => scopeOf(f.db, { kind: 'task', task: { id: 'tsk_2', assigneeKind: 'agent', assigneeId: 'ag_one', createdBy: 'ag_one', assignedBy: 'ag_one', createdAt: 100, origin: { source: `chat:${chatId}` } } });
  assert.equal(said('own'), userScope(f.owner));
  assert.equal(said('group'), COMPANY);
});

test('directory rows are the company\'s when the row exists; no other kind and no unknown id', (t) => {
  const f = fixture(t, { anna: true });
  f.db.run(`INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_main', 'Main', 'team', 0)`);
  assert.equal(scopeOf(f.db, { kind: 'agent', id: 'ag_one' }), COMPANY);
  assert.equal(scopeOf(f.db, { kind: 'space', id: 'sp_main' }), COMPANY);
  assert.equal(scopeOf(f.db, { kind: 'person', id: ANNA }), COMPANY);
  assert.equal(scopeOf(f.db, { kind: 'agent', id: 'ag_gone' }), undefined);
  assert.equal(scopeOf(f.db, { kind: 'space', id: 'sp_gone' }), undefined);
  assert.equal(scopeOf(f.db, { kind: 'person', id: 'per_nobodynow' }), undefined);
  assert.equal(scopeOf(f.db, { kind: 'memory' } as never), undefined); // derived data: not proven, so not tagged
  assert.equal(scopeOf(f.db, { kind: 'run', run: {} } as never), undefined); // run attribution is 0P, not here
});

test('userScopeOf: a human by record id; none without a user number', (t) => {
  const f = fixture(t, { anna: true });
  assert.equal(userScopeOf(f.db, 'human'), userScope(f.owner));
  assert.equal(userScopeOf(f.db, ANNA), userScope(f.anna!));
  assert.equal(userScopeOf(f.db, 'per_nobodynow'), undefined);
});
