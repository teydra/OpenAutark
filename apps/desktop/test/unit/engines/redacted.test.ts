// The one choke point at the engine-call boundary (engines/redacted.ts): every engine the registry hands out sends its
// model only what passed the vault's redactor – the system prompt, the turn's input, the trace, each tool output, a steer,
// a told call and a rebuilt history; a value under 8 characters stays in running text; images, ids and accounts stay.
// Owns: these assertions only. Never: a real engine or model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineRegistry } from '../../../src/runtime/engines/registry.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import type { Engine, EngineRebuildInput, EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import type { TraceCall } from '../../../src/shared/model/subconscious.ts';

const VALUE = 'hunter2-Very-Secret';
const SHORT = 'pw12345';

/** An engine that keeps what it was given and calls one tool. */
function recorder() {
  const seen: { run?: EngineTurnInput; tool?: unknown; steer?: string; tell?: TraceCall; rebuild?: EngineRebuildInput } = {};
  const engine = {
    id: 'fake', caps: { sessions: true, dynamicTools: true, mcp: false, images: true, rebase: false, structured: false, ownTools: false },
    listModels: async () => [], checkAccount: async () => ({ state: 'ok' }),
    async run(input: EngineTurnInput) {
      seen.run = input;
      seen.tool = await input.callTool('files.read', { path: 'a' }, 'call_1');
      return { text: 'done', stop: 'done' };
    },
    steer: async (_runId: string, text: string) => { seen.steer = text; return true; },
    tell: async (_runId: string, call: TraceCall) => { seen.tell = call; return true; },
    rebuild: async (input: EngineRebuildInput) => { seen.rebuild = input; return { ref: 'r', generation: 1, items: input.items.length }; },
    dispose: async () => undefined,
    own: 'kept',
  } as unknown as Engine;
  return { engine, seen };
}

function registry() {
  const vault = new Redactor();
  vault.set('sec_1', VALUE);
  vault.set('sec_2', SHORT);
  const { engine, seen } = recorder();
  const engines = new EngineRegistry({ fake: () => engine }, () => (text) => vault.redact(text));
  return { engines, seen };
}

test('a model call gets only redacted text: prompt, input, trace and every tool output', async () => {
  const { engines, seen } = registry();
  const engine = engines.get('fake');
  assert.equal(engines.get('fake'), engine, 'one wrapped engine per id');
  await engine.run({
    runId: 'run_1', agentId: 'ag_1', account: { id: 'acc_1' } as never, model: 'm', effort: 'medium', cwd: 'C:/w', tools: [],
    system: { stable: `rules ${VALUE}`, volatile: `now ${VALUE}` },
    input: [{ type: 'text', text: `the key is ${VALUE}, my pw ${SHORT}` }, { type: 'image', path: `C:/img/${VALUE}.png`, mime: 'image/png' }, { type: 'file', path: 'C:/f.txt', name: 'f.txt', mime: 'text/plain', text: VALUE }],
    trace: { calls: [{ tool: 'memory.read', args: { q: VALUE }, output: `found ${VALUE}` }] },
    callTool: async () => ({ content: [{ type: 'text', text: `file says ${VALUE}` }, { type: 'image', mime: 'image/png', dataBase64: 'AAAA' }], structured: { value: VALUE } }),
    onEvent: () => undefined, signal: new AbortController().signal,
  });
  const run = seen.run!;
  assert.equal(run.system.stable, 'rules secret://sec_1');
  assert.equal(run.system.volatile, 'now secret://sec_1');
  assert.deepEqual(run.input[0], { type: 'text', text: `the key is secret://sec_1, my pw ${SHORT}` }, 'a value under 8 characters stays in running text');
  assert.equal((run.input[1] as { path: string }).path, `C:/img/${VALUE}.png`, 'an image item is not text');
  assert.equal((run.input[2] as { text: string }).text, 'secret://sec_1');
  assert.deepEqual(run.trace!.calls[0], { tool: 'memory.read', args: { q: 'secret://sec_1' }, output: 'found secret://sec_1' });
  assert.deepEqual(seen.tool, { content: [{ type: 'text', text: 'file says secret://sec_1' }, { type: 'image', mime: 'image/png', dataBase64: 'AAAA' }], structured: { value: 'secret://sec_1' } });
  assert.equal(run.account.id, 'acc_1');
  assert.equal(run.cwd, 'C:/w');
});

test('a steer, a told call and a rebuilt history pass the same redactor; everything else is the engine itself', async () => {
  const { engines, seen } = registry();
  const engine = engines.get('fake');
  await engine.steer!('run_1', `use ${VALUE}`);
  assert.equal(seen.steer, 'use secret://sec_1');
  await engine.tell!('run_1', { tool: 'knowledge.find', args: {}, output: VALUE });
  assert.equal(seen.tell!.output, 'secret://sec_1');
  await engine.rebuild!({
    runId: 'run_1', agentId: 'ag_1', account: {} as never, model: 'm', cwd: 'C:/w', tools: [], toolNames: [], generation: 2,
    system: { stable: VALUE, volatile: '' },
    items: [{ itemId: 'i1', kind: 'm', role: 'user', text: VALUE, call: { name: 'web.fetch', args: { headers: { a: VALUE } }, callId: 'c', output: VALUE }, reasoning: { signature: 'sig' } }],
  });
  const item = seen.rebuild!.items[0];
  assert.equal(seen.rebuild!.system.stable, 'secret://sec_1');
  assert.equal(item.text, 'secret://sec_1');
  assert.deepEqual(item.call, { name: 'web.fetch', args: { headers: { a: 'secret://sec_1' } }, callId: 'c', output: 'secret://sec_1' });
  assert.deepEqual(item.reasoning, { signature: 'sig' }, 'a signature is never touched');
  assert.equal((engine as unknown as { own: string }).own, 'kept');
  assert.equal(engine.id, 'fake');
});

test('a steer keeps its intake callback: without it a line steered in is never read and wakes its chat again (08.12.2026)', async () => {
  const engine = { ...recorder().engine, steerConfirms: true, steer: async (_runId: string, _text: string, taken?: () => void) => { taken?.(); return true; } } as Engine;
  const wrapped = new EngineRegistry({ fake: () => engine }, () => (text) => text).get('fake');
  let taken = 0;
  await wrapped.steer!('run_1', 'a line', () => { taken++; });
  assert.equal(wrapped.steerConfirms, true);
  assert.equal(taken, 1);
});

test('a registry without a redactor hands out the engines as built; a failing redactor leaves the text as it is', async () => {
  const { engine } = recorder();
  assert.equal(new EngineRegistry({ fake: () => engine }).get('fake'), engine);
  const { engine: other, seen } = recorder();
  const failing = new EngineRegistry({ fake: () => other }, () => () => { throw new Error('vault locked'); });
  await failing.get('fake').steer!('run_1', 'plain');
  assert.equal(seen.steer, 'plain');
});
