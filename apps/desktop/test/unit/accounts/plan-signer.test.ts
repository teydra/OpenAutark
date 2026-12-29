// Whose plan is offered in a person's other companies (accounts/signer.ts, cli-homes.ts shared): only a login the person signed
// in to themselves. One a colleague shares with a company works there on the person's PC, and is offered nowhere else – by the
// mark of who signed in, and for a login from before that mark by whether another user's PC ever belonged to the company that
// made it. A CLI's default home follows the same rule. "Own" is written last and on proof: a sign-in that ended with the file
// its CLI left, only on the person's devices; a stop, a crash, a login written meanwhile or a note that cannot be written
// takes the offer away.
// Owns: these assertions only. Never: a real CLI, account or login; every login here is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { claimDefault, claimHome, ownsDefault } from '../../../src/runtime/accounts/home-access.ts';
import { disown, markAgain, offersDefault, PC_WORD, SignerMarks, signerOf, takeArrived, type Here } from '../../../src/runtime/accounts/signer.ts';
import { readNote, writeNote } from '../../../src/runtime/accounts/cli-homes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { profileLogins } from '../../../src/runtime/root/profiles.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { LOCAL_PROFILE_FILE, REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { harness, row } from './harness.ts';

const login = (refresh: string) => JSON.stringify({ claudeAiOauth: { accessToken: `a-${refresh}`, refreshToken: refresh, expiresAt: 1_793_900_000_000, scopes: [], subscriptionType: 'max' } });

const lena = { user: 1, device: 'lena-pc', key: 'key-lena-pc' };
const laptop = { user: 1, device: 'lena-laptop', key: 'key-lena-laptop' };
const max = 'key-max-pc';
/** A device list with Lena's PC (this one), laptop and phone, and Max's. */
const numbers = {
  self: () => lena, device: () => lena,
  deviceByRef: (ref: string) => (ref === laptop.device ? laptop : ref === 'lena-phone' ? { ...lena, device: ref, key: 'key-lena-phone' } : ref.startsWith('max') ? { user: 2, device: ref, key: `key-${ref}` } : undefined),
  deviceByKey: (key: string) => (key === lena.key ? lena : key === laptop.key ? laptop : key.startsWith('key-max') ? { user: 2, device: 'max-pc', key } : undefined),
} as never;
const marks = (here: Here) => new SignerMarks({ numbers, ...here, now: () => 1, stopped: () => false, again: () => undefined });

/** One person's PC with two companies, `work` (where plans are made or arrive) and `side` (which looks for offers). */
function pc(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'plan-signer-'));
  const work = path.join(root, 'first');
  const side = path.join(root, 'company-2');
  const companies = { dir: root, first: work };
  for (const [folder, company] of [[work, 'Work'], [side, 'Side']]) {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ profile: { name: 'Lena', company } }));
    writeFileSync(path.join(folder, LOCAL_PROFILE_FILE), '{"id":"legacy"}');
  }
  const db = new Db(path.join(work, 'workforce.db'));
  migrate(db);
  const other = new Db(path.join(side, 'workforce.db'));
  try { migrate(other); } finally { other.close(); }
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); }); // Windows removes no folder with an open database
  let number = 0;
  const app = { dataDir: work, companies };
  const accounts = profileLogins(app)!;
  const homeDir = path.join(root, 'user');
  return {
    db, app, side, homeDir,
    /** The login in Claude Code's default home, and the note that says whose it is. */
    defaultLogin: path.join(homeDir, '.claude', '.credentials.json'), defaultNote: path.join(root, '.profiles', 'defaults', 'claude'),
    /** A plan of `work` on Claude Code's default home. */
    onDefault: () => {
      mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
      writeFileSync(path.join(homeDir, '.claude', '.credentials.json'), login('default'));
      assert.equal(claimDefault(app, 'claude'), true);
      return new AccountRepo(db).save(row('default', { provider: 'claude', auth: 'cli', detected: true }));
    },
    /** Another user's (or this person's own) device in the list of `work`. */
    device: (id: string, user: number | null, { self = 0, removed = null as number | null, kind = 'pc' } = {}) =>
      db.run('INSERT INTO devices (id, name, kind, role, fingerprint, public_key, status, self, paired_at, revoked_at, n, user_n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, id, kind, 'peer', `fp-${id}`, `key-${id}`, 'offline', self, 1, removed, ++number, user]),
    /** A plan of `work`: signed in here, or `synced` – it came from a linked PC. */
    plan: (id: string, synced = false, createdLater = 0) => {
      const home = claimHome(app, accounts, 'claude', id, synced);
      mkdirSync(home, { recursive: true });
      writeFileSync(path.join(home, '.credentials.json'), login(id));
      writeNote(home, { email: `${id}@example.com` });
      new AccountRepo(db).save(row(id, { provider: 'claude', auth: 'cli', home, email: `${id}@example.com`, ...(createdLater ? { createdAt: Math.round(statSync(home).birthtimeMs) + createdLater } : {}) }));
      return home;
    },
    offered: async () => {
      const there = { dataDir: side, companies };
      const h = harness({ app: there, accounts: profileLogins(there)!, homeDir });
      h.login.codex = false;
      return (await h.service.detect()).found?.map((found) => found.key).sort();
    },
  };
}

test('a plan a colleague signed in to and shares with the company is not offered in the person\'s other company; their own is', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('max-pc', 2);
  writeNote(plan('own'), { signer: 'own' });
  plan('unmarked');
  plan('max', true);
  assert.deepEqual(await offered(), ['claude:own'], 'Max\'s plan arrived from his PC and works in that company; one without a mark may be his too, made here or not');
});

test('the mark of who signed in decides, whatever the company looks like', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('max-pc', 2);
  writeNote(plan('mine', true), { signer: 'own' }); // signed in on another PC of hers
  writeNote(plan('his'), { signer: 'other' });
  writeNote(plan('running'), { signer: 'open' });
  writeNote(plan('older'), { signer: 'unclear' });
  assert.deepEqual(await offered(), ['claude:mine']);
});

test('without a mark, a plan is the person\'s own only when it was made here and no other user\'s device ever was in the company', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  device('lena-laptop', 1);
  plan('laptop', true);
  plan('here');
  assert.deepEqual(await offered(), ['claude:here'], 'one that came from a PC may be anybody\'s: whose PC sent it is not known any more');
  device('max-phone', 2, { kind: 'phone', removed: 5 });
  assert.deepEqual(await offered(), [], 'Max may have finished that sign-in on his phone, which is gone by now');
});

test('a finished sign-in makes the plan the person\'s own; a stopped one leaves it as it was; while it runs it is nobody\'s', async (t) => {
  const { db, app, plan } = pc(t);
  const home = plan('shared', true);
  writeNote(home, { signer: 'other' });
  const h = harness({ app, db, accounts: profileLogins(app)! });
  await h.service.login('shared');
  await h.settle();
  assert.equal(readNote(home).signer, 'open');
  h.signIns.at(-1)!.child.exit(1);
  await h.settle();
  assert.equal(readNote(home).signer, 'other', 'closed without signing in: the colleague\'s login is still there');
  await h.service.login('shared');
  await h.settle();
  h.signIns.at(-1)!.child.exit(0);
  await h.settle();
  assert.equal(readNote(home).signer, 'other', 'it ended well and wrote no login: the one here is still the colleague\'s');
  await h.service.login('shared');
  await h.settle();
  writeFileSync(path.join(home, '.credentials.json'), login('lena'));
  h.signIns.at(-1)!.child.exit(0);
  await h.settle();
  assert.equal(readNote(home).signer, 'own');
  assert.deepEqual([readNote(home).was, readNote(home).stamp, readNote(home).pid], [undefined, undefined, undefined]);
});

test('a plan of a company that is gone is not taken for the person\'s own because another company adopted it', async (t) => {
  const { device, plan, offered } = pc(t);
  device('lena-pc', 1, { self: 1 });
  plan('adopted', false, 60_000); // its home is a minute older than its row: some other company made it
  plan('made', false, 1000);
  assert.deepEqual(await offered(), ['claude:made']);
});

test('a removed company that cannot be read any more takes back what nobody marked', async (t) => {
  const { device, plan, offered, side } = pc(t);
  device('lena-pc', 1, { self: 1 });
  plan('made');
  assert.deepEqual(await offered(), ['claude:made']);
  const gone = path.join(path.dirname(side), 'company-3');
  mkdirSync(gone);
  writeFileSync(path.join(gone, REMOVED_FILE), '{}');
  assert.deepEqual(await offered(), [], 'it may have had other users, and may have run this plan');
});

test('a stopped sign-in gives the mark back only for the very file of before', async (t) => {
  const { db, app, plan, onDefault, defaultLogin, defaultNote, homeDir } = pc(t);
  const home = plan('mine');
  writeNote(home, { signer: 'own' });
  onDefault();
  const h = harness({ app, db, accounts: profileLogins(app)!, homeDir });
  for (const [id, file, note] of [['mine', path.join(home, '.credentials.json'), home], ['default', defaultLogin, defaultNote]]) {
    mkdirSync(note, { recursive: true });
    writeNote(note, { signer: 'own' });
    await h.service.login(id);
    await h.settle();
    assert.equal(readNote(note).signer, 'open', `${id}: withdrawn while it runs`);
    h.signIns.at(-1)!.child.exit(1);
    await h.settle();
    assert.equal(readNote(note).signer, 'own', `${id}: nothing was written`);
    await h.service.login(id);
    await h.settle();
    writeFileSync(file, login('max')); // Max signed in from his phone, then the window was closed
    h.signIns.at(-1)!.child.exit(1);
    await h.settle();
    assert.equal(readNote(note).signer, 'unclear', `${id}: another login lies there`);
  }
  assert.equal(offersDefault(app, 'claude'), false);
  assert.equal(ownsDefault(app, 'claude'), true, 'it still runs here, for this company');
});

test('a login in a CLI\'s default home without a mark is offered only while no other user\'s device ever was in a company that runs it', (t) => {
  const { app, db, device, onDefault, defaultNote } = pc(t);
  device('lena-pc', 1, { self: 1 });
  onDefault();
  assert.equal(offersDefault(app, 'claude'), true);
  device('nobody-knows', null, { removed: 5 });
  assert.equal(offersDefault(app, 'claude'), false, 'a device whose user is not known is not hers');
  db.run("DELETE FROM devices WHERE id = 'nobody-knows'");
  device('max-pc', 2, { removed: 5 });
  assert.equal(offersDefault(app, 'claude'), false, 'his PC may have brought this login, long before there was a mark');
  claimDefault(app, 'claude');
  assert.equal(offersDefault(app, 'claude'), false, 'one more plan here says nothing about whose login it is');
  new AccountRepo(db).remove('default');
  assert.equal(offersDefault(app, 'claude'), false, 'the plan is gone, its login is not');
  mkdirSync(defaultNote, { recursive: true });
  writeNote(defaultNote, { signer: 'own' });
  assert.equal(offersDefault(app, 'claude'), true, 'her own sign-in settles it');
});

test('a Codex plan that takes the default home\'s login takes over whose it is', (t) => {
  const { db, app, homeDir, defaultNote } = pc(t);
  const auth = (refresh: string, at: string) => JSON.stringify({ tokens: { refresh_token: refresh, account_id: 'acct_A' }, last_refresh: at });
  const codexNote = path.join(path.dirname(defaultNote), 'codex');
  mkdirSync(path.join(homeDir, '.codex'), { recursive: true });
  mkdirSync(codexNote, { recursive: true });
  writeFileSync(path.join(homeDir, '.codex', 'auth.json'), auth('r1', '2026-11-10T00:00:00Z'));
  assert.equal(claimDefault(app, 'codex'), true);
  const accounts = profileLogins(app)!;
  const homes = (harness({ app, db, accounts, homeDir }).service as unknown as { homes: { retake(account: object): boolean } }).homes;
  for (const [signer, taken] of [['other', 'unclear'], ['own', 'own']] as const) {
    writeNote(codexNote, { signer });
    const home = claimHome(app, accounts, 'codex', `from-${signer}`, false);
    mkdirSync(home, { recursive: true });
    writeNote(home, { signer: 'own' });
    assert.equal(homes.retake({ provider: 'codex', home, detected: true }), true);
    assert.equal(readNote(home).signer, taken, `the default home holds a login marked "${signer}"`);
    assert.equal(homes.retake({ provider: 'codex', home, detected: true }), false, 'nothing newer there');
    assert.equal(readNote(home).signer, taken);
  }
});

