// 6.1.22 (24.12.2026): a background command's log is written piece by piece, and the redactor knows whole values only. A value that
// stands across two pieces – a private key of many lines, one in a very long line, one a Stop cut in two – came into the log in
// clear text. Its start now waits for its rest, and what a command ended from outside leaves of one is a note.
// Owns: these assertions only. Never: starts a real shell, or holds a real value.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { handleFor, maskKeyShapes, Redactor } from '../../../src/runtime/secrets/redact.ts';
import { News } from '../../../src/runtime/tools/builtin/command-news.ts';
import { runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { CALL_SECONDS, type Runs } from '../../../src/runtime/waits/late.ts';
import { shellExec } from '../tools/late-shell.ts';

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
  let broken = false, asks = 0;
  const asked = <T>(act: () => T): T => { asks++; if (broken) throw new Error('no secrets now'); return act(); };
  const child = Object.assign(new EventEmitter(), { pid: 100, stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
  const shell: ShellSpawn = (_command, options) => {
    options.signal?.addEventListener('abort', () => child.emit('close', null), { once: true });
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const ctx = {
    agent: { id: 'ag_ada', name: 'Ada' }, runId: 'run_1', mode: 'coding', signal: new AbortController().signal, status() {},
    services: { secrets: {
      redact: (text: string) => asked(() => redactor.redact(text)), unfinished: (text: string) => asked(() => redactor.unfinished(text)),
      list: () => Object.keys(stored).map((id) => ({ id, label: id })), use: async (id: string) => stored[id], // for a call with a handle in its env
    } },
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
    asks: () => asks,
    start: (extra: Record<string, unknown>) => runCommand(shell, ctx, { ...input, ...extra }),
    log,
    /** A call as waits/late.ts makes it, with no log yet; `move` is what happens when it is answered and the command goes on. */
    goes: () => {
      let runs: Runs | undefined;
      const done = runCommand(shell, { ...ctx, late: { news: new News(), began: (one) => { runs = one; }, gone: () => false } }, { ...input, timeoutSeconds: 3600 });
      return { done, move: () => runs!.move!(log) };
    },
    /** shell.exec itself, whose call is answered after CALL_SECONDS while the command runs. */
    call: () => shellExec(shell).run({ command: input.command, timeoutSeconds: 3600 }, { ...ctx, services: { ...ctx.services, paths: { workspace: input.cwd, data: dataDir(t) }, wakes: { wake() {} } } } as unknown as ToolContext),
  };
}
/** A folder of its own for what a call that goes on writes. */
function dataDir(t: TestContext) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'log-secret-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  return data;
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
    const one = f.goes();
    await flush();
    f.out(before);
    f.out(`${LINES.slice(0, 20).join('\n')}\n`);
    one.move();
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
  const first = f.call();
  await flush();
  f.out(`${'step\n'.repeat(3_000)}${MANY.slice(0, 1_000)}`);
  t.mock.timers.tick(CALL_SECONDS * 1000);
  const running = textOf(await first);
  assert.match(running, /^Still running/);
  assert.match(running, /step\n[\s\S]*its last 8000 characters not shown yet\]/);
  assert.doesNotMatch(running, /synthetic/);
  f.ends();
  await flush();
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
  assert.ok(took < 10_000, `${Math.round(took)} ms for 1,000 pieces`); // 1,500 to 3,600 ms on a busy PC, 230,000 when every piece reads all values anew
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
    const one = m.goes();
    await flush();
    m.out(`step 1\ntoken ${value}\n`);
    one.move();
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

// The second look of 24.12.2026: what a log opens with was cut piece by piece as it came, and masked without the piece before it.
test('moved to the background with a value whose label, or whose first lines, came in an earlier piece: none in clear', LIMIT, async (t) => {
  for (const [pieces, stored, whole] of [
    [['PIN:\n', '4912\n'], { pin: '4912', cvc: '127' }, 'PIN:\nsecret://pin\n'],
    [LINES.map((line) => `${line}\n`), { many: MANY, last: `${LINES.at(-1)}\nand more of another` }, 'secret://many\n'],
  ] as [string[], Record<string, string>, string][]) {
    const f = fixture(t, stored);
    const one = f.goes();
    await flush();
    f.out('step 1\n');
    for (const piece of pieces) f.out(piece);
    one.move();
    assert.ok(!/4912|synthetic/.test(f.written()), f.written());
    f.out('done\n');
    f.ends();
    await one.done;
    assert.equal(f.written(), `step 1\n${whole}done\n`);
  }
});

test('a label alone in its line, and its value in the open line after it: the value waits, and its label still counts', LIMIT, async (t) => {
  for (const lead of ['', `${'q '.repeat(33_000)}\n`]) {
    const f = await begun(t, { pin: '4233', cvc: '241' });
    f.out(`${lead}step 1\nPIN:\n4233`);
    assert.equal(f.written(), `${lead}step 1\nPIN:\n`);
    f.out('\n');
    f.out('done\n');
    assert.equal(f.written(), `${lead}step 1\nPIN:\nsecret://pin\ndone\n`);
    f.ends();
    await f.done;
  }
  const f = await begun(t, { pin: '4233', cvc: '241' }); // the case the fuzzing found: a line longer than one piece in front of it
  f.out('q '.repeat(20_000));
  f.out(`${'q '.repeat(13_000)}PIN:\n4233`);
  f.out('\n');
  assert.doesNotMatch(f.written(), /4233/);
  f.ends();
  await f.done;
  assert.doesNotMatch(f.written(), /4233/);
});

// 6.1.31: each part of a log was masked alone, so a number whose label stood in the part before it came in clear.
const PINS = { pin: '4233', cvc: '241' };
const told = (text: string) => { const r = new Redactor(); for (const [id, one] of Object.entries(PINS)) r.set(id, one); return r.redact(text); };

test('cut at every place, a background log says what the masked whole says', LIMIT, async (t) => {
  for (const text of ['step 1\nPIN:\n4233\ndone\n', 'Enter PIN: 4233\n', 'Password:\r\n4233 ok\r\n', 'CVC =\n  241', 'PIN:\n\n4233\n', 'PIN lautet 4233 und 241 Zeilen\n']) {
    const inTwo = Array.from({ length: text.length - 1 }, (_, at) => [text.slice(0, at + 1), text.slice(at + 1)]);
    for (const pieces of [...inTwo, [...text]]) {
      const f = await begun(t, PINS);
      for (const piece of pieces) f.out(piece);
      f.ends();
      await f.done;
      assert.equal(f.written(), told(text), JSON.stringify(pieces));
    }
  }
});

test('the label before the move to the background, on its own pipe, or before a Stop: its number is in no log', LIMIT, async (t) => {
  const m = fixture(t, PINS);
  const one = m.goes();
  await flush();
  m.out('step 1\nPIN:\n');
  one.move();
  m.out('4233\n');
  m.ends();
  await one.done;
  assert.equal(m.written(), `step 1\nPIN:\n${handleFor('pin')}\n`);
  const e = await begun(t, PINS);
  e.err('PIN:\n');
  e.out('noise\n');
  e.err('4233\n');
  e.ends();
  await e.done;
  assert.equal(e.written(), `PIN:\nnoise\n${handleFor('pin')}\n`);
  const s = await begun(t, PINS);
  s.out('PIN:\n');
  s.out('4233');
  t.mock.timers.tick(1_200_000);
  await s.done;
  assert.ok(s.written().startsWith('PIN:\n'));
  assert.doesNotMatch(s.written(), /4233/);
});

/** A made-up private key, line by line: nobody stored it, only its shape says what it is. */
const pem = (name: string, lines = 24) => [`-----BEGIN ${name}-----`, ...Array.from({ length: lines }, (_, index) => `QUJD${index}`.padEnd(64, 'x')), `-----END ${name}-----`];
for (const [name, lines] of [['PRIVATE KEY', 24], ['PGP PRIVATE KEY BLOCK', 24], ['PGP PRIVATE KEY BLOCK', 300]] as const) {
  test(`a key nobody stored, printed line by line (${name}, ${lines} lines): its mark in the log, and after a Stop in the middle of it a note`, LIMIT, async (t) => {
    const f = await begun(t);
    for (const line of ['step 1', ...pem(name, lines), 'step 2']) f.out(`${line}\n`);
    f.ends();
    await f.done;
    assert.equal(f.written(), maskKeyShapes(`step 1\n${pem(name, lines).join('\n')}\nstep 2\n`));
    assert.doesNotMatch(f.written(), /QUJD/);
    const s = await begun(t);
    for (const line of ['step 1', ...pem(name, lines).slice(0, lines - 4)]) s.out(`${line}\n`);
    t.mock.timers.tick(1_200_000);
    const result = textOf(await s.done);
    assert.ok(s.written().startsWith('step 1\n'));
    assert.match(s.written(), NOTE);
    assert.doesNotMatch(s.written() + result, /QUJD/);
  });
}

test('the first line of a key and no last one: the log waits for 16 KB of it, not for good', LIMIT, async (t) => {
  const f = await begun(t);
  f.out(`${pem('PRIVATE KEY')[0]}\n`);
  assert.equal(f.written(), '');
  for (let i = 0; i < 40; i++) f.out(`${'no key at all '.repeat(36)}\n`);
  assert.ok(f.written().includes('no key at all'));
  f.ends();
  await f.done;
});

test('lines like those of a key without end: the log waits for 64 KB of them, not for good', LIMIT, async (t) => {
  const f = await begun(t);
  const lines = pem('PRIVATE KEY', 1_200).slice(0, -1);
  for (let i = 0; i < lines.length; i += 100) f.out(`${lines.slice(i, i + 100).join('\n')}\n`);
  assert.match(f.written(), /QUJD900x/);
  f.ends();
  await f.done;
});

test('a key right behind a very long line, cut anywhere in its first line: no line of it is in the log', LIMIT, async (t) => {
  for (const name of ['PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']) {
    const [begin, ...rest] = pem(name);
    for (let at = 0; at <= begin.length; at++) {
      const f = await begun(t);
      f.out(`${'x'.repeat(70_000)}${begin.slice(0, at)}`);
      f.out(`${begin.slice(at)}\n`);
      for (const line of rest) f.out(`${line}\n`);
      f.ends();
      await f.done;
      assert.doesNotMatch(f.written(), /QUJD/, `${name}, cut after ${at}`);
      assert.equal(f.written(), maskKeyShapes(`${'x'.repeat(70_000)}${pem(name).join('\n')}\n`), `${name}, cut after ${at}`);
    }
  }
});

test('moved to the background after more than it keeps whole: the end of what came is in the log, masked', LIMIT, async (t) => {
  const f = fixture(t, PINS);
  const one = f.goes();
  await flush();
  f.out(`${'y'.repeat(99)}\n`.repeat(6_000));
  f.out('PIN:\n4233\nstep 2\n');
  one.move();
  f.out('step 3\n');
  f.ends();
  await one.done;
  assert.ok(f.written().endsWith(`y\nPIN:\n${handleFor('pin')}\nstep 2\nstep 3\n`), f.written().slice(-200));
  assert.doesNotMatch(f.written(), /not shown yet/);
});

test('a short value of the env withholds the part it shows in, and no part after it', LIMIT, async (t) => {
  const f = fixture(t, PINS);
  const done = f.start({ timeoutSeconds: 1200, log: f.log, news: new News(), env: { CODE: handleFor('pin') } });
  await flush();
  for (const piece of ['one\n', '4233\n', 'two\n', 'three\n']) f.out(piece);
  f.ends();
  await done;
  assert.match(f.written(), /^one\n\[Output withheld: [^\]]+\]two\nthree\n$/);
});

test('a command still in its call has no log: its pieces are not looked at one by one', LIMIT, async (t) => {
  const f = fixture(t);
  const one = f.goes();
  await flush();
  f.breaks(true); // every question to the redactor would throw, and be counted
  const before = f.asks();
  for (let i = 0; i < 40; i++) f.out('one more line of a build\n');
  assert.equal(f.asks(), before);
  f.breaks(false);
  f.ends();
  await one.done;
});

test('what never ends to look like a start does not hold the log up for good', LIMIT, async (t) => {
  const f = await begun(t, { cvc: '127' });
  f.out('Tests passed: 312\n');
  for (let i = 0; i < 40; i++) f.out(`${'-'.repeat(2_000)}\n`);
  assert.ok(f.written().startsWith('Tests passed: 312\n---'), `${f.written().length} written`);
  f.ends();
  await f.done;
});

test('many short lines in one piece are no long line: what is open of the last one waits, the rest comes at once', LIMIT, async (t) => {
  const f = await begun(t);
  f.out(`${'step\n'.repeat(20_000)}half a li`);
  assert.equal(f.written(), 'step\n'.repeat(20_000));
  f.out('ne\n');
  assert.equal(f.written(), `${'step\n'.repeat(20_000)}half a line\n`);
  f.ends();
  await f.done;
});

test('a key without end, no break in it: masked, not held for good, and few questions to the redactor for each piece', LIMIT, async (t) => {
  const f = await begun(t);
  f.out('step 1\nAuthorization: Bearer ');
  const before = f.asks();
  for (let i = 0; i < 16; i++) f.out('q7Rk2vXz'.repeat(4_096));
  assert.ok(f.asks() - before < 16 * 20, `${f.asks() - before} questions`);
  assert.ok(f.written().length > 'step 1\n'.length, 'it goes on');
  f.out('\ndone\n');
  assert.ok(f.written().endsWith('\ndone\n'));
  f.ends();
  await f.done;
});

test('the cut in a very long line keeps whole characters', LIMIT, async (t) => {
  const f = await begun(t);
  f.out(`${'x'.repeat(70_000)}😀y`);
  assert.equal(f.written(), 'x'.repeat(70_000));
  f.out('\n');
  assert.equal(f.written(), `${'x'.repeat(70_000)}😀y\n`);
  f.ends();
  await f.done;
});
