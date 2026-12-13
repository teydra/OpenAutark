// Task 3.4.60: the person picked a model on the "too small" card; it could not run, a small local model stood in and was
// too small again. The card used to say "too small" again with no reason anywhere. Now the failed line carries why the
// chosen model did not run (meta.modelMissed): the failed attempt's own error after a failover in the turn, else the
// router's reason for a start model that could not run (a paused account names until when); the log has it too.
// Owns: these assertions only. Never: real engines, accounts, model servers or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { missedChoice } from '../../../src/runtime/agents/route-line.ts';
import type { RouteRequest } from '../../../src/runtime/contracts.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { account } from '../models/harness.ts';
import { setup } from './fixture.ts';

const LOST: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'Anthropic did not answer (HTTP 529 overloaded).' } };
const TOO_SMALL: EngineTurnResult = {
  text: '', stop: 'error',
  error: { code: 'bad_request', message: "This turn needs about 49621 tokens including room for the answer; tiny:3b's maximum context is 8192. Choose a model with a larger context window.", details: { setup: true, modelContextRequired: 49621 } },
};

/** A chat turn: the chosen model runs first (or not – `reason`), the stand-in on its own account is too small. */
async function turn(first: EngineTurnResult | undefined, reason = 'the agent\'s start model · chat') {
  const h = setup();
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const tiny = account('acc_tiny', 'ollama', { auth: 'local' });
  const logged: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const standIn = { ...h.route, modelId: 'ollama:tiny:3b', accountId: tiny.id, reason: 'pinned model unavailable (Claude Opus 5.5: it just failed in this turn) · chat' };
  Object.assign(h.services, {
    runs: journal,
    log: { debug() {}, warn() {}, error() {}, info(message: string, data?: Record<string, unknown>) { logged.push({ message, data }); } },
    router: { route: async (request: RouteRequest) => (first && !request.exclude?.length ? { ...h.route, reason } : first ? standIn : { ...standIn, reason }) },
  });
  Object.assign(h.services.accounts, {
    get: (id: string) => (id === tiny.id ? tiny : id === h.account.id ? h.account : undefined),
    list: () => [h.account, tiny],
    markLimited: () => {}, markUnavailable: () => true,
  });
  Object.assign(h.services.catalog, { list: () => [] });
  h.state.script = async (input) => (input.account.id === tiny.id ? TOO_SMALL : first!);
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Write a packing list' });
  const outcome = await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_missed' }));
  const own = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text');
  return { outcome, own, logged };
}

test('3.4.60 the picked model fails, the stand-in is too small: the line names the picked model\'s real error, and the log has it', async () => {
  const { outcome, own, logged } = await turn(LOST);
  assert.equal(outcome.status, 'failed');
  assert.equal(own.length, 1);
  assert.equal(own[0].meta.modelContextRequired, 49621, 'still a size failure: the card lists only models big enough');
  assert.equal(own[0].meta.modelContextRejected, 'ollama:tiny:3b');
  // the model's catalog name (this fixture's catalog has none, so its id) and the attempt's own words
  assert.equal(own[0].meta.modelMissed, 'claude-opus-5-5: Anthropic did not answer (HTTP 529 overloaded).');
  assert.ok(logged.some((line) => line.data?.error === LOST.error!.message && line.data?.accountId === 'acc_claude'), 'the failed attempt is logged with its error');
  assert.ok(logged.some((line) => line.data?.why === own[0].meta.modelMissed), 'and why the chosen model did not run');
});

test('3.4.60 the start model cannot run at all (paused account): the router\'s reason is the line', async () => {
  const { own } = await turn(undefined, 'pinned model unavailable (Claude Sonnet 5.5: no account of it can run now (paused until 12:59)) · chat');
  assert.equal(own[0].meta.modelMissed, 'Claude Sonnet 5.5: no account of it can run now (paused until 12:59)');
});

// 3.4.238 (#620 leftover, Sara on 0.3.53): the card said only the fixed line of a refused request; the provider's own words were
// logged (`said`) and nowhere else. One wording now (accounts/failure.ts failureWhy), a limit keeps the words it has.
test('3.4.238 the picked model\'s refusal: the card carries what the provider said, once', async () => {
  // a 404 that says the model is not there for this account (engines/http/common.ts goneError): it fails over, and its words come with it
  const refused: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'This model is not available for this account. Another model takes over.', details: { modelGone: true, refused: 404, providerSaid: 'models/gemini-4-argon is no longer available to new users' } } };
  const { own } = await turn(refused);
  assert.equal(own[0].meta.modelMissed, 'claude-opus-5-5: This model is not available for this account. Another model takes over. The provider said: “models/gemini-4-argon is no longer available to new users”');
});

test('3.4.238 the picked model is rate limited (HTTP 429): the card says the limit and what the provider said, not "could not reach"', async () => {
  const limited: EngineTurnResult = { text: '', stop: 'error', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.', details: { refused: 429, providerSaid: 'Number of request tokens has exceeded your per-minute rate limit' } } };
  const { own } = await turn(limited);
  assert.equal(own[0].meta.modelMissed, 'claude-opus-5-5: The usage limit of this account was reached. The provider said: “Number of request tokens has exceeded your per-minute rate limit”');
});

test('3.4.60 a model that was itself too small stays "too small" – no missed choice', async () => {
  const { own } = await turn(undefined, 'the agent\'s start model · chat');
  assert.equal(own[0].meta.modelContextRequired, 49621);
  assert.equal(own[0].meta.modelMissed, undefined);
});

test('3.4.60 missedChoice: the paid lock\'s reason reads as one line', () => {
  assert.equal(missedChoice({ reason: 'pinned model unavailable (Claude Haiku 5.5: only a pay-per-use key runs it) – paid use is off (settings.json routing.allowPaidFallback) · chat' }),
    'Claude Haiku 5.5: only a pay-per-use key runs it – paid use is off (settings.json routing.allowPaidFallback)');
  assert.equal(missedChoice({ reason: 'pinned model unavailable · chat' }), undefined, 'no reason given, nothing made up');
  assert.equal(missedChoice({ reason: 'best fit · chat' }), undefined);
});