test('a login from another user\'s PC never becomes the person\'s own by the key it names', async (t) => {
  const { app, db, plan, defaultNote } = pc(t);
  const here = { app, db, numbers };
  const says = async (from: string, signer: string | undefined, same: boolean, before?: 'own' | 'other') => {
    const id = [from, signer, same, before].join('-');
    const answers: unknown[] = [];
    for (const home of [plan(id), undefined]) { // a home of its own and the CLI's default one
      const note = home ?? defaultNote;
      mkdirSync(note, { recursive: true });
      writeNote(note, { signer: before });
      await takeArrived(here, { id, provider: 'claude', home }, { signer, from }, same, 1, async () => { assert.equal(readNote(note).signer, 'unclear', 'nobody\'s until it is there'); }, async () => true);
      answers.push(readNote(note).signer);
    }
    assert.equal(answers[0], answers[1]);
    return answers[0];
  };
  assert.equal(await says(max, lena.key, false, 'own'), 'other', 'Max\'s PC sends another login and names Lena\'s PC');
  assert.equal(await says(max, lena.key, true, 'other'), 'other');
  assert.equal(await says(max, lena.key, true, 'own'), 'own', 'the very login she signed in to, back from his PC');
  assert.equal(await says(laptop.key, lena.key, false), 'own');
  assert.equal(await says(laptop.key, max, false, 'own'), 'other');
  assert.equal(await says(laptop.key, undefined, false, 'own'), 'unclear', 'her own PC with an older version names nobody');
  assert.equal(await says(max, undefined, false, 'own'), 'other');
  assert.equal(await says(laptop.key, undefined, true, 'own'), 'own');
});

test('a PC the person called "Not mine" counts as somebody else\'s, whatever the devices list says: nothing it sends is theirs', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const at = { id: 'mine', provider: 'claude' as const, home: plan('mine') };
  const word = (mine: boolean) => new KvRepo(db).set(PC_WORD, laptop.key, mine, 1);
  const arrives = async (signer: string | undefined, from: string, before: 'own' | 'other') => {
    writeNote(at.home, { signer: before });
    await takeArrived(here, at, { signer, from }, false, 1, async () => undefined, async () => true);
    return readNote(at.home).signer;
  };
  const again = (signer: string, from: string, before: 'own' | 'other') => {
    writeNote(at.home, { signer: before });
    markAgain(here, at, { signer, from }, 1);
    return readNote(at.home).signer;
  };
  for (const mine of [undefined, true]) {
    if (mine) word(mine);
    assert.deepEqual([await arrives(laptop.key, laptop.key, 'other'), again(laptop.key, laptop.key, 'other')], ['own', 'own'], `the list says hers, she said ${mine}`);
  }
  word(false);
  assert.equal(await arrives(laptop.key, laptop.key, 'own'), 'other');
  assert.equal(await arrives(lena.key, laptop.key, 'own'), 'other', 'it names her PC');
  assert.equal(await arrives(undefined, laptop.key, 'own'), 'other', 'an older version there names nobody');
  assert.equal(await arrives(laptop.key, lena.key, 'own'), 'other', 'her own PC passes on what was signed in there');
  assert.equal(again(lena.key, laptop.key, 'other'), 'other', 'the same login once more does not make it hers');
  assert.equal(again(laptop.key, lena.key, 'own'), 'other');
  const { hooks } = marks(here);
  hooks.signing(at);
  writeFileSync(path.join(at.home, '.credentials.json'), login('with-help-from-there'));
  hooks.exited(at);
  hooks.signed(at, true, [laptop.device, undefined]);
  assert.equal(readNote(at.home).signer, 'other', 'it took part in the sign-in');
});

