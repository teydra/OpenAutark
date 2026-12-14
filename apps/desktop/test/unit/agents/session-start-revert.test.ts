// S2 (KI-Runde 17.11.2026, after the review 18.11.) – a rebuild that keeps the bound thread (a Codex revert: same ref) keeps
// the start record that thread runs on, like a resume: it gets the system text it started with and the changed stable lines
// (was / now) of a SYSTEM.md edited since, and its next turn stays on that text. Over the native-rebuild harness.
// Owns: these assertions only.

import { ledgerSetup } from '../context/ledger-fixture.ts';
import { account } from '../models/harness.ts';
import { chooseSession } from '../../../src/runtime/agents/session-choice.ts';
import { SessionFence, SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { resetRebuildMemory } from '../../../src/runtime/agents/rebuild.ts';
import { responseItems } from '../../../src/runtime/engines/codex/rebuild.ts';
import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import { NATIVE_TURNS_NS, recordTurn, turnsOn } from '../../../src/runtime/agents/native-turns.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_COLD_MS } from '../../../src/runtime/agents/compaction-policy.ts';
import type { EngineRebuildInput } from '../../../src/runtime/engines/types.ts';
import { rebuildingEngine, setup, view } from './rebuild-harness.ts';

test('S2 fix: a revert keeps the thread\'s start – its own system text and the changed lines of an edit made since', async () => {
  const h = setup();
  h.org.add({ ...h.org.require(h.agent.id), instructions: '# How I work\nI write tight.\n\n## My role\nLaunch work.' });
  h.send('Hello');
  await h.turn('codex');
  const started = h.codex.calls[0].system.stable;
  assert.match(started, /I write tight\./);

  h.org.add({ ...h.org.require(h.agent.id), instructions: '# How I work\nI write tight and warm.\n\n## My role\nLaunch work.' });
  // Like CodexEngine.revert: the bound thread stays (same ref) and keeps the instructions and tools it started with.
  (h.codex.engine as { rebuild: (input: EngineRebuildInput) => Promise<unknown> }).rebuild = async (input) => {
    h.codex.rebuilds.push(input);
    return { ref: 'codex-s1', generation: input.generation, items: input.items.length };
  };
  h.ledgerState.view = view([['a1', 'assistant', 'assistant', 'Long answer']]);
  h.codex.engine.caps.revert = true;
  h.ledgerState.view[0].runId = 'run_1';
  recordTurn(h.db, { agentId: h.agent.id, conversationId: 'main', engine: 'codex' }, 'codex-s1', 'run_1', 'native-turn', h.clock.now());
  h.ledgerState.need = { since: 1, reason: 'cold', saves: 20_000 };
  h.clock.set(h.clock.now() + CACHE_COLD_MS + 1); // rested past the cache: the rebuild runs
  h.send('More');
  await h.turn('codex');
  assert.equal(h.codex.rebuilds.length, 1, 'the thread was rebuilt');
  const reverted = h.codex.calls[1];
  assert.equal(reverted.thread, 'main', 'dispatch carries the local binding scope');
  assert.equal(reverted.session?.ref, 'codex-s1', 'on the same thread');
  assert.equal(reverted.system.stable, started, 'with the system text that thread started with');
  assert.match(reverted.system.volatile, /## My SYSTEM\.md\nwas: I write tight\.\nnow: I write tight and warm\./, 'and the lines it never got');

  h.send('Again');
  await h.turn('codex');
  const next = h.codex.calls.at(-1)!;
  assert.equal(next.session?.ref, 'codex-s1');
  assert.equal(next.system.stable, started, 'its start holds');
  assert.ok(!next.system.volatile.includes('standing text changed'), 'the lines came once');
});

test('KI-Texte 02.12.2026: the agent\'s own fold after a changed text starts the thread anew on the current prompt – no revert, no was / now', async () => {
  const h = setup();
  h.org.add({ ...h.org.require(h.agent.id), instructions: '# How I work\nI write tight.\n\n## My role\nLaunch work.' });
  h.send('Hello');
  await h.turn('codex');
  h.org.add({ ...h.org.require(h.agent.id), instructions: '# How I work\nI write tight and warm.\n\n## My role\nLaunch work.' });
  (h.codex.engine as { rebuild: (input: EngineRebuildInput) => Promise<unknown> }).rebuild = async (input) => {
    h.codex.rebuilds.push(input);
    return { ref: input.revert ? input.revert.ref : 'codex-new', generation: input.generation, items: input.items.length };
  };
  h.ledgerState.view = view([['a1', 'assistant', 'assistant', 'Long answer']]);
  let folding = true;
  Object.assign(h.s.ledger!, { foldPending: () => folding, rebuilt: () => { folding = false; } });
  h.send('More');
  await h.turn('codex');
  assert.equal(h.codex.rebuilds.length, 1, 'the fold rebuilt the thread');
  assert.equal(h.codex.rebuilds[0].revert, undefined, 'the prompt moved on: no revert');
  const after = h.codex.calls[1];
  assert.equal(after.session?.ref, 'codex-new');
  assert.match(after.system.stable, /I write tight and warm\./, 'the current text stands in its system prompt');
  assert.ok(!after.system.volatile.includes('standing text changed'), 'no was / now lines are needed');
});

test('a confirmed cut needs a committed tail; rollback retires only that binding and never acknowledges the pending mark', async () => {
  for (const mode of ['success', 'refused', 'cut', 'cut-shared', 'result', 'scope', 'stale', 'boundary', 'rollback', 'cleanup', 'successor', 'same-ref'] as const) {
    resetRebuildMemory();
    const h = ledgerSetup();
    try {
      const { tom, services, db, ledger } = h;
      Object.assign(services, { paths: { workspace: '.' } });
      const acc = account('fixture', 'codex');
      const { engine } = rebuildingEngine('codex');
      engine.caps.revert = true;
      const key = { agentId: tom.id, conversationId: 'main', engine: 'codex' as const };
      const old = { ...key, accountId: acc.id, ref: 'bound', cursorSeq: 0, generation: 1, promptKey: 'same', updatedAt: h.clock.now() };
      const sessions = new SessionStore(db);
      assert.ok(sessions.save(old));
      assert.ok(sessions.save({ ...old, conversationId: 'other', ref: 'untouched' }));
      const fence = new SessionFence(db, tom.id, 'main', 'codex');
      for (const callId of ['prefix', 'tail']) {
        const run = h.turn();
        const data = { callId, managed: true };
        h.journal.item(run, { kind: 'tool_call', name: 'exec', data: { ...data, own: true, args: { source: 'text(1)' } }, effectStatus: 'none' });
        h.journal.item(run, { kind: 'tool_result', name: 'exec', data: { ...data, output: callId, outputProof: outputProof([callId]) }, effectStatus: 'none' });
        h.done(run);
        recordTurn(db, key, old.ref, run, callId, h.clock.now());
      }
      await h.journal.settled();
      const request = h.turn();
      const mark = (condensed: string) => ledger.mark(tom.id, 'main', [{ itemId: 't2', by: 'fold', state: 'condensed', condensed, reason: 'short' }]);
      mark('selected');
      const choose = () => chooseSession(services, { agent: tom, thread: 'main', mode: { key: 'general' }, memberCursor: 0 } as never,
        { runId: request } as never, engine, acc.id, { modelId: 'fixture' } as never, 200_000, 'same',
        { account: acc, model: 'fixture', offer: { names: [], hub: [], native: [] }, prompt: { stable: '', volatile: '' } });
      const attempts: string[][] = [];
      let released = false;
      const successor = { ...old, generation: 3, ref: mode === 'same-ref' ? old.ref : 'successor' };
      engine.rebuild = async input => {
        const selected = mode === 'scope' ? input.items.filter(item => item.itemId !== 't2') : input.items;
        const wire = responseItems(selected, { custom: true, offered: new Set(), accountId: acc.id, model: 'fixture', projectedCall: input.projectedCall });
        attempts.push(wire.filter(row => row.type === 'custom_tool_call_output').map(row => String(row.call_id)));
        if (mode === 'refused' && input.revert) throw new Error('not cut');
        if (mode === 'cut' || mode === 'cut-shared') {
          assert.deepEqual(input.revert, { thread: old.conversationId, ref: old.ref, generation: old.generation, beforeTurn: 'tail' });
          if (mode === 'cut-shared') assert.ok(sessions.save({ ...old, conversationId: 'split:new' }));
          throw Object.assign(new Error('tail refused'), { cut: true, retired: () => {
            assert.equal(sessions.get(tom.id, 'main', 'codex'), undefined, 'retire before releasing the adapter refusal');
            released = true;
          } });
        }
        if (mode === 'boundary') db.run('DELETE FROM kv WHERE ns = ?', [NATIVE_TURNS_NS]);
        if (mode === 'stale') mark('new decision');
        if (mode === 'cleanup') {
          mark('another decision');
          db.exec('CREATE TRIGGER skip_delete BEFORE DELETE ON engine_sessions BEGIN SELECT RAISE(IGNORE); END');
        }
        if (mode === 'rollback') db.exec('CREATE TRIGGER skip_ack BEFORE UPDATE OF applied ON context_items BEGIN SELECT RAISE(IGNORE); END');
        if (mode === 'successor' || mode === 'same-ref') sessions.save(successor);
        return { ref: input.revert?.ref ?? 'fresh', generation: input.generation, items: mode === 'result' ? 0 : wire.length };
      };
      const chosen = await choose();
      assert.equal(released, mode === 'cut' || mode === 'cut-shared', mode);
      assert.deepEqual(attempts, mode === 'refused' ? [['tail'], ['prefix', 'tail']] : mode === 'scope' ? [[]] : [['tail']], mode);
      const accepted = mode === 'success' || mode === 'refused';
      assert.equal(db.get("SELECT applied FROM context_items WHERE item_id = 't2'")?.applied, accepted ? 'condensed' : 'keep', mode);
      assert.equal(ledger.foldPending(tom.id, 'main'), !accepted);
      assert.equal(sessions.get(tom.id, 'other', 'codex')?.ref, 'untouched');
      if (accepted) {
        assert.equal(chosen.session?.ref, mode === 'success' ? 'bound' : 'fresh');
        assert.equal(chosen.session?.generation, 2);
        if (mode === 'success') assert.deepEqual(turnsOn(db, key, old.ref).map(row => row.turn), ['prefix']);
        continue;
      }
      assert.equal(chosen.session, undefined, mode);
      assert.equal(fence.matches(db), false);
      db.run("DELETE FROM kv WHERE ns = 'superseded-sessions'");
      resetRebuildMemory();
      const reopened = new SessionStore(db);
      const current = reopened.get(tom.id, 'main', 'codex');
      if (mode === 'successor' || mode === 'same-ref') {
        assert.equal(current?.ref, successor.ref);
        assert.equal(current?.generation, successor.generation);
        assert.equal(reopened.save({ ...old, ref: 'late' }, chosen.fence), false, 'no late write authority');
        assert.ok(new SessionFence(db, tom.id, 'main', 'codex').allows(db, successor));
      } else {
        if (mode === 'cleanup') {
          assert.equal(current?.ref, old.ref, 'even a refused cleanup cannot restore authority');
          assert.equal(new SessionFence(db, tom.id, 'main', 'codex').allows(db, old), false);
        } else assert.equal(current, undefined);
        engine.rebuild = async () => { throw new Error('no fresh session'); };
        assert.equal((await choose()).session, undefined, 'cannot fall back to the cut reference');
      }
      if (mode === 'cut-shared') {
        const owner = reopened.get(tom.id, 'split:new', 'codex');
        assert.equal(owner?.ref, old.ref);
        assert.ok(new SessionFence(db, tom.id, 'split:new', 'codex').allows(db, owner), 'the new owner still has its binding');
      } else if (mode !== 'same-ref') {
        assert.equal(reopened.save(old), false, 'durable even on a clean thread after cleanup');
        assert.equal(new SessionFence(db, tom.id, 'main', 'codex').allows(db, undefined, old.ref), false);
      }
    } finally { h.cleanup(); h.db.close(); resetRebuildMemory(); }
  }
});
