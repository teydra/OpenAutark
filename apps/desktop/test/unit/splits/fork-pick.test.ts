// F26 (owner 16.11.2026), 29.11.2026: a 'fork' part's first start (splits/fork.ts seedSplitSession) – my record is copied into the part's
// thread up to the splitting run (ledger.fork), the items I left out for it (agents.split part hide / hideBefore + keep, Split.pick)
// are hidden there (context/ledger/fold.ts foldCopy), and the part starts from that record ('ledger') unless my warm native fork on
// the same model costs less (forkPays). My own record is never marked; a brief part gets no copy; a later seeding keeps the copy.
// Owns: these checks. Never: a real model, engine or dispatcher.

import { unbound } from '../context/restore-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LedgerStore } from '../../../src/runtime/context/ledger/store.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { seedSplitSession } from '../../../src/runtime/splits/fork.ts';
import { restoreItems } from '../../../src/runtime/context/ledger/restore.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import type { TurnPlan } from '../../../src/runtime/agents/turn-types.ts';
import type { Account, RouteDecision } from '../../../src/shared/model/providers.ts';
import type { SplitContext, SplitPick, SplitTurn } from '../../../src/shared/model/splits.ts';

const MODEL = 'codex:gpt-6.1-sol';
const PART = 'split:spl_c';

/** Tom's record: five finished turns with one long tool output each (t1–t5; run_4 splits, so t5 is not in the part's copy). */
function setup() {
  const t = ledgerSetup();
  const runIds: string[] = [];
  for (let index = 1; index <= 5; index++) {
    const run = t.turn(t.say(`Step ${index} please, with some words.`).seq);
    t.ourCall(run, 'shell.exec', { command: `build ${index}` }, `build ${index} finished in 40${index} seconds\n${'log line\n'.repeat(400)}THE END ${index}`, `c${index}`);
    t.journal.finish(run, { status: 'done', endedAt: t.clock.now(), engine: 'codex', accountId: 'acc_1', model: MODEL });
    runIds.push(run);
    t.clock.advance(1000);
  }
  Object.assign(t.services, { catalog: { get: () => undefined, list: () => [] } });
  t.journal.start({ id: 'run_part', agentId: t.tom.id, trigger: 'split', splitId: 'spl_c' });
  new SessionStore(t.db).save({ agentId: t.tom.id, conversationId: 'main', engine: 'codex', accountId: 'acc_1',
    ref: 'thr_parent', generation: 1, cursorSeq: 0, updatedAt: t.clock.now() });
  const forks: string[] = [];
  const engine = { id: 'codex', caps: { fork: true }, async fork(input: { parentRef: string }) { forks.push(input.parentRef); return { ref: 'thr_fork' }; } } as unknown as Engine;
  const seed = (parentTokens: number, pick?: SplitPick, context: SplitContext = 'fork') => seedSplitSession(t.services, {
    plan: { agent: t.tom, thread: PART } as unknown as TurnPlan,
    split: {
      splitId: 'spl_c', groupId: 'sgr_c', idx: 1, of: 2, title: 'Release notes', parentRunId: runIds[3], parentThread: 'main', parentConversationId: t.chat.id,
      context, firstTurn: true, ...(pick ? { pick } : {}), parentSession: { engine: 'codex', accountId: 'acc_1', ref: 'thr_parent', contextTokens: parentTokens },
    } as SplitTurn,
    route: { route: { modelId: MODEL } as RouteDecision, engine, account: { id: 'acc_1' } as Account, model: 'gpt-6.1-sol', effort: 'medium' },
    tools: [], toolNames: [], system: { stable: '', volatile: '' }, promptKey: 'pk', cwd: 'C:/work/repo', runId: 'run_part', brief: 'Write the release notes from build 4 only.',
  });
  // Hidden rows are no longer public list entries. Check the copy in storage.
  const state = (thread: string, itemId: string) => t.db.get('SELECT state FROM context_items WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', [t.tom.id, thread, itemId])?.state;
  const seedNote = () => t.journal.items('run_part').findLast((item) => item.kind === 'note' && item.data.splitSeed)?.data;
  return { t, forks, seed, state, seedNote };
}

test('a fork part with hide: my record up to the split is copied, the named items are hidden there, it starts from that record; mine stays whole', async () => {
  const { t, forks, seed, state, seedNote } = setup();
  try {
    const result = await seed(250_000, { hide: ['t1'] }); // re-read on each call it costs more than 40 writes of the lean record
    assert.equal(result.how, 'ledger');
    assert.equal(result.condensed, 1);
    assert.deepEqual(forks, [], 'a lean start instead of my fork');
    assert.doesNotMatch(result.inputPrefix ?? '', /THE END 1/);
    assert.match(result.inputPrefix ?? '', /THE END 2/, 'the rest stays whole');
    assert.doesNotMatch(result.inputPrefix ?? '', /THE END 5/, 'my turn after the split is not in its copy');
    assert.equal(state(PART, 't1'), 'hidden');
    assert.equal(state('main', 't1'), 'keep', 'my own record is never marked');
    assert.equal(t.ledger.items(t.tom.id, 'main').filter((item) => item.state !== 'keep').length, 0);
    assert.equal(state(PART, 't5'), undefined);
    assert.deepEqual({ splitSeed: seedNote()?.splitSeed, condensed: seedNote()?.condensed }, { splitSeed: 'ledger', condensed: 1 });
    assert.match(t.ledger.original(t.tom.id, PART, 't1')!.text, /THE END 1/, 'the fork retained an intact original');
    assert.match(restoreItems(unbound(t.services, t.tom.id, PART), { ids: ['t1'] }), /^Nothing restored/);
    assert.equal(state(PART, 't1'), 'hidden');
  } finally { t.cleanup(); }
});

