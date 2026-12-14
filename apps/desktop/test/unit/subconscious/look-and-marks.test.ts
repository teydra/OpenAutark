// The look before a turn (subconscious/service.ts lookFirst: one line on the agent's mind, mind.ts): a message with content – else, findings 14.11., the
// turn's task with content (re-review 14.11.: also while one of my parts has a tool call in that chat). A kept output of an engine's own
// tool stays whole in a rebuild. (29.11.2026: the helper's marks on the main AI's context went – context/fold.test.ts.)
// Owns: these assertions only. Never: real models or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { SubconsciousImpl } from '../../../src/runtime/subconscious/service.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';

/** The service with a routing model that answers every call with the same pick; one connected work model. */
function look(t: ReturnType<typeof ledgerSetup>, brain: StructuredRunner) {
  const plan = { id: 'acc_1', provider: 'codex', auth: 'cli', state: 'ok', enabled: true };
  Object.assign(t.services, {
    knowledge: new KnowledgeStore({ db: t.db, clock: t.clock }), // the mind opens with what memory holds
    dispatcher: { activity: () => [] },
    catalog: { list: () => [{ id: 'codex:luna', provider: 'codex', engine: 'codex', model: 'luna', name: 'Luna', tier: 'small', caps: {}, efforts: ['low'], available: true, strengths: {}, accounts: [] }], get: () => undefined },
    accounts: { list: () => [plan], candidates: () => [plan] },
    settings: { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, routing: { allowPaidFallback: false } }) },
  });
  const impl = new SubconsciousImpl({ services: () => t.services, runner: brain });
  return (said: string | undefined, taskText?: string) => impl.beforeTurn({ agent: t.tom, thread: 'main', conversationId: t.chat.id, said, ...(taskText ? { taskText } : {}) });
}

test("no call before a bare go-ahead or without anyone's words and a task; a task with content calls, also while a part's tool call runs in the chat; a call that sets nothing leaves no trace", async () => {
  const t = ledgerSetup();
  try {
    const calls: string[] = [];
    const brain: StructuredRunner = async (call) => { calls.push(call.prompt); const structured = { hardest: 'x', misread: false, decide: false, model: '', effort: '', why: 'x' }; return { text: JSON.stringify(structured), structured, by: 'fake' }; };
    const before = look(t, brain);
    assert.equal(await before('ja bitte'), undefined);
    assert.equal(await before(undefined), undefined);
    assert.equal(calls.length, 0);
    assert.equal(await before('Was denkst du über das neue Angebot?'), undefined);
    assert.equal(calls.length, 1, 'with content the model weighs the turn');
    assert.equal(await before('', 'Ok'), undefined);
    assert.equal(calls.length, 1, 'a task without content: no call');
    assert.equal(await before('', 'Monatsabschluss Oktober\nZwei Buchungen fehlen noch.'), undefined);
    assert.equal(calls.length, 2, "nobody's words, a task with content: the model weighs the task");
    Object.assign(t.services, { dispatcher: { activity: () => [{ agentId: t.tom.id, conversationId: t.chat.id, toolCalls: 1 }] } });
    assert.equal(await before('Was denkst du über das neue Angebot?'), undefined);
    assert.equal(calls.length, 3, 're-review 14.11.: a tool call in the chat is a part\'s – the main lane runs one turn at a time – and holds nothing back');
  } finally { t.cleanup(); }
});

test('a rebuild keeps an engine\'s own output as the model saw it; ours stays at the model\'s own cap', async () => {
  const t = ledgerSetup();
  try {
    const runId = t.turn(t.say('Read the long file, with some words.').seq);
    const own = `${'x'.repeat(39_000)}THE END`;
    // 0.3.19: a script of an agent thread without native shell carries the row mark on both rows (turn-attempt.ts); an
    // unmarked one is a legacy row the ledger withholds (context/ledger-code-mode.test.ts).
    t.journal.item(runId, { kind: 'tool_call', name: 'exec', data: { callId: 'c_own', own: true, args: JSON.stringify({ source: 'text(1)' }), summary: 'Ran a command', managed: true }, effectStatus: 'none' });
    t.journal.item(runId, { kind: 'tool_result', name: 'exec', data: { callId: 'c_own', ok: true, summary: 'done', output: own, outputProof: outputProof([own]), managed: true }, effectStatus: 'none' });
    t.ourCall(runId, 'files.read', { path: 'big' }, 'y'.repeat(30_000), 'c_ours');
    t.done(runId);
    await t.journal.settled();
    const view = t.ledger.view(t.tom.id, 'main');
    const native = view.find((entry) => entry.call?.callId === 'c_own')!;
    assert.equal(native.call?.output, own, 'no cut and no note in an item nobody marked');
    const ours = view.find((entry) => entry.call?.callId === 'c_ours')!;
    assert.match(ours.call?.output ?? '', /output cut for context/);
  } finally { t.cleanup(); }
});
