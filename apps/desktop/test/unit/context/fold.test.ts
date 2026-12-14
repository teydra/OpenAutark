// The agent's own fold (owner 29.11.2026, context/ledger/fold.ts): context.fold hides items by ids or everything before an id
// but what is kept, condenses an item with the agent's own text (a person's line becomes keywords; a value the original lacks is
// refused) and records a hand-over as a pinned checkpoint item; the newest turn and the person's open words stay out of reach;
// the ledger says a fold waits for the native session (foldPending) until a rebuild applied it; "## My context" appears past
// NUDGE_TOKENS; a part's copy of the record is folded on its own thread only.
// Owns: these checks. Never: a real engine or model.

import { unbound } from './restore-fixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerSetup, mid } from './ledger-fixture.ts';
import { NUDGE_TOKENS, foldContext, foldCopy, foldSection, listContext, inventedValues } from '../../../src/runtime/context/ledger/fold.ts';
import { KEEP_PIN } from '../../../src/runtime/context/ledger/service.ts';
import { restoreItems } from '../../../src/runtime/context/ledger/restore.ts';
import { SessionFence, SessionStore } from '../../../src/runtime/agents/sessions.ts';

import { chooseSession } from '../../../src/runtime/agents/session-choice.ts';
import { recordTurn } from '../../../src/runtime/agents/native-turns.ts';
import { rebuildItems, resetRebuildMemory } from '../../../src/runtime/agents/rebuild.ts';
import { revertPlan } from '../../../src/runtime/agents/rebuild-revert.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { rebuildingEngine } from '../agents/rebuild-harness.ts';
import { account } from '../models/harness.ts';

type Setup = ReturnType<typeof ledgerSetup>;

const place = (t: Setup) => ({ agentId: t.tom.id, thread: 'main' });
/** The run a fold call belongs to: its hand-over notes are journaled there. */
const foldRun = (t: Setup) => ({ ...place(t), runId: t.turn() });
// Policy assertions use the stored state, not a public list of hidden tool names.
const stateOf = (t: Setup, itemId: string, thread = 'main') => t.db.get('SELECT state FROM context_items WHERE agent_id = ? AND conversation_id = ? AND item_id = ?', [t.tom.id, thread, itemId])?.state;

/** Four finished turns with one long tool output each (t1–t4; the first turn `firstCalls` of them): the first three are older than the newest turn. */
async function fourTurns(t: Setup, firstCalls = 1): Promise<void> {
  for (let index = 1; index <= 4; index++) {
    const run = t.turn(t.say(`Step ${index} please, with some words.`).seq);
    for (let call = 1; call <= (index === 1 ? firstCalls : 1); call++) {
      const n = call === 1 ? `${index}` : `${index}${call}`;
      t.ourCall(run, 'shell.exec', { command: `build ${n}` }, `build ${n} finished in 40${n} seconds\n${'log line\n'.repeat(400)}`, `c${n}`);
    }
    t.done(run);
    t.clock.advance(1000);
  }
  await t.journal.settled();
}

test('hide by ids: the items leave my context by fold, nothing else does, and a denied restore leaves them hidden', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    const out = foldContext(t.services, foldRun(t), { hide: ['t1', 'T2'] });
    assert.match(out, /^hidden: t1, t2\n/);
    assert.match(out, /About \d+ fewer tokens after a successful rebuild; context\.restore can bring available originals back\./);
    assert.match(out, /Still big: t3 \d+t/, 'what is still big and may be folded');
    const rows = t.ledger.items(t.tom.id, 'main');
    assert.ok(!rows.some(item => ['t1', 't2'].includes(item.itemId)));
    assert.deepEqual(t.db.all("SELECT item_id, marked_by FROM context_items WHERE state = 'hidden' ORDER BY \"order\"")
      .map(row => [row.item_id, row.marked_by]), [['t1', 'fold'], ['t2', 'fold']]);
    assert.equal(stateOf(t, 't3'), 'keep');
    assert.match(t.ledger.original(t.tom.id, 'main', 't1')!.text, /build 1 finished in 401 seconds/);
    assert.match(restoreItems(unbound(t.services, t.tom.id, 'main'), { ids: ['t1'] }), /^Nothing restored/);
    assert.equal(stateOf(t, 't1'), 'hidden');
    assert.match(foldContext(t.services, foldRun(t), { hide: ['t2'] }), /left as they are: t2 \(no such item\)/);
    assert.match(foldContext(t.services, foldRun(t), {}), /^context\.fold needs hide, hideBefore, condense or handover\./);
  } finally { t.cleanup(); }
});

