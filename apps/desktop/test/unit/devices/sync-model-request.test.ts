// An agent's last model request between the company's PCs: the feed brings which one it was, its text stays on the PC that sent
// it and is asked for when a person opens the Context view (context/model-request.ts, context/context-ask.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentContext, CONTEXT_METHOD, startContextAnswers } from '../../../src/runtime/context/context-ask.ts';
import { modelRequest, modelRequestKind, recordModelRequest } from '../../../src/runtime/context/model-request.ts';
import { link, makePc, Net, relink, settle, unitCalls, type Pc } from './sync-net.ts';

const agentId = '1.1.1';
const base = { agentId, engine: 'openai', model: 'first', at: 123, runId: 'run_1', boundary: 'http' as const };
/** As main.ts does it. Gives who may ask. */
function answers(pc: Pc): readonly string[] {
  let who: readonly string[] = [];
  startContextAnswers(pc.h.services, { register: (method, handler, kinds) => { who = kinds; pc.handlers.set(method, (params, from) => handler(params, from, new AbortController().signal) as Promise<unknown>); } });
  return who;
}
function two() {
  const net = new Net(), a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  Object.assign(a.h.services, { secrets: { redact: (text: string) => text.replaceAll('SENSITIVE', 'secret://ref') } });
  for (const pc of [a, b]) Object.assign(pc.h.services, { runs: { get: () => undefined } }); // no turn here ran in a chat (rpc/ceo-work-door.test.ts has those)
  link(a, b);
  return { net, a, b, asked: () => net.calls.filter((call) => call.method === CONTEXT_METHOD).map((call) => `${call.from}>${call.to}`) };
}

test('the other PC knows the last request through the ordinary feed, also after a reconnect, and gets its text only when it asks', async () => {
  const { net, a, b, asked } = two();
  const employee = makePc(net, 'dev_e');
  link(a, employee, 'per_lena000001');
  assert.deepEqual([a, b, employee].map(answers), [['ceo'], ['ceo'], ['ceo']], "only the owner's own PCs may ask");
  const events: string[] = [];
  b.h.bus.on('agent.request', ({ id }) => events.push(id));
  recordModelRequest(a.h.services, { ...base, body: { input: 'first prompt' } });
  await settle();
  assert.equal(modelRequest(b.h.services, agentId)[0]?.model, 'first');
  net.up = false;
  const body = { messages: [{ role: 'tool', content: 'returned SENSITIVE' }], url: 'data:image/png;base64,IMAGE_BYTES' };
  recordModelRequest(a.h.services, { ...base, model: 'second', modelName: 'Second', at: 456, body });
  body.messages.length = 0;
  net.up = true;
  relink(net);
  await settle();
  const [own] = modelRequest(a.h.services, agentId), [head] = await agentContext(b.h.services, agentId, true);
  assert.deepEqual(head, { ...own, text: '' }, 'which model, engine and turn');
  assert.deepEqual(events, [agentId, agentId]);
  assert.doesNotMatch(JSON.stringify(net.calls), /first prompt|returned/, 'no text has travelled');
  assert.deepEqual(asked(), [], 'and nobody asked for it');

  const seen = await agentContext(b.h.services, agentId);
  assert.deepEqual(seen, [own], 'the second PC shows the same context');
  assert.deepEqual(JSON.parse(seen[0]!.text), { messages: [{ role: 'tool', content: 'returned secret://ref' }], url: '[redacted]' });
  assert.deepEqual(await agentContext(a.h.services, agentId), [own], 'the PC that has it asks nobody');
  assert.deepEqual(asked(), ['dev_b>dev_a']);
  assert.equal(modelRequest(b.h.services, agentId)[0]?.text, '', 'and it is not kept there');
  assert.deepEqual(await agentContext(employee.h.services, agentId), []);
  assert.deepEqual(unitCalls(net, 'model_request').filter((way) => way.endsWith('>dev_e')), []);
});

test('the PC that has it is off, older or answers oddly: the view says so; a PC never passes a question on', async () => {
  const { net, a, b, asked } = two();
  recordModelRequest(a.h.services, { ...base, body: { input: 'first prompt' } });
  await settle();
  await assert.rejects(agentContext(b.h.services, agentId), /Unknown peer method/, 'an app from before this');
  a.handlers.set(CONTEXT_METHOD, async () => ({ parts: 'none' }));
  await assert.rejects(agentContext(b.h.services, agentId), /no longer on dev_a/);
  answers(a);
  modelRequestKind(a.h.services).drop(agentId, undefined as never);
  await assert.rejects(agentContext(b.h.services, agentId), /no longer on dev_a/, 'it was there once: never "nothing sent yet"');
  modelRequestKind(a.h.services).write(agentId, modelRequestKind(b.h.services).read(agentId) as never, undefined as never, false);
  await assert.rejects(agentContext(a.h.services, agentId), /no longer on this PC/, 'its own line came back without the text');
  const before = asked().length;
  net.up = false;
  await assert.rejects(agentContext(b.h.services, agentId), /on dev_a, which can't be reached right now/);
  assert.equal((await agentContext(b.h.services, agentId, true))[0]?.model, 'first', 'which one it was shows without it');
  assert.equal(asked().length, before, 'a page never dials a PC that is off');
  net.up = true;
  answers(b);
  const ask = b.handlers.get(CONTEXT_METHOD)!;
  assert.deepEqual(await ask({ id: agentId }, 'dev_a'), { parts: [] });
  await assert.rejects(ask({}, 'dev_a'), /Which agent/);
  assert.equal(asked().length, before);
});