test('"Not mine" takes back what was signed in on that PC, also under a sign-in that runs; every other mark stays', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const at = (id: string) => ({ id, provider: 'claude' as const, home: plan(id) });
  const [there, waiting, here2, his] = ['there', 'waiting', 'here', 'his'].map(at);
  const arrives = (to: typeof there, key: string) => takeArrived(here, to, { signer: key, from: key }, false, 1, async () => undefined, async () => true);
  await arrives(there, laptop.key);
  await arrives(waiting, laptop.key);
  await arrives(here2, lena.key);
  await arrives(his, max);
  const { hooks } = marks(here);
  hooks.signing(waiting);
  new KvRepo(db).set(PC_WORD, laptop.key, false, 1);
  disown(here, laptop.key, 1);
  const says = () => [there, waiting, here2, his].map(({ home }) => readNote(home).signer);
  assert.deepEqual(says(), ['other', 'open', 'own', 'other']);
  assert.deepEqual([signerOf(here, there), signerOf(here, here2), signerOf(here, his)], [laptop.key, lena.key, max], 'each still travels with where it was signed in');
  hooks.signed(waiting, false, []);
  assert.deepEqual(says(), ['other', 'other', 'own', 'other'], 'closed without signing in: the login of that PC is still there');
});

test('a login from another PC is hers only once it lies there; one that fails halfway, is replaced or meets a sign-in is not', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const home = plan('mine');
  const at = { id: 'mine', provider: 'claude' as const, home };
  const arrived = { signer: lena.key, from: laptop.key };
  const nothing = async () => undefined;
  writeNote(home, { signer: 'own' });
  await assert.rejects(takeArrived(here, at, arrived, true, 1, async () => { throw new Error('disk full'); }, async () => true));
  assert.equal(readNote(home).signer, 'unclear');
  await takeArrived(here, at, arrived, true, 1, nothing, async () => false);
  assert.equal(readNote(home).signer, 'unclear', 'something else lies there by now');
  writeNote(home, { signer: 'own' });
  await takeArrived(here, at, { signer: undefined, from: laptop.key }, true, 1, nothing, async () => false);
  assert.equal(readNote(home).signer, 'unclear', 'the same with a PC that names nobody yet');
  await takeArrived(here, at, arrived, true, 1, nothing, async () => { marks(here).hooks.signing(at); return true; });
  assert.equal(readNote(home).signer, 'open', 'a sign-in that began meanwhile says whose it is');
  let put = false;
  await assert.rejects(takeArrived(here, at, arrived, true, 1, async () => { put = true; }, async () => true), /sign-in/);
  assert.equal(put, false, 'it waits for the end of the sign-in');
  assert.equal(signerOf(here, at), 'other', 'and no login leaves as hers meanwhile');
});

test('a login on its way when a sign-in begins is not taken for what that sign-in wrote', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const at = { id: 'mine', provider: 'claude' as const, home: plan('mine') };
  const file = path.join(at.home, '.credentials.json');
  const { hooks } = marks(here);
  writeNote(at.home, { signer: 'own' });
  await takeArrived(here, at, { signer: max, from: max }, false, 1, async () => { hooks.signing(at); writeFileSync(file, login('max-with-another-size')); }, async () => true);
  hooks.exited(at);
  hooks.signed(at, true, [undefined]);
  assert.equal(readNote(at.home).signer, 'unclear', 'its CLI ended well and wrote nothing: the login is Max\'s');
});