test('a bare number is the one item that carries it; a number two items carry is not guessed', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t, 6); // t5, t6 … carry numbers no message has
    const ids = new Set(t.ledger.items(t.tom.id, 'main').map((item) => item.itemId));
    const tools = t.ledger.items(t.tom.id, 'main').filter((item) => item.kind === 'tool').map((item) => Number(item.itemId.slice(1)));
    const alone = tools.find((n) => !ids.has(`m${n}`));
    const shared = tools.find((n) => ids.has(`m${n}`));
    assert.ok(alone !== undefined && shared !== undefined, [...ids].join(' '));
    assert.match(foldContext(t.services, foldRun(t), { hide: [alone, String(alone)] }), new RegExp(`^hidden: t${alone}\\n`));
    assert.match(foldContext(t.services, foldRun(t), { hide: [shared] }), new RegExp(`left as they are: ${shared} \\((m${shared} or t${shared}|t${shared} or m${shared}): give the id with its letter\\)`));
    assert.match(listContext(t.services, place(t), { after: String(alone) }), /older items/);
  } finally { t.cleanup(); }
});

test('hideBefore with keep: everything older than the item goes but what I keep, the item itself and what follows stay', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    const out = foldContext(t.services, foldRun(t), { hideBefore: 't3', keep: ['t1'] });
    assert.match(out, /hidden \d+ items before t3 \(.*\), kept t1/);
    assert.deepEqual(['t1', 't2', 't3', 't4'].map((id) => stateOf(t, id)), ['keep', 'hidden', 'keep', 'keep']);
    assert.match(foldContext(t.services, foldRun(t), { hideBefore: 'zz9' }), /zz9 \(no such item\)/);
  } finally { t.cleanup(); }
});

