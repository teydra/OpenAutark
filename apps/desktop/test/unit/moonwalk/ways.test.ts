// Moonwalk's first start, one case per combination of plans and keys: what it uses by itself, what it asks, which hint it
// shows (shared/model/moon-ways.ts), and what a person reads then (ui/onboarding/moonwalk-text.ts).
// Owns: these assertions only. Never: a window or a real login.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLICKING, CLICKING_WAYS, HEARING, HEARING_WAYS, moonCardNeeded, moonFacts, moonPlan, type MoonPlan, type MoonwalkSettings } from '../../../src/shared/model/moon-ways.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import * as text from '../../../src/ui/onboarding/moonwalk-text.ts';

const login = (provider: Account['provider'], plan?: string, more: Partial<Account> = {}): Account =>
  ({ id: `${provider}-${plan ?? ''}`, provider, auth: 'cli', state: 'ok', enabled: true, label: provider, ...(plan && { plan }), ...more }) as Account;
const chatgpt = (plan: string) => login('codex', plan);
const claude = login('claude', 'max');
const copilot = login('copilot');
const openaiKey = login('openai', undefined, { auth: 'api_key' });
const DEEPGRAM = { deepgramKey: true };

const CASES: Array<[name: string, accounts: Account[], extra: { deepgramKey?: boolean }, expected: MoonPlan, card: boolean]> = [
  ['nothing at all', [], {}, { correct: false, ask: 'ai' }, true],
  ['only a Deepgram key', [], DEEPGRAM, { hearing: 'deepgram', correct: false, ask: 'ai' }, true],
  ['only Claude', [claude], {}, { clicking: 'haiku', correct: false, ask: 'claude', hint: 'faster' }, true],
  ['Claude and a Deepgram key', [claude], DEEPGRAM, { hearing: 'deepgram', clicking: 'haiku', correct: false, hint: 'faster' }, false],
  ['Claude and an OpenAI key', [claude, openaiKey], {}, { clicking: 'openai-decision', correct: false, ask: 'claude' }, true],
  ['Claude and Copilot', [claude, copilot], {}, { clicking: 'copilot', correct: false, ask: 'claude' }, true],
  ['Claude and ChatGPT Plus', [claude, chatgpt('plus')], {}, { hearing: 'chatgpt', clicking: 'haiku', correct: false, hint: 'faster' }, false],
  ['Claude and ChatGPT Pro', [claude, chatgpt('pro')], {}, { hearing: 'chatgpt', clicking: 'haiku', correct: false, hint: 'credits' }, true],
  ['Claude, ChatGPT Plus and a Deepgram key', [claude, chatgpt('plus')], DEEPGRAM, { hearing: 'deepgram', clicking: 'haiku', correct: true, hint: 'faster' }, false],
  ['only ChatGPT Plus', [chatgpt('plus')], {}, { hearing: 'chatgpt', clicking: 'luna', correct: false, hint: 'faster' }, false],
  ['only ChatGPT Pro', [chatgpt('pro')], {}, { hearing: 'chatgpt', clicking: 'luna', correct: false, hint: 'credits' }, true],
  ['ChatGPT Pro and an OpenAI key', [chatgpt('pro'), openaiKey], {}, { hearing: 'chatgpt', clicking: 'openai-decision', correct: false }, false],
  ['ChatGPT Pro and Copilot', [chatgpt('pro'), copilot], {}, { hearing: 'chatgpt', clicking: 'copilot', correct: false }, false],
  ['Copilot and an OpenAI key', [copilot, openaiKey], DEEPGRAM, { hearing: 'deepgram', clicking: 'copilot', correct: false }, false],
  ['only Copilot', [copilot], {}, { clicking: 'copilot', correct: false, ask: 'hearing' }, true],
  ['only an OpenAI key', [openaiKey], {}, { clicking: 'openai-decision', correct: false, ask: 'hearing' }, true],
  ['Codex on an API key instead of a plan', [chatgpt('api')], {}, { correct: false, ask: 'ai' }, true],
];

for (const [name, accounts, extra, expected, card] of CASES) {
  test(`first start: ${name}`, () => {
    const plan = moonPlan(moonFacts(accounts, extra));
    assert.deepEqual(plan, expected);
    assert.equal(moonCardNeeded(plan), card, 'the card opens only for a question or free credits');
  });
}

test('only plans that come with free credits get the hint', () => {
  const hint = (plan: string) => moonPlan(moonFacts([claude, chatgpt(plan)])).hint;
  for (const plan of ['pro', 'prolite', 'promax', 'team', 'self_serve_business_prolite']) assert.equal(hint(plan), 'credits', plan);
  for (const plan of ['free', 'go', 'plus', 'business', 'enterprise', 'edu', 'self_serve_business_usage_based', 'something_new']) assert.equal(hint(plan), 'faster', plan);
});

