// Two PCs of one person whose plans and logins travel by the real sync, for plan-offers, plans-two-ceos and two-plans.test.ts: each runs
// the company Team, with Studio beside it when asked, in folders of its own under the temp folder.
// Owns: these PCs and their helpers. Never: an assertion about the app, a real CLI, account, login or network; every login here is invented.

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { PlanOffers, type PlanOffersDeps } from '../../../src/runtime/remote/plan-offers.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Account, FoundLogin } from '../../../src/shared/model/providers.ts';
import { makePc, quietWatch, settle, type Net } from '../devices/sync-net.ts';
import { until } from '../devices/sync-kinds-rig.ts';
import { harness, row } from './harness.ts';

export const EMAIL = 'lena@example.com';
export const T1 = 1_793_800_000_000;
export const HOUR = 3_600_000;
export const claudeLogin = (refresh: string, expiresAt: number) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt, scopes: [], subscriptionType: 'max' } });

/** A PC that runs Team, and Studio beside it when `studio`: real account service, real plan sync, invented logins. */
export function plansPc(t: { after(fn: () => void): void }, net: Net, id: string, { user = 1, studio = false, settings = false } = {}) {
  const base = mkdtempSync(path.join(os.tmpdir(), `plan-offers-${id}-`));
  const root = path.join(base, 'companies');
  const companies = { dir: root, first: path.join(root, 'first') };
  const homeDir = path.join(base, 'user');
  for (const made of [root, homeDir]) mkdirSync(made);
  for (const [folder, company] of studio ? [['first', 'Team'], ['company-2', 'Studio']] : [['first', 'Team']]) {
    mkdirSync(path.join(root, folder));
    writeFileSync(path.join(root, folder, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company } }));
    writeFileSync(path.join(root, folder, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
    const books = new Db(path.join(root, folder, 'workforce.db')); // whose devices were in it is read there (accounts/signer.ts)
    try { migrate(books); } finally { books.close(); }
  }
  const app = { dataDir: companies.first, companies };
  const logins = profileLogins(app)!;
  const pc = makePc(net, id, { user });
  const store = settings ? new SettingsStore({ bus: pc.h.bus, clock: pc.h.clock, dataDir: app.dataDir }) : undefined;
  const accounts = harness({ app, settings: store, db: pc.h.db, bus: pc.h.bus, accounts: logins, homeDir, realMkdir: true, numbers: pc.numbers });
  accounts.login.codex = false;
  Object.assign(pc.h.services.host, { app });
  Object.assign(pc.h.services, { accounts: accounts.service, paths: { data: app.dataDir, workspace: path.join(root, 'workspace'), accounts: logins, blobs: path.join(root, 'blobs'), resources: root } });
  const watchers = new Map<string, (event: string, name: string) => void>();
  pc.restart({ logins: { platform: 'win32', env: {}, homeDir, watch: (dir, listener) => { watchers.set(dir, listener as never); return quietWatch(); } } });
  const offerDeps: PlanOffersDeps = {
    here: () => ({ app, db: pc.h.db, numbers: pc.numbers }),
    device: (device) => pc.repo.get(device),
    mesh: {
      list: () => pc.repo.list() as unknown as Device[],
      online: (device) => pc.h.services.devices.online(device),
      call: (device, method, params) => pc.h.services.devices.call(device, method, params),
      register: (method, handler) => { pc.handlers.set(method, async (params, from) => handler(params, from, new AbortController().signal)); },
    },
    own: () => accounts.service.ownOffers(),
    use: (key, everyone) => accounts.service.useFound(key, everyone),
    removed: () => accounts.service.removedPlans(),
    removedRows: () => accounts.service.removedRows(),
    takeRemoved: (logins, rows) => accounts.service.takeRemoved(logins, rows),
    now: () => accounts.clock.now(),
  };
  const offers = new PlanOffers(offerDeps);
  accounts.service.setOtherPcs(offers);
  t.after(async () => { // a login that just came is still being checked: first that ends
    await settle();
    pc.detach();
    pc.h.db.close();
    rmSync(base, { recursive: true, force: true, maxRetries: 5 }); // Windows lets go of a file a moment later
  });
  const file = (plan: string) => path.join(accounts.repo.get(plan)?.home ?? path.join(logins, 'claude', plan), '.credentials.json');
  return Object.assign(pc, {
    app, logins, accounts, store, service: accounts.service, offers, offerDeps, homeDir, file,
    /** A plan signed in to in Studio on this PC. */
    studioPlan: (plan: string, refresh: string, signer: 'own' | 'other' = 'own', email = EMAIL, createdAt = 1) => {
      const home = claimHome({ dataDir: path.join(root, 'company-2'), companies }, logins, 'claude', plan, false);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), claudeLogin(refresh, T1));
      writeNote(home, { email, signer });
      const db = new Db(path.join(root, 'company-2', 'workforce.db'));
      try { migrate(db); new AccountRepo(db).save(row(plan, { provider: 'claude', auth: 'cli', home, email, createdAt })); } finally { db.close(); }
    },
    /** A plan signed in to in Team on this PC; it goes to the PCs Team shares it with. */
    teamPlan: (plan: string, refresh: string, { signer = 'own', email = EMAIL, thisPcOnly = true, onlyFor, org, expires = T1 + 5 * HOUR }: { signer?: 'own' | 'unclear'; email?: string; thisPcOnly?: boolean; onlyFor?: Account['onlyFor']; org?: string; expires?: number } = {}) => {
      const home = claimHome(app, logins, 'claude', plan, false);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), claudeLogin(refresh, expires));
      if (org) writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email, organizationUuid: org } }));
      writeNote(home, { email, signer });
      accounts.repo.save(row(plan, { provider: 'claude', auth: 'cli', home, email, thisPcOnly, ...(onlyFor ? { onlyFor } : {}), createdAt: accounts.clock.now() }));
      pc.h.bus.emit('account.upserted', accounts.repo.get(plan)!);
    },
    later: (ms: number) => { accounts.clock.advance(ms); pc.h.clock.advance(ms); },
    login: (plan: string) => { try { return readFileSync(file(plan), 'utf8'); } catch { return undefined; } },
    /** The CLI on this PC renewed the login: its home's watch fires. */
    renew: (plan: string, text: string, at = file(plan)) => { writeFileSync(at, text); watchers.get(path.dirname(at))?.('rename', '.credentials.json'); },
    others: async (): Promise<FoundLogin[]> => ((await accounts.service.detect()).found ?? []).filter((found) => found.where === 'other-device'),
    notMine: async () => (await accounts.service.detect()).notMine,
  });
}

/** Waits until `check` holds, at most `ms`, and fails when it never does (`until` alone gives up in silence). */
export async function soon(check: () => boolean, ms?: number): Promise<void> {
  await until(check, ms);
  assert.ok(check(), `never came: ${check}`);
}

/** Everything under way between the PCs has come to rest: for what must not happen. */
export async function calm(): Promise<void> {
  for (let i = 0; i < 12; i++) { await settle(); await new Promise((done) => setTimeout(done, 20)); }
}
