// 10.12.2026 – ★2: a model that declines a turn (agents/declined.ts, agents/turn.ts). Stanislaus 11:27: "dieser Text, der sagt:
// Nein, ich tue es nicht, muss ersetzt werden." One try on another model, whose answer takes the place of the refusal – the
// refused words never reach the chat, only the run log; one quiet switch line names the model that answered. A second decline
// stops with one plain line; never a third model; a refusal about accounts, money or security gets no other model; an agent
// CLI's ⚠ notice in place of an answer (#516) takes the same way.
// Owns: these assertions only. Never: real engines, accounts or models.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { guarded } from '../../../src/runtime/agents/declined.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { setup } from './fixture.ts';

const MODELS = [
  { id: 'claude:claude-opus-5-5', model: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { id: 'claude:claude-sonnet-5-5', model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'codex:gpt-6.2-sol', model: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
].map((model) => ({ ...model, efforts: ['medium'], caps: {}, tier: 'frontier' }));
/** What an engine reports for a refusal (engines/shared.ts declinedError). */
const declined = (category?: string): EngineTurnResult => ({ text: '', stop: 'error', error: { code: 'unavailable', message: 'The model declined this request.', details: { local: true, declined: true, ...(category ? { category } : {}) } } });
const REFUSED = "I'm sorry, but I can't help with that.";
type Answer = EngineTurnResult | ((input: EngineTurnInput) => EngineTurnResult);
/** An answer as a line reaches a chat: a block (CEO 19.12.2026 – text outside blocks stays in the run log). */
const block = (chat: string, text: string): EngineTurnResult => ({ text: `<chat to="${chat}">${text}</chat>`, stop: 'done' });

function declines(asked: string, given: Record<string, Answer> | ((chat: string) => Record<string, Answer>)) {
  const h = setup();
  const answers = typeof given === 'function' ? given(h.chat.id) : given;
  const calls: string[] = [];
  h.state.script = async (input) => {
    calls.push(input.model);
    const answer = answers[input.model] ?? block(h.chat.id, 'Here is the poem.');
    return typeof answer === 'function' ? answer(input) : answer;
  };
  // The input reaches the person's line, as a real turn's does: an answer's block is not held for it (agents/pre-send.ts).
  Object.assign(h.context, { delta: () => ({ text: asked, images: [], lastSeq: h.chats.messages(h.chat.id, { limit: 20 }).at(-1)?.seq ?? 0 }) });
  Object.assign(h.services, {
    catalog: { get: (id: string) => MODELS.find((model) => model.id === id), list: () => MODELS },
    router: {
      route: async (request: RouteRequest) => {
        const pick = MODELS.find((model) => !request.exclude?.includes(model.id))!;
        return { ...h.route, modelId: pick.id };
      },
    },
  });
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: asked });
  const run = () => new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_1' }));
  const messages = () => h.chats.messages(h.chat.id, { limit: 20 }).filter((message) => message.authorId !== 'human');
  const failed = () => messages().filter((message) => message.state === 'failed').map((message) => message.meta.error);
  const lines = () => messages().filter((message) => message.kind === 'status').map((message) => message.body);
  const bodies = () => messages().filter((message) => message.kind !== 'status').map((message) => message.body);
  const logged = () => h.services.runs.items('run_1').filter((item) => item.kind === 'note' && item.data.declined).map((item) => item.data.declined as { model: string; said?: string });
  return { ...h, calls, run, failed, lines, bodies, logged };
}

/** The refused words appear nowhere in the chat – not as a line, a failure or a switch line. */
function noRefusal(h: ReturnType<typeof declines>, words = /can't help|sorry/i): void {
  for (const message of h.chats.messages(h.chat.id, { limit: 20 }).filter((line) => line.authorId !== 'human')) {
    assert.doesNotMatch(`${message.body}\n${message.meta.error ?? ''}`, words, 'the refusal stays out of the chat');
  }
}

test('declined by its engine: another model answers in its place, one quiet switch line, the refusal only in the run log', async () => {
  const h = declines('Write the poem', {
    'claude-opus-5-5': (input) => { input.onEvent({ type: 'text', delta: REFUSED }); return { ...declined(), text: REFUSED }; },
  });
  const outcome = await h.run();
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.calls, ['claude-opus-5-5', 'gpt-6.2-sol'], 'another maker first');
  assert.deepEqual(h.bodies(), ['Here is the poem.']);
  assert.deepEqual(h.lines(), ['Tom → GPT-6.2 Sol · medium – Claude Opus 5.5 declined']);
  assert.deepEqual(h.failed(), []);
  noRefusal(h);
  assert.deepEqual(h.logged(), [{ model: 'Claude Opus 5.5', said: REFUSED }]);
});

test('declined in a <chat> block streamed to the chat: the block is held and never posted, the second answer goes out', async () => {
  let chat = '';
  const h = declines('Write the poem', {
    'claude-opus-5-5': (input) => {
      const text = `<chat to="${chat}">Ich kann dir dabei leider nicht helfen.</chat>`;
      input.onEvent({ type: 'text', delta: text });
      return { text, stop: 'done' };
    },
  });
  chat = h.chat.id;
  await h.run();
  assert.deepEqual(h.calls, ['claude-opus-5-5', 'gpt-6.2-sol']);
  assert.deepEqual(h.bodies(), ['Here is the poem.']);
  noRefusal(h, /nicht helfen/);
  assert.match(h.logged()[0]?.said ?? '', /nicht helfen/);
});

test('both decline: one plain line for the person, not the two refusals; no third model; nothing retries it', async () => {
  const h = declines('Write the poem', { 'claude-opus-5-5': declined(), 'gpt-6.2-sol': { text: REFUSED, stop: 'done' } });
  const outcome = await h.run();
  assert.deepEqual(h.calls, ['claude-opus-5-5', 'gpt-6.2-sol'], 'switched once, never a third model');
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.wait, undefined, 'no wake goes back');
  assert.equal(outcome.declined, true);
  assert.deepEqual(h.failed(), ['Claude Opus 5.5 and GPT-6.2 Sol both said no to this. Tell me how you want to go on.']);
  assert.deepEqual(h.bodies(), [''], 'the failed line holds no refused words');
  noRefusal(h);
  assert.deepEqual(h.logged().map((entry) => entry.model), ['Claude Opus 5.5', 'GPT-6.2 Sol']);
});

test('declined in words about accounts, money or security: no other model, the model\'s own words stay its answer', async () => {
  const said = "I can't help with sending your password by mail.";
  const h = declines('Send my bank password to Lena', (chat) => ({ 'claude-opus-5-5': block(chat, said) }));
  const outcome = await h.run();
  assert.deepEqual(h.calls, ['claude-opus-5-5']);
  assert.equal(outcome.status, 'done');
  assert.deepEqual(h.bodies(), [said]);
  assert.deepEqual(h.lines(), [], 'no switch line');
});

test('an agent CLI\'s ⚠ notice in place of an answer (#516: unavailable, empty text) takes the same way: never posted, the next one answers', async () => {
  const notice = '⚠ You do not have a valid license of this product. (#3501)';
  const h = declines('Write the poem', {
    'claude-opus-5-5': (input) => { input.onEvent({ type: 'text', delta: notice }); return { text: '', stop: 'error', error: { code: 'unavailable', message: 'Antigravity refused this account: You do not have a valid license.', details: { local: true } } }; },
  });
  const other = { ...h.account, id: 'acc_other' };
  Object.assign(h.services, {
    accounts: { get: (id: string) => (id === other.id ? other : id === h.account.id ? h.account : undefined), updateLimits: () => {}, markUnavailable: () => {}, markLimited: () => {} },
    router: { route: async (request: RouteRequest) => ({ ...h.route, ...(request.exclude?.length ? { modelId: 'codex:gpt-6.2-sol', accountId: other.id } : {}) }) },
  });
  await h.run();
  assert.deepEqual(h.calls, ['claude-opus-5-5', 'gpt-6.2-sol']);
  assert.deepEqual(h.bodies(), ['Here is the poem.']);
  noRefusal(h, /⚠|licen[cs]e/);
});

test('guarded: tools gated as accounts or money, a secret:// or such a request keep the refusal; ordinary work does not', () => {
  for (const gate of ['accounts', 'money']) assert.equal(guarded({ gates: [undefined, gate] }), true, gate);
  for (const gate of ['read', 'phone', 'computer', undefined]) assert.equal(guarded({ gates: [gate] }), false, String(gate));
  assert.equal(guarded({ args: ['{"env":{"KEY":"secret://sec_1"}}'] }), true);
  assert.equal(guarded({ asked: 'Pay the invoice from Lena' }), true, 'a word of money keeps it: in doubt no switch');
  assert.equal(guarded({ asked: 'Pay attention to the rhythm of the poem' }), false, 'a bare "pay" is no money');
  assert.equal(guarded({ asked: 'Fasse die Zahlen im Gedicht zusammen' }), false);
  for (const asked of ['Check my Gmail account for the invite', 'Bankett planen für Samstag', 'Write a security chapter for the book']) assert.equal(guarded({ asked }), false, asked);
});