test('a CLI that only renews the login it found does not make it the person\'s', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const at = { id: 'mine', provider: 'claude' as const, home: plan('mine') };
  const write = (refresh: string, more = '') => writeFileSync(path.join(at.home, '.credentials.json'), login(refresh) + more);
  const { hooks } = marks(here);
  const renewed = (more: string) => { write('max', more); hooks.exited(at); hooks.signed(at, true, [undefined], false); return readNote(at.home).signer; };
  write('max');
  writeNote(at.home, { signer: 'other' });
  hooks.signing(at);
  assert.equal(renewed(' '), 'other');
  write('mine');
  writeNote(at.home, { signer: 'own' });
  hooks.signing(at); // Max's, from his phone: it wrote his login, then she began one of her own
  write('max');
  hooks.signing(at);
  assert.equal(renewed('    '), 'unclear'); // two spaces more would be as long as "mine": written in the same clock tick, the file looks untouched
  write('mine');
  writeNote(at.home, { signer: 'own' });
  await takeArrived(here, at, { signer: max, from: max }, false, 1, async () => { hooks.signing(at); write('max'); }, async () => true);
  assert.equal(renewed('   '), 'unclear', 'his login was on its way when she began');
});

test('two companies here that take a login for one home at the same time never leave the last one under the other\'s mark', async (t) => {
  const { app, db, plan } = pc(t);
  const here = { app, db, numbers };
  const at = { id: 'mine', provider: 'claude' as const, home: plan('mine') };
  const file = path.join(at.home, '.credentials.json');
  const lies = (text: string) => async () => readFileSync(file, 'utf8') === text;
  const [hers, his] = [login('hers'), login('max')];
  const take = (text: string, signer: string, from: string, between: () => Promise<void> = async () => undefined) =>
    takeArrived(here, at, { signer, from }, false, 1, async () => { await between(); writeFileSync(file, text); }, lies(text));
  await take(his, max, max, () => take(hers, lena.key, laptop.key)); // hers is there and marked, then his lands
  assert.equal(readNote(at.home).signer, 'other');
  for (const signer of [lena.key, undefined]) { // undefined: her PC with an older version, and the login that was here
    writeNote(at.home, { signer: 'own' });
    let looks = 0;
    await takeArrived(here, at, { signer, from: laptop.key }, true, 1, async () => writeFileSync(file, hers), async () => {
      const there = await lies(hers)();
      if (++looks === 1) writeFileSync(file, his); // his lands right after the look
      return there;
    });
    assert.equal(readNote(at.home).signer, 'unclear');
  }
});

test('one home takes one sign-in at a time, whichever company here starts it', (t) => {
  const { app, db, side, plan } = pc(t);
  const at = { id: 'mine', provider: 'claude' as const, home: plan('mine') };
  const first = marks({ app, db }).hooks;
  const second = marks({ app: { ...app, dataDir: side }, db }).hooks;
  first.signing(at);
  assert.throws(() => second.signing(at), { code: 'conflict' });
  second.signed(at, false, []); // sign-in.ts says so after a start that failed
  assert.equal(readNote(at.home).signer, 'open', 'the first one still runs');
  first.signed(at, false, []);
  second.signing(at);
  assert.equal(readNote(at.home).signer, 'open');
});

test('the end of a terminal window does not say that anybody signed in, where no file tells', (t) => {
  const { app, db, defaultNote } = pc(t);
  const at = { id: 'kimi', provider: 'kimi-cli' as const, home: undefined };
  const note = path.join(path.dirname(defaultNote), 'kimi-cli');
  mkdirSync(note, { recursive: true });
  const { hooks } = marks({ app, db });
  const ended = (signer: 'own' | 'other' | undefined, told: boolean) => {
    writeNote(note, { signer });
    hooks.signing(at);
    hooks.exited(at);
    hooks.signed(at, true, [undefined], told);
    return readNote(note).signer;
  };
  assert.equal(ended('other', false), 'other', 'closed again: Max\'s sign-in is still there');
  assert.equal(ended('own', false), 'own');
  assert.equal(ended(undefined, false), undefined);
  assert.equal(ended('other', true), 'own', 'the CLI itself ended signed in');
  writeNote(note, { signer: 'own' });
  hooks.signing(at); // Max's, from his phone: replaced before its end was known
  hooks.signing(at);
  hooks.signed(at, true, [undefined], false);
  assert.equal(readNote(note).signer, 'unclear');
});

