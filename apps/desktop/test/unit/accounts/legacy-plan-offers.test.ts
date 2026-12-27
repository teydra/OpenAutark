// Owns: My ID offers from unmoved company homes. Never: real accounts, a real CLI or the network.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { whoseKey } from '../../../src/runtime/accounts/dismissed.ts';
import { claimHome, withdrawHome } from '../../../src/runtime/accounts/home-access.ts';
import { personOffers } from '../../../src/runtime/remote/own-plans.ts';
import { Net } from '../devices/sync-net.ts';
import { row } from './harness.ts';
import { claudeLogin, plansPc, T1 } from './plans-rig.ts';

test('My ID finds only recorded, personally signed-in plans in this and a sibling company’s old accounts folders', (t) => {
  const pc = plansPc(t, new Net(), 'legacy', { studio: true });
  const here = { ...pc.offerDeps.here(), env: {}, homeDir: pc.homeDir };
  const team = path.join(pc.app.dataDir, 'accounts');
  const studio = path.join(pc.app.companies.dir, 'company-2', 'accounts');
  const offers = (removed: Array<{ key: string; at: number }> = []) => personOffers(here, pc.logins, removed, () => undefined);
  const codex = (root: string, id: string, signer: 'own' | 'other', known = true) => {
    const home = known ? claimHome(pc.app, root, 'codex', id) : path.join(root, 'codex', id);
    mkdirSync(home, { recursive: true });
    const claims = Buffer.from(JSON.stringify({ email: id + '@example.com' })).toString('base64url');
    writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens: {
      refresh_token: 'fixture-session', id_token: `x.${claims}.x`, account_id: 'workspace',
    } }));
    writeNote(home, { signer });
    return home;
  };

  codex(team, 'unknown', 'own', false);
  codex(studio, 'someone', 'other');
  const out = codex(team, 'out', 'own');
  writeNote(out, { signedOut: T1 });
  withdrawHome(pc.app, codex(studio, 'withdrawn', 'own'));
  assert.deepEqual(offers(), []);

  const home = claimHome(pc.app, team, 'claude', 'old');
  mkdirSync(home, { recursive: true });
  const email = 'team@example.com';
  writeFileSync(path.join(home, '.credentials.json'), claudeLogin('fixture-session', T1));
  writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: 'org' } }));
  writeNote(home, { signer: 'own' });
  // Mac Claude also needs a checked account for this home; the credentials file alone cannot prove it.
  pc.accounts.repo.save(row('old', { provider: 'claude', auth: 'cli', home, email, createdAt: 1, checkedAt: 2 }));
  codex(studio, 'old', 'own'); // the same id, not the same provider
  const plans = offers();
  assert.deepEqual(plans.map(({ key, email, who }) => ({ key, email, who })), [
    { key: 'claude:old', email, who: 'org' },
    { key: 'codex:old', email: 'old@example.com', who: 'workspace' },
  ]);
  assert.doesNotMatch(JSON.stringify(plans), /fixture-session|plan-offers-|auth\.json|credentials\.json/);
  assert.deepEqual(offers([{ key: whoseKey('codex', 'old@example.com', 'workspace'), at: T1 }]), [plans[0]]);

  const moved = codex(pc.logins, 'old', 'own');
  writeNote(moved, { email: 'moved@example.com' });
  assert.deepEqual(offers().filter((plan) => plan.provider === 'codex').map((plan) => plan.email), ['moved@example.com']);
});
