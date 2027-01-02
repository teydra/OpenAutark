// A tool call that takes longer than its agent stays with it (runtime/waits/late.ts): it is answered "still running", nothing is
// stopped or asked, and its real output reaches the agent by itself when it ends – whatever tool it is of. What comes in for the
// agent ends the stay early (#1455: somebody calls); its end, `stop` and the time limit hold as before.
// Owns: these assertions only. Never: starts a real shell.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import { CALL_SECONDS, MAX_STAY_SECONDS, stay } from '../../../src/runtime/waits/late.ts';
import { letGo } from '../../../src/runtime/waits/let-go.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { WakeRequest } from '../../../src/runtime/contracts/wakes.ts';
import { tempDir } from '../store/helpers.ts';
import { shellExec } from '../tools/late-shell.ts';
import { wakeRig } from './wake-rig.ts';

const LIMIT = { timeout: 15_000 }; // a red run fails instead of hanging: the mocked clock never ends a command on its own
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
const textOf = (result: ToolOutput) => result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const idIn = (text: string) => /bg_\w+/.exec(text)?.[0] ?? '';

function fixture(t: { after(fn: () => void | Promise<void>): void }) {
  const children: Array<{ stdout: EventEmitter; close: (code: number) => void; signal: () => AbortSignal | undefined }> = [];
  const shell: ShellSpawn = (_command, options) => {
    const stdout = new EventEmitter();
    const child = Object.assign(new EventEmitter(), { stdout, stderr: null, kill: () => true });
    const signal = options.signal;
    signal?.addEventListener('abort', () => child.emit('close', null), { once: true }); // the real spawn ends the tree and closes
    children.push({ stdout, close: (code) => child.emit('close', code), signal: () => signal });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const tool = shellExec(shell);
  const turn = new AbortController();
  const wakes: WakeRequest[] = [];
  const temp = tempDir('wf-late-');
  t.after(async () => { for (let i = 0; i < 20; i++) try { return temp.cleanup(); } catch { await new Promise((resolve) => setImmediate(resolve)); } });
  let go = new AbortController(); // of the newest call (McpHub.letGo)
  const ctx = (id = 'ag_ada') => ({
    agent: { id, name: 'Ada' }, runId: 'run_1', taskId: 'task_1', mode: 'coding', signal: turn.signal, letGo: (go = new AbortController()).signal, status() {},
    services: { paths: { workspace: process.cwd(), data: temp.dir }, secrets: { redact: (value: string) => value }, wakes: { wake: (request: WakeRequest) => { wakes.push(request); } } },
  }) as unknown as ToolContext;
  return { run: (args: Record<string, unknown>, id?: string) => tool.run(args, ctx(id)), children, turn, wakes, comesIn: () => go.abort(), ctx };
}

test('a command past its time: answered at once with its output so far, it goes on past the turn, and its real output comes by itself', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const pending = f.run({ command: 'rg -n needle src' });
  await flush();
  f.children[0].stdout.emit('data', `src/a.ts:1:needle\n${'.'.repeat(600)}\n`);
  let early = false;
  void pending.then(() => { early = true; });
  t.mock.timers.tick(CALL_SECONDS * 1000 - 1); await flush();
  assert.equal(early, false, 'not before its time');
  t.mock.timers.tick(1);
  const out = await pending;
  const text = textOf(out);
  const id = idIn(text);
  assert.notEqual(out.isError, true, 'nothing failed: it runs on');
  assert.match(text, new RegExp(`^Still running after ${CALL_SECONDS} s, as ${id}; nothing was stopped, it goes on by itself\\. Its output comes to me by itself when it ends, on task_1: while I work, or it wakes me\\.`));
  assert.match(text, /\nOutput so far:\nsrc\/a\.ts:1:needle\n\.+\n… \[still running: its last 512 characters not shown yet\]$/, 'a secret could be cut in half there');
  assert.doesNotMatch(text, /\?/, 'information, no question');
  f.turn.abort(); await flush();
  assert.equal(f.children[0].signal()?.aborted, false, 'the end of the turn does not reach it');
  assert.equal(f.wakes.length, 0);
  f.children[0].stdout.emit('data', 'src/b.ts:9:needle\n');
  f.children[0].close(0); await flush();
  assert.equal(f.wakes.length, 1, 'once');
  assert.deepEqual([f.wakes[0].agentId, f.wakes[0].taskId], ['ag_ada', 'task_1']);
  assert.match(f.wakes[0].note!, new RegExp(`^My background command "rg -n needle src" \\(${id}\\) ended – exit 0\nsrc/a\\.ts:1:needle\n\\.+\nsrc/b\\.ts:9:needle\n`), 'its whole output, not only that it ended');
});

