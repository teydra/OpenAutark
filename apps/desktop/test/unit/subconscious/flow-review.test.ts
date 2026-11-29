// The review of the subconscious around the main AI: a kept trace does not outlive a Forget, and the marks and the trace stay real
// pairs in a rebuilt history (29.11.2026: the helper has no tools on the main AI's context any more – context/fold.test.ts).
// Owns: these assertions only. Never: real models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { RESOURCES, fixture } from '../context/fixture.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { SubconsciousImpl } from '../../../src/runtime/subconscious/service.ts';
import { rebuildItems } from '../../../src/runtime/agents/rebuild-items.ts';
import { TRACE_TOKENS, capTrace } from '../../../src/shared/model/subconscious.ts';

test('an automatic trace stays small and says when it is cut', () => {
  const capped = capTrace({ calls: [{ tool: 'context.restore', args: { ids: ['t1'] }, output: 'x'.repeat(TRACE_TOKENS * 10) }] });
  assert.match(capped.calls[0].output, /\[cut\]$/);
  assert.ok(capped.calls[0].output.length <= TRACE_TOKENS * 4);
});

test('a kept trace that mentions what the person forgot never reaches the main AI', async () => {
  const f = fixture();
  const impl = new SubconsciousImpl({ services: () => f.services, runner: false });
  impl.putBack(f.vid.id, 'main', { calls: [{ tool: 'agent.tell', args: {}, output: 'Invoice INV-55821 is disputed.' }] });
  impl.forget((text) => text.includes('INV-55821'));
  assert.equal(await impl.beforeTurn({ agent: f.vid, thread: 'main' }), undefined);
});

test('a condensed or hidden item never breaks a call from its output in a rebuilt history', async () => {
  const t = ledgerSetup();
  try {
    const run = t.turn(t.say('Do it.').seq);
    t.ourCall(run, 'shell.exec', { command: 'a' }, 'a'.repeat(5000), 'c1');
    t.ourCall(run, 'shell.exec', { command: 'b' }, 'b'.repeat(5000), 'c2');
    t.ourCall(run, 'shell.exec', { command: 'c' }, 'c'.repeat(5000), 'c3');
    t.done(run);
    t.ledger.mark(t.tom.id, 'main', [
      { itemId: 't1', state: 'condensed', condensed: 'a log', reason: 'old', by: 'subconscious' },
      { itemId: 't2', state: 'hidden', reason: 'old', by: 'subconscious' },
    ]);
    const { items } = rebuildItems(t.ledger.view(t.tom.id, 'main'));
    const calls = items.filter((item) => item.call);
    assert.deepEqual(calls.map((item) => item.call?.callId), ['c1', 'c3'], 'the hidden pair goes whole');
    assert.ok(calls.every((item) => item.call?.output), 'each call keeps an output');
    assert.match(calls[0].call!.output, /a log\n\{"compacted":"t1"/, 'the short text with its stamp under it');
  } finally { t.cleanup(); }
});

test('live 01.11., q-r 03.11., 13.11.: How I work names abilities, no tool and no order of steps – the vector tools say what they do themselves', () => {
  const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
  const how = `${prompts.text('standard-agent')}\n${prompts.text('standard-manager')}`;
  assert.doesNotMatch(how, /vector\.|grep only/, 'no tool, no order of steps (owner\'s rule (f))');
});

test('live 01.11.: the model is told their tools are no functions: a model that tried real function calls got refusals, looped until the time limit or said the search was unavailable', () => {
  const prompt = new PromptTemplates(() => path.join(RESOURCES, 'prompts')).text('subconscious');
  assert.match(prompt, /I call no functions/);
  assert.doesNotMatch(prompt, /tool call as JSON/);
});