test('the newest turn and the person\'s open message are refused – also behind a bare "ja bitte" – and an older line may go', async () => {
  const t = ledgerSetup();
  try {
    const old = t.say('An older finished topic about the logo, long enough to be worth a look.');
    t.done(t.turn(old.seq));
    t.clock.advance(1000);
    const instruction = t.say(`Build the whole invoice export for Brightwave and send it to Lea. ${'Details follow. '.repeat(40)}`);
    t.done(t.turn(instruction.seq));
    t.clock.advance(1000);
    const yes = t.say('ja bitte');
    t.done(t.turn(yes.seq));
    let run = '';
    for (let index = 0; index < 4; index++) {
      t.clock.advance(1000);
      run = t.turn(yes.seq);
      t.ourCall(run, 'shell.exec', { command: `step ${index}` }, 'x'.repeat(5000), `c${index}`);
      t.done(run);
    }
    await t.journal.settled();
    const now = { ...place(t), runId: run }; // the newest run is the turn that calls
    const id = mid(t.db, instruction);
    assert.doesNotMatch(listContext(t.services, place(t)), new RegExp(`\\n${id} `), 'not even offered');
    assert.match(foldContext(t.services, now, { hide: [id] }), /left as they are: .* \(the person's newest message or instruction\)/);
    assert.match(foldContext(t.services, now, { condense: [{ id, text: 'export for Brightwave' }] }), /\(the person's newest message or instruction\)/);
    assert.match(foldContext(t.services, now, { hide: [mid(t.db, yes)] }), /left as they are/, 'the newest message too');
    const newest = t.ledger.items(t.tom.id, 'main').filter((item) => item.kind === 'tool').at(-1)!.itemId;
    assert.match(foldContext(t.services, now, { hide: [newest] }), /\(in my newest turn\)/);
    assert.equal(stateOf(t, id), 'keep');
    assert.match(foldContext(t.services, now, { hide: [mid(t.db, old)] }), /^hidden: /, 'what is older may go');
  } finally { t.cleanup(); }
});

test('condense: my text stands in the item\'s place; a person\'s line becomes keywords; a value the original lacks is refused', async () => {
  const t = ledgerSetup();
  try {
    const wish = t.say(`Please build the invoice export for Brightwave and send it to Lea. ${'Details follow here. '.repeat(40)}`);
    t.done(t.turn(wish.seq));
    t.clock.advance(1000);
    await fourTurns(t);
    const wishId = mid(t.db, wish);
    const refused = foldContext(t.services, foldRun(t), { condense: [{ id: 't2', text: 'took 999 seconds' }] });
    assert.match(refused, /left as they are: t2 \(it names values the original lacks: 999\)/);
    assert.equal(stateOf(t, 't2'), 'keep');
    assert.match(foldContext(t.services, foldRun(t), { condense: [{ id: 't2', text: 'Objektiv denken, Probleme möglichst selbst lösen, wirklich alles probieren, danach melden.' }] }), /it is about something else/);
    assert.match(foldContext(t.services, foldRun(t), { condense: [{ id: 't2', text: 'long text '.repeat(400) }] }), /it is longer than|it saves too little/);

    const ok = foldContext(t.services, foldRun(t), { condense: [{ id: 't2', text: 'build 2 finished in 402 seconds' }, { id: wishId, text: 'invoice export for Brightwave' }] });
    assert.match(ok, /^condensed: t2, m\d+\n/);
    const rows = t.ledger.items(t.tom.id, 'main');
    const [tool, line] = [rows.find((item) => item.itemId === 't2')!, rows.find((item) => item.itemId === wishId)!];
    assert.deepEqual([tool.state, tool.markedBy], ['condensed', 'fold']);
    assert.equal(tool.condensed, 'build 2 finished in 402 seconds');
    assert.equal(line.condensed, "Keywords (not the person's words): invoice export for Brightwave");
    assert.deepEqual(inventedValues('took 402 seconds', 'took 402 seconds and 999 more'), ['999']);
  } finally { t.cleanup(); }
});

test('a hand-over is a checkpoint item: pinned for good, listed in the result, whole until a later fold', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    const run = foldRun(t);
    const out = foldContext(t.services, run, { handover: 'I build the export for Alex: out/export.csv, 2 rows. Next: the import.' });
    const checkpoint = t.ledger.items(t.tom.id, 'main').find((item) => item.kind === 'checkpoint')!;
    assert.match(checkpoint.itemId, /^c\d+$/);
    assert.match(out, new RegExp(`hand-over: ${checkpoint.itemId} \\(kept whole\\)`));
    assert.equal(checkpoint.pinnedUntil, KEEP_PIN);
    assert.equal(checkpoint.state, 'keep');
    // no mark but the agent's own touches it
    t.ledger.mark(t.tom.id, 'main', [{ itemId: checkpoint.itemId, state: 'hidden', reason: 'to fit', by: 'window' }]);
    assert.equal(stateOf(t, checkpoint.itemId), 'keep');
    // a later fold may take it out
    assert.match(foldContext(t.services, foldRun(t), { hide: [checkpoint.itemId] }), new RegExp(`^hidden: ${checkpoint.itemId}`));
    assert.equal(stateOf(t, checkpoint.itemId), 'hidden');
  } finally { t.cleanup(); }
});

test('foldPending: a previously verified hide needs a real replacement, not a projected order', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    assert.equal(t.ledger.foldPending(t.tom.id, 'main'), false);
    foldContext(t.services, foldRun(t), { hide: ['t1'] });
    assert.equal(t.ledger.foldPending(t.tom.id, 'main'), true, 'the verified hide invalidates the session without contributing trusted savings');
    foldContext(t.services, foldRun(t), { condense: [{ id: 't2', text: 'build finished' }] });
    assert.equal(t.ledger.foldPending(t.tom.id, 'main'), true);
    const projection = t.ledger.projection(t.tom.id, 'main');
    assert.throws(() => t.ledger.rebuilt(t.tom.id, 'main', projection), /changed or incomplete/);
    assert.equal(t.ledger.foldPending(t.tom.id, 'main'), true);
    assert.equal(t.db.get("SELECT applied FROM context_items WHERE item_id = 't1'")?.applied, 'keep');
  } finally { t.cleanup(); }
});