test('a quick command answers as before and wakes nobody; `seconds` stays as long as its agent chose', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const quick = f.run({ command: 'echo hi' });
  await flush();
  f.children[0].stdout.emit('data', 'hi\n');
  f.children[0].close(0);
  assert.equal(textOf(await quick), 'exit 0\nhi\n');
  const longer = f.run({ command: 'npm test', seconds: 300 });
  let back = false;
  void longer.then(() => { back = true; });
  await flush();
  t.mock.timers.tick(299_000); await flush();
  assert.equal(back, false);
  t.mock.timers.tick(1000);
  assert.match(textOf(await longer), /^Still running after 300 s/);
  f.children[1].close(1); await flush();
  assert.match(f.wakes[0].note!, /ended – exit 1/);
  assert.equal(f.wakes.length, 1);
});

for (const args of [{}, { timeoutSeconds: 20 }, { seconds: 600 }]) {
  test(`somebody calls or writes to its agent: the call is answered in that moment, the command runs on and its output comes – ${JSON.stringify(args)}`, LIMIT, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const f = fixture(t);
    const pending = f.run({ command: 'npm test', ...args });
    await flush();
    t.mock.timers.tick(3000); await flush();
    f.comesIn();
    const text = textOf(await pending);
    assert.match(text, /^Something came in for me, so this call answers now: still running after 3 s, as bg_\w+; nothing was stopped/);
    assert.equal(f.children[0].signal()?.aborted, false);
    f.children[0].stdout.emit('data', 'all green\n');
    f.children[0].close(0); await flush();
    assert.match(f.wakes[0].note!, /ended – exit 0\nall green\n$/);
  });
}

test('a look at it with wait: how it stands, or its result when it ends meanwhile – read there, it comes no second time', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const id = idIn(textOf(await f.run({ command: 'npm test', background: true })));
  const look = f.run({ wait: id, seconds: 5 });
  await flush();
  t.mock.timers.tick(5000);
  assert.match(textOf(await look), new RegExp(`^${id} still runs after 5 s; it has not ended\\. I need not wait for it: its output comes to me by itself`));
  const called = f.run({ wait: id, seconds: 600 });
  await flush();
  f.comesIn();
  assert.match(textOf(await called), /still runs after 5 s/, 'what comes in ends this stay too');
  let back = false;
  const alone = f.run({ wait: id });
  void alone.then(() => { back = true; });
  await flush();
  t.mock.timers.tick(MAX_STAY_SECONDS * 1000 - 1); await flush();
  assert.equal(back, false, 'without `seconds` it stays long: each look costs a request, and a build of twenty minutes needs two');
  t.mock.timers.tick(1);
  assert.match(textOf(await alone), /it has not ended/);
  const last = f.run({ wait: id });
  await flush();
  f.children[0].stdout.emit('data', 'ok\n');
  f.children[0].close(0);
  assert.equal(textOf(await last), `${id} ended after ${5 + MAX_STAY_SECONDS} s.\nexit 0\nok\n`);
  await flush();
  assert.equal(f.wakes.length, 0);
  const again = await f.run({ wait: id });
  assert.equal(again.isError, true, 'read once: then it is gone');
  assert.match(textOf(again), new RegExp(`^Nothing of mine runs here as ${id}`));
});

