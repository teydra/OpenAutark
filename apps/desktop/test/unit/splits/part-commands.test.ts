// 2.1.177 (23.12.2026): the end of a background command goes to the part that started it (splits/commands.ts) and never
// wakes the agent's main turn: a part at work reads it at its next step, one whose turn is over waits for it and goes on,
// one that ended for good leaves a quiet line for its origin – and no end is lost or told twice, a restart included.
// Owns: these checks over the real shell.exec and the real split service (fixture.ts). Never: a real shell, an engine.

import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anyBackground, backgroundRunning } from '../../../src/runtime/tools/builtin/background.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { HeavyQueue } from '../../../src/runtime/agents/heavy-queue.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import { bindTurn } from '../../../src/runtime/agents/turn.ts';
import type { RoutedTurn, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import { COMMAND_WAIT } from '../../../src/runtime/splits/commands.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { CHAT, part, splitAndEnd, world, type World } from './fixture.ts';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** The background commands a test started: `closed` once their process is gone. */
const commands = new Set<{ closed: boolean; file?: string }>();
/** Until every command whose process is gone has told its end: its log's last line is written right after (background.ts). */
const settle = async () => {
  await pause(20);
  for (const one of commands) {
    if (!one.closed || !one.file) continue;
    for (let i = 0; i < 500 && !/\n\[ended: /.test(await readFile(one.file, 'utf8').catch(() => '')); i++) await pause(10);
    commands.delete(one);
  }
};
const wakesOf = (w: World) => w.wakes.list('ag_ava').length;
const statusOf = (w: Pick<World, 'splits'>, id: string) => w.splits.get(id)!.split.status;
const errorOf = (w: Pick<World, 'splits'>, id: string) => w.splits.get(id)!.split.error;
/** What the last started attempt had in its input. */
const inputOf = (w: World, lanes = w.lanes) => lanes.turns.at(-1)!.notes.map((note) => note.text).join('\n');

/** shell.exec with a shell whose commands end on demand. */
function shell(w: World) {
  const children: Array<{ one: { closed: boolean; file?: string }; end: (code: number, output?: string) => Promise<void> }> = [];
  const tool = fileTools({
    shell: () => {
      const child = new EventEmitter();
      const out = new PassThrough();
      const one: { closed: boolean; file?: string } = { closed: false };
      const close = (code: number | null) => { if (!one.closed) { one.closed = true; out.end(); setImmediate(() => child.emit('close', code)); } };
      children.push({ one, end: async (code, output) => { if (output) out.write(output); close(code); await settle(); } });
      return Object.assign(child, { stdout: out, stderr: null, kill: () => { close(null); return true; } }) as never;
    },
  }).find((item) => item.name === 'shell.exec')!;
  const ctx = (splitId?: string) => ({
    agent: { id: 'ag_ava' }, runId: 'run_1', conversationId: CHAT, mode: 'manager', services: Object.assign(w.services, { paths: { workspace: process.cwd() } }),
    signal: new AbortController().signal, status: () => {}, ...(splitId ? { split: { splitId } } : {}),
  }) as unknown as ToolContext;
  const run = async (args: Record<string, unknown>, splitId?: string) => ((await tool.run(args, ctx(splitId))).content[0] as { text: string }).text;
  /** Starts a background command and gives its id. */
  const start = async (splitId?: string, command = 'npm test') => {
    const text = await run({ command, background: true }, splitId);
    const child = children.at(-1)!;
    child.one.file = /its output goes to (.+?) \(files\.read/.exec(text)![1];
    commands.add(child.one);
    return { text, id: /bg_\w+/.exec(text)![0], ...child };
  };
  return { run, start, children };
}
/** The line of a part that waits, as the person reads it. */
const waitsOf = (w: World, id: string) => w.splits.list({}).flatMap((group) => group.splits).find((split) => split.id === id)?.waits?.line;

/** What running lanes are told, read on demand; `main`: a main turn of the agent that runs. */
function hears(w: World, main?: string) {
  const offered: Array<{ runId: string; read: () => string; take: () => void | (() => void) }> = [];
  Object.assign(w.lanes, {
    activity: (): AgentActivity[] => (main ? [{ agentId: 'ag_ava', runId: main, conversationId: CHAT, note: '', startedAt: 0 }] : []),
    tell: async (_agentId: string, runId: string, text: string | (() => string), _onLost?: () => void, onTold?: () => void | (() => void)) => {
      offered.push({ runId, read: () => (typeof text === 'string' ? text : text()), take: () => onTold?.() });
      return 'all';
    },
  });
  if (main) w.runs.start({ id: main, agentId: 'ag_ava', conversationId: CHAT, trigger: 'message' });
  return offered;
}

test('a part at work reads the end of its command at its next step, once; the main turn is not woken', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const offered = hears(w);
  const bg = await shell(w).start(a);
  assert.match(bg.text, /When it ends I read its exit code and last lines at my next step/);
  assert.doesNotMatch(bg.text, /I am woken/);
  await bg.end(3, 'two tests failed');
  assert.equal(wakesOf(w), 0, 'nobody else hears of it');
  assert.equal(offered.length, 1);
  assert.equal(offered[0].runId, w.lanes.lanes.get(a)!.runId, 'its own lane');
  assert.match(offered[0].read(), new RegExp(`^My background command "npm test" \\(${bg.id}\\) ended – exit 3\\ntwo tests failed`));
  offered[0].take();
  assert.equal(offered[0].read(), '', 'once');
  w.lanes.end(a, 'done', { answer: 'Two tests failed; I fixed them.' });
  assert.equal(statusOf(w, a), 'done', 'nothing is open: it ended');
  assert.doesNotMatch(w.splits.pendingResults('ag_ava', CHAT)!.text, /background command/);
});

test('a part whose turn is over waits for its command, holds no lane and goes on when it ends', async () => {
  const w = world({ partsAtOnce: 1 });
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const { start } = shell(w);
  const bg = await start(a);
  w.lanes.end(a, 'done', { answer: 'The tests run; I read them when they end.' });
  assert.deepEqual([statusOf(w, a), errorOf(w, a)], ['queued', COMMAND_WAIT]);
  assert.equal(w.splits.get(a)!.split.attempts, 0, 'no attempt used');
  const waits = () => w.splits.list({}).flatMap((group) => group.splits).find((split) => split.id === a)?.waits;
  assert.equal(waits()?.line, 'Waiting for tests', '2.1.189: the person reads what it waits for');
  assert.ok(waits()!.since > 0);
  assert.equal(w.lanes.started.length, 2, 'its place went to B');
  assert.equal(backgroundRunning('ag_ava'), true, 'something will bring it back');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'not a result');
  assert.match(w.splits.results('ag_ava', {}), /waiting for a background command it started/);
  await bg.end(0, 'all green');
  assert.equal(wakesOf(w), 0);
  assert.equal(w.lanes.started.length, 2, 'B holds the only place');
  w.lanes.end(w.lanes.started[1], 'done', { answer: 'B is done.' });
  assert.equal(w.lanes.started[2], a);
  assert.match(inputOf(w), /ended – exit 0\nall green\nI had ended my turn to wait for this; I go on from here\. My last words now are my whole result/);
  w.lanes.end(a, 'done', { answer: 'All tests are green.' });
  assert.equal(statusOf(w, a), 'done');
  assert.equal(wakesOf(w), 1, 'the group came back');
  assert.match(w.splits.pendingResults('ag_ava', CHAT)!.text, /All tests are green\./);
});

test('2.1.189: what a part waits for is read from its whole command, and shows no secret of it', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  const { start } = shell(w);
  const checks = await start(a, `cd "C:/work/${'a-long-folder/'.repeat(9)}"; gh pr checks 1012 --watch`);
  const page = await start(b, 'curl "https://shop.example/report?token=madeup-7341-made-up"');
  w.lanes.end(a, 'done', { answer: 'The checks run.' });
  w.lanes.end(b, 'done', { answer: 'The page loads.' });
  assert.equal(waitsOf(w, a), 'Waiting for the checks of PR 1012 on GitHub', 'its number stands past the cut of the row');
  assert.match(waitsOf(w, b)!, /^Waiting for a command: curl /);
  assert.doesNotMatch(waitsOf(w, b)!, /madeup/);
  await checks.end(0);
  await page.end(0);
});