test('foldSection: nothing below NUDGE_TOKENS; above it the size, my biggest older items and how I fold', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    const store = new SessionStore(t.db);
    const session = { agentId: t.tom.id, conversationId: 'main', engine: 'codex' as const, ref: 's1', generation: 1, cursorSeq: 0, updatedAt: t.clock.now() };
    assert.equal(foldSection(t.services, place(t)), '', 'no session yet');
    store.save({ ...session, contextTokens: NUDGE_TOKENS - 1 });
    assert.equal(foldSection(t.services, place(t)), '');
    store.save({ ...session, contextTokens: 150_000 });
    const section = foldSection(t.services, place(t));
    assert.match(section, /^## My context\nMy session holds about 150k tokens/);
    assert.match(section, /My biggest older items: t[123] tool \d+k "/);
    assert.doesNotMatch(section, /t4 tool/, 'the newest turn is not offered');
    assert.match(section, /context\.fold/);
    assert.equal(foldSection(t.services, { agentId: t.tom.id, thread: 'split:spl_1' }), '', 'a part has none');
  } finally { t.cleanup(); }
});

test('foldCopy hides only in the copy\'s thread: my own record stays whole', async () => {
  const t = ledgerSetup();
  try {
    await fourTurns(t);
    const run = t.ledger.items(t.tom.id, 'main').at(-1)!.runId!;
    assert.ok(t.ledger.fork!(t.tom.id, 'main', 'split:spl_x', run) > 0, 'the copy');
    assert.equal(foldCopy(t.services, t.tom.id, 'split:spl_x', { hide: ['t1', 't2', 't99'] }), 2);
    assert.deepEqual(['t1', 't2', 't3'].map((id) => stateOf(t, id, 'split:spl_x')), ['hidden', 'hidden', 'keep']);
    assert.deepEqual(['t1', 't2', 't3'].map((id) => stateOf(t, id)), ['keep', 'keep', 'keep'], 'mine is never marked');
    assert.equal(foldCopy(t.services, t.tom.id, 'split:spl_x', {}), 0, 'nothing named');
    assert.ok(foldCopy(t.services, t.tom.id, 'split:spl_x', { hideBefore: 't3', keep: ['t2'] }) > 0, 'hideBefore also takes the older lines of its copy');
    assert.equal(stateOf(t, 't3', 'split:spl_x'), 'keep', 'the item itself stays');
  } finally { t.cleanup(); }
});