test('stop ends it and wakes nobody; another agent can neither look at it nor stop it', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const first = f.run({ command: 'git fetch origin' });
  await flush();
  t.mock.timers.tick(CALL_SECONDS * 1000);
  const id = idIn(textOf(await first));
  assert.equal((await f.run({ wait: id }, 'ag_other')).isError, true);
  assert.equal((await f.run({ stop: id }, 'ag_other')).isError, true);
  assert.equal(f.children[0].signal()?.aborted, false, 'still running');
  const stopped = await f.run({ stop: id });
  assert.deepEqual([stopped.isError, textOf(stopped)], [undefined, `Stopped ${id}.`]);
  assert.equal(f.children[0].signal()?.aborted, true, 'the abort reaches the shell spawn, which ends the process tree');
  await flush();
  assert.equal(f.wakes.length, 0);
  assert.equal((await f.run({ wait: id })).isError, true, 'nothing left to look at');
});

test('a turn that ends before the call is answered ends its command too', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const pending = f.run({ command: 'npm test' });
  await flush();
  t.mock.timers.tick(3000); await flush();
  f.turn.abort();
  assert.match(textOf(await pending), /^exit killed\n/);
  assert.equal(f.children[0].signal()?.aborted, true);
  assert.equal(f.wakes.length, 0);
});

test('its time limit still ends it, and that end comes like any other', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const first = f.run({ command: 'rg needle', timeoutSeconds: 90 });
  await flush();
  f.children[0].stdout.emit('data', `found something\n${'.'.repeat(600)}`);
  t.mock.timers.tick(CALL_SECONDS * 1000); await first;
  t.mock.timers.tick(30_000); await flush();
  assert.equal(f.children[0].signal()?.aborted, true);
  assert.match(f.wakes[0].note!, /time limit of 90 s[\s\S]*exit timeout\nfound something/);
});

test('a list goes on as one call: what ran shows at once, the next ones start, and the whole result comes at its end', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const pending = f.run({ commands: [{ command: 'echo a' }, { command: 'rg -n needle src' }, { command: 'echo c' }] });
  await flush();
  f.children[0].stdout.emit('data', 'a\n');
  f.children[0].close(0); await flush();
  assert.equal(f.children.length, 2, 'the second started after the first ended');
  f.children[1].stdout.emit('data', `needle here\n${'.'.repeat(600)}\n`); // the last of a running one stays unshown
  t.mock.timers.tick(CALL_SECONDS * 1000);
  const text = textOf(await pending);
  assert.match(text, /^Still running after 60 s/);
  assert.match(text, /\[1\/3\] echo a[\s\S]*exit 0\na\n[\s\S]*\[2\/3\] rg -n needle src – running\nneedle here/);
  f.children[1].close(0); await flush();
  assert.equal(f.children.length, 3, 'the list goes on without its agent');
  f.children[2].stdout.emit('data', 'c\n');
  f.children[2].close(0); await flush();
  assert.equal(f.wakes.length, 1, 'one message for the list');
  assert.match(f.wakes[0].note!, /3 commands one after another: 3 ok, 0 failed, 0 not run[\s\S]*\[3\/3\] echo c[\s\S]*exit 0\nc\n/);
});

test('a list with background is answered at once and comes as one message', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const text = textOf(await f.run({ background: true, commands: [{ command: 'echo a' }, { command: 'echo b' }] }));
  assert.match(text, /^Started as bg_\w+; it runs by itself\./);
  await flush();
  f.children[0].close(0); await flush();
  f.children[1].stdout.emit('data', 'b\n');
  f.children[1].close(0); await flush();
  assert.equal(f.wakes.length, 1);
  assert.match(f.wakes[0].note!, /2 commands one after another: 2 ok, 0 failed, 0 not run[\s\S]*\[2\/2\] echo b[\s\S]*exit 0\nb\n/);
});

