// 24.12.2026: the session logs a removed company left in this PC's shared logins go two weeks after it went to the recycle bin
// (agents/removed-logs.ts) – and nobody else's ever do. First the mistaken identities: a number given again, company-1 beside
// company-10, a missing folder without a record, a company put back, another folder with the same lossy name, a transcript that
// names another place, a login found on this PC. Then what goes wrong: a file held open, a stop in the middle, a clock set back.
// Real files in a temp folder. Owns: these assertions only. Never a real login or transcript.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fsp, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import * as path from 'node:path';
import { removedLogs, WAIT_MS } from '../../../src/runtime/agents/removed-logs.ts';
import { BINNED_FILE } from '../../../src/shared/model/companies.ts';
import { account } from '../engines/fakes.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 24, 12);
const folderName = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, '-');
const FOREVER = Number.MAX_SAFE_INTEGER;

/** A PC whose company-3 is open and whose logins hold what company-2 left; `went`: days since it went to the bin (null: no record). */
function world(t: TestContext, went: number | null = 20) {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-removed-logs-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const clock = { at: NOW, now: () => clock.at };
  const companies = { first: path.join(root, 'Autark'), dir: path.join(root, 'Autark Companies') };
  const home = path.join(companies.dir, 'logins', 'claude', 'acc_c');
  const own = account({ id: 'acc_c', provider: 'claude', home });
  const accounts = [own];
  mkdirSync(path.join(companies.dir, 'company-3', 'workspace'), { recursive: true });
  mkdirSync(path.join(home, 'projects'), { recursive: true });
  const record = (list: unknown[]) => writeFileSync(path.join(companies.dir, BINNED_FILE), JSON.stringify(list));
  if (went !== null) record([{ folder: 'company-2', at: NOW - went * DAY - 5000, gone: NOW - went * DAY }]);
  const step = removedLogs({ clock: clock as any, companies: () => companies, accounts: () => accounts });

  /** One session of a turn that ran in `cwd`, last written `days` ago; answers its project folder. */
  const put = (cwd: string, days: number, o: { home?: string; says?: string | null; folder?: string } = {}) => {
    const folder = path.join(o.home ?? home, 'projects', o.folder ?? folderName(cwd));
    const ref = randomUUID();
    const says = o.says === undefined ? cwd : o.says;
    const beside = path.join(folder, ref, 'subagents');
    mkdirSync(beside, { recursive: true });
    writeFileSync(path.join(beside, 'agent-1.jsonl'), '{}\n');
    writeFileSync(path.join(folder, `${ref}.jsonl`), `{"type":"mode"}\n${says === null ? '{"type":"user"}' : JSON.stringify({ type: 'user', text: 'a "cwd":"C:\\\\elsewhere" in a text', cwd: says })}\n`);
    age(folder, days);
    return folder;
  };
  return { root, clock, companies, home, accounts, record, step, put, cwd: (id: string, ...more: string[]) => path.join(companies.dir, id, 'workspace', ...more) };
}

/** Everything in `dir` was last written `days` ago. */
function age(dir: string, days: number): void {
  const at = new Date(NOW - days * DAY);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) age(path.join(dir, entry.name), days);
    else utimesSync(path.join(dir, entry.name), at, at);
  }
  utimesSync(dir, at, at);
}

test('two weeks after a company went to the bin its session logs go, in every login of this company, and nothing else in it', async (t) => {
  const w = world(t);
  const second = path.join(w.companies.dir, 'logins', 'claude', 'acc_d');
  w.accounts.push(account({ id: 'acc_d', provider: 'claude', home: second }));
  const gone = [w.put(w.cwd('company-2'), 21), w.put(path.join(w.companies.dir, 'company-2', 'agents', 'agt_1'), 40), w.put(w.cwd('company-2'), 30, { home: second })];
  w.put(w.cwd('company-2'), 25, { says: null }); // one that names no folder, among others that do
  const stays = [w.put(w.cwd('company-3'), 90), w.put(path.join(w.root, 'my project'), 90)];
  writeFileSync(path.join(w.home, 'settings.json'), '{}');
  assert.equal(await w.step.run(FOREVER), 3);
  for (const folder of gone) assert.ok(!existsSync(folder), folder);
  for (const folder of stays) assert.ok(existsSync(folder), folder);
  assert.deepEqual(readdirSync(path.join(second, 'projects')), []);
  assert.ok(existsSync(path.join(w.home, 'settings.json')));
  assert.equal(await w.step.run(FOREVER), 0, 'a second round finds nothing');
});

test('mistaken identity: company-1 is not company-10, nor a folder whose name only begins the same', async (t) => {
  const w = world(t);
  w.record([{ folder: 'company-1', at: NOW - 30 * DAY }]);
  mkdirSync(w.cwd('company-10'), { recursive: true });
  const stays = [w.put(w.cwd('company-10'), 60), w.put(path.join(w.companies.dir, 'company-1x', 'workspace'), 60)];
  const gone = w.put(w.cwd('company-1'), 60);
  assert.equal(await w.step.run(FOREVER), 1);
  for (const folder of stays) assert.ok(existsSync(folder), folder);
  assert.ok(!existsSync(gone));
});