test('hideBefore with keep: everything older than the item goes from the part\'s copy but what I keep', async () => {
  const { t, seed, state } = setup();
  try {
    await seed(250_000, { hideBefore: 't3', keep: ['t1'] });
    assert.deepEqual(['t1', 't2', 't3'].map((id) => state(PART, id)), ['keep', 'hidden', 'keep']);
    assert.equal(state('main', 't2'), 'keep');
  } finally { t.cleanup(); }
});

test('my warm fork on the same model costs less than the lean record: the part forks natively, its copy keeps the hides', async () => {
  const { t, forks, seed, state, seedNote } = setup();
  try {
    const result = await seed(6_000, { hide: ['t1'] });
    assert.equal(result.how, 'native');
    assert.deepEqual(forks, ['thr_parent']);
    assert.equal(result.condensed, 1);
    assert.equal(seedNote()?.condensed, 1);
    assert.equal(state(PART, 't1'), 'hidden');
    assert.equal(state('main', 't1'), 'keep');
  } finally { t.cleanup(); }
});

test('the fork weighs the record\'s saving against what writing it costs in reads, from the price table: about 40 on Claude Code, 10 on Codex', async () => {
  // a 100,000-token parent: re-read on each call it costs about 13 times the lean record
  const unpriced = setup();
  try {
    assert.equal((await unpriced.seed(100_000, { hide: ['t1'] })).how, 'native', 'no price known: a write counts as 40 reads (Claude Code, measured), so my warm fork is cheaper');
  } finally { unpriced.t.cleanup(); }
  const priced = setup();
  try {
    Object.assign(priced.t.services, { catalog: { get: () => ({ id: MODEL, model: 'gpt-6.1-sol', price: { inputPerM: 2 } }), list: () => [] } });
    assert.equal((await priced.seed(100_000, { hide: ['t1'] })).how, 'ledger', 'input $2 and its cached tenth: a write is 10 reads, and the record pays');
  } finally { priced.t.cleanup(); }
});

test('the same fork on a cold cache: the lean record (my fork would read everything uncached anyway)', async () => {
  const { t, forks, seed } = setup();
  try {
    t.clock.advance(2 * 60 * 60_000);
    const result = await seed(6_000, { hide: ['t2'] });
    assert.equal(result.how, 'ledger');
    assert.deepEqual(forks, []);
  } finally { t.cleanup(); }
});

test('nothing named: my native fork as before, with the part\'s copy of my record in place for its restores', async () => {
  const { t, forks, seed, state, seedNote } = setup();
  try {
    const result = await seed(150_000);
    assert.equal(result.how, 'native');
    assert.equal(result.condensed, undefined);
    assert.equal(seedNote()?.condensed, undefined);
    assert.deepEqual(forks, ['thr_parent']);
    assert.deepEqual(t.ledger.items(t.tom.id, PART).map((item) => item.itemId).filter((id) => id.startsWith('t')), ['t1', 't2', 't3', 't4']);
    assert.equal(state(PART, 't1'), 'keep');
  } finally { t.cleanup(); }
});

test('a brief part gets no copy; a later seeding of a fork part keeps its copy and hides nothing again', async () => {
  const { t, seed, state } = setup();
  try {
    assert.equal((await seed(150_000, { hide: ['t1'] }, 'brief')).how, 'fresh');
    assert.equal(t.ledger.items(t.tom.id, PART).length, 0);
    await seed(150_000, { hide: ['t1'] });
    const rows = t.ledger.items(t.tom.id, PART).length;
    const again = await seed(150_000, { hide: ['t1', 't2'] });
    assert.equal(t.ledger.items(t.tom.id, PART).length, rows, 'no second copy');
    assert.equal(state(PART, 't2'), 'keep', 'the copy is hidden once, at the first seeding');
    assert.equal(again.condensed, undefined);
  } finally { t.cleanup(); }
});

test('a recorded parent ref without generation proof cannot seed a native fork during or after replacement', async () => {
  const { t, seed, forks } = setup();
  try {
    const { db, tom, ledger } = t;
    const store = new SessionStore(db);
    const policy = new LedgerStore(db);
    const parent = { agentId: tom.id, conversationId: 'main', engine: 'codex' as const, accountId: 'acc_1',
      ref: 'thr_parent', generation: 1, cursorSeq: 0, updatedAt: t.clock.now() };
    store.save(parent);
    ledger.mark(tom.id, 'main', [{ itemId: 't1', by: 'fold', state: 'hidden', reason: 'fixture' }]);
    const nonce = policy.replacement(tom.id, 'main');
    assert.ok(nonce);
    assert.equal((await seed(6_000)).how, 'text');
    db.tx(() => {
      store.replaceThread({ ...parent, ref: 'replacement', generation: 2 }, parent);
      policy.applied(tom.id, 'main', ledger.projection(tom.id, 'main'), nonce);
    });
    const after = await seed(6_000);
    assert.equal(after.how, 'text');
    assert.doesNotMatch(after.inputPrefix ?? '', /THE END 1/);
    assert.deepEqual(forks, []);
  } finally { t.cleanup(); }
});
