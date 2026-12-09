// 09.12.2026 (Sara's student and older-person runs on 0.3.42): the password and star cards, and the star task from Autark,
// wait for the first finished reply of an agent (runtime/onboarding/first-answer.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardsAsked, firstAnswered, startFirstAnswer } from '../../../src/runtime/onboarding/first-answer.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { clock, memoryDb } from '../store/helpers.ts';

type Listener = (message: Record<string, unknown>) => void;

function setup(past = false, completed = true) {
  const db = memoryDb();
  const time = clock();
  const listeners: Listener[] = [];
  const posted: unknown[] = [];
  let given = 0;
  const s = {
    db, clock: time, log: { warn() {}, info() {} },
    bus: { on: (_name: string, fn: Listener) => { listeners.push(fn); return () => undefined; } },
    settings: { get: () => ({ onboarding: { completed }, profile: { language: 'en' } }) },
    org: { list: () => [{ id: 'ag_boss', template: 'manager', createdAt: 1 }] },
    chats: { list: () => [{ id: 'c1', createdAt: 1, settings: {}, members: [{ memberId: 'ag_boss', kind: 'agent' }, { memberId: 'human', kind: 'human' }] }], send: (m: unknown) => { posted.push(m); } },
    prompts: { text: () => '{{#cards}}card{{/cards}}{{^cards}}hello{{/cards}}' },
  } as never;
  if (past) {
    db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('c1','x','human',1,1)`, []);
    db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, run_id, state, created_at) VALUES ('m1','c1',1,'ag_boss','agent','hi','run1','final',1)`, []);
  }
  return { s, listeners, posted, given: () => given, stop: startFirstAnswer(s, () => { given++; }) };
}

const reply = { authorKind: 'agent', runId: 'run_1', state: 'final', kind: 'text', body: 'Here is your list.' };

test('only an agent run\'s finished reply counts – not the greeting, not a person, not a streaming line', () => {
  const f = setup();
  assert.equal(firstAnswered(f.s), false);
  for (const m of [{ ...reply, runId: undefined }, { ...reply, authorKind: 'human' }, { ...reply, state: 'streaming' }, { ...reply, body: '  ' }, { ...reply, silent: true }]) f.listeners[0](m);
  assert.equal(firstAnswered(f.s), false);
  assert.equal(f.given(), 0, 'the star task is still held');
});

test('the first reply marks it, gives the waiting tasks and posts the cards once', () => {
  const f = setup();
  f.listeners[0](reply);
  f.listeners[0](reply);
  assert.equal(firstAnswered(f.s), true);
  assert.equal(f.given(), 1);
  assert.equal(f.posted.length, 1);
  assert.equal((f.posted[0] as { body: string }).body, 'card');
  assert.equal(cardsAsked(f.s), true, 'the star question was asked: the star task has nothing left to ask');
});

test('a company that had replies before this version counts as answered at start: no card, tasks given', () => {
  const f = setup(true);
  assert.equal(firstAnswered(f.s), true);
  assert.equal(f.given(), 1);
  assert.equal(f.posted.length, 0);
  assert.equal(new KvRepo((f.s as { db: never }).db).get('onboarding', 'first-answer') !== undefined, true);
});

test('before the first run is through, a reply marks nothing', () => {
  const f = setup(false, false);
  f.listeners[0](reply);
  assert.equal(firstAnswered(f.s), false);
  assert.equal(f.given(), 0);
  assert.equal(f.posted.length, 0);
});

test('a quiet background run\'s line before this version is no answer: the cards still come after the first real reply', () => {
  const db = memoryDb();
  db.run(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('c1','x','human',1,1)`, []);
  db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, run_id, state, silent, created_at) VALUES ('m1','c1',1,'ag_boss','agent','star task done','run1','final',1,1)`, []);
  const listeners: Listener[] = [];
  const posted: unknown[] = [];
  let offs = 0;
  const s = {
    db, clock: clock(), log: { warn() {}, info() {} },
    bus: { on: (_name: string, fn: Listener) => { listeners.push(fn); return () => { offs++; }; } },
    settings: { get: () => ({ onboarding: { completed: true }, profile: { language: 'en' } }) },
    org: { list: () => [{ id: 'ag_boss', template: 'manager', createdAt: 1 }] },
    chats: { list: () => [{ id: 'c1', createdAt: 1, settings: {}, members: [{ memberId: 'ag_boss', kind: 'agent' }, { memberId: 'human', kind: 'human' }] }], send: (m: unknown) => { posted.push(m); } },
    prompts: { text: () => '{{#cards}}card{{/cards}}{{^cards}}hello{{/cards}}' },
  } as never;
  startFirstAnswer(s, () => undefined);
  assert.equal(firstAnswered(s), false, 'the silent line does not count at start');
  listeners[0](reply);
  assert.equal(posted.length, 1);
  assert.equal(offs, 1, 'it stops listening once marked');
  assert.deepEqual(Object.keys(new KvRepo(db).get('onboarding', 'first-answer') as object).sort(), ['at', 'cards']);
});
