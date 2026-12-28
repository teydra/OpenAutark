// A real plan for the disposable runtime-real test. Only Claude can use its default login in
// place. Using a default Codex offer would copy a rotating login into a throwaway folder.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export function requireOptIn(provider, interactive) {
  assert.ok(provider === 'claude' || (provider === 'codex' && interactive),
    'Codex needs WORKFORCE_E2E_SIGN_IN=1 for a fresh browser sign-in. Its default login is not used.');
}

export async function usePlan(client, provider, interactive) {
  requireOptIn(provider, interactive);
  const { found = [], clis } = await client.call('accounts.detect', { force: true });
  const cli = clis.find((item) => item.provider === provider);
  let id;
  if (provider === 'claude') {
    assert.ok(cli?.loggedIn && cli.method === 'claude', 'Sign in to Claude Code with a plan, not an API key.');
    const offer = found.find((item) => item.key === 'claude:default' && item.where === 'this-pc' && !item.declined);
    assert.ok(offer, 'No default Claude Code plan offered on this PC.');
    ({ id } = await client.call('accounts.useFound', { key: offer.key }));
  } else {
    assert.ok(cli?.path, 'Install Codex before the test.');
    ({ id } = await client.call('accounts.add', { provider }));
  }
  const end = Date.now() + (provider === 'codex' ? 300_000 : 60_000);
  for (;;) {
    const accounts = await client.call('accounts.list');
    const chosen = accounts.find((item) => item.id === id);
    assert.ok(chosen?.provider === provider && chosen.auth === 'cli' && chosen.enabled, 'Expected the selected CLI plan.');
    if (chosen.state === 'ok') {
      assert.notEqual(chosen.plan, 'api');
      for (const other of accounts) if (other.id !== id && other.enabled) await client.call('accounts.update', { id: other.id, enabled: false });
      return id;
    }
    assert.ok(Date.now() < end, `The ${provider} plan did not become ready (${chosen.state}).`);
    await sleep(1000);
  }
}