test('2.1.189: a part whose command waits for memory says so, and names the command once it runs', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  Object.assign(w.services, { heavyCommands: new HeavyQueue({ now: () => Date.now(), free: () => 1.5 * 1024 ** 3, commit: () => undefined, others: () => [], tell: () => undefined }) });
  const { run, start, children } = shell(w);
  const first = await start(undefined, 'npm run build');
  assert.match(await run({ command: 'npm test', why: 'Runs the tests of the login page', background: true }, a), /^Not started yet/);
  w.lanes.end(a, 'done', { answer: 'The tests start by themselves.' });
  assert.equal(waitsOf(w, a), 'Waiting for free memory to start tests');
  await first.end(0);
  assert.equal(children.length, 2, 'its turn came');
  assert.equal(waitsOf(w, a), 'Waiting: Runs the tests of the login page');
  await children[1].end(0);
});

test('a part that waits for its command inside its turn reads the end there, and nobody reads it again', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  const offered = hears(w);
  const { run, start } = shell(w);
  const bg = await start(a);
  assert.match(await run({ wait: bg.id, seconds: 0.01 }, a), new RegExp(`^${bg.id} still runs after 0 s; it has not ended\\. I need not wait for it: its end comes to me by itself\\. Output so far:\\n\\(none yet\\)`));
  const waits = run({ wait: bg.id }, a);
  await bg.end(0, 'stock 7341');
  assert.match(await waits, new RegExp(`^${bg.id} ended after 0 s\\.`));
  assert.equal(offered.length, 0, 'the wait brought it');
  w.lanes.end(a, 'done', { answer: 'Stock: 7341.' });
  assert.equal(statusOf(w, a), 'done', 'nothing is open');
  // Somebody else's wait shows how it stands and takes the end from nobody.
  const other = await start(b);
  const looks = run({ wait: other.id });
  await other.end(1, 'broken');
  assert.match(await looks, /ended after 0 s/);
  assert.equal(offered.length, 1, 'its own part reads it all the same');
  assert.equal(wakesOf(w), 0);
});

