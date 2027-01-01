// A key or server added in the first run (src/ui/settings/connection-check.ts, 08.12.2026, Sara's first-setup finding):
// "… added" only once it answered, a failed one says so on its own row with "Enter again" and "Remove", and while
// nothing can answer a visible line says so.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connectionProblem, formAgain, KEY_NOT_ANSWERING, KEY_WAS_REFUSED, SERVER_NOT_ANSWERING, SERVER_WITHOUT_MODEL, whenItAnswers } from '../../../src/ui/settings/connection-check.ts';
import { SERVER_HAS_NO_MODEL, type Account, type AccountState } from '../../../src/shared/model/providers.ts';

const account = (patch: Partial<Account>): Account => ({ id: 'a', provider: 'openai', auth: 'api_key', label: 'OpenAI', enabled: true, state: 'unknown', ...patch }) as Account;
const source = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');

/** The accounts signal as far as whenItAnswers uses it: subscribe calls at once, then on every change. */
function signal(start: Account[]) {
  let value = start;
  const listeners = new Set<(list: readonly Account[]) => void>();
  return {
    listeners,
    subscribe(listen: (list: readonly Account[]) => void) { listeners.add(listen); listen(value); return () => { listeners.delete(listen); }; },
    set(next: Account[]) { value = next; for (const listen of [...listeners]) listen(value); },
  };
}

/** What is said when the connection's states arrive one after the other. */
async function said(states: AccountState[], start: Account[] = []) {
  const list = signal(start);
  let count = 0;
  whenItAnswers('a', list, () => { count += 1; });
  for (const state of states) list.set([account({ state })]);
  await Promise.resolve();
  return { count, listening: list.listeners.size };
}

test('"added" only once the connection answered, and once', async () => {
  assert.deepEqual(await said(['unknown']), { count: 0, listening: 1 }, 'not before the first check');
  assert.deepEqual(await said(['unknown', 'ok', 'ok']), { count: 1, listening: 0 });
  assert.deepEqual(await said(['cooling']), { count: 1, listening: 0 }, 'a used-up limit is a working key');
  assert.deepEqual(await said([], [account({ state: 'ok' })]), { count: 1, listening: 0 }, 'it had answered before anyone listened');
});

test('a key that fails its check never says "added", nor does one removed before it answered', async () => {
  assert.deepEqual(await said(['unknown', 'needs_login', 'ok']), { count: 0, listening: 0 });
  assert.deepEqual(await said(['error']), { count: 0, listening: 0 });
  const list = signal([account({})]);
  let count = 0;
  whenItAnswers('a', list, () => { count += 1; });
  list.set([]);
  await Promise.resolve();
  assert.deepEqual([count, list.listeners.size], [0, 0]);
});

test('the form says nothing about "added" before the answer', () => {
  const form = source('settings/account-forms.tsx');
  assert.match(form, /whenItAnswers\(added\.id, accounts, \(\) => pushToast\(\{ title: `\$\{label\} added` \}\)\)/);
  assert.equal(form.match(/ added`/g)?.length, 1);
});

test('a failed connection says one plain line; a working, checked or switched-off one says none', () => {
  assert.equal(connectionProblem(account({ state: 'key_refused' })), KEY_WAS_REFUSED, 'the provider refused it (24.4.82): the typed key_refused state');
  assert.equal(connectionProblem(account({ state: 'needs_login', checkMessage: 'Add an API key for this connection.' })), KEY_NOT_ANSWERING, 'a missing key was not refused');
  assert.equal(connectionProblem(account({ state: 'error' })), KEY_NOT_ANSWERING);
  assert.equal(connectionProblem(account({ state: 'error', auth: 'local', provider: 'ollama' })), SERVER_NOT_ANSWERING);
  assert.equal(connectionProblem(account({ state: 'needs_login', auth: 'none', provider: 'compatible' })), SERVER_NOT_ANSWERING);
  assert.equal(connectionProblem(account({ state: 'error', auth: 'local', provider: 'ollama', checkMessage: SERVER_HAS_NO_MODEL })), SERVER_WITHOUT_MODEL, 'it runs: starting it is not what is missing');
  for (const state of ['ok', 'cooling', 'unknown', 'disabled'] as const) assert.equal(connectionProblem(account({ state })), undefined, state);
  assert.equal(connectionProblem(account({ state: 'error', enabled: false })), undefined);
});

test('"Enter again" opens the form with what the connection had, and never sends a key to another vendor (B-059)', () => {
  assert.deepEqual(formAgain(account({})), { kind: 'api', service: 'openai', url: '' });
  assert.deepEqual(formAgain(account({ provider: 'compatible', baseUrl: 'https://api.mistral.ai/v1' })), { kind: 'api', service: 'mistral', url: '' });
  assert.deepEqual(formAgain(account({ provider: 'openai', baseUrl: 'https://llm.example.com/v1' })),
    { kind: 'api', service: 'other', url: 'https://llm.example.com/v1', protocol: 'openai-responses' }, "an own server on OpenAI's protocol is not OpenAI");
  assert.deepEqual(formAgain(account({ provider: 'lmstudio', auth: 'local', baseUrl: 'http://192.168.0.7:1234/v1' })),
    { kind: 'local', service: 'lmstudio', url: 'http://192.168.0.7:1234/v1' });
  assert.equal(formAgain(account({ auth: 'env' })), undefined, 'a key variable is not typed here');
  assert.equal(formAgain(account({ provider: 'claude', auth: 'cli' })), undefined);
});

test("the first run's card lists these connections, with both ways out on a failed one", () => {
  assert.match(source('onboarding/AiCard.tsx'), /<ModelSetup connections \/>/);
  assert.match(source('settings/ModelSetup.tsx'), /props\.connections\s*\n?\s*\? <ConnectionRow /);
  const row = source('settings/ConnectionRow.tsx');
  assert.match(row, /label="Enter again"/);
  assert.match(row, /label="Remove"/);
});

test('the line about Claude Code hooks is for Settings: a first run does not begin with it', () => {
  const setup = source('settings/ModelSetup.tsx');
  assert.match(setup, /\{!props\.connections && <div id="claude-hooks-notice"><Note>\{CLAUDE_HOOKS_NOTICE\}<\/Note><\/div>\}/);
  assert.match(setup, /aria-describedby=\{tile === 'claude' && !props\.connections \? 'claude-hooks-notice' : undefined\}/);
});

test('that nothing answers yet stands on the card, not in a tooltip', () => {
  const card = source('onboarding/AiCard.tsx');
  assert.match(card, /<StatusLine text=\{without \? NO_AI_YET : undefined\} \/>/);
  assert.doesNotMatch(card, /title=\{without/);
});
