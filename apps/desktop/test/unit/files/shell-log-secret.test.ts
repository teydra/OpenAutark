// 6.1.22 (24.12.2026): a background command's log is written piece by piece, and the redactor knows whole values only. A value that
// stands across two pieces – a private key of many lines, one in a very long line, one a Stop cut in two – came into the log in
// clear text. Its start now waits for its rest, and what a command ended from outside leaves of one is a note.
// Owns: these assertions only. Never: starts a real shell, or holds a real value.

import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import { News } from '../../../src/runtime/tools/builtin/command-news.ts';
import { runCommand, takeHeld } from '../../../src/runtime/tools/builtin/command.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const LIMIT = { timeout: 30_000 };
const WORD = 'orangeviolet:rest?of(it)all';
const LINES = Array.from({ length: 30 }, (_, index) => `synthetic line ${index} of one stored value`);
const MANY = LINES.join('\n');
const NOTE = /… \[its last \d+ characters not shown: they may be part of a secret\]\n$/;
const textOf = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

function fixture(t: TestContext, stored: Record<string, string> = { word: WORD, many: MANY }) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const redactor = new Redactor();
  for (const [id, value] of Object.entries(stored)) redactor.set(id, value);
  let broken = false;
  const asked = <T>(act: () => T): T => { if (broken) throw new Error('no secrets now'); return act(); };
  const child = Object.assign(new EventEmitter(), { pid: 100, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
  const shell: ShellSpawn = (_command, options) => {
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const ctx = {
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', mode: 'coding', signal: new AbortController().signal, status() {},
    services: { secrets: { redact: (text: string) => asked(() => redactor.redact(text)), unfinished: (text: string) => asked(() => redactor.unfinished(text)) } },
  } as unknown as ToolContext;
  let written = '';
  const log = (part: string) => { written += part; };
  const input = { command: 'node job.js', cwd: process.cwd() };
  return {
    out: (text: string) => child.stdout.emit('data', text),
    err: (text: string) => child.stderr.emit('data', text),
    ends: () => child.emit('close', 0),
    written: () => written,
    breaks: (now: boolean) => { broken = now; },
    start: (extra: Record<string, unknown>) => runCommand(shell, ctx, { ...input, ...extra }),
    log,
  };
}
/** Started in the background; its end is awaited through `done`, so that starting it does not wait for it. */
async function begun(t: TestContext, stored?: Record<string, string>) {
  const f = fixture(t, stored);
  const done = f.start({ timeoutSeconds: 1200, log: f.log, news: new News() });
  await flush();
  return { ...f, done };
}

test('a value of many lines that comes in two pieces stands in the log as its handle, and nothing around it is lost', LIMIT, async (t) => {
  for (const at of [LINES[0].length + 1, 200, MANY.length - 1]) {
    const f = await begun(t);
    f.out(`step 1\n${MANY.slice(0, at)}`);
    assert.equal(f.written(), 'step 1\n', `only what is no part of it, cut at ${at}`);
    f.out(`${MANY.slice(at)}\nstep 2\n`);
    assert.equal(f.written(), 'step 1\nsecret://many\nstep 2\n');
    f.ends();
    await f.done;
    assert.equal(f.written(), 'step 1\nsecret://many\nstep 2\n');
  }
});

test('line by line too, and one that only begins like it comes whole', LIMIT, async (t) => {
  const f = await begun(t);
  for (const line of LINES) f.out(`${line}\n`);
  f.out('next\n');
  assert.equal(f.written(), 'secret://many\nnext\n');
  f.out(`${LINES[0]}\n${LINES[1]}\n`);
  f.out('something else\n');
  assert.equal(f.written(), `secret://many\nnext\n${LINES[0]}\n${LINES[1]}\nsomething else\n`);
  f.out(`${LINES[0]}\n`);
  f.ends();
  await f.done;
  assert.ok(f.written().endsWith(`something else\n${LINES[0]}\n`), 'at a command\'s own end nothing more can come');
});

test('a value across the cut of a very long line', LIMIT, async (t) => {
  const f = await begun(t);
  const long = 'x'.repeat(70_000);
  f.out(`${long} ${WORD.slice(0, 14)}`);
  assert.equal(f.written(), `${long} `);
  f.out(`${WORD.slice(14)} y\n`);
  assert.equal(f.written(), `${long} secret://word y\n`);
  f.ends();
  await f.done;
});

test('a very long line that comes in two pieces, cut after the first letters of a value', LIMIT, async (t) => {
  for (const at of [1, 2, 3]) {
    const f = await begun(t);
    f.out(`${'x'.repeat(70_000)} ${WORD.slice(0, at)}`);
    f.out(`${WORD.slice(at)} y\n`);
    assert.equal(f.written(), `${'x'.repeat(70_000)} secret://word y\n`, `cut after ${at}`);
    f.ends();
    await f.done;
  }
});

test('ended from outside in the middle of a value: a note, and on the other pipe as well', LIMIT, async (t) => {
  for (const [out, err] of [[`Use ${WORD.slice(0, 13)}`, ''], [`Use ${WORD.slice(0, 13)}`, 'rest?'], [LINES.slice(0, 3).join('\n'), '']]) {
    const f = await begun(t);
    f.out(`step 1\n${out}`);
    if (err) f.err(err);
    t.mock.timers.tick(1_200_000);
    await f.done;
    assert.ok(f.written().startsWith('step 1\n'));
    assert.match(f.written(), NOTE);
    assert.doesNotMatch(f.written(), /orange|rest\?|synthetic/);
  }
  const f = await begun(t);
  f.out('step 1\nstep 2 of');
  t.mock.timers.tick(1_200_000);
  await f.done;
  assert.equal(f.written(), 'step 1\nstep 2 of', 'an end that is no part of one stays');
});

test('moved to the background in the middle of a value: its log opens without it, also where the output outgrew its budget', LIMIT, async (t) => {
  for (const before of ['step 1\n', `${'y'.repeat(99)}\n`.repeat(6_000)]) {
    const f = fixture(t);
    const first = f.start({ timeoutSeconds: 3600, soft: true });
    await flush();
    f.out(before);
    f.out(`${LINES.slice(0, 20).join('\n')}\n`);
    t.mock.timers.tick(600_000);
    const id = /wait: "(run_\w+)"/.exec(textOf(await first))![1];
    const one = takeHeld(id, 'ag_ada')!;
    one.move(1200, f.log);
    assert.doesNotMatch(f.written(), /synthetic/);
    f.out(`${LINES.slice(20).join('\n')}\nstep 2\n`);
    f.ends();
    await one.done;
    assert.ok(f.written().endsWith('secret://many\nstep 2\n'), f.written().slice(-200));
    assert.doesNotMatch(f.written(), /synthetic/);
  }
});

test('what a call shows of a command that still works, or that its limit ended: no half of a value longer than the usual cut', LIMIT, async (t) => {
  const f = fixture(t);
  const first = f.start({ timeoutSeconds: 3600, soft: true });
  await flush();
  f.out(`${'step\n'.repeat(3_000)}${MANY.slice(0, 1_000)}`);
  t.mock.timers.tick(600_000);
  const running = textOf(await first);
  assert.match(running, /step\n[\s\S]*its last 8000 characters not shown yet\]/);
  assert.doesNotMatch(running, /synthetic/);
  const g = fixture(t);
  const done = g.start({ timeoutSeconds: 5 });
  await flush();
  g.out(`${'step\n'.repeat(3_000)}${MANY.slice(0, 1_000)}`);
  t.mock.timers.tick(5_000);
  const ended = textOf(await done);
  assert.match(ended, /exit timeout\nstep\n[\s\S]*its last 8000 characters left out\]$/);
  assert.doesNotMatch(ended, /synthetic/);
});

test('asked at every piece of a long output, with many values stored: it takes no time to speak of', LIMIT, () => {
  const redactor = new Redactor();
  for (let i = 0; i < 300; i++) redactor.set(`sec_${i}`, `${i}-${'abcdefghij'.repeat(i % 10 ? 4 : 300)}-${i}`);
  const piece = `${'compiled one more file of many\n'.repeat(130)}`;
  redactor.unfinished(piece);
  const from = performance.now();
  for (let i = 0; i < 1_000; i++) redactor.unfinished(piece);
  const took = performance.now() - from;
  assert.ok(took < 2_000, `${Math.round(took)} ms for 1,000 pieces`);
  redactor.set('late', 'compiled one more file of many\nand then more');
  assert.equal(redactor.unfinished('compiled one more file of many\n'), 31, 'a value stored since counts');
  redactor.remove('late');
  assert.equal(redactor.unfinished('compiled one more file of many\n'), 0, 'a removed one no longer');
});

// The review of 24.12.2026: the cut in front of a possible start went through a whole value that ends like one, and wrote both halves.
const ENDS_LIKE_A_START: [name: string, value: string, stored: Record<string, string>][] = [
  ['as another begins', 'Quartz-Meadow-91-Lantern-key', { a: 'Quartz-Meadow-91-Lantern-key', b: 'key-Harbor-55-Violet' }],
  ['as it begins itself', 'sunRiverStonesun', { a: 'sunRiverStonesun' }],
  ['as a CVC begins', 'Harbor-Violet-7712', { a: 'Harbor-Violet-7712', cvc: '127' }],
  ['a PIN known by its label', 'PIN: 4912', { pin: '4912', cvc: '127' }],
];
for (const [name, value, stored] of ENDS_LIKE_A_START) {
  const told = (text: string) => { const r = new Redactor(); for (const [id, one] of Object.entries(stored)) r.set(id, one); return r.redact(text); };
  const clear = (log: string) => log.includes(value) || log.replace(/\s/g, '').includes(value.slice(0, 7).replace(/\s/g, ''));

  test(`a whole value that ends like a start, ${name}: masked in the log, also in a line over 64 KiB`, LIMIT, async (t) => {
    assert.ok(!told(value).includes(value), 'the redactor knows it whole');
    for (const lead of ['token ', `${'x'.repeat(70_000)} `]) {
      const f = await begun(t, stored);
      f.out(`${lead}${value}\n`);
      assert.ok(!clear(f.written()), f.written().slice(-60));
      f.out('done\n');
      assert.equal(f.written(), told(`${lead}${value}\ndone\n`));
      f.ends();
      await f.done;
    }
  });

  test(`a whole value that ends like a start, ${name}: then a Stop, or the move to the background`, LIMIT, async (t) => {
    const s = await begun(t, stored);
    s.out(`step 1\ntoken ${value}\n`);
    t.mock.timers.tick(1_200_000);
    await s.done;
    assert.ok(s.written().startsWith('step 1\n'));
    assert.match(s.written(), NOTE);
    assert.ok(!clear(s.written()), s.written());
    const m = fixture(t, stored);
    const first = m.start({ timeoutSeconds: 3600, soft: true });
    await flush();
    m.out(`step 1\ntoken ${value}\n`);
    t.mock.timers.tick(600_000);
    const one = takeHeld(/wait: "(run_\w+)"/.exec(textOf(await first))![1], 'ag_ada')!;
    one.move(1200, m.log);
    assert.ok(!clear(m.written()), m.written());
    m.out('done\n');
    m.ends();
    await one.done;
    assert.equal(m.written(), told(`step 1\ntoken ${value}\ndone\n`));
  });
}

test('many whole values in a row, each ending like a start, in one very long line: none in clear, and the log goes on', LIMIT, async (t) => {
  const f = await begun(t, { a: 'sunRiverStonesun' });
  for (let i = 0; i < 6; i++) f.out(`${'x'.repeat(30_000)} ${'sunRiverStonesun '.repeat(20)}`);
  assert.ok(f.written().length > 100_000, `${f.written().length}`);
  f.out('done\n');
  assert.doesNotMatch(f.written(), /River/);
  assert.equal(f.written(), `${`${'x'.repeat(30_000)} ${'secret://a '.repeat(20)}`.repeat(6)}done\n`);
  f.ends();
  await f.done;
});

test('a line that only ends like a stored value comes whole with the next output, not cut in its last number', LIMIT, async (t) => {
  const f = await begun(t, { cvc: '127' });
  f.out('step 1\nTests passed: 312\n');
  assert.equal(f.written(), 'step 1\n');
  f.out('done\n');
  assert.equal(f.written(), 'step 1\nTests passed: 312\ndone\n');
  f.ends();
  await f.done;
});

test('nothing can be masked for a moment: it waits, and nothing of it comes in clear', LIMIT, async (t) => {
  const f = await begun(t, { a: 'sunRiverStonesun' });
  f.breaks(true);
  f.out('step 1\ntoken sunRiverStonesun\n');
  assert.equal(f.written(), '');
  f.breaks(false);
  f.out('done\n');
  assert.equal(f.written(), 'step 1\ntoken secret://a\ndone\n');
  f.ends();
  await f.done;
});
