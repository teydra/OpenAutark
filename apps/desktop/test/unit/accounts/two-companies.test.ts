// A person's own plan in one company and their seat in a team's at the same e-mail address in another, both companies on both
// PCs. One PC has no login of the own plan any more – the person signed it out there, or its CLI emptied the file – when the
// seat is added on the other PC. Here: the seat never ends that sign-out nor runs in the own plan's home, the PC where all
// was right stays so, and only the same plan, added again, ends its sign-out. And one plan used in both companies, whose
// login reaches both at once on the other PC: it lies there in one folder.
// Owns: these assertions and the two PCs they run on. Never: a real CLI, account, login or network; every login is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { claimHome } from '../../../src/runtime/accounts/home-access.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { LOCAL_PROFILE_FILE } from '../../../src/shared/model/companies.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';
import { harness, row } from './harness.ts';
import { calm, claudeLogin, EMAIL, HOUR, T1 } from './plans-rig.ts';

type Test = { after(fn: () => void | Promise<void>): void };
type Provider = 'claude' | 'codex';
const OWN = 'plan-own'; // in Studio
const SEAT = 'plan-seat'; // in Team
const FILE = { claude: '.credentials.json', codex: 'auth.json' } as const;

/** A change in a home gathers half a second before it travels, and what it brings about on the other PC may travel back. */
const travelled = async () => { for (let i = 0; i < 2; i++) { await new Promise((done) => setTimeout(done, 1200)); await calm(); } };
const jwt = (payload: object) => `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.x`;
const codexLogin = (refresh: string, at: number, org: string) => JSON.stringify({
  tokens: { id_token: jwt({ email: EMAIL, sub: 'user-1', 'https://api.openai.com/auth': { chatgpt_user_id: 'user-1', chatgpt_account_id: org } }), access_token: `a-${refresh}`, refresh_token: refresh, account_id: org },
  last_refresh: new Date(at).toISOString(),
});

/** A PC with the companies Team and Studio, each linked to the same company of the other PC by a net of its own. */
function twoCompanies(t: Test, nets: Record<'team' | 'studio', Net>, id: string, provider: Provider) {
  const base = mkdtempSync(path.join(os.tmpdir(), `two-companies-${id}-`));
  const root = path.join(base, 'companies');
  const homeDir = path.join(base, 'user');
  for (const made of [root, homeDir]) mkdirSync(made);
  for (const [folder, company] of [['first', 'Team'], ['company-2', 'Studio']]) {
    mkdirSync(path.join(root, folder));
    writeFileSync(path.join(root, folder, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company } }));
    writeFileSync(path.join(root, folder, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
    const books = new Db(path.join(root, folder, 'workforce.db')); // whose devices were in it is read there (accounts/signer.ts)
    try { migrate(books); } finally { books.close(); }
  }
  const company = (folder: string, net: Net, plan: string, org: string) => {
    const app = { dataDir: path.join(root, folder), companies: { dir: root, first: path.join(root, 'first') } };
    const logins = profileLogins(app)!;
    const pc = makePc(net, id, { user: 1 });
    const accounts = harness({ app, db: pc.h.db, bus: pc.h.bus, accounts: logins, homeDir, realMkdir: true, numbers: pc.numbers });
    accounts.login.codex = false;
    Object.assign(pc.h.services.host, { app });
    Object.assign(pc.h.services, { accounts: accounts.service, paths: { data: app.dataDir, workspace: path.join(root, 'workspace'), accounts: logins, blobs: path.join(root, 'blobs'), resources: root } });
    pc.restart({ logins: { platform: 'win32', env: {}, homeDir } });
    const home = () => accounts.repo.get(plan)?.home;
    return Object.assign(pc, {
      accounts, home,
      token: (): string | undefined => {
        try {
          const json = JSON.parse(readFileSync(path.join(home()!, FILE[provider]), 'utf8'));
          return provider === 'claude' ? json.claudeAiOauth.refreshToken : json.tokens.refresh_token;
        } catch { return undefined; }
      },
      /** Its CLI writes a login, `hours` after the first one. */
      writes: (refresh: string, hours: number, at = home()!) => {
        const time = T1 + hours * HOUR;
        writeFileSync(path.join(at, FILE[provider]), provider === 'claude' ? claudeLogin(refresh, time) : codexLogin(refresh, time, org));
      },
      /** The company's row of the plan on the home `at`, told to the other PC. */
      uses: (at: string) => {
        accounts.repo.save(row(plan, { provider, auth: 'cli', home: at, email: EMAIL, thisPcOnly: true, createdAt: accounts.clock.now() }));
        pc.h.bus.emit('account.upserted', accounts.repo.get(plan)!);
      },
      /** A home for the plan as a sign-in on this PC makes it. */
      claims: () => {
        const at = claimHome(app, logins, provider, plan, false);
        mkdirSync(at, { recursive: true });
        if (provider === 'claude') writeFileSync(path.join(at, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: EMAIL, organizationUuid: org } }));
        writeNote(at, { email: EMAIL, signer: 'own' });
        return at;
      },
    });
  };
  const team = company('first', nets.team, SEAT, 'org-team');
  const studio = company('company-2', nets.studio, OWN, 'org-own');
  t.after(async () => { // a login that just came is still being checked: first that ends
    await settle();
    for (const pc of [team, studio]) pc.detach();
    await new Promise((done) => setTimeout(done, 50));
    for (const pc of [team, studio]) pc.h.db.close();
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  });
  return { team, studio, later: () => { for (const pc of [team, studio]) { pc.accounts.clock.advance(60_000); pc.h.clock.advance(60_000); } } };
}
type Pc = ReturnType<typeof twoCompanies>;

