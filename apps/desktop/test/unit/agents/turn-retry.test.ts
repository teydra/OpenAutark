// The one attempt loop (agents/turn.ts retryWhy, MAX_ATTEMPTS): the one list of reasons to try a turn again, its bound,
// and that a failure nothing retries reaches the chat with its own words.
// Owns: these assertions only. Never: real engines, accounts, timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ATTEMPTS, TurnExecutor, retryWhy } from '../../../src/runtime/agents/turn.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { declinedError } from '../../../src/runtime/engines/shared.ts';
import { setup } from './fixture.ts';

const LIMIT: EngineTurnResult = { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.' } };
const ENDED: EngineTurnResult = { text: '', stop: 'error', error: { code: 'conflict', message: 'The context window is full.', details: { rebase: true } } };
const GONE: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'No such model.', details: { modelGone: true } } };
const LOST: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'The connection was lost.' } };
const BROKEN: EngineTurnResult = { text: '', stop: 'error', error: { code: 'internal', message: 'The engine wrote a broken event stream.' } };

test('retryWhy: the one list of reasons to try again', () => {
  const h = setup();
  const live = new AbortController().signal;
  const why = (result: EngineTurnResult, patch: { toolCalls?: number } = {}, known = false, renewed = false, signal = live) =>
    retryWhy(h.attempt(result, patch), signal, known, renewed);
  assert.equal(why({ text: 'Done.', stop: 'done' }), undefined, 'a finished attempt stands');
  assert.equal(why(BROKEN), undefined, 'an error that is no account failure stands – it is reported, not retried');
  assert.equal(why(ENDED), 'session', 'an ended session is renewed …');
  assert.equal(why(ENDED, {}, false, true), undefined, '… once');
  assert.equal(why(ENDED, { toolCalls: 1 }, true), undefined, '… and only before any tool');
  assert.equal(why(LIMIT), 'limit', 'out of quota fails over');
  assert.equal(why(GONE), 'gone');
  assert.equal(why(LOST), 'unavailable');
  assert.equal(why({ text: '', stop: 'error', error: declinedError() }), 'declined');
  assert.equal(why(LIMIT, { toolCalls: 2 }, false), undefined, 'never after a tool whose effect is unknown');
  assert.equal(why(LIMIT, { toolCalls: 2 }, true), 'limit', 'after tools whose effects are all known it goes on');
  const stopped = new AbortController(); stopped.abort();
  assert.equal(why(LIMIT, {}, false, false, stopped.signal), undefined, 'nothing after a stop');
  assert.equal(why(ENDED, {}, false, false, stopped.signal), undefined);
});

test('the loop is bounded: a router that always offers another account stops at MAX_ATTEMPTS', async () => {
  const h = setup();
  const calls: string[] = [];
  let next = 0;
  h.state.script = async (input) => { calls.push(input.account.id); return LIMIT; };
  Object.assign(h.services, {
    router: { route: async () => ({ ...h.route, accountId: `acc_${++next}` }) },
    accounts: { get: (id: string) => ({ ...h.account, id }), updateLimits: () => {} },
  });
  const outcome = await new TurnExecutor(() => h.services).execute(h.request());
  assert.equal(calls.length, MAX_ATTEMPTS);
  assert.notEqual(outcome.status, 'done');
});

test('a failure nothing retries is reported with its own words in the chat', async () => {
  const h = setup();
  h.state.script = async () => BROKEN;
  Object.assign(h.services, { router: { route: async () => h.route } });
  const outcome = await new TurnExecutor(() => h.services).execute(h.request());
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.error, BROKEN.error!.message);
  const bubble = h.chats.messages(h.chat.id).find((message) => message.state === 'failed');
  assert.equal(bubble?.meta.error, BROKEN.error!.message, 'the real reason, not a generic line');
});