test('the hint comes once at the start, a question until it is answered', () => {
  const credits = moonPlan(moonFacts([chatgpt('pro')]));
  assert.equal(moonCardNeeded(credits, { hintSeen: true }), false);
  assert.equal(moonCardNeeded(moonPlan(moonFacts([claude])), { hintSeen: true }), true);
});

test('"Use Claude" answers the question, and a better ear that comes later does not undo the pick', () => {
  const chosen: MoonwalkSettings = { hearing: 'claude' };
  assert.deepEqual(moonPlan(moonFacts([claude]), chosen), { hearing: 'claude', clicking: 'haiku', correct: false, hint: 'faster' });
  assert.equal(moonPlan(moonFacts([claude], DEEPGRAM), chosen).hearing, 'claude');
});

test('a pick holds while its login is there; without it Moonwalk goes on with the next way', () => {
  const chosen: MoonwalkSettings = { hearing: 'chatgpt', clicking: 'sonnet' };
  assert.deepEqual(moonPlan(moonFacts([claude, chatgpt('pro')], DEEPGRAM), chosen), { hearing: 'chatgpt', clicking: 'sonnet', correct: false });
  const signedOut = [login('claude', 'max', { state: 'needs_login' }), login('codex', 'pro', { enabled: false }), openaiKey];
  assert.deepEqual(moonPlan(moonFacts(signedOut, DEEPGRAM), chosen), { hearing: 'deepgram', clicking: 'openai-decision', correct: false });
});

test('the correction needs ChatGPT; on behind Deepgram, off behind ChatGPT itself, and the switch wins', () => {
  const both = moonFacts([claude, chatgpt('plus')], DEEPGRAM);
  assert.equal(moonPlan(both).correct, true);
  assert.equal(moonPlan(both, { correct: false }).correct, false);
  assert.equal(moonPlan(both, { hearing: 'chatgpt' }).correct, false);
  assert.equal(moonPlan(moonFacts([claude], DEEPGRAM), { correct: true }).correct, false, 'no ChatGPT login, no second hearing');
});

test('an AI that uses Moonwalk is asked nothing and sees no hint', () => {
  for (const [name, accounts, extra] of CASES) {
    const plan = moonPlan(moonFacts(accounts, extra), {}, 'ai');
    assert.deepEqual([plan.ask, plan.hint, plan.correct, moonCardNeeded(plan)], [undefined, undefined, false, false], name);
  }
});

test('every way has a name; what nobody measured says so and shows no number', () => {
  const all = moonFacts([claude, chatgpt('pro'), copilot, openaiKey, login('google'), login('decision-api')], { deepgramKey: true, localEars: true });
  for (const id of [...HEARING_WAYS, ...CLICKING_WAYS]) {
    const way = id in HEARING ? HEARING[id as keyof typeof HEARING] : CLICKING[id as keyof typeof CLICKING];
    const line = text.wayText(id, all);
    if (way.untested) assert.match(line, /not tested yet/, id);
    if (way.untested || way.seconds === undefined) assert.doesNotMatch(line, /\d/, id);
  }
  assert.ok(CLICKING.copilot.untested && CLICKING.liquid.untested);
  assert.equal(text.wayText('deepgram', all), '0.2 seconds · $0.47 an hour');
  assert.equal(text.wayText('openai-decision', all), '0.21 seconds · $1.47 to $3.50 an hour');
  assert.equal(text.wayText('haiku', all), '2.4 seconds · in your plan (worth $0.34 an hour)');
  assert.equal(text.wayText('haiku', moonFacts([])), 'needs a Claude plan or an Anthropic API key');
});

test('the texts keep his rules: no speed number in the hint, no "unofficial" about ChatGPT, one plain line about Claude', () => {
  assert.doesNotMatch(`${text.CREDITS_TITLE} ${text.CREDITS_LEAD}`, /\d/);
  assert.doesNotMatch(`${text.USE_CHATGPT_TEXT} ${text.HEARING_NAMES.chatgpt} ${text.wayText('chatgpt', moonFacts([chatgpt('plus')]))}`, /official/i);
  assert.match(text.USE_CLAUDE_TEXT, /Anthropic.*doesn't want/);
  assert.match(text.CORRECT_LINE, /your voice also goes to OpenAI/);
  assert.deepEqual(text.quietLines({ correct: true, hint: 'faster' }), [text.CORRECT_LINE, text.FASTER_LINE]);
  assert.deepEqual(text.quietLines({ correct: false }), [], 'with a decision model there is nothing to say');
});