test('the name must match too, even with a transcript of the removed company: no longer number or cut name', async (t) => {
  const w = world(t);
  w.record([{ folder: 'company-1', at: NOW - 30 * DAY }]);
  const cwd = w.cwd('company-1');
  const longer = w.put(w.cwd('company-10'), 40, { says: cwd });
  const cut = w.put(cwd, 40, { folder: folderName(cwd).padEnd(200, '-') });
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(longer) && existsSync(cut));
});

test('the number was given again while the session was read', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  const open = fsp.open;
  t.mock.method(fsp, 'open', (async (file: string, flags: string) => {
    mkdirSync(path.join(w.companies.dir, 'company-2'), { recursive: true });
    return open(file, flags);
  }) as never);
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(folder) && existsSync(path.join(w.companies.dir, 'company-2')));
});

test('a transcript that is a link is never opened, not even beside a known one', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  const link = path.join(folder, 'linked.jsonl');
  symlinkSync(w.root, link, 'junction');
  const at = new Date(NOW - 40 * DAY);
  utimesSync(folder, at, at);
  w.clock.at = Math.max(NOW, Date.now()) + 40 * DAY;
  w.record([{ folder: 'company-2', at: w.clock.at - 20 * DAY }]);
  const opens = t.mock.method(fsp, 'open').mock;
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(!opens.calls.some((call) => String(call.arguments[0]) === link));
  assert.ok(existsSync(folder));
});

test('mistaken identity: a number given again – the new company-2 keeps everything of that name', async (t) => {
  const w = world(t);
  mkdirSync(path.join(w.companies.dir, 'company-2'), { recursive: true }); // it only just began: no workspace yet
  const folder = w.put(w.cwd('company-2'), 40);
  const deeper = w.put(w.cwd('company-2', 'old'), 40);
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(folder) && existsSync(deeper));
});

test('mistaken identity: a number given again whose folder is away now – written after the first one went, so it stays', async (t) => {
  const w = world(t, 60);
  const folder = w.put(w.cwd('company-2'), 90);
  const same = w.put(w.cwd('company-2', 'same'), 60); // the exact moment it went is too late too
  const later = path.join(folder, `${randomUUID()}.jsonl`);
  writeFileSync(later, `${JSON.stringify({ cwd: w.cwd('company-2') })}\n`);
  utimesSync(later, new Date(NOW - 50 * DAY), new Date(NOW - 50 * DAY)); // the new company-2, taken away without the app
  utimesSync(folder, new Date(NOW - 90 * DAY), new Date(NOW - 90 * DAY));
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(folder) && existsSync(same));
});

test('mistaken identity: a missing folder is no removal – no record, a record of another company, one put back, a damaged list', async (t) => {
  const w = world(t, null);
  const folder = w.put(w.cwd('company-2'), 90);
  assert.ok(!existsSync(path.join(w.companies.dir, BINNED_FILE)));
  assert.equal(await w.step.run(FOREVER), 0, 'no record at all: moved, or its drive is away');
  w.record([]);
  assert.equal(await w.step.run(FOREVER), 0, 'put back from the bin: its record went');
  w.record([{ folder: 'company-5', at: NOW - 60 * DAY }, { folder: '../company-2', at: NOW - 60 * DAY }, { folder: 'company-2', at: '1' }, null]);
  assert.equal(await w.step.run(FOREVER), 0);
  writeFileSync(path.join(w.companies.dir, BINNED_FILE), '[{"folder":"company-2","at":1');
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(folder));
});

test('mistaken identity: put back under another name, or a link to a drive that is away – anything that could be it keeps it', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  for (const name of ['company-2 old', 'Company-2', 'company 2']) {
    mkdirSync(path.join(w.companies.dir, name));
    assert.equal(await w.step.run(FOREVER), 0, name);
    rmSync(path.join(w.companies.dir, name), { recursive: true });
  }
  const link = path.join(w.companies.dir, 'company-2');
  symlinkSync(path.join(w.root, 'away'), link, 'junction');
  assert.equal(await w.step.run(FOREVER), 0, 'a link that leads nowhere now');
  assert.ok(existsSync(folder));
  rmSync(link, { recursive: true, force: true });
  assert.equal(await w.step.run(FOREVER), 1);
});

test('mistaken identity: a living folder elsewhere that Claude names the same keeps it', async (t) => {
  const w = world(t);
  const twin = path.join(w.root, 'Autark-Companies', 'company-2', 'workspace'); // one character apart, the same folder name
  mkdirSync(twin, { recursive: true });
  assert.equal(folderName(twin), folderName(w.cwd('company-2')));
  const folder = w.put(w.cwd('company-2'), 40);
  assert.equal(await w.step.run(FOREVER), 0);
  assert.ok(existsSync(folder));
  rmSync(path.join(w.root, 'Autark-Companies'), { recursive: true });
  assert.equal(await w.step.run(FOREVER), 1);
});

