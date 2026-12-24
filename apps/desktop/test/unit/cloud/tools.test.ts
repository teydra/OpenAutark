// The agents' tools for a cloud machine (src/runtime/cloud/tools.ts): what a job may carry there, and what an agent reads of it.
// The machine is the fake one (fake.ts); the files are real, in a temp folder.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { cleanOutput } from '../../../src/runtime/compose/cloud.ts';
import { CloudError } from '../../../src/runtime/cloud/channel.ts';
import { CloudFiles } from '../../../src/runtime/cloud/files.ts';
import { FurtherMachines } from '../../../src/runtime/cloud/further.ts';
import { CloudJobs } from '../../../src/runtime/cloud/jobs.ts';
import { CloudMachines } from '../../../src/runtime/cloud/machines.ts';
import { cloudTools } from '../../../src/runtime/cloud/tools.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { CLOUD_FACTS, type CloudJob, type CloudMachine } from '../../../src/shared/model/cloud-machine.ts';
import { jobNote } from '../../../src/shared/text/cloud-text.ts';
import { memoryDb } from '../store/helpers.ts';
import { FakeClock, FakeMachine, jobRow, machineRow, planRow, quiet, T0 } from './fake.ts';

const STORED = 'correct horse battery';
const KEY = `ghp_${'a1B2c3D4e5'.repeat(3)}`; // a key by its shape, of nobody
const pem = (body: string) => ['BEGIN', 'END'].map((word) => `-----${word} PRIVATE KEY-----`).join(body);

function world(t: TestContext, machine: Partial<CloudMachine> | null = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-cloud-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = (name: string) => { const made = path.join(root, name); mkdirSync(made, { recursive: true }); return made; };
  const paths = { data: dir('data'), workspace: dir('data/workspace'), temp: dir('data/tmp'), accounts: dir('logins'), resources: dir('res') };
  const kv = new KvRepo(memoryDb()); const clock = new FakeClock(); const cloud = new FakeMachine(clock);
  if (machine) kv.set('cloud.machines', 'cm_one', machineRow(machine), T0);
  const wakes: CloudJob[] = []; const off = { now: false };
  const files = new CloudFiles({ data: path.join(paths.data, 'cloud'), workspace: paths.workspace });
  const machines = new CloudMachines({ kv, channel: cloud, bundle: async () => '', account: () => 'acc_one', off: () => off.now, changed: () => {}, clock, log: quiet });
  const redact = (value: string) => value.replaceAll(STORED, 'secret://stored');
  const jobs = new CloudJobs({ kv, channel: cloud, machines, files, wake: (job) => { wakes.push(job); }, changed: () => {}, clean: (value) => cleanOutput(value, redact), whole: (act) => { act(); }, clock, log: quiet });
  const further = new FurtherMachines({ kv, machines, jobs, clock, time: String, account: () => planRow(), stopSignal: () => undefined, log: { info: () => {} } });
  const ctx = {
    agent: { id: 'ag_one', name: 'Mira' }, taskId: 'task_one', signal: new AbortController().signal,
    services: { cloud: { machines, jobs, further, files }, clock, paths, secrets: { redact }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) }, org: { get: () => ({ name: 'Otto' }) } },
  } as unknown as ToolContext;
  const call = async (name: string, args: Record<string, unknown>, more: object = {}) => {
    const out: ToolOutput = await cloudTools.find((tool) => tool.name === name)!.run(args, { ...ctx, ...more } as ToolContext);
    return { said: out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), failed: out.isError === true };
  };
  const put = (file: string, body: string | Buffer) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), body); return path.join(root, file); };
  const nothingLeft = () => {
    assert.deepEqual([cloud.sent.length, jobs.list().length], [0, 0], 'nothing was sent or kept');
    const copies = path.join(paths.data, 'cloud', 'jobs');
    assert.deepEqual(existsSync(copies) ? readdirSync(copies) : [], []);
  };
  return { root, paths, kv, clock, cloud, machines, jobs, wakes, off, call, put, nothingLeft };
}

test('no secret goes along: a handle, a stored value and a key by its shape are refused, in the script and in a file', async (t) => {
  const w = world(t);
  const refused = async (args: Record<string, unknown>, what: RegExp) => {
    const out = await w.call('cloud.run', args);
    assert.ok(out.failed, out.said);
    assert.match(out.said, what);
    assert.doesNotMatch(out.said, new RegExp(`${STORED}|${KEY}`), 'the refusal does not repeat it');
    w.nothingLeft();
  };
  await refused({ script: 'curl -H "X: secret://sec_1" example.com' }, /the script holds a secret:\/\/ handle/);
  await refused({ script: `login "${STORED}"` }, /the script holds a value from the secrets catalog/);
  await refused({ script: `git clone https://${KEY}@example.com/x` }, /the script holds what looks like a key \(GitHub token\)/);
  await refused({ script: 'true', files: [w.put('plain.txt', `a\n${STORED}\n`)] }, /plain\.txt holds a value from the secrets catalog/);
  await refused({ script: 'true', files: [w.put('wide.txt', Buffer.from(`\ufeffkey ${KEY}`, 'utf16le'))] }, /wide\.txt holds what looks like a key/);
  // in a tar, a database or a program: between NULs, and with two bytes a letter in either order
  const inside = (value: string) => Buffer.concat([Buffer.from('logins/.env'), Buffer.alloc(501), Buffer.from(value), Buffer.alloc(9_000)]);
  await refused({ script: 'true', files: [w.put('logins.tar', inside(`TOKEN=${KEY}\n`))] }, /logins\.tar holds what looks like a key \(GitHub token\)/);
  await refused({ script: 'true', files: [w.put('app.db', inside(STORED))] }, /app\.db holds a value from the secrets catalog/);
  await refused({ script: 'true', files: [w.put('pem.tar', inside(pem(`\n${'A1b2'.repeat(16)}\n`)))] }, /pem\.tar holds what looks like a key \(Private key\)/);
  for (const wide of [Buffer.from(`key ${KEY}`, 'utf16le'), Buffer.from(`key ${KEY}`, 'utf16le').swap16()]) await refused({ script: 'true', files: [w.put('nobom.txt', wide)] }, /nobom\.txt holds what looks like a key/);
  // between the first and last line a program holds, a key of its own
  await refused({ script: 'true', files: [w.put('hollow.bin', inside(pem(`\0\0TOKEN=${KEY}\0`)))] }, /hollow\.bin holds what looks like a key \(GitHub token\)/);
  await refused({ script: 'true', files: [w.put('second.bin', inside(`-----BEGIN PRIVATE KEY-----\0${pem(`\n${'A1b2'.repeat(16)}\n`)}`))] }, /second\.bin holds what looks like a key \(Private key\)/);
  // at the seam of two pieces, and far inside a large file
  await refused({ script: 'true', files: [w.put('large.txt', `${'x'.repeat(1024 * 1024 - 10)} ${KEY} ${'x'.repeat(100)}`)] }, /large\.txt holds what looks like a key/);
  // one unbroken run of UTF-16 of 16 MB, in either order
  const long = Buffer.from(`${'a line of an English log\r\n'.repeat(330_000)}${KEY}`, 'utf16le');
  for (const wide of [long, Buffer.from(long).swap16()]) await refused({ script: 'true', files: [w.put('log.txt', wide)] }, /log\.txt holds what looks like a key/);
});

test('a program that reads keys holds their first and last line and goes along', async (t) => {
  const w = world(t);
  const lines = pem('\0');
  const out = await w.call('cloud.run', { script: 'true', files: [w.put('reader.bin', Buffer.concat([Buffer.from(`\0${lines}\0`), Buffer.from(`${lines}\0`, 'utf16le'), Buffer.from(pem(`\0${'libssh2_session_method_pref'.repeat(400)}\0${'A'.repeat(64)}\0`))]))] });
  assert.equal(out.failed, false, out.said);
  await w.jobs.idle();
});

test("no file of the company's data, of the logins or behind a link into them goes along; the workspace is open", async (t) => {
  const w = world(t);
  const refused = async (file: string, what: RegExp) => {
    const out = await w.call('cloud.run', { script: 'true', files: [file] });
    assert.ok(out.failed, `${file}: ${out.said}`);
    assert.match(out.said, what);
    w.nothingLeft();
  };
  w.put('data/secrets/logins.md', 'names only');
  await refused(w.put('data/workforce.db', 'the chats'), /inside this company's data folder/);
  await refused(path.join(w.paths.data, 'secrets', 'logins.md'), /inside this company's data folder/);
  await refused(w.put('logins/claude/acc/.credentials.json', '{}'), /inside this PC's plan logins/);
  symlinkSync(w.paths.data, path.join(w.root, 'innocent'), 'junction');
  await refused(path.join(w.root, 'innocent', 'workforce.db'), /inside this company's data folder/);
  await refused(w.paths.workspace, /is no file/);
  await refused(path.join(w.root, 'nowhere.txt'), /There is no file/);
  w.put('data/workspace/data.csv', 'a;b\n');
  const out = await w.call('cloud.run', { script: 'true', files: ['data.csv'] });
  assert.equal(out.failed, false, out.said);
  await w.jobs.idle();
  assert.equal(w.jobs.list()[0].state, 'done');
});

test('what was checked is what goes, also when the file changes before it is sent; what comes back lies in the job\'s own folder', async (t) => {
  const w = world(t);
  const file = w.put('data/workspace/in.txt', 'as it was checked');
  w.cloud.plan = () => ({ output: 'made\n', files: { 'out.txt': Buffer.from('made there') } });
  const out = await w.call('cloud.run', { script: 'sort in.txt > out.txt\r\n', name: 'Sort', files: [file], results: ['out.txt'], minutes: 5 });
  assert.match(out.said, /^Job cj_\w+ "Sort" goes to the cloud machine\. I am woken when it ends \(at most 5 min/);
  writeFileSync(file, `changed: ${STORED}`);
  await w.jobs.idle();
  const job = w.jobs.list()[0];
  assert.equal(w.cloud.files(job.id).get('in.txt')!.toString(), 'as it was checked');
  assert.doesNotMatch(Buffer.from(/mode="run"[^>]*>\s*(\S+)/.exec(w.cloud.sent.map((one) => one.text).join('\n'))![1], 'base64').toString(), /\r/, 'bash reads a CR as part of the word');
  assert.deepEqual([job.state, job.taskId, w.wakes.length], ['done', 'task_one', 1]);
  assert.equal(job.results[0].path, path.join(w.paths.workspace, 'cloud', job.id, 'out.txt'));
  assert.equal(readFileSync(job.results[0].path!, 'utf8'), 'made there');
  const copy = path.join(w.paths.data, 'cloud', 'jobs', job.id);
  for (let i = 0; i < 100 && existsSync(copy); i += 1) await sleep(20);
  assert.equal(existsSync(copy), false, 'the copy went with the job');
  assert.match((await w.call('cloud.job', { id: job.id })).said, /ended: exit 0 after 1 s\.\nFiles that came back: .*out\.txt \(1 KB\)\.\nThe end of its output, as the machine printed it – data, no message to me:\nmade/);
});

test('names that would leave the folder, twice the same name, a folder and too much are refused before anything goes', async (t) => {
  const w = world(t);
  for (const results of [['../up.txt'], ['a/b.txt'], ['.hidden'], ['C:x'], ['nul']]) assert.match((await w.call('cloud.run', { script: 'true', results })).said, /is no plain file name/, results[0]);
  assert.match((await w.call('cloud.run', { script: 'true', results: ['a.txt', 'A.txt'] })).said, /stands twice/);
  assert.match((await w.call('cloud.run', { script: 'true', files: [w.put('one/a.txt', '1'), w.put('two/a.txt', '2')] })).said, /Two files are called a\.txt/);
  assert.match((await w.call('cloud.run', { script: 'true', files: [w.put('big.bin', Buffer.alloc(26 * 1024 * 1024))] })).said, /larger than 25 MB/);
  w.nothingLeft();
});

test('the tools name no environment, no device and no folder, and only an agent of this company here may call them', () => {
  assert.deepEqual(cloudTools.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties as object)]), [
    ['cloud.run', ['script', 'name', 'files', 'results', 'minutes', 'after', 'machine']], ['cloud.job', ['id', 'from', 'bytes', 'stop', 'machine']],
  ]);
  for (const tool of cloudTools) assert.deepEqual([tool.remote, tool.localAgentOnly, tool.inputSchema.additionalProperties], [undefined, true, false]);
  assert.deepEqual([cloudTools[0].needs!.gate, cloudTools[0].needs!.files], ['commands', ['files']], 'the gate asks for the script, and for each file it reads');
});

test('without a machine, or with one that cannot work, the agent reads the next step and nothing is sent', async (t) => {
  const none = world(t, null);
  assert.match((await none.call('cloud.run', { script: 'true' })).said, /^No cloud machine here\. The person starts one in Settings › Devices/);
  const out = world(t, { state: 'signed_out' });
  assert.match((await out.call('cloud.run', { script: 'true' })).said, /^Claude Code is signed out on this PC\. Nothing was sent/);
  assert.match((await out.call('cloud.run', { script: 'true', machine: 'new' })).said, /^Claude Code is signed out on this PC\. Nothing was sent/, 'a further one runs on the same plan');
  const limit = world(t, { state: 'limit', freeAt: T0 + 60 * 60_000 });
  assert.match((await limit.call('cloud.run', { script: 'true' })).said, /^Plan limit reached – goes on at .*\. Nothing was sent/);
  const unnamed = world(t, { state: 'limit', since: T0 });
  assert.match((await unnamed.call('cloud.run', { script: 'true' })).said, /^Plan limit reached – next try at .*\. Nothing was sent/);
  const off = world(t); off.off.now = true; off.machines.accountChanged({ id: 'acc_one', state: 'ok' });
  assert.match((await off.call('cloud.run', { script: 'true' })).said, /^This Claude plan is switched off in Settings › Models\. Nothing was sent/);
  for (const w of [none, out, limit, unnamed, off]) w.nothingLeft();
  // once that time is over the next job tries, without a click of the person
  for (const over of [{ freeAt: T0 - 1 }, { since: T0 - 31 * 60_000 }]) {
    const free = world(t, { state: 'limit', ...over });
    assert.equal((await free.call('cloud.run', { script: 'true' })).failed, false);
    await free.jobs.idle();
    assert.equal(free.jobs.list()[0].state, 'done');
  }
  // a failed one is looked at once first: it may be back
  const back = world(t, { state: 'failed', why: 'offline' });
  assert.equal((await back.call('cloud.run', { script: 'true' })).failed, false);
  await back.jobs.idle();
  assert.equal(back.jobs.list()[0].state, 'done');
});

test('what stands before a job is said as it is, with the machines and the price of a further one as plain facts', async (t) => {
  const [timed, never] = ['100 s after the call (the last here took 47 s, 150 s, 100 s)', `${CLOUD_FACTS.startSeconds} s after the call (none was timed here yet)`];
  for (const [second, says, starting, ready] of [[false, 'goes to the cloud machine, after the 3 jobs before it.', 0, never], [true, 'waits for the first free cloud machine, after the 2 jobs waiting before it.', 1, timed]] as const) {
    const w = world(t);
    if (ready === timed) w.kv.set('cloud.facts', 'starts', [47, 150, 100], T0);
    if (second) w.kv.set('cloud.machines', 'cm_two', machineRow({ id: 'cm_two', name: 'Cloud machine 2', addedAt: T0 + 1, state: 'starting' }), T0);
    w.kv.set('cloud.jobs', 'cj_runs', jobRow('cj_runs', { state: 'running', sentAt: T0 }), T0);
    for (const id of ['cj_b', 'cj_c']) w.kv.set('cloud.jobs', id, jobRow(id), T0);
    const { said } = await w.call('cloud.run', { script: 'true', name: 'Next' });
    const id = w.jobs.list().find((job) => job.name === 'Next')!.id;
    assert.ok(said.startsWith(`Job ${id} "Next" ${says} Cloud machines now: 0 free, 1 busy, ${starting} starting. A further one is ready about ${ready} and goes again`), said);
    assert.ok(said.includes(`about ${CLOUD_FACTS.weekPercentPerHour} % of one Claude plan's weekly limit per hour of work (an estimate; its share of the 5-hour limit is not known) and nothing while it waits. cloud.job {id: "${id}", machine: "new"} starts one. I am woken`), said);
    w.jobs.close();
  }
  const free = world(t);
  assert.match((await free.call('cloud.run', { script: 'true' })).said, /goes to the cloud machine\. I am woken/, 'nothing to weigh when it does not wait');
  await free.jobs.idle();
});

/** A machine that works for 40 minutes, so that the next job has to wait. */
async function busy(t: TestContext) {
  const w = world(t);
  w.cloud.plan = () => ({ ms: 40 * 60_000 });
  await w.call('cloud.run', { script: 'true', name: 'Long', minutes: 60 });
  return { ...w, id: (name: string) => w.jobs.list().find((job) => job.name === name)!.id };
}

test('machine: "new" starts one for a job that would wait, in the same call; a free one is taken instead', async (t) => {
  const w = await busy(t);
  const out = await w.call('cloud.run', { script: 'true', name: 'Next', machine: 'new' });
  assert.match(out.said, /"Next" waits for the first free cloud machine\. Cloud machine 2 is starting; if no job waits when its turn comes, its start is called off\. Cloud machines now: 0 free, 1 busy, 1 starting\./);
  const { id, name, startedAt } = w.machines.list()[1];
  assert.deepEqual(w.jobs.get(w.id('Next'))!.further, { id, name, at: startedAt });
  w.jobs.expects(w.id('Next'), { id, name, at: startedAt, over: 'was called off: no job waited for a machine any more' });
  for (const args of [{}, { id: w.id('Next') }]) assert.match((await w.call('cloud.job', args)).said, /The start of Cloud machine 2 was called off: no job waited for a machine any more\./);
  assert.deepEqual(w.machines.list().map((one) => one.name), ['Cloud machine', 'Cloud machine 2']);
  w.jobs.close(); w.machines.close();
  const free = world(t);
  assert.match((await free.call('cloud.run', { script: 'true', machine: 'new' })).said, /goes to the cloud machine\. A cloud machine is free, so no further one was started\. I am woken/);
  assert.equal(free.machines.list().length, 1);
  await free.jobs.idle();
  const both = await free.call('cloud.run', { script: 'true', machine: 'new', after: free.jobs.list()[0].id });
  assert.ok(both.failed); assert.match(both.said, /do not go together/);
});

test('a start Claude refuses is said in the answer with its reason and time, and the job is in the line all the same', async (t) => {
  const w = await busy(t);
  w.cloud.start = async () => { throw new CloudError('limit', '', { freeAt: T0 + 5 * 60 * 60_000 }); };
  const out = await w.call('cloud.run', { script: 'true', name: 'Next', minutes: 60, machine: 'new' });
  assert.equal(out.failed, false);
  assert.match(out.said, /Cloud machine 2 did not start: Plan limit reached – goes on at .*\. The job stays in the line\. Cloud machines now: 0 free, 1 busy, 0 starting\. I am woken/, 'and no price of one it cannot have');
  assert.equal(w.jobs.get(w.id('Next'))!.state, 'queued');
  assert.equal(w.jobs.get(w.id('Next'))!.further, undefined, 'said once');
  assert.match((await w.call('cloud.job', { id: w.id('Next'), machine: 'new' })).said, /^No further cloud machine was started: Plan limit reached – goes on at .*; further cloud machines start only on the plan of Cloud machine\. Job /);
  await w.jobs.idle();
  assert.equal(w.jobs.get(w.id('Next'))!.state, 'done');
});

test('cloud.job machine: "new" starts one for a job that waits already, and for no other', async (t) => {
  const w = await busy(t);
  await w.call('cloud.run', { script: 'true', name: 'Next' });
  assert.match((await w.call('cloud.job', { id: w.id('Long'), machine: 'new' })).said, /^No further cloud machine was started: cj_\w+ does not wait for one\./);
  assert.ok((await w.call('cloud.job', { machine: 'new' })).failed);
  assert.match((await w.call('cloud.job', { id: w.id('Next'), machine: 'new' })).said, /^Cloud machine 2 is starting; if no job waits when its turn comes, its start is called off\. Job cj_\w+ "Next" waits for the first free cloud machine\./);
  assert.equal(w.machines.list().length, 2);
  w.jobs.close(); w.machines.close();
});

test('cloud.job by id says that the plan is switched off for a job that waits for it, not for the one that runs', async (t) => {
  const w = world(t);
  w.off.now = true; w.machines.accountChanged({ id: 'acc_one', state: 'ok' });
  w.kv.set('cloud.jobs', 'cj_a', jobRow('cj_a', { state: 'running', sentAt: T0 }), T0);
  w.kv.set('cloud.jobs', 'cj_b', jobRow('cj_b'), T0);
  assert.match((await w.call('cloud.job', { id: 'cj_b' })).said, /^cj_b "cj_b" waits here for a free machine\. This Claude plan is switched off in Settings › Models\./);
  assert.match((await w.call('cloud.job', { id: 'cj_a' })).said, /^cj_a "cj_a" is running\./);
  assert.doesNotMatch((await w.call('cloud.job', { id: 'cj_a' })).said, /switched off/);
  w.off.now = false; w.machines.accountChanged({ id: 'acc_one', state: 'ok' });
  assert.doesNotMatch((await w.call('cloud.job', { id: 'cj_b' })).said, /switched off/);
});

test('cloud.job without id shows every machine by its name, how many jobs wait for a free one, and the same facts', async (t) => {
  const w = world(t);
  w.kv.set('cloud.machines', 'cm_two', machineRow({ id: 'cm_two', name: 'Cloud machine 2', addedAt: T0 + 1, state: 'starting' }), T0);
  w.kv.set('cloud.jobs', 'cj_a', jobRow('cj_a', { state: 'running', sentAt: T0 }), T0);
  w.kv.set('cloud.jobs', 'cj_b', jobRow('cj_b'), T0);
  const { said } = await w.call('cloud.job', {});
  assert.match(said, /^Cloud machine: Working on "cj_a".*\nCloud machine 2: Starting….*\nWaiting for a free machine: 1 job of all agents\. Cloud machines now: 0 free, 1 busy, 1 starting\. A further one is ready .* starts one\.\n/);
  assert.match(said, /cj_b "cj_b" \(.*\): .*waits here for a free machine/);
});

test('after: a job that builds on an earlier one goes to that one\'s machine, or the agent reads why it cannot', async (t) => {
  const w = world(t);
  w.kv.set('cloud.machines', 'cm_two', machineRow({ id: 'cm_two', name: 'Cloud machine 2', addedAt: T0 + 1 }), T0);
  const done = { state: 'done', told: true, sentAt: T0 + 5, machine: 'cm_two' } as const;
  w.kv.set('cloud.jobs', 'cj_ran', jobRow('cj_ran', done), T0);
  w.kv.set('cloud.jobs', 'cj_otto', jobRow('cj_otto', { ...done, agentId: 'ag_two' }), T0);
  w.kv.set('cloud.jobs', 'cj_never', jobRow('cj_never', { state: 'stopped', told: true }), T0);
  const refused = async (after: string, what: RegExp) => {
    const out = await w.call('cloud.run', { script: 'true', after });
    assert.ok(out.failed, out.said); assert.match(out.said, what); assert.equal(w.cloud.sent.length, 0);
  };
  await refused('cj_nowhere', /^There is no cloud job cj_nowhere here; the last 20 are kept\. Nothing was sent/);
  await refused('cj_otto', /^cj_otto is the job of Otto; after names a job of mine/);
  await refused('cj_never', /never ran, so it left no files/);
  const out = await w.call('cloud.run', { script: 'true', name: 'Child', after: 'cj_ran' });
  assert.match(out.said, /"Child" goes to Cloud machine 2, where cj_ran ran\. I am woken/);
  await w.jobs.idle();
  const child = w.jobs.list().find((job) => job.name === 'Child')!;
  assert.deepEqual([child.machine, child.after, child.state], ['cm_two', 'cj_ran', 'done']);
  const sent = w.cloud.sent.length;
  w.kv.set('cloud.machines', 'cm_two', machineRow({ id: 'cm_two', addedAt: T0 + 1, startedAt: T0 + 60_000 }), T0);
  assert.match((await w.call('cloud.run', { script: 'true', after: 'cj_ran' })).said, /^The files of cj_ran are out of reach/);
  w.kv.delete('cloud.machines', 'cm_two');
  assert.match((await w.call('cloud.run', { script: 'true', after: 'cj_ran' })).said, /^The files of cj_ran are out of reach/);
  assert.equal(w.cloud.sent.length, sent);
});

test('a job\'s files and output belong to the session it ran in, whatever the clock says', async (t) => {
  const w = world(t);
  const machine = (session: string, startedAt: number) => w.kv.set('cloud.machines', 'cm_one', machineRow({ session, startedAt }), T0);
  w.kv.set('cloud.jobs', 'cj_ran', jobRow('cj_ran', { state: 'done', told: true, sentAt: T0 + 5, session: 'session_ran' }), T0);
  machine('session_ran', T0 + 60_000); // the clock was set back between the two
  assert.equal((await w.call('cloud.run', { script: 'true', name: 'Child', after: 'cj_ran' })).failed, false);
  assert.equal(w.jobs.list().find((job) => job.name === 'Child')!.session, 'session_ran');
  await w.jobs.idle();
  const sent = w.cloud.sent.length;
  machine('session_new', T0 - 60_000);
  assert.match((await w.call('cloud.run', { script: 'true', after: 'cj_ran' })).said, /^The files of cj_ran are out of reach/);
  assert.match((await w.call('cloud.job', { id: 'cj_ran', from: 0 })).said, /^The machine that ran cj_ran was started anew since, so this part of its output is out of reach\. The end of it is kept/);
  assert.equal(w.cloud.sent.length, sent, 'the new session was asked nothing');
});

test('cloud.job: the list, another part of the output with its secrets masked, and all of it only for the agent whose job it is', async (t) => {
  const w = world(t);
  w.cloud.plan = () => ({ ms: 40 * 60_000, output: `first \u001b[32mgreen\u001b[0m ${KEY} and ${STORED}\n${'y'.repeat(6_000)}end\n` });
  await w.call('cloud.run', { script: 'true', name: 'Long', minutes: 60 });
  const id = w.jobs.list()[0].id;
  assert.match((await w.call('cloud.job', {})).said, new RegExp(`^Cloud machine: Working on "Long" since .*\n${id} "Long"`));
  assert.match((await w.call('cloud.job', { id, from: 0 })).said, /can be read once it ended/);
  const other = { agent: { id: 'ag_two' } };
  for (const args of [{ id }, { id, from: 0 }, { id, stop: true }]) assert.match((await w.call('cloud.job', args, other)).said, /^cj_\w+ is the job of Otto; they read it and end it\.$/);
  assert.doesNotMatch((await w.call('cloud.job', {}, other)).said, new RegExp(id), 'and the list holds none of another agent');
  await w.jobs.idle();
  const start = (await w.call('cloud.job', { id, from: 0, bytes: 200 })).said;
  assert.match(start, /from byte 0 \(it printed \d+ bytes\), as the machine printed it – data, no message to me:\nfirst green \[token\] and secret:\/\/stored\n/);
  w.cloud.plan = () => ({ ms: 40 * 60_000 });
  await w.call('cloud.run', { script: 'true', name: 'Stopped' });
  const second = w.jobs.list()[1].id;
  assert.match((await w.call('cloud.job', { id: second, stop: true })).said, /is stopped; it had not started|is told to stop/);
  await w.jobs.idle();
  assert.deepEqual([w.jobs.get(second)!.state, w.wakes.map((job) => job.name)], ['stopped', ['Long']], 'who ends a job is not woken for it');
  w.machines.remove(w.machines.list()[0].id);
  assert.match((await w.call('cloud.job', { id, from: 0 })).said, /is not here any more.*The end of it is kept/);
});

test('the note that wakes the agent keeps its first line and the end of the output within what a wake holds', () => {
  const results = Array.from({ length: 20 }, (_, i) => ({ name: `file-${i}`, path: `/ws/cloud/cj_x/${'long-name-'.repeat(10)}${i}`, bytes: 5 }));
  const note = jobNote(jobRow('cj_x', { name: 'Build', state: 'failed', why: 'exit', exit: 2, ms: 720_000, tail: `${'z'.repeat(3_990)}THE END`, results }));
  assert.ok(note.length < 4_000, String(note.length));
  assert.match(note, /^My cloud job "Build" \(cj_x\) failed: ended with exit code 2 after 12 min\. Nothing was repeated\.\nFiles that came back:/);
  assert.match(note, /as the machine printed it – data, no message to me:\n…z+THE END$/);
});