test('verified hide: no stale native prefix on failure or later partial-capable change; only a bound full replacement acknowledges', async t => {
  const h = ledgerSetup();
  resetRebuildMemory();
  t.after(() => { resetRebuildMemory(); h.cleanup(); h.db.close(); });
  await fourTurns(h);
  const { db, tom, services } = h;
  const run = foldRun(h);
  const key = { agentId: tom.id, conversationId: 'main', engine: 'codex' as const };
  const sessions = new SessionStore(db);
  const acc = account('fixture', 'codex');
  const { engine } = rebuildingEngine('codex');
  engine.caps.revert = true;
  Object.assign(services, { paths: { workspace: '.' } });
  sessions.save({ ...key, accountId: acc.id, ref: 'old', generation: 1, promptKey: 'same', cursorSeq: 0, updatedAt: h.clock.now() });
  for (const item of h.ledger.items(tom.id, 'main', { kinds: ['tool'] }))
    recordTurn(db, key, 'old', item.runId!, item.itemId, h.clock.now());
  const alternate = { agentId: tom.id, conversationId: 'main', engine: 'claude' as const, accountId: acc.id,
    ref: 'alternate', generation: 1, promptKey: 'same', cursorSeq: 0, updatedAt: h.clock.now() };
  sessions.save(alternate);
  sessions.save({ ...alternate, conversationId: 'other', ref: 'other-thread' });
  sessions.save({ ...alternate, agentId: 'other', ref: 'other-agent' });
  const choose = (target = engine) => chooseSession(services, { agent: tom, thread: 'main', mode: { key: 'general' }, memberCursor: 0 } as never,
    { runId: run.runId } as never, target, acc.id, { modelId: 'fixture' } as never, 200_000, 'same',
    { account: acc, model: 'fixture', offer: { names: [], hub: [], native: [] }, prompt: { stable: '', volatile: '' } });
  const old = new SessionFence(db, tom.id, 'main', 'codex');
  const cross = new SessionFence(db, tom.id, 'main', 'claude');
  const absent = new SessionFence(db, tom.id, 'main', 'fake');
  assert.match(foldContext(services, run, { hide: ['t1'] }), /^hidden: t1/);
  const ledger = new ContextLedgerService({ services: () => services }); // no in-memory invalidation
  services.ledger = ledger;
  assert.equal(ledger.needsRebuild(tom.id, 'main'), undefined);
  const unchanged = () => {
    assert.equal(ledger.foldPending(tom.id, 'main'), true);
    assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't1'")?.applied, 'keep');
    assert.equal(sessions.get(tom.id, 'main', 'codex')?.ref, 'old');
    assert.equal(sessions.get(tom.id, 'main', 'claude')?.ref, 'alternate');
  };
  unchanged();
  let attempts = 0;
  engine.rebuild = async () => { attempts++; throw new Error('fixture refusal'); };
  assert.equal((await choose()).session, undefined, 'fresh text fallback');
  assert.equal((await choose()).session, undefined, 'blocked retry never resumes the stale ref');
  assert.equal(attempts, 1, 'hide alone scheduled an attempt');
  unchanged();
  resetRebuildMemory();
  assert.match(foldContext(services, run, { condense: [{ id: 't2', text: 'build finished' }] }), /^condensed: t2/);
  const view = ledger.view(tom.id, 'main');
  const since = ledger.needsRebuild(tom.id, 'main')!.since;
  assert.equal(revertPlan(services, key, 'old', since, view, rebuildItems(view).items)?.turn, 't2', 'projected cut would retain t1');
  const seen: Array<{ ref?: string; ids: string[] }> = [];
  let outcome = 'reuse';
  engine.rebuild = async input => {
    seen.push({ ref: input.revert?.ref, ids: input.items.map(item => item.itemId) });
    if (outcome === 'delayed') {
      await Promise.resolve();
      foldContext(services, run, { hide: ['t3'] }); // same clock; a new nonce
    }
    return { ref: outcome === 'reuse' ? 'old' : outcome === 'blank' ? '  ' : 'fresh', generation: input.generation + Number(outcome === 'wrong'), items: outcome === 'noop' ? 0 : input.items.length };
  };
  for (outcome of ['reuse', 'noop', 'delayed', 'unbound', 'wrong', 'blank']) {
    if (outcome === 'unbound') db.exec("CREATE TRIGGER skip_bind BEFORE UPDATE ON engine_sessions BEGIN SELECT RAISE(IGNORE); END");
    assert.equal((await choose()).session, undefined, outcome);
    unchanged();
    if (outcome === 'unbound') db.exec('DROP TRIGGER skip_bind');
  }
  assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't3'")?.applied, 'keep');
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const actual = engine.rebuild;
  engine.rebuild = async () => { started.resolve(); await release.promise; throw new Error('late refusal'); };
  const racing = choose();
  await started.promise;
  engine.rebuild = actual;
  outcome = 'success';
  const chosen = await choose();
  release.resolve();
  assert.equal((await racing).session, undefined, 'late refusal cannot return the old binding');
  assert.equal(old.matches(db), false);
  assert.equal(cross.matches(db), false);
  assert.equal(absent.matches(db), false, 'absence before and after is not proof of the same generation');
  assert.equal(sessions.save({ ...alternate, ref: 'late-alternate' }, cross), false);
  assert.equal(sessions.save({ ...alternate, ref: 'unknown' }), false);
  assert.equal(sessions.save({ ...alternate, ref: 'wrong-scope' }, chosen.fence), false);
  db.run("DELETE FROM kv WHERE ns = 'superseded-sessions'"); // expiry / unsuccessful best-effort sweep
  assert.equal(new SessionStore(db).fresh('codex', 'old'), false);
  assert.equal(chosen.fence.allows(db, undefined, 'old'), false, 'a retired ref is not a new session');
  assert.equal(chosen.fence.allows(db, undefined, 'fresh'), false, 'already bound');
  assert.equal(chosen.fence.allows(db, undefined, 'another'), true);
  assert.equal(new SessionStore(db).fresh('claude', 'alternate'), false);
  assert.equal(sessions.save({ ...alternate, accountId: 'other' }, new SessionFence(db, tom.id, 'main', 'claude')), false);
  assert.equal(sessions.save(alternate, new SessionFence(db, tom.id, 'main', 'claude')), false, 'retired ref');
  assert.equal(sessions.save({ ...alternate, ...key, ref: 'late' }, old), false);
  assert.deepEqual(seen.map(call => call.ref), Array(7).fill(undefined), 'no partial revert');
  assert.ok(seen[2].ids.includes('t3'), 'the delayed view really predated the new hide');
  assert.ok(seen[6].ids.includes('m1') && !seen[6].ids.includes('t1') && !seen[6].ids.includes('t3'), 'whole filtered history');
  assert.equal(chosen.session?.ref, 'fresh');
  assert.equal(sessions.get(tom.id, 'main', 'codex')?.ref, 'fresh');
  assert.equal(ledger.foldPending(tom.id, 'main'), false);
  assert.deepEqual(db.all("SELECT applied FROM context_items WHERE item_id IN ('t1','t2','t3') ORDER BY item_id").map(row => row.applied),
    ['hidden', 'condensed', 'hidden']);
  assert.equal((await choose()).session?.ref, 'fresh');
  assert.equal(seen.length, 7);
  assert.equal(sessions.get(tom.id, 'main', 'claude'), undefined);
  assert.equal(sessions.get(tom.id, 'other', 'claude')?.ref, 'other-thread');
  assert.equal(sessions.get('other', 'main', 'claude')?.ref, 'other-agent');
  const other = rebuildingEngine('claude');
  other.state.fail = 'switch back unavailable';
  assert.equal((await choose(other.engine)).session, undefined, 'failed switch cannot resume alternate prefix');
});

