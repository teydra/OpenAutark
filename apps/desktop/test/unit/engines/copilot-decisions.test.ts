// Quick decisions on a GitHub Copilot plan (engines/acp/copilot-decisions.ts, 18.1.22): the translation both ways, the one connection
// of a login, and what happens when the server refuses, ends or has no decision model. The server is a pretended process.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DECISIONS_ABSENT_MS, decisionModel, fromCopilot, toCopilot } from '../../../src/runtime/engines/acp/copilot-decisions.ts';
import { AcpLaunches } from '../../../src/runtime/engines/acp/providers.ts';
import { frame } from '../../../src/runtime/engines/acp/quota.ts';
import { fakeFinder, fakeSpawn, testSupervisor, tick, untilSeen } from './fakes.ts';

const LIMITS = { maxQuestions: 32, minOptions: 2, maxOptions: 160, minLevels: 2, maxLevels: 10, maxRequestBytes: 100_000, maxJsonDepth: 8 };
const LUNA = { id: 'gpt-6-luna-decisions', name: 'Luna', isDefault: false, limits: LIMITS, supportsRefusals: true };
const OTHER = { id: 'microsoft-decision-1-1', name: 'Microsoft', isDefault: true, limits: LIMITS, supportsRefusals: false };
const BODY = { model: 'gpt-6-luna', input: 'JOB: Größe', questions: [
  { type: 'choice', name: 'press', instructions: 'What comes next?', choices: [{ value: '1', description: 'Send' }, { value: 'write', description: '' }] },
  { type: 'predicate', name: 'final', instructions: 'It sends.' },
] };
const ANSWERS = { model: LUNA.id, latencyMs: 90, usage: { inputTokens: 700, outputTokens: 0 }, answers: [
  { kind: 'choice', name: 'press', value: '1', tied: false, confidence: 0.9, vendorConfidence: 0.2, probabilities: [{ value: '1', probability: 0.95 }, { value: 'write', probability: 0.05 }] },
  { kind: 'boolean', name: 'final', probability: 0.1 },
] };

type Said = { id?: number; method?: string; params?: any; error?: unknown };
/** A Copilot login whose server answers with `reply` (undefined: not at all). */
async function login(reply: (asked: Said) => object | undefined, version = '1.0.129') {
  const clock = { now: 1_000_000 };
  const asked: Said[] = [];
  const { spawn, calls } = fakeSpawn((call) => {
    if (!call.args.includes('--headless')) { setImmediate(() => { call.child.stdout.write(call.args.includes('--version') ? `${version}\n` : 'Usage: copilot\n'); setImmediate(() => call.child.exit(0)); }); return; }
    call.child.stdin.on('data', (chunk: Buffer) => {
      for (const part of chunk.toString().split(/Content-Length: \d+\r\n\r\n/).filter(Boolean)) {
        const message = JSON.parse(part) as Said;
        asked.push(message);
        const answer = message.method ? reply(message) : undefined;
        if (answer) call.child.stdout.write(frame({ jsonrpc: '2.0', id: message.id, ...answer }));
      }
    });
  });
  const launches = new AcpLaunches({ finder: fakeFinder({ copilot: '/bin/copilot', grok: '/bin/grok' }), supervisor: testSupervisor(spawn), cwd: '/tmp/neutral', env: {}, now: () => clock.now });
  const decisions = (await launches.resolve({ provider: 'copilot' }))!.decisions!;
  const servers = () => calls.filter(({ args }) => args.includes('--headless'));
  return { decisions, launches, asked, clock, servers, starts: () => calls.length };
}
const list = (...decisionModels: unknown[]) => ({ result: { models: [], decisionModels } });
const usual = ({ method }: Said) => (method === 'models.list' ? list(OTHER, LUNA) : { result: ANSWERS });
const settled = async () => { for (let i = 0; i < 20; i++) await tick(); };

test('the model: Luna first, else the default, else the first; none where the CLI names none', () => {
  assert.equal(decisionModel({ decisionModels: [OTHER, LUNA] })?.id, LUNA.id);
  assert.equal(decisionModel({ decisionModels: [{ ...OTHER, id: 'a', isDefault: false }, OTHER] })?.id, OTHER.id);
  assert.equal(decisionModel({ decisionModels: [{ ...OTHER, isDefault: false }] })?.id, OTHER.id);
  for (const listed of [undefined, {}, { decisionModels: [] }, { decisionModels: [{ id: 'x' }] }]) assert.equal(decisionModel(listed), undefined);
});

test('a request is translated, and stays here where the model does not take that much', () => {
  const model = decisionModel({ decisionModels: [LUNA] })!;
  assert.deepEqual(toCopilot(BODY, model, 100), { model: LUNA.id, context: { kind: 'text', text: 'JOB: Größe' }, timeoutMs: 250, questions: [
    { kind: 'choice', name: 'press', instructions: 'What comes next?', options: [{ value: '1', description: 'Send' }, { value: 'write' }] },
    { kind: 'boolean', name: 'final', instructions: 'It sends.' },
  ] });
  for (const less of [{ maxQuestions: 1 }, { maxOptions: 1 }, { minOptions: 3 }, { maxRequestBytes: 50 }]) {
    assert.equal(toCopilot(BODY, { ...model, limits: { ...model.limits, ...less } }), undefined, JSON.stringify(less));
  }
});

