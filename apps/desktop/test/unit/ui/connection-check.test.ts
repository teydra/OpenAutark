// A key or server added in the first run (src/ui/settings/connection-check.ts, 08.12.2026, Sara's first-setup finding):
// "… added" only once it answered, a failed one says so on its own row with "Enter again" and "Remove", and while
// nothing can answer a visible line says so.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formAgain, whenItAnswers } from '../../../src/ui/settings/connection-check.ts';
import { type Account, type AccountState } from '../../../src/shared/model/providers.ts';

const account = (patch: Partial<Account>): Account => ({ id: 'a', provider: 'openai', auth: 'api_key', label: 'OpenAI', enabled: true, state: 'unknown', ...patch }) as Account;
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