/** The own plan, signed in to in Studio on the laptop (login own1), runs on both PCs. */
async function ownOnBoth(t: Test, provider: Provider) {
  const nets = { team: new Net(), studio: new Net() };
  const [laptop, desk] = [twoCompanies(t, nets, 'laptop', provider), twoCompanies(t, nets, 'desk', provider)];
  const home = laptop.studio.claims();
  laptop.studio.writes('own1', 1, home);
  laptop.studio.uses(home);
  link(laptop.studio, desk.studio);
  await travelled();
  assert.equal(desk.studio.token(), 'own1');
  for (const pc of [laptop, desk]) pc.later();
  return { laptop, desk };
}

/** The person signs the own plan out on the desk; the CLI's logout takes its file. */
async function signOut(desk: Pc, provider: Provider) {
  const home = desk.studio.home()!;
  await desk.studio.accounts.service.logout(OWN);
  rmSync(path.join(home, FILE[provider]), { force: true });
  await travelled();
  assert.notEqual(readNote(home).signedOut, undefined);
}
const logins = (pc: Pc) => [pc.studio.token(), pc.team.token()];
const homes = (pc: Pc) => [pc.studio.home(), pc.team.home()].map((home) => home && path.basename(home));

for (const [provider, known, out] of [['claude', true, true], ['claude', false, true], ['claude', false, false], ['codex', true, true], ['codex', true, false]] as const)
test(`${provider}: the own plan is ${out ? 'signed out' : 'emptied by its CLI'} on the desk${known ? '' : ', which does not know its workspace'}; a seat added on the laptop changes nothing about it`, async (t) => {
  const { laptop, desk } = await ownOnBoth(t, provider);
  if (!known) writeNote(desk.studio.home()!, { who: undefined }); // its login came from a version that did not tell it
  if (out) await signOut(desk, provider);
  else { writeFileSync(path.join(desk.studio.home()!, FILE[provider]), '{}'); await travelled(); }
  for (const pc of [laptop, desk]) pc.later();

  const home = laptop.team.claims();
  laptop.team.writes('seat1', 2, home);
  laptop.team.uses(home);
  link(laptop.team, desk.team);
  await travelled();
  assert.deepEqual(logins(laptop), ['own1', 'seat1']);
  assert.equal(desk.team.token(), 'seat1', 'the seat works on the desk');
  assert.notEqual(desk.studio.token(), 'seat1', 'the own plan there does not run on it');

  laptop.studio.writes('own2', 6);
  await travelled();
  laptop.team.writes('seat2', 7);
  await travelled();
  assert.deepEqual([logins(laptop), homes(laptop)], [['own2', 'seat2'], [OWN, SEAT]], 'the laptop, where all was right, stays right');
  assert.deepEqual(logins(desk), [out ? undefined : 'own2', 'seat2'], out ? 'the own plan stays signed out on the desk' : 'its next renewal signs the own plan in on the desk');
});