test('a parallel list stopped by its id ends every command of it, and no other one starts', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  const text = textOf(await (async () => {
    const pending = f.run({ mode: 'parallel', commands: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ command: `node ${name}.js` })) });
    await flush();
    t.mock.timers.tick(CALL_SECONDS * 1000);
    return pending;
  })());
  assert.equal(f.children.length, 4, 'four at once');
  await f.run({ stop: idIn(text) }); await flush();
  assert.ok(f.children.every((child) => child.signal()?.aborted));
  assert.equal(f.children.length, 4);
  assert.equal(f.wakes.length, 0);
});

test('any other tool is answered in time too, and one that holds on purpose is not', LIMIT, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const f = fixture(t);
  let end = (_out: ToolOutput) => {};
  const slow = (stays?: () => 'end') => stay(f.ctx(), { name: 'page.render', stays }, {}, { summary: 'Render the page', guest: false }, () => new Promise((resolve) => { end = resolve; }));
  const pending = slow();
  await flush();
  t.mock.timers.tick(CALL_SECONDS * 1000);
  const { output, left } = await pending;
  assert.equal(left, true);
  assert.match(textOf(output), /^Still running after 60 s/);
  assert.doesNotMatch(textOf(output), /Its log/, 'it writes none');
  end({ content: [{ type: 'text', text: 'rendered' }] }); await flush();
  assert.match(f.wakes[0].note!, /^My call "page\.render: Render the page" \(bg_\w+\) ended:\nrendered$/);
  const held = slow(() => 'end');
  let back = false;
  void held.then(() => { back = true; });
  t.mock.timers.tick(3_600_000); await flush();
  assert.equal(back, false);
  end({ content: [{ type: 'text', text: 'all parts are back' }] });
  assert.deepEqual([(await held).left, textOf((await held).output)], [false, 'all parts are back']);
});

test('one that holds on purpose still hears what comes in, so it can answer early', LIMIT, async (t) => {
  const f = fixture(t);
  const held = stay(f.ctx(), { name: 'parts.gather', stays: () => 'end' }, {}, { summary: 'Wait for the parts', guest: false }, (ctx) => new Promise((resolve) => {
    ctx.letGo!.addEventListener('abort', () => resolve({ content: [{ type: 'text', text: 'two of three are back' }] }), { once: true });
  }));
  await flush();
  letGo('run_other'); await flush();
  letGo('run_1');
  assert.equal(textOf((await held).output), 'two of three are back');
});

test('through the registry: a late output is masked like any other, and a throw after the answer is heard, not lost', LIMIT, async (t) => {
  const r = wakeRig(t);
  const redact = r.s.secrets.redact.bind(r.s.secrets);
  r.s.secrets.redact = (text: string) => redact(text).replaceAll('sensitive-value', 'secret://s1');
  const late = async (gives: () => string) => {
    let end = () => {};
    r.source.gives = () => new Promise<string>((resolve, reject) => { end = () => { try { resolve(gives()); } catch (error) { reject(error as Error); } }; });
    const go = new AbortController();
    const pending = r.registry.call('probe.read', {}, r.ctx({ letGo: go.signal }), `call_${Math.random()}`);
    while (r.source.looks === 0) await new Promise((resolve) => setImmediate(resolve));
    go.abort();
    const text = textOf(await pending);
    r.source.looks = 0;
    end();
    const note = () => r.notes().find((each) => each.includes(idIn(text)));
    while (!note()) await new Promise((resolve) => setImmediate(resolve));
    return { text, note: note()! };
  };
  const good = await late(() => 'the key is sensitive-value');
  assert.match(good.text, /^Something came in for me/);
  assert.match(good.note, /ended:\nthe key is secret:\/\/s1$/);
  const bad = await late(() => { throw new Error('the probe broke: sensitive-value'); });
  assert.match(bad.note, /failed:\n[\s\S]*the probe broke: secret:\/\/s1/);
});