test('6.1.39: an end read in an attempt that then fails is in the next one\'s input; read in one that ends, it is read', async () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const offered = hears(w);
  const bg = await shell(w).start(a);
  await bg.end(0, 'built');
  offered[0].take();
  assert.equal(offered[0].read(), '', 'it has it');
  w.lanes.end(a, 'failed', { error: 'overloaded', retryable: true });
  assert.equal(w.lanes.started.length, 2, 'the retry');
  assert.match(inputOf(w), /ended – exit 0\nbuilt/, 'what the failed attempt read may be lost');
  w.lanes.end(a, 'done', { answer: 'Built.' });
  assert.deepEqual([statusOf(w, a), w.lanes.started.length], ['done', 2]);
});

test('6.1.39: told an end, then the run goes on in a session that never had it: the part goes on with it, and its origin reads a late one again', async () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const offered = hears(w);
  const bg = await shell(w).start(a);
  await bg.end(0, 'built');
  const unread = offered[0].take() as () => void;
  assert.equal(offered[0].read(), '');
  unread(); // turn.ts bindTurn
  assert.match(offered[0].read(), /ended – exit 0\nbuilt/);
  w.lanes.end(a, 'done', { answer: 'It runs.' });
  assert.equal(w.lanes.started.length, 2, 'its last words did not know the end');
  assert.match(inputOf(w), /ended – exit 0\nbuilt/);
  w.lanes.end(a, 'done', { answer: 'Built.' });
  assert.deepEqual([statusOf(w, a), w.lanes.started.length], ['done', 2]);

  const x = world();
  splitAndEnd(x, [part('A'), part('B')]);
  const [first] = x.lanes.started;
  const late = await shell(x).start(first);
  x.lanes.end(first, 'done', { answer: 'Finished.' });
  x.splits.markGathered('run_next', x.splits.pendingResults('ag_ava', CHAT)!.splitIds);
  const told = hears(x, 'run_later');
  await late.end(0, 'fine');
  (told[0].take() as () => void)();
  x.splits.afterParentTurn('run_later', 'done');
  assert.match(x.splits.pendingResults('ag_ava', CHAT)?.text ?? '', /ended – exit 0\nfine/);
});