test('a hide while probing invalidates an automatic condensation before it writes or acknowledges', async t => {
  const h = ledgerSetup();
  resetRebuildMemory();
  t.after(() => { resetRebuildMemory(); h.cleanup(); h.db.close(); });
  await fourTurns(h, 9); // t1 costs more than its lean text and is past KEEP_STEPS
  const { db, tom, services } = h;
  const run = foldRun(h);
  const acc = account('fixture', 'codex');
  const { engine, rebuilds } = rebuildingEngine('codex');
  Object.assign(services, { paths: { workspace: '.' } });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  engine.probeRebuild = async () => {
    started.resolve();
    await release.promise;
    return { version: '1.0.0', ok: true, at: 0 };
  };
  const choose = () => chooseSession(services, { agent: tom, thread: 'main', mode: { key: 'general' }, memberCursor: 0 } as never,
    { runId: run.runId } as never, engine, acc.id, { modelId: 'fixture' } as never, 200_000, 'same',
    { account: acc, model: 'fixture', offer: { names: [], hub: [], native: [] }, prompt: { stable: '', volatile: '' } });
  const pending = choose();
  await started.promise;
  assert.match(foldContext(services, run, { hide: ['t1'] }), /^hidden: t1/);
  release.resolve();
  assert.equal((await pending).session, undefined);
  assert.equal(rebuilds.length, 0);
  assert.equal(stateOf(h, 't2'), 'keep', 'discard the entire old plan');
  h.ledger.mark(tom.id, 'main', [{ itemId: 't1', by: 'window', state: 'condensed', condensed: 'late', reason: 'late' }]);
  assert.equal(stateOf(h, 't1'), 'hidden');
  assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't1'")?.applied, 'keep');
  assert.equal(h.ledger.foldPending(tom.id, 'main'), true);
  // A single failing ledger item used to yield a nonempty partial view
  // which a successful engine could incorrectly confirm through lastOrder.
  h.ledger.mark(tom.id, 'main', [{ itemId: 'm1', by: 'fold', state: 'condensed', condensed: 'step', reason: 'fixture' }]);
  const read = db.get.bind(db);
  let broken = true;
  db.get = ((sql: string, args?: unknown[]) => {
    if (broken && sql.includes('FROM messages m JOIN members') && args?.includes(first)) throw new Error('one message unavailable');
    return read(sql, args as never);
  }) as typeof db.get;
  const first = String(read("SELECT substr(ref, 5) AS id FROM context_items WHERE item_id = 'm1'")!.id);
  const partial = h.ledger.projection(tom.id, 'main');
  assert.equal(partial.complete, false);
  assert.ok(partial.view.length > 0);
  assert.equal((await choose()).session, undefined);
  assert.equal(rebuilds.length, 0);
  assert.equal(h.ledger.foldPending(tom.id, 'main'), true);
  assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't1'")?.applied, 'keep');
  broken = false;
  resetRebuildMemory();
  assert.ok((await choose()).session, 'a new plan may acknowledge');
  assert.equal(stateOf(h, 't2'), 'condensed', 'positive control: automatic marks were needed');
  assert.equal(stateOf(h, 't1'), 'hidden');
});