test('an answer comes back in the shape of /v1/decisions; a tie counts as unsure, a refusal as one', () => {
  assert.deepEqual(fromCopilot(ANSWERS), { usage: { input_tokens: 700, output_tokens: 0 }, answers: [
    { type: 'choice', name: 'press', choice: '1', confidence: 0.9, probabilities: ANSWERS.answers[0].probabilities },
    { type: 'predicate', name: 'final', probability: 0.1 },
  ] });
  assert.equal((fromCopilot({ answers: [{ ...ANSWERS.answers[0], tied: true }] }).answers as any[])[0].confidence, 0);
  assert.deepEqual(fromCopilot({ answers: [{ kind: 'refused', name: 'press' }] }), { answers: [{ type: 'refusal', name: 'press' }] });
  assert.deepEqual(fromCopilot(undefined), { answers: [] });
});

test('one server per login, started by warm alone, with no token sent; other plans have none', async () => {
  const { decisions, launches, asked, servers, starts } = await login(usual);
  const before = starts();
  assert.equal(await decisions.ask(BODY), undefined, 'not open yet');
  assert.equal(starts(), before);
  decisions.warm(); decisions.warm();
  await untilSeen(() => decisions.ready());
  assert.equal((await launches.resolve({ provider: 'copilot' }))!.decisions, decisions);
  assert.equal((await launches.resolve({ provider: 'grok-cli' }))!.decisions, undefined);
  const [one, two] = await Promise.all([decisions.ask(BODY), decisions.ask(BODY)]);
  assert.equal((one!.answers as any[])[0].choice, '1');
  assert.deepEqual(one, two);
  assert.equal(servers().length, 1);
  assert.deepEqual(asked.map(({ method }) => method), ['models.list', 'decisions.ask', 'decisions.ask']);
  assert.doesNotMatch(JSON.stringify(asked), /token|selectionId/i);
});

test('a refused request rests, as long as the server says; a late or cancelled one does not', async () => {
  let kind = 'timeout';
  const { decisions, clock } = await login((said) => (said.method === 'models.list' ? list(LUNA) : { error: { code: -32000, message: 'no', data: { kind, retryAfterMs: 120_000 } } }));
  decisions.warm();
  await untilSeen(() => decisions.ready());
  await assert.rejects(decisions.ask(BODY)!, /timeout/);
  await assert.rejects(decisions.ask(BODY, AbortSignal.abort())!, /cancelled/);
  assert.equal(decisions.ready(), true);
  kind = 'rateLimited';
  await assert.rejects(decisions.ask(BODY)!, /rateLimited/);
  assert.equal(decisions.ready(), false);
  assert.equal(await decisions.ask(BODY), undefined);
  clock.now += 119_000;
  assert.equal(decisions.ready(), false);
  clock.now += 1_000;
  assert.equal(decisions.ready(), true);
});

test('a server that ends fails its open question at once, and the next warm starts a new one', async () => {
  const { decisions, clock, servers } = await login((said) => (said.method === 'models.list' ? list(LUNA) : undefined));
  decisions.warm();
  await untilSeen(() => decisions.ready());
  const open = assert.rejects(decisions.ask(BODY)!, /closed/);
  servers()[0].child.exit(1);
  await open;
  assert.equal(decisions.ready(), false);
  decisions.warm(); await settled();
  assert.equal(servers().length, 1, 'it rests first');
  clock.now += 60_000;
  decisions.warm();
  await untilSeen(() => decisions.ready());
  assert.equal(servers().length, 2);
});

test('what the server asks its host is answered with "not found", and its notes are passed over', async () => {
  const { decisions, asked, servers } = await login(usual);
  decisions.warm();
  await untilSeen(() => decisions.ready());
  servers()[0].child.stdout.write(frame({ jsonrpc: '2.0', method: 'log', params: { text: 'ü' } }) + frame({ jsonrpc: '2.0', id: 1, method: 'host.ask' }));
  await untilSeen(() => asked.some(({ error }) => error !== undefined));
  assert.deepEqual(asked.at(-1), { jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } });
  assert.ok(await decisions.ask(BODY));
});

test('a CLI that is too old or names no decision model stays off for an hour', async () => {
  const old = await login(usual, '1.0.79');
  old.decisions.warm(); await settled();
  assert.deepEqual([old.decisions.ready(), old.servers().length], [false, 0]);

  const none = await login(() => ({ result: { models: [] } }));
  none.decisions.warm();
  await untilSeen(() => none.servers()[0]?.child.exitCode !== null && none.servers().length === 1);
  await settled();
  none.decisions.warm(); await settled();
  assert.deepEqual([none.decisions.ready(), none.servers().length], [false, 1]);
  none.clock.now += DECISIONS_ABSENT_MS;
  none.decisions.warm();
  await untilSeen(() => none.servers().length === 2);
});