/** The folders on that PC that hold `login`; a used-up one may stay behind in a folder no plan runs in any more. */
const folders = (pc: Pc, provider: Provider, login: string) => {
  const dir = path.dirname(pc.studio.home()!);
  return readdirSync(dir).filter((id) => { try { return readFileSync(path.join(dir, id, FILE[provider]), 'utf8').includes(login); } catch { return false; } });
};
/** Both companies run on `login` there, which lies in one folder. */
const oneFolder = (pc: Pc, provider: Provider, login: string, when: string) =>
  assert.deepEqual([logins(pc), new Set(homes(pc)).size, folders(pc, provider, login).length], [[login, login], 1, 1], `${when}: ${homes(pc)}, the login in ${folders(pc, provider, login)}`);

for (const [provider, known, first] of [['claude', true, 'studio'], ['claude', false, 'team'], ['codex', true, 'studio'], ['codex', true, 'team']] as const)
test(`${provider}: a new PC joins both companies at once, ${first} first${known ? '' : ', its workspace unknown'}; the plan they share has one folder there`, async (t) => {
  const nets = { team: new Net(), studio: new Net() };
  const [laptop, desk] = [twoCompanies(t, nets, 'laptop', provider), twoCompanies(t, nets, 'desk', provider)];
  const home = laptop.studio.claims();
  if (!known) rmSync(path.join(home, '.claude.json'));
  laptop.studio.writes('own1', 1, home);
  for (const company of ['studio', 'team'] as const) laptop[company].uses(home);
  await travelled();
  for (const company of first === 'studio' ? ['studio', 'team'] as const : ['team', 'studio'] as const) link(laptop[company], desk[company]);
  await travelled();
  oneFolder(desk, provider, 'own1', 'joined');
  laptop.studio.writes('own2', 6);
  await travelled();
  oneFolder(desk, provider, 'own2', 'renewed on the laptop');
  desk.studio.writes('own3', 12);
  await travelled();
  for (const pc of [laptop, desk]) oneFolder(pc, provider, 'own3', 'renewed on the desk');
});

for (const provider of ['claude', 'codex'] as const)
test(`${provider}: the plan's login on the desk, which cannot tell its workspace, is emptied and the plan then used in the other company too; from its next renewal on it has one folder there`, async (t) => {
  const { laptop, desk } = await ownOnBoth(t, provider);
  if (provider === 'claude') writeNote(desk.studio.home()!, { who: undefined }); // as in the test above; a Codex login never tells it
  writeFileSync(path.join(desk.studio.home()!, FILE[provider]), '{}');
  await travelled();
  for (const pc of [laptop, desk]) pc.later();
  laptop.team.uses(laptop.studio.home()!);
  link(laptop.team, desk.team);
  await travelled();
  assert.equal(desk.team.token(), 'own1', 'it works in the other company at once');
  assert.equal(new Set(homes(desk)).size, 2, 'in a folder of its own, as nothing says yet whose the emptied one is');
  laptop.studio.writes('own2', 6);
  await travelled();
  for (const pc of [laptop, desk]) oneFolder(pc, provider, 'own2', 'renewed on the laptop');
});

test('the same plan, taken into the other company after its sign-out on the desk, is signed in there again', async (t) => {
  const { laptop, desk } = await ownOnBoth(t, 'claude');
  await signOut(desk, 'claude');
  laptop.studio.writes('own2', 6);
  await travelled();
  assert.equal(desk.studio.token(), undefined, 'its renewal alone signs nothing in there');
  for (const pc of [laptop, desk]) pc.later();

  laptop.team.uses(laptop.studio.home()!);
  link(laptop.team, desk.team);
  await travelled();
  assert.deepEqual([logins(laptop), logins(desk)], [['own2', 'own2'], ['own2', 'own2']]);
  assert.equal(desk.team.home(), desk.studio.home(), 'one login, one home');
});