test('without a mark that can be written there is no login and no sign-in', async (t) => {
  const { app, db, plan } = pc(t);
  const home = plan('locked');
  rmSync(path.join(home, '.autark-login.json'), { force: true });
  mkdirSync(path.join(home, '.autark-login.json')); // no note can be written there
  let put = false;
  await assert.rejects(takeArrived({ app, db, numbers }, { id: 'locked', provider: 'claude', home }, { signer: max, from: max }, false, 1, async () => { put = true; }, async () => true), /cannot be written/);
  assert.equal(put, false, 'Max\'s login would lie there under the mark of before');
  const h = harness({ app, db, accounts: profileLogins(app)! });
  await assert.rejects(h.service.login('locked'), { code: 'unavailable' });
  assert.equal(h.signIns.length, 0);
});

test('a sign-in is the person\'s only when every device that took part is theirs and the file is the one its CLI left', (t) => {
  const { db, app, plan } = pc(t);
  const account = { id: 'made', provider: 'claude' as const, home: plan('made') };
  const { hooks } = marks({ db, app });
  let count = 0;
  const finished = (devices: Array<string | undefined>, late?: string) => {
    hooks.signing(account);
    writeFileSync(path.join(account.home, '.credentials.json'), login(`new-${'x'.repeat(++count)}`));
    hooks.exited(account);
    if (late) writeFileSync(path.join(account.home, '.credentials.json'), late);
    hooks.signed(account, true, devices);
    return readNote(account.home).signer;
  };
  assert.equal(finished(['unknown-phone']), 'other');
  assert.equal(finished(['lena-phone']), 'own');
  assert.equal(finished(['max-phone', 'lena-phone']), 'other', 'he opened the page, she typed the code: whose account it is nobody can tell');
  assert.equal(finished(['lena-phone', undefined]), 'own');
  assert.equal(finished([undefined]), 'own', 'at this PC');
  assert.equal(finished([]), 'unclear', 'nobody is known to have taken part');
  assert.equal(finished([undefined], login('somebody-elses-longer-one')), 'unclear', 'another login was written before the check ended');
  const nobody = marks({ db, app, numbers: { self: () => undefined, device: () => undefined, deviceByKey: () => undefined, deviceByRef: () => ({ device: 'x' }) } as never }).hooks;
  nobody.signing(account);
  writeFileSync(path.join(account.home, '.credentials.json'), login('one-more-with-another-size'));
  nobody.exited(account);
  nobody.signed(account, true, ['x']);
  assert.equal(readNote(account.home).signer, 'other', 'two unknown users are not one person');
});

test('a crash during a sign-in leaves the mark of before, unless a new login was written', (t) => {
  const { app, db, plan, onDefault, defaultLogin, defaultNote, homeDir } = pc(t);
  const same = { id: 'same', provider: 'claude' as const, home: plan('same') };
  const newer = { id: 'newer', provider: 'claude' as const, home: plan('newer') };
  const here = { app, db, homeDir };
  for (const account of [same, newer]) { writeNote(account.home, { signer: 'own' }); marks(here).hooks.signing(account); assert.equal(readNote(account.home).signer, 'open'); }
  writeFileSync(path.join(newer.home, '.credentials.json'), login('somebody-elses'));
  marks(here).recover([same, newer]);
  assert.equal(readNote(same.home).signer, 'own');
  assert.equal(readNote(newer.home).signer, 'unclear', 'who finished it is not known: offered nowhere until the next sign-in');

  const plain = onDefault();
  mkdirSync(defaultNote, { recursive: true });
  writeNote(defaultNote, { signer: 'own' });
  marks(here).hooks.signing(plain);
  marks({ ...here, app: { ...app, dataDir: path.join(path.dirname(app.dataDir), 'company-2') } }).recover([plain]);
  assert.equal(readNote(defaultNote).signer, 'open', 'the sign-in of another company here still runs');
  writeFileSync(defaultLogin, login('somebody-elses'));
  marks(here).recover([plain]);
  assert.equal(readNote(defaultNote).signer, 'unclear');
  assert.equal(existsSync(path.join(path.dirname(defaultLogin), '.autark-login.json')), false, 'nothing is written into the CLI\'s own folder');
  assert.equal(readFileSync(defaultLogin, 'utf8'), login('somebody-elses'));
});
