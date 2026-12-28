// An agent's `wf --data <folder>` that names another company folder of this PC (wf-cli/other-company.ts): wf asks the
// agent's own runtime which companies it lists for it (companies.list) and reads nothing in one that is not listed.
// Owns: these assertions, on real folders under the temp folder and two fake runtimes. Never: reads the person's real
// app data.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NO_COMPANY } from '../../../src/shared/model/companies.ts';
import { nodeDiscoverEnv } from '../../../src/runtime/wf-cli/discover.ts';
import { runCli } from '../../../src/runtime/wf-cli/run.ts';
import { TOKEN, fakeRuntime, type FakeRuntime } from './fake-runtime.ts';
import { AT } from './fixtures.ts';

const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-beside-')));
const FIRST = path.join(base, 'Autark');
const inCompanies = (id: string) => path.join(`${FIRST} Companies`, id);
const OWN = inCompanies('company-2');
const UNLISTED = inCompanies('company-3'); // another user's
const PLAIN = path.join(base, 'test-runtime'); // no company folder: a builder's own test runtime

let own: FakeRuntime;
let other: FakeRuntime;

const serve = (dir: string, runtime: FakeRuntime) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: runtime.port, token: TOKEN, pid: process.pid }));
};

before(async () => {
  own = await fakeRuntime({ 'companies.list': () => ({ companies: [{ folder: 'first' }, { folder: 'company-2' }] }) });
  other = await fakeRuntime();
  serve(OWN, own);
  for (const dir of [FIRST, UNLISTED, PLAIN]) serve(dir, other);
});

after(async () => {
  await own.stop();
  await other.stop();
  rmSync(base, { recursive: true, force: true });
});

interface As { agent?: boolean; own?: string; cwd?: string }

async function wf(data: string, as: As = {}) {
  let out = '';
  let err = '';
  const reads: string[] = [];
  const hellos = other.hellos.length;
  const asked = own.calls.filter((call) => call.method === 'companies.list').length;
  const code = await runCli(['--data', data, 'chats'], {
    stdout: (text) => { out += text; }, stderr: (text) => { err += text; }, stdin: async () => '',
    env: {
      ...nodeDiscoverEnv(), cwd: as.cwd ?? base,
      env: { AUTARK_DATA: as.own ?? OWN, ...(as.agent === false ? {} : { AUTARK_AGENT: 'ag_ava' }) },
      readFile: (file) => { reads.push(file); return readFileSync(file, 'utf8'); },
    },
    interrupt: new AbortController().signal, now: () => AT, version: '9.9.9', interactive: false,
  });
  return {
    code, out, err, reads,
    reached: other.hellos.length > hellos,
    asked: own.calls.filter((call) => call.method === 'companies.list').length > asked,
  };
}

const refused = async (data: string, as?: As) => {
  const run = await wf(data, as);
  assert.deepEqual([run.code, run.err, run.reached], [4, `wf: ${NO_COMPANY}\n`, false], data);
  assert.deepEqual(run.reads, [path.join(as?.own ?? OWN, 'runtime.json')], 'only the own runtime.json is read');
};

test('a company the own runtime does not list: the answer for no such company, and nothing in it is read', async () => {
  await refused(UNLISTED);
  await refused(inCompanies('company-99')); // one that does not exist gets the same
  serve(FIRST, own); // the agent sits in the first company
  await refused(UNLISTED, { own: FIRST });
  serve(FIRST, other);
});

test('the same folder written otherwise is refused too', async () => {
  await refused(`${UNLISTED}${path.sep}`);
  await refused(path.join('Autark Companies', 'company-3'));
  await refused(path.join(OWN, '..', 'company-3'));
  if (process.platform === 'win32' || process.platform === 'darwin') await refused(UNLISTED.toUpperCase());
  const link = path.join(base, 'elsewhere');
  symlinkSync(UNLISTED, link, 'junction'); // a plain link where there are no junctions
  await refused(link);
});

test('a listed company, a folder that is no company, and a person at a terminal: as before', async () => {
  const listed = await wf(FIRST);
  assert.deepEqual([listed.code, listed.reached, listed.asked], [0, true, true], listed.err);
  const plain = await wf(PLAIN);
  assert.deepEqual([plain.code, plain.reached, plain.asked], [0, true, false], plain.err);
  const person = await wf(UNLISTED, { agent: false });
  assert.deepEqual([person.code, person.reached, person.asked], [0, true, false], person.err);
  const same = await wf(OWN);
  assert.deepEqual([same.code, same.reached, same.asked], [0, false, false], same.err);
});

test('the own runtime does not answer: wf says so, and the other folder stays unread', async () => {
  const silent = inCompanies('company-4'); // the agent's own folder, with no runtime running
  mkdirSync(silent, { recursive: true });
  const run = await wf(UNLISTED, { own: silent });
  assert.equal(run.code, 5, run.err);
  assert.match(run.err, /wf asks your own company first about another company's folder, and that failed:/);
  assert.ok(!run.err.includes(NO_COMPANY), run.err);
  assert.deepEqual([run.reached, run.reads], [false, [path.join(silent, 'runtime.json')]]);
});