test('6.1.44: told a late end, then the run is built anew without its session: the new input has it, and no later turn again', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a);
  w.lanes.end(a, 'done', { answer: 'Finished.' });
  w.splits.markGathered('run_next', w.splits.pendingResults('ag_ava', CHAT)!.splitIds);
  const offered = hears(w, 'run_later');
  await bg.end(0, 'fine');
  const request = { control: { told: [offered[0].take() as () => void] } } as unknown as TurnRequest;
  // The order of turn.ts: buildTurn reads what is pending into the new input, then bindTurn takes back what the old session was told.
  const rebuilt = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(rebuilt.text, /ended – exit 0\nfine/);
  bindTurn(request, { lastSeq: 0, splitParts: rebuilt.splitIds } as unknown as RoutedTurn);
  assert.equal(offered[0].read(), '', 'the new input has it: it is not offered again');
  w.splits.markGathered('run_later', rebuilt.splitIds);
  w.splits.afterParentTurn('run_later', 'done');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'read once');
});

test('an end the turn did not read is in the part\'s next input, also after a failed attempt', async () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const { start } = shell(w);
  const bg = await start(a);
  await bg.end(0, 'built'); // no tell on these lanes: it reached nobody
  w.lanes.end(a, 'failed', { error: 'overloaded', retryable: true });
  assert.equal(w.lanes.started.length, 2, 'the retry');
  assert.match(inputOf(w), /ended – exit 0\nbuilt/);
  w.lanes.end(a, 'done', { answer: 'Built.' });
  assert.equal(statusOf(w, a), 'done', 'read is read: it does not go round again');
  assert.equal(w.lanes.started.length, 2);

  const x = world();
  splitAndEnd(x, [part('A')]);
  const [first] = x.lanes.started;
  const late = await shell(x).start(first);
  await late.end(1, 'broken');
  x.lanes.end(first, 'done', { answer: 'It runs.' });
  assert.equal(x.lanes.started.length, 2, 'its last words did not know the end');
  assert.match(inputOf(x), /ended – exit 1\nbroken/);
  x.lanes.end(first, 'done', { answer: 'It is broken.' });
  assert.equal(statusOf(x, first), 'done');
});

test('a note to a waiting part, or its origin calling it back, starts it at once', async () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a);
  w.lanes.end(a, 'done', { answer: 'I wait.' });
  assert.equal(w.splits.noteFor(a, 'My origin: leave the tests.'), true);
  assert.equal(statusOf(w, a), 'running');
  assert.match(inputOf(w), /leave the tests/);
  assert.match(inputOf(w), /to wait for "npm test" \(bg_\w+\), which still runs/);
  w.splits.callBack(a, false);
  w.lanes.end(a, 'done', { answer: 'Half of it stands.' });
  assert.equal(statusOf(w, a), 'done', 'called back: it waits no more');
  await bg.end(0);
  assert.match(w.splits.pendingResults('ag_ava', CHAT)!.text, /Its background command: My background command "npm test" \(bg_\w+\) ended – exit 0/);
});

test('6.1.43: "Not finished yet" waits like any other words while a command runs, also over a restart; with nothing open it is a failure', async (t) => {
  const words = "Not done yet: the new commit's checks are still running, and I go on when they end.";
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  const { start } = shell(w);
  const first = await start(a);
  const other = await start(b, 'build b');
  t.after(async () => { await first.end(0); await other.end(0); }); // one still open would keep a failed test's process alive
  const says = (one: World, id: string, text: string) => one.runs.item(one.lanes.lanes.get(id)!.runId, { kind: 'note', name: 'Answer', effectStatus: 'none', data: { answer: true, text, visibility: 'internal' } });
  assert.match(first.text, /shell\.exec with wait would keep my turn open/);
  const example = /plain text "(Not finished yet: waiting for the result\.)"/.exec(first.text)?.[1];
  assert.ok(example, 'a part can copy the last line straight from the answer');
  says(w, a, example);
  w.lanes.end(a, 'failed', { unfinished: true, error: example }); // how split-turn.ts reports such an end
  assert.deepEqual([statusOf(w, a), errorOf(w, a)], ['queued', COMMAND_WAIT]);
  assert.equal(w.splits.get(a)!.split.attempts, 0, 'no attempt used');
  assert.equal(wakesOf(w), 0, 'no failure is told');
  await first.end(0, 'all green');
  assert.equal(w.lanes.started.at(-1), a, 'it goes on');
  assert.match(inputOf(w), /ended – exit 0\nall green\nI had ended my turn to wait for this/);
  w.lanes.end(a, 'failed', { unfinished: true, error: 'Not finished: the server refuses my key.' });
  assert.deepEqual([statusOf(w, a), errorOf(w, a)], ['failed', 'Not finished: the server refuses my key.'], 'nothing is open any more');
  assert.equal(wakesOf(w), 1, 'its origin hears of it at once');

  says(w, b, words);
  w.runs.finish(w.lanes.lanes.get(b)!.runId, { status: 'done', endedAt: w.clock.now() }); // B's turn ended, the app before it was told
  const again = w.restart();
  again.splits.reconcile();
  again.splits.pump();
  assert.deepEqual([statusOf(again, b), errorOf(again, b)], ['running', undefined], 'no failure: how its command ended is unknown now, so it goes on at once');
  assert.ok(again.lanes.started.includes(b), 'in a new attempt');
  const input = again.lanes.turns[again.lanes.started.indexOf(b)].notes.map((note) => note.text).join('\n');
  assert.match(input, /Autark restarted while my background command "build b" \(bg_\w+\) ran; its outcome is unknown/);
});

test('"Finished" or its own end ends the part although its command runs: its origin reads that in one quiet line', async () => {
  for (const own of [false, true]) {
    const w = world();
    splitAndEnd(w, [part('A'), part('B')]);
    const [a] = w.lanes.started;
    const bg = await shell(w).start(a, 'npm run dev');
    if (own) journalAnswer(w.services, w.lanes.lanes.get(a)!.runId, 'The page stands.', 'internal', undefined, { id: 'call_1', wake: false });
    w.lanes.end(a, 'done', { answer: own ? 'I wait for the server.' : 'Finished: the page stands.' });
    assert.equal(statusOf(w, a), 'done');
    assert.equal(anyBackground('ag_ava'), false, 'it brings nobody back');
    const first = w.splits.pendingResults('ag_ava', CHAT)!;
    assert.match(first.text, new RegExp(`Its background command "npm run dev" \\(${bg.id}\\) still runs\\.`));
    w.splits.markGathered('run_next', first.splitIds);
    assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined);
    await bg.end(1, 'port in use');
    assert.equal(wakesOf(w), 0, 'quiet');
    const late = w.splits.pendingResults('ag_ava', CHAT)!;
    assert.match(late.text, /^A background command that a part of me had left running ended after I read that part's result:\n- #1 "A" \(group sgr_\w+\): My background command "npm run dev" \(bg_\w+\) ended – exit 1\nport in use/);
    w.splits.markGathered('run_after', late.splitIds);
    assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'once');
  }
});

test('how a command ended stays, however long its last lines are and however many lines the command itself has', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a, 'npm test\nnpm run lint');
  w.lanes.end(a, 'done', { answer: 'Finished: it runs.' });
  await bg.end(7, Array.from({ length: 30 }, (_, index) => `row ${index + 1} ${'x'.repeat(500)}`).join('\n'));
  const { text } = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(text, new RegExp(`\\nIts background command: My background command "npm test npm run lint" \\(${bg.id}\\) ended – exit 7\\n`));
  assert.match(text, /row 30 x{500}/, 'and the newest lines with it');
});

test('a sibling part that reads the results in between takes the late end from nobody: the origin still gets it', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a, 'npm run dev');
  w.lanes.end(a, 'done', { answer: 'Finished: the page stands.' });
  w.runs.start({ id: 'run_main', agentId: 'ag_ava', conversationId: CHAT, trigger: 'message' });
  const byOrigin = () => w.splits.results('ag_ava', { thread: CHAT, runId: 'run_main' });
  assert.match(byOrigin(), /still runs/);
  await bg.end(1, 'port in use');
  assert.match(w.splits.results('ag_ava', {}), /port in use/, 'a part reads it (its call names no run)');
  w.splits.afterParentTurn('run_main', 'done');
  assert.match(w.splits.pendingResults('ag_ava', CHAT)?.text ?? '', /port in use/);

  w.runs.start({ id: 'run_again', agentId: 'ag_ava', conversationId: CHAT, trigger: 'message' });
  assert.match(w.splits.results('ag_ava', { thread: CHAT, runId: 'run_again' }), /port in use/);
  w.splits.afterParentTurn('run_again', 'done');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'read by the origin itself it is read');
});

test('a running turn of the origin reads such a late end at its next step', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a);
  w.lanes.end(a, 'done', { answer: 'Finished.' });
  w.splits.markGathered('run_next', w.splits.pendingResults('ag_ava', CHAT)!.splitIds);
  const offered = hears(w, 'run_later');
  await bg.end(0, 'fine');
  assert.equal(offered.length, 1);
  assert.equal(offered[0].runId, 'run_later');
  assert.match(offered[0].read(), /ended – exit 0\nfine/);
  offered[0].take();
  assert.equal(offered[0].read(), '');
  w.splits.afterParentTurn('run_later', 'done');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT), undefined, 'read is read');
  assert.equal(wakesOf(w), 0);
});

test('a restart loses no end: the waiting part goes on, an ended part leaves its line, both "outcome unknown"', async (t) => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B'), part('C')]);
  const [a, b, c] = w.lanes.started;
  const { start } = shell(w);
  const running = [await start(a, 'build a'), await start(b, 'build b'), await start(c, 'build c')];
  t.after(async () => { for (const bg of running) await bg.end(0); }); // their time limits must not hold the run
  w.lanes.end(a, 'done', { answer: 'I wait.' });
  w.lanes.end(b, 'done', { answer: 'Finished.' });
  w.runs.finish(w.lanes.lanes.get(c)!.runId, { status: 'done', endedAt: w.clock.now() }); // C's turn ended, the app before it was told
  const again = w.restart();
  again.splits.reconcile();
  again.splits.pump();
  assert.ok(again.lanes.started.includes(a));
  const input = again.lanes.turns[again.lanes.started.indexOf(a)].notes.map((note) => note.text).join('\n');
  assert.match(input, /Autark restarted while my background command "build a" \(bg_\w+\) ran; its outcome is unknown/);
  assert.match(again.splits.pendingResults('ag_ava', CHAT)!.text, /### #2 B[\s\S]*Its background command: Autark restarted while my background command "build b"/);
  assert.equal(wakesOf(w), 0);
  const known = again.lanes.turns.flatMap((turn) => turn.notes.map((note) => note.text)).join('\n');
  assert.equal(known.split('"build a"').length - 1, 1, 'told once');
});

test('6.1.35: a part checks even a command last recorded waiting for memory after restart', async (t) => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  Object.assign(w.services, { heavyCommands: new HeavyQueue({ now: () => Date.now(), free: () => 1.5 * 1024 ** 3, commit: () => undefined, others: () => [], tell: () => undefined }) });
  const { run, start, children } = shell(w);
  const first = await start(b, 'npm run build');
  await run({ command: 'npm test', background: true }, a);
  t.after(async () => { await first.end(0); await children[1]?.end(0); });
  w.lanes.end(a, 'done', { answer: 'I wait.' });
  w.lanes.end(b, 'done', { answer: 'I wait.' });
  const again = w.restart();
  again.splits.reconcile();
  again.splits.pump();
  const inputs = again.lanes.turns.flatMap((turn) => turn.notes.map((note) => note.text)).join('\n');
  assert.match(inputs, /Before Autark restarted, the last record of my background command "npm test" \(bg_\w+\) was that it waited for memory\. It may have started since – I check its result before running it again\./);
  assert.match(inputs, /Autark restarted while my background command "npm run build" \(bg_\w+\) ran; its outcome is unknown/);
});

test('a stopped part takes its commands with it, and nobody hears of them', async () => {
  const w = world();
  const groupId = splitAndEnd(w, [part('A'), part('B')]);
  const [a, b] = w.lanes.started;
  const { start } = shell(w);
  await start(a);
  await start(b);
  assert.equal(backgroundRunning('ag_ava'), true);
  w.lanes.end(b, 'done', { answer: 'I wait.' });
  w.splits.stop({ splitId: b }, 'Not needed.');
  await settle();
  assert.equal(statusOf(w, b), 'stopped', 'a waiting part can be stopped');
  w.splits.stop({ groupId }, 'Stopped.');
  await settle();
  assert.equal(anyBackground('ag_ava'), false, 'both commands ended');
  assert.equal(w.splits.pendingResults('ag_ava', CHAT)?.text.includes('background command') ?? false, false);
});

test('the person stops the turn of a part: its command ends with it, and nobody hears of it', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  await shell(w).start(a, 'npm run dev');
  w.lanes.end(a, 'stopped', { error: 'Stopped by the person.' });
  await settle();
  assert.equal(statusOf(w, a), 'stopped');
  assert.equal(anyBackground('ag_ava'), false);
  assert.doesNotMatch(w.splits.pendingResults('ag_ava', CHAT)?.text ?? '', /background command/);
  assert.doesNotMatch(w.wakes.list('ag_ava').map((wake) => wake.note).join('\n'), /npm run dev/, 'its origin hears of the part, not of the command');
});

test('who ends a part\'s command: itself hears nothing more, its origin ending it is told to it', async () => {
  const w = world();
  splitAndEnd(w, [part('A')]);
  const [a] = w.lanes.started;
  const offered = hears(w);
  const { run, start } = shell(w);
  const own = await start(a);
  await run({ stop: own.id }, a);
  await settle();
  assert.equal(offered.length, 0, 'it knows');
  const other = await start(a, 'npm run dev');
  await run({ stop: other.id });
  await settle();
  assert.equal(offered.length, 1);
  assert.match(offered[0].read(), /^My background command "npm run dev" \(bg_\w+\) was stopped: my origin stopped it\.$/);
  assert.equal(wakesOf(w), 0);
});

test('2.1.204: word of a command that runs on reaches a part at work at its next step, once', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const offered = hears(w);
  const bg = await shell(w).start(a);
  w.splits.commandNews(a, bg.id, 'My command shows no sign of work.');
  assert.deepEqual([offered.length, offered[0].read()], [1, 'My command shows no sign of work.']);
  offered[0].take();
  assert.equal(offered[0].read(), '');
  w.splits.commandNews(a, bg.id, 'It is quiet once more.');
  await bg.end(0, 'all green');
  assert.match(offered.at(-1)!.read(), /^My background command "npm test" \(bg_\w+\) ended – exit 0\nall green/, 'its end takes the place of a word not read yet');
  assert.equal(wakesOf(w), 0);
});

test('2.1.204: a part that waits goes on with such a word and can wait again, without a loop, a failed attempt in between included', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a);
  w.lanes.end(a, 'done', { answer: 'The tests run; I read them when they end.' });
  const since = w.splits.list({}).flatMap((group) => group.splits).find((split) => split.id === a)!.waits!.since;
  const before = w.lanes.started.length;
  w.splits.commandNews(a, bg.id, 'My command shows no sign of work.');
  assert.deepEqual([w.lanes.started.length, w.lanes.started.at(-1)], [before + 1, a]);
  assert.match(inputOf(w), /My command shows no sign of work\.\nI had ended my turn to wait for "npm test" \(bg_\w+\), which still runs; I go on from here\. Ending my turn again waits on\. My last words now/);
  w.lanes.end(a, 'failed', { error: 'overloaded', retryable: true });
  assert.equal(w.lanes.started.length, before + 2);
  assert.match(inputOf(w), /My command shows no sign of work/, 'nobody read it: the next attempt has it');
  w.lanes.end(a, 'done', { answer: 'It waits in a line; I leave it.' });
  assert.deepEqual([statusOf(w, a), errorOf(w, a)], ['queued', COMMAND_WAIT]);
  w.splits.pump();
  assert.equal(w.lanes.started.length, before + 2, 'read: it waits on');
  assert.equal(w.splits.list({}).flatMap((group) => group.splits).find((split) => split.id === a)!.waits!.since, since, 'since when it waits stays');
  await bg.end(0, 'all green');
  assert.equal(w.lanes.started.length, before + 3);
  assert.match(inputOf(w), /ended – exit 0\nall green\nI had ended my turn to wait for this; I go on from here\. My last/);
});

test('2.1.204: of a part that ended for good such a word wakes nobody; its line in the results says it', async () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B')]);
  const [a] = w.lanes.started;
  const bg = await shell(w).start(a, 'npm run dev');
  w.lanes.end(a, 'done', { answer: 'Finished: the page stands.' });
  const wakes = wakesOf(w);
  w.splits.commandNews(a, bg.id, 'My command shows no sign of work.\nready on 5173');
  assert.equal(wakesOf(w), wakes);
  const first = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.match(first.text, /Its background command: My command shows no sign of work\./);
  w.splits.markGathered('run_next', first.splitIds);
  w.splits.commandNews(a, bg.id, 'My command is quiet once more.');
  assert.deepEqual([w.splits.pendingResults('ag_ava', CHAT), wakesOf(w)], [undefined, wakes]);
  await bg.end(1, 'port in use');
  assert.match(w.splits.pendingResults('ag_ava', CHAT)!.text, /ended – exit 1\nport in use/);
});

test('the main turn\'s own command wakes it as before, and so does one whose part nobody knows', async () => {
  const w = world();
  const { start } = shell(w);
  const own = await start();
  assert.match(own.text, /When it ends I am woken/);
  assert.doesNotMatch(own.text, /Not finished yet/);
  await own.end(0);
  assert.equal(wakesOf(w), 1);
  const lost = await start('spl_gone', 'npm run other');
  assert.match(lost.text, /When it ends I am woken/);
  assert.doesNotMatch(lost.text, /Not finished yet/);
  await lost.end(4);
  assert.match(w.wakes.list('ag_ava').map((wake) => wake.note).join('\n'), /npm run other[\s\S]*exit 4/);
});
