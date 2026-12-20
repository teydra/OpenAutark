// Google plan (Antigravity, ACP authenticate) when the person clicks its button again: a sign-in still waiting – its
// browser closed by accident – ends with its agent process and a new authenticate opens the browser again
// (Stanislaus 20.12.2026). Without `fresh` a running sign-in stays as it is.
// Owns: these assertions only. Never: real agents, accounts or browsers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
import { AcpPlans } from '../../../src/runtime/accounts/acp-plans.ts';
import type { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { DismissedLogins } from '../../../src/runtime/accounts/dismissed.ts';
import type { SignIns } from '../../../src/runtime/accounts/sign-in.ts';

const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

function plans() {
  const rows = new Map<string, Account>();
  const failed: string[] = [];
  const auths: Array<{ end: (ok: boolean) => void; closed: boolean }> = [];
  let stops = 0;
  const engine = {
    authMethods: async () => [{ id: 'oauth-personal', name: 'Google' }],
    authenticate: () => new Promise<boolean>((resolve) => { auths.push({ end: resolve, closed: false }); }),
    // AcpEngine.stopSignIn disposes the process: its waiting authenticate answers 'closed', i.e. false.
    stopSignIn: async () => { stops += 1; for (const auth of auths) if (!auth.closed) { auth.closed = true; auth.end(false); } },
  };
  const service = new AcpPlans({
    repo: { list: () => [...rows.values()], get: (id: string) => rows.get(id) } as unknown as AccountRepo,
    dismissed: { delete: () => {} } as unknown as DismissedLogins,
    save: (account) => { rows.set(account.id, account); return account; },
    blank: (provider: ProviderId, patch) => ({ id: 'acc_g', provider, enabled: true, priority: 0, detected: false, createdAt: 1, ...patch }) as Account,
    check: async (id) => { const row = rows.get(id); if (row) rows.set(id, { ...row, state: 'needs_login' }); },
    signIns: {} as SignIns,
    engine: () => engine,
    claim: () => true,
    failed: (id, message) => { failed.push(`${id}: ${message}`); },
  });
  return { service, auths, failed, stops: () => stops };
}

test('the person\'s Google plan button again: the waiting sign-in ends and a new one starts; without fresh it is kept', async () => {
  const h = plans();
  const account = await h.service.add('antigravity', 'Google plan', true);
  assert.equal(h.auths.length, 1, 'the first click opens the browser');
  assert.equal(h.stops(), 0, 'nothing to end yet');

  await h.service.login(account);
  assert.equal(h.auths.length, 1, 'an agent\'s or a repeated call keeps the running sign-in');

  await h.service.add('antigravity', 'Google plan', true); // the browser was closed: the button again
  await flush();
  assert.equal(h.stops(), 1, 'the old sign-in ends with its agent process');
  assert.equal(h.auths.length, 2, 'a new authenticate opens the browser again');
  assert.equal(h.auths[0].closed, true);
  assert.deepEqual(h.failed, [], 'the ended sign-in announces no refusal');

  await h.service.login(account);
  assert.equal(h.auths.length, 2, 'the new sign-in is the running one');
  h.auths[1].end(true);
  await flush();
  await h.service.login(account);
  assert.equal(h.auths.length, 3, 'once it ended, a later sign-in starts');
});