test('ordinary and replacement rebuild acknowledge only the projection sent before the await', async t => {
  for (const replacement of [false, true]) {
    const h = ledgerSetup();
    resetRebuildMemory();
    t.after(() => { resetRebuildMemory(); h.cleanup(); h.db.close(); });
    const { db, tom, services, ledger } = h;
    const run = h.turn();
    h.ourCall(run, 'fixture', {}, 'old tool');
    h.journal.item(run, { kind: 'note', name: 'Answer', data: { answer: true, text: 'first' }, effectStatus: 'none' });
    h.journal.item(run, { kind: 'note', name: 'Answer', data: { answer: true, text: 'second' }, effectStatus: 'none' });
    h.done(run);
    const request = foldRun(h);
    const acc = account('fixture', 'codex');
    const { engine } = rebuildingEngine('codex');
    Object.assign(services, { paths: { workspace: '.' } });
    const sessions = new SessionStore(db);
    const key = { agentId: tom.id, conversationId: 'main', engine: 'codex' as const };
    sessions.save({ ...key, accountId: acc.id, ref: 'retired', generation: 1, cursorSeq: 0, updatedAt: h.clock.now() });
    sessions.remove(tom.id, 'main', 'codex');
    if (replacement) ledger.mark(tom.id, 'main', [{ itemId: 't1', by: 'fold', state: 'hidden', reason: 'replace' }]);
    const mark = (condensed: string) => ledger.mark(tom.id, 'main', [{ itemId: 'a2', by: 'fold', state: 'condensed', condensed, reason: 'fixture' }]);
    mark('planned');
    h.journal.item(request.runId, { kind: 'note', name: 'Answer', data: { answer: true, text: 'hide me' }, effectStatus: 'none' });
    ledger.mark(tom.id, 'main', [{ itemId: 'a4', by: 'fold', state: 'hidden', reason: 'notice only' }]);
    const notice = ledger.noticeMarks.bind(ledger);
    let failed = false;
    let noticeSeen = false;
    ledger.noticeMarks = (...args) => {
      if (failed) throw new Error('notice unavailable');
      return notice(...args);
    };
    const choose = () => chooseSession(services, { agent: tom, thread: 'main', mode: { key: 'general' }, memberCursor: 0 } as never,
      { runId: request.runId } as never, engine, acc.id, { modelId: 'fixture' } as never, 200_000, 'same',
      { account: acc, model: 'fixture', offer: { names: [], hub: [], native: [] }, prompt: { stable: '', volatile: '' } });
    let outcome = '';
    let dispatched = 0;
    engine.rebuild = async input => {
      assert.equal(input.revert, undefined);
      input.beforeWrite?.();
      dispatched++;
      await Promise.resolve();
      if (outcome === 'notice') {
        noticeSeen = input.items.some(item => item.itemId.startsWith('marks') && item.text.includes('hidden a4'));
        db.run("UPDATE run_items SET kind = 'reasoning' WHERE id = (SELECT substr(ref,6) FROM context_items WHERE item_id = 'a4')");
      }
      if (outcome === 'notice read') failed = true;
      if (outcome === 'sent') input.items[0].text = 'mutated after dispatch';
      if (outcome === 'mark') mark('new decision');
      if (outcome === 'append') h.journal.item(request.runId, { kind: 'note', name: 'Answer', data: { answer: true, text: 'late' }, effectStatus: 'none' });
      if (outcome === 'journal') db.run("UPDATE run_items SET data = json_set(data, '$.text', 'edited') WHERE id = (SELECT substr(ref,6) FROM context_items WHERE item_id = 'a3')");
      return { ref: outcome === 'retired' ? 'retired' : 'fresh', generation: input.generation, items: outcome === 'empty' ? 0 : input.items.length };
    };
    for (outcome of ['notice', 'notice read', 'sent', 'mark', 'append', 'journal', 'retired', 'empty']) {
      const before = dispatched;
      assert.equal((await choose()).session, undefined, outcome);
      failed = false;
      assert.equal(noticeSeen, true, 'the hidden-only notice was actually sent');
      assert.equal(dispatched, before + 1);
      assert.equal(sessions.get(tom.id, 'main', 'codex'), undefined);
      assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 'a2'")?.applied, 'keep');
      assert.equal(ledger.foldPending(tom.id, 'main'), true);
    }
    outcome = 'valid';
    assert.equal((await choose()).session?.ref, 'fresh');
    assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 'a2'")?.applied, 'condensed');
    assert.equal(ledger.foldPending(tom.id, 'main'), false);
  }
});
