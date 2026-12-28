// Google plan (Antigravity, ACP authenticate) when the person clicks its button again: a sign-in still waiting – its
// browser closed by accident – ends with its agent process and a new authenticate opens the browser again
// (Stanislaus 20.12.2026). Without `fresh` a running sign-in stays as it is. From the phone (2.1.110) it is the CLI's own login
// (SignIns), and the two never run beside each other.
// Owns: these assertions only. Never: real agents, accounts or browsers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, ProviderId } from '../../../src/shared/model/providers.ts';
import { AcpPlans } from '../../../src/runtime/accounts/acp-plans.ts';
import type { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import type { DismissedLogins } from '../../../src/runtime/accounts/dismissed.ts';
import type { SignIns } from '../../../src/runtime/accounts/sign-in.ts';

const flush = async () => { for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

type Asked = Parameters<SignIns['login']> extends [Account, ...infer Rest] ? Rest : never;

function plans() {
  const rows = new Map<string, Account>();
  const failed: string[] = [];
  const marked: string[] = [];
  const auths: Array<{ end: (ok: boolean) => void; closed: boolean }> = [];
  let stops = 0;
  /** The sign-ins asked of the CLI's own login, and whether one of them runs. */
  const phone = { asked: [] as Asked[], runs: false, cancelled: 0 };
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
    signIns: {
      login: async (_account: Account, ...asked: Asked) => { phone.asked.push(asked); phone.runs = true; return { started: true, url: 'https://accounts.google.com/o/oauth2/auth', returns: true }; },
      busy: () => phone.runs, cancel: async () => { phone.runs = false; phone.cancelled += 1; },
    } as unknown as SignIns,
    engine: () => engine,
    claim: () => true,
    marks: { signing: () => marked.push('signing'), exited: () => marked.push('exited'), signed: (_plan, done) => marked.push(`signed ${done}`) },
    failed: (id, message) => { failed.push(`${id}: ${message}`); },
  });
  return { service, engine, auths, failed, marked, phone, stops: () => stops };
}

test('the person\'s Google plan button again: the waiting sign-in ends and a new one starts; without fresh it is kept', async () => {
  const h = plans();
  const account = await h.service.add('antigravity', 'Google plan', { page: true, fresh: true });
  assert.equal(h.auths.length, 1, 'the first click opens the browser');
  assert.equal(h.stops(), 0, 'nothing to end yet');

  await h.service.login(account);
  assert.equal(h.auths.length, 1, 'an agent\'s or a repeated call keeps the running sign-in');

  await h.service.add('antigravity', 'Google plan', { page: true, fresh: true }); // the browser was closed: the button again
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
  assert.deepEqual(h.marked.filter((mark) => mark !== 'signed false'), [], 'its login lies in no file: the end says nothing about whose it is');
});

test('a sign-in that is replaced counts as ended only once its agent process is gone, and one that ends itself meanwhile is not ended twice', async () => {
  for (const itself of [false, true]) {
    const h = plans();
    await h.service.add('gemini-cli', 'Google plan', { page: true, fresh: true });
    const stop = h.engine.stopSignIn;
    let gone = () => {};
    h.engine.stopSignIn = async () => { if (itself) await stop(); await new Promise<void>((resolve) => { gone = resolve; }); if (!itself) await stop(); };
    const again = h.service.add('gemini-cli', 'Google plan', { page: true, fresh: true });
    await flush();
    assert.deepEqual([h.marked, h.auths.length], [itself ? ['signing', 'exited', 'signed false'] : ['signing'], 1], 'its process may still write a login: no other sign-in begins');
    gone();
    await again;
    await flush();
    assert.equal(h.auths.length, 2);
    assert.deepEqual(h.marked.filter((mark) => mark !== 'exited'), ['signing', 'signed false', 'signing']);
  }
});

test('from the phone the CLI\'s own login runs and its page comes back; one waiting at the PC ends, and the other way round', async () => {
  const h = plans();
  const account = await h.service.add('antigravity', 'Google plan', { page: true, fresh: true });
  assert.equal(h.auths.length, 1, 'the PC\'s sign-in waits in its browser');

  const away = { page: true, away: true, fresh: true, returns: true, inside: true, device: 'dev_1' };
  const added = await h.service.add('antigravity', 'Google plan', away);
  assert.deepEqual([added.id, added.signInUrl, added.returns], [account.id, 'https://accounts.google.com/o/oauth2/auth', true], 'the same one account, with the page for the phone');
  assert.equal(h.stops(), 1, 'the one at the PC ended');
  assert.equal(h.auths.length, 1, 'no authenticate for the phone: it would open the PC\'s browser');
  assert.deepEqual(h.phone.asked, [[true, true, true, { returns: true, inside: true, device: 'dev_1' }]], 'inside: on a phone alone its own browser reaches the CLI');

  assert.deepEqual(await h.service.login(account), { started: true }, 'an agent\'s call…');
  assert.deepEqual([h.auths.length, h.phone.cancelled], [1, 0], '…leaves the phone\'s');
  await h.service.login(account, { page: true, fresh: true });
  assert.deepEqual([h.auths.length, h.phone.cancelled], [2, 1], 'the person\'s click at the PC ends the phone\'s and opens the browser there');
  assert.deepEqual(h.failed, []);
});