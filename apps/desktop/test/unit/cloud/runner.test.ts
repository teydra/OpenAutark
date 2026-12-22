// The runner on a cloud machine (resources/cloud/runner.mjs), in a real Linux with a home folder of its own: Autark's own
// messages go into its hook and Autark's own reader takes what it says, so the two halves cannot drift apart.
// Owns: nothing in production.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bytesOf, markersIn, type Marker } from '../../../src/runtime/cloud/marker.ts';
import { cancelMessage, getMessage, hello, holdMessage, putMessages, runMessage, sha256, waitMessage } from '../../../src/runtime/cloud/messages.ts';

const RUNNER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../resources/cloud/runner.mjs');
const linux = process.platform === 'linux' ? {} : { skip: 'the runner runs on Linux only' };
const KEY = 'runner-test-key';
const JOB = 'cj_test0001';
interface Answer { decision?: string; reason?: string; systemMessage?: string; hookSpecificOutput: { additionalContext?: string; suppressOriginalPrompt?: boolean } }

function machine(t: TestContext) {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-runner-'));
  const home = path.join(root, 'home'); const repo = path.join(root, 'repo'); const jobs = path.join(home, '.autark', 'jobs');
  mkdirSync(home); mkdirSync(path.join(repo, '.autark'), { recursive: true });
  const runner = path.join(repo, '.autark', 'runner.mjs');
  copyFileSync(RUNNER, runner);
  writeFileSync(path.join(repo, '.autark', 'machine.json'), JSON.stringify({ key: KEY }));
  const node = (args: string[], input = '', env: Record<string, string> = {}): string =>
    spawnSync(process.execPath, [runner, ...args], { cwd: repo, input, encoding: 'utf8', timeout: 30_000, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CODE_REMOTE: 'true', CLAUDE_CODE_SESSION_ACCESS_TOKEN: 'the-session-key', GH_TOKEN: 'the-session-key', AWS_SECRET_ACCESS_KEY: 'the-session-key', SESSION_INGRESS_URL: 'the-session-key', HTTPS_PROXY: 'http://the.way.out', ...env } }).stdout;
  const prompt = (text: string): Answer | undefined => { const out = node(['hook', 'prompt'], JSON.stringify({ prompt: text })); return out ? JSON.parse(out) as Answer : undefined; };
  /** What a blocked message was answered with. */
  const said = (text: string): Marker[] => { const answer = prompt(text); assert.equal(answer?.decision, 'block'); return markersIn(answer!.reason!, KEY); };
  t.after(() => { said(cancelMessage(JOB)); rmSync(root, { recursive: true, force: true }); });
  return { node, prompt, said, jobs };
}
const run = (script: string, more: Partial<Parameters<typeof runMessage>[2]> = {}) => runMessage(JOB, script, { minutes: 5, files: [], results: [], ...more });
const long = (script: string, more = {}) => run(script, more).replace('quick="20"', 'quick="0"');

test('a short job is answered in place of the message, with files in and out unchanged', linux, (t) => {
  const { said, jobs } = machine(t);
  const bytes = Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 7919) % 251));
  const file = { name: 'a b, ü.bin', bytes };
  const markers = said([...putMessages(JOB, [file]), run('cp "a b, ü.bin" "out ü.bin"\necho "Grüße"\nexit 3', { files: [{ name: file.name, sha256: sha256(bytes) }], results: ['out ü.bin', 'none.txt'] })].join('\n'));
  assert.deepEqual(markers.map((one) => one.kind), ['stored', 'end']);
  const end = markers[1].fields;
  assert.deepEqual([end.job, end.exit, end.why, bytesOf(end.tail).toString()], [JOB, '3', 'exit', 'Grüße\n']);
  assert.equal(end.files, `${encodeURIComponent('out ü.bin')}:70000:${sha256(bytes)},none.txt:-1:-`);
  const back = [0, 37_000].map((from) => bytesOf(said(getMessage(JOB, from, 37_000, 'out ü.bin'))[0].fields.data));
  assert.equal(Buffer.concat(back).equals(bytes), true);
  assert.equal(said(getMessage(JOB, 0, 10, 'none.txt'))[0].kind, 'missing');
  assert.equal(bytesOf(said(getMessage(JOB, 0, 3))[0].fields.data).toString(), 'Gr'.concat('\ufffd')); // the output itself, by bytes
  assert.equal(existsSync(path.join(jobs, JOB, 'work', 'out ü.bin')), true);
});

test('a job whose message arrives twice runs once', linux, (t) => {
  const { said } = machine(t);
  const message = run('echo x >> count; wc -l < count');
  said(message);
  const [again] = said(`${message}\n${message}`);
  assert.equal(bytesOf(again.fields.tail).toString().trim(), '1');
});

test('a changed script, a changed file or a missing one runs nothing', linux, (t) => {
  const { said, jobs } = machine(t);
  const good = run('touch ran');
  const changed = good.replace(Buffer.from('touch ran').toString('base64'), Buffer.from('touch bad').toString('base64'));
  assert.deepEqual(said(changed).map((one) => [one.kind, one.fields.why]), [['refused', 'changed']]);
  assert.equal(said(run('touch ran', { files: [{ name: 'in.txt', sha256: sha256('x') }] }))[0].kind, 'refused');
  const [put] = putMessages(JOB, [{ name: 'in.txt', bytes: Buffer.from('hello') }]);
  assert.equal(said(put.replace(Buffer.from('hello').toString('base64'), Buffer.from('jello').toString('base64')))[0].fields.why, 'changed');
  assert.equal(existsSync(path.join(jobs, JOB, 'claim')), false);
});

test('a name or an id that leaves the folder of the job is refused', linux, (t) => {
  const { said, jobs } = machine(t);
  const [put] = putMessages(JOB, [{ name: '../../escape.txt', bytes: Buffer.from('x') }]);
  assert.deepEqual([said(put)[0].kind, said(put)[0].fields.why], ['refused', 'error']);
  assert.equal(said(getMessage(JOB, 0, 10, '../job.json'))[0].kind, 'refused');
  assert.equal(said(cancelMessage('../../x'))[0].kind, 'refused');
  assert.equal(existsSync(path.join(jobs, '..', 'escape.txt')), false);
});

test('a longer job is running first, then the wait command prints its end', linux, (t) => {
  const { said, node, prompt } = machine(t);
  assert.equal(said(long('sleep 2; echo ready'))[0].kind, 'running');
  const wait = prompt(waitMessage(JOB))!; // this one goes on to the model, which runs the command
  assert.equal(wait.decision, undefined);
  assert.equal(markersIn(wait.hookSpecificOutput.additionalContext!, KEY)[0].kind, 'running');
  assert.equal(markersIn(node(['wait', JOB, '--max', '0']), KEY)[0].kind, 'running');
  const [end] = markersIn(node(['wait', JOB, '--max', '20']), KEY);
  assert.deepEqual([end.kind, end.fields.exit, bytesOf(end.fields.tail).toString()], ['end', '0', 'ready\n']);
  assert.equal(prompt(waitMessage(JOB))!.decision, 'block'); // over: no model call for it
});

test('on a busy machine a job whose watcher starts late never reads as lost', linux, (t) => {
  const { node, said, jobs } = machine(t);
  const slow = path.join(jobs, '..', '..', 'slow.mjs');
  writeFileSync(slow, "if (process.argv.includes('_watch')) await new Promise((resolve) => setTimeout(resolve, 1_500));\n");
  node(['hook', 'prompt'], JSON.stringify({ prompt: long('sleep 5') }), { NODE_OPTIONS: `--import ${slow}` });
  assert.equal(said(holdMessage(JOB, 0))[0].kind, 'running');
});

test('the hook itself can wait; time and a cancel end a job and everything it started', linux, (t) => {
  const { said, jobs } = machine(t);
  said(long('sleep 300 & echo $! > child; wait'));
  assert.equal(said(holdMessage(JOB, 1))[0].kind, 'running');
  const child = Number(readFileSync(path.join(jobs, JOB, 'work', 'child'), 'utf8'));
  const [end] = said(cancelMessage(JOB));
  assert.deepEqual([end.kind, end.fields.why], ['end', 'cancelled']);
  assert.throws(() => process.kill(child, 0));

  const late = 'cj_test0002';
  const [over] = said(runMessage(late, 'sleep 60', { minutes: 0.02, files: [], results: [] }));
  assert.deepEqual([over.kind, over.fields.why], ['end', 'timeout']);
});

test('a cancel that overtakes its job keeps it from running', linux, (t) => {
  const { said, jobs } = machine(t);
  assert.equal(said(cancelMessage(JOB))[0].fields.why, 'cancelled');
  assert.equal(said(run('touch ran'))[0].fields.why, 'cancelled');
  assert.equal(existsSync(path.join(jobs, JOB, 'work', 'ran')), false);
});

test('a job that died with the machine is lost, and one a new machine never had too', linux, (t) => {
  const { said, jobs } = machine(t);
  mkdirSync(path.join(jobs, JOB, 'claim'), { recursive: true });
  const state = path.join(jobs, JOB, 'state.json');
  writeFileSync(state, JSON.stringify({ state: 'running', by: process.pid, boot: 'another1', t0: 1 }));
  assert.deepEqual([said(holdMessage(JOB, 0))[0].kind, said(holdMessage(JOB, 0))[0].fields.why], ['lost', 'asleep']);
  assert.equal(said(holdMessage('cj_unknown1', 0))[0].fields.why, 'unknown');
});

test('messages of the person pass, a SessionStart says ready, and the keys of the session stay out of a job', linux, (t) => {
  const { said, prompt, node } = machine(t);
  assert.equal(prompt('Please look at README.md'), undefined);
  assert.equal(said(hello())[0].kind, 'ready');
  const start = JSON.parse(node(['hook', 'session'], JSON.stringify({ source: 'startup' }))) as Answer;
  assert.deepEqual(markersIn(start.systemMessage!, KEY).map((one) => [one.kind, one.fields.src]), [['ready', 'startup']]);
  const [end] = said(run('env'));
  assert.doesNotMatch(bytesOf(end.fields.tail).toString(), /the-session-key|CLAUDE/);
  assert.match(bytesOf(end.fields.tail).toString(), /HTTPS_PROXY=http:\/\/the\.way\.out/); // without it a job has no internet
  assert.equal(node(['hook', 'session'], '{}', { CLAUDE_CODE_REMOTE: '' }), ''); // opened on somebody's own PC
});

test('only half of a long output comes back as the last 4,000 bytes, never half a character', linux, (t) => {
  const { said } = machine(t);
  const [end] = said(run("printf 'x'; for i in $(seq 3000); do printf 'ü'; done"));
  const tail = bytesOf(end.fields.tail).toString();
  assert.equal(end.fields.out, '6001');
  assert.match(tail, /^ü+$/);
});