test('mistaken identity: one transcript that names another place keeps the folder, and so does one that names none at all', async (t) => {
  const w = world(t);
  const mixed = w.put(w.cwd('company-2'), 40);
  w.put(w.cwd('company-2'), 40, { says: path.join(w.root, 'Autark-Companies', 'company-2', 'workspace') });
  const silent = w.put(w.cwd('company-2', 'silent'), 40, { says: null });
  const empty = path.join(w.home, 'projects', folderName(w.cwd('company-2', 'empty')));
  mkdirSync(empty);
  age(empty, 40);
  assert.equal(await w.step.run(FOREVER), 0);
  for (const folder of [mixed, silent, empty]) assert.ok(existsSync(folder), folder);
});

test('a login found on this PC, another plan\'s and one that is a link are never looked at', async (t) => {
  const w = world(t);
  const found = path.join(w.root, '.claude');
  const codex = path.join(w.companies.dir, 'logins', 'codex', 'acc_x');
  const linked = path.join(w.companies.dir, 'logins', 'claude', 'acc_l');
  const stays = [w.put(w.cwd('company-2'), 40, { home: found }), w.put(w.cwd('company-2'), 40, { home: codex })];
  symlinkSync(found, linked, 'junction');
  w.accounts.length = 0;
  w.accounts.push(account({ id: 'acc_x', provider: 'codex', home: codex }), account({ id: 'acc_l', provider: 'claude', home: linked }), account({ id: 'acc_n', provider: 'claude', home: undefined }));
  assert.equal(await w.step.run(FOREVER), 0);
  for (const folder of stays) assert.ok(existsSync(folder), folder);
});

test('two weeks: a younger removal, a file written since, a removal in the future and a clock set back keep it', async (t) => {
  const w = world(t, 13);
  const folder = w.put(w.cwd('company-2'), 40);
  assert.equal(await w.step.run(FOREVER), 0, 'removed 13 days ago');
  w.clock.at = NOW - 30 * DAY;
  assert.equal(await w.step.run(FOREVER), 0, 'the clock was set back');
  w.clock.at = NOW + 2 * DAY;
  assert.equal(await w.step.run(FOREVER), 1);
  assert.ok(!existsSync(folder));
  assert.equal(WAIT_MS, 14 * DAY);
  // written in the last 14 days, by a clock that ran ahead when the company went
  const again = w.put(w.cwd('company-2'), 3);
  w.record([{ folder: 'company-2', at: NOW - 40 * DAY, gone: NOW - 2 * DAY }, { folder: 'company-2', at: NOW - 50 * DAY }]);
  w.clock.at = NOW + 12 * DAY - 1;
  assert.equal(await w.step.run(FOREVER), 0, 'the newest of two removals counts');
  assert.ok(existsSync(again));
});

test('a file held open keeps the folder; the next round takes it', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  const name = path.join(folder, readdirSync(folder).find((entry) => entry.endsWith('.jsonl'))!);
  const handle = openSync(name, 'r');
  let held = 0;
  try { held = await w.step.run(FOREVER); } finally { closeSync(handle); }
  if (process.platform === 'win32') { // elsewhere an open file can go
    assert.equal(held, 0);
    assert.ok(existsSync(name), 'whole, not half gone');
    assert.equal(await w.step.run(FOREVER), 1);
  }
  assert.deepEqual(readdirSync(path.join(w.home, 'projects')), []);
});

test('stopped in the middle, the next round finishes what was begun – also when the company\'s number is given again by then', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  for (let n = 0; n < 20; n += 1) w.put(w.cwd('company-2'), 40);
  const projects = path.join(w.home, 'projects');
  let asked = 0;
  // it goes on until the first file went, then the app closes
  const files = () => readdirSync(projects, { recursive: true }).length;
  const all = files();
  assert.equal(await w.step.run(FOREVER, () => { asked += 1; return files() >= all; }), 0);
  assert.ok(asked > 0 && files() < all && files() > 0, 'half of it is still there');
  assert.ok(!existsSync(folder), 'under a name no session is looked up in');
  mkdirSync(w.cwd('company-2'), { recursive: true });
  const fresh = w.put(w.cwd('company-2'), 0);
  assert.equal(await w.step.run(FOREVER), 1);
  assert.deepEqual(readdirSync(projects), [path.basename(fresh)]);
});

test('no time left, no companies here, a login without sessions and one that went away: nothing goes, nothing breaks', async (t) => {
  const w = world(t);
  const folder = w.put(w.cwd('company-2'), 40);
  assert.equal(await w.step.run(w.clock.at), 0);
  assert.equal(await w.step.run(FOREVER, () => false), 0);
  assert.equal(await removedLogs({ clock: w.clock as any, companies: () => undefined, accounts: () => w.accounts }).run(FOREVER), 0);
  w.accounts.push(account({ id: 'acc_e', provider: 'claude', home: path.join(w.root, 'nowhere') }));
  assert.ok(existsSync(folder));
  assert.equal(await w.step.run(FOREVER), 1);
  renameSync(w.home, `${w.home}-away`);
  assert.equal(await w.step.run(FOREVER), 0);
});
