// Input secrets on a Windows PC (owner 06.12.2026): computer.record_input runs the recorder process over one window,
// stores the person's clicks window-relative as a secret of kind input-sequence and gives the agent only the handle and a
// description; computer.enter_input replays it once with the helper's own 'path' drags after checking the window's app,
// size, layout and labels – a shifted layout is followed, a shuffled pad or a resized window is refused with nothing
// touched, and a replay after which the window looks the same marks it "check needed" until the person allows one more try
// in Settings › Secrets. Owns: these assertions only. Never: a real helper, a real recorder or a real window.

import { RECORD_SECONDS } from '../../../src/runtime/secrets/input-sequence.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock, MemoryLogger } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { computerInputTools, replayWindow } from '../../../src/runtime/computer/input-tools.ts';
import { hitIndex, windowNodes, type ComputerInputDeps } from '../../../src/runtime/computer/input-record.ts';
import { PointerLease } from '../../../src/runtime/computer/lease.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { parseInput } from '../../../src/runtime/secrets/input-sequence.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import { errorCodeOf, TARGET_COVERED, type HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { WindowInfo } from '../../../src/runtime/computer/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};
const WX = 100, WY = 50, WW = 800, WH = 600, APP = 'bankpad', HWND = 4242;
const KEY = 80;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/** A 0–9 pad as UI Automation nodes in screen pixels; `labels` in reading order, `dy` moves the pad inside the window. */
function pad(labels = DIGITS, dy = 0) {
  const nodes: Array<Record<string, unknown>> = [{ d: 0, p: -1, rid: 'r', role: 'window', name: 'Bank', rect: [WX, WY, WW, WH] }];
  labels.forEach((label, i) => {
    const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
    nodes.push({ d: 1, p: 0, rid: `k${i}`, role: 'button', name: label, aid: 'key', patterns: ['invoke'], rect: [WX + 200 + col * 120, WY + 100 + row * 110 + dy, KEY, KEY] });
  });
  return nodes;
}
/** A key's centre in screen pixels (fixed pad, no shift). */
const centre = (label: string) => {
  const i = DIGITS.indexOf(label);
  const col = i < 9 ? i % 3 : 1, row = i < 9 ? Math.floor(i / 3) : 3;
  return { x: WX + 200 + col * 120 + KEY / 2, y: WY + 100 + row * 110 + KEY / 2 };
};
const PIN = ['2', '5', '8', '0'];
const recorderAnswer = (result = 'done') => JSON.stringify({ result, strokes: result === 'done' ? PIN.map((label, i) => ({ t: i * 500, d: 70, p: [[centre(label).x, centre(label).y, 0], [centre(label).x + 1, centre(label).y, 70]] })) : [] });

interface State { nodes: Array<Record<string, unknown>>; rect: [number, number, number, number]; open: boolean; foreground: boolean }

function setup(options: { works?: () => boolean; recorder?: () => string; pathFails?: (index: number) => WorkforceError | undefined; moveDuringRecord?: boolean; language?: string } = {}) {
  const db = new Db(':memory:');
  migrate(db);
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  const state: State = { nodes: pad(), rect: [WX, WY, WW, WH], open: true, foreground: true };
  const calls: Array<{ op: HelperOp; args: Record<string, unknown> }> = [];
  const spawned: string[][] = [];
  const recording: boolean[] = [];
  let paths = 0;
  let windowsOverride: WindowInfo[] | undefined;
  const helper: HelperClient = {
    async call<T>(op: HelperOp, args: Record<string, unknown> = {}): Promise<T> {
      calls.push({ op, args });
      if (op === 'tree') return { hwnd: HWND, title: 'Bank', nodes: state.open ? state.nodes : [] } as T;
      if (op === 'focus_window') return { focused: true } as T;
      if (op === 'cursor') return { x: 5, y: 5 } as T;
      if (op === 'path') {
        const failed = options.pathFails?.(paths++);
        if (failed) throw failed;
        if (paths === PIN.length && (options.works ?? (() => true))()) state.nodes = [state.nodes[0], { d: 1, p: 0, rid: 'ok', role: 'button', name: 'Sign out', patterns: ['invoke'], rect: [WX + 20, WY + 20, 120, 40] }];
        return { done: true } as T;
      }
      return { done: true } as T;
    },
    running: () => true,
    dispose: async () => {},
  };
  const windows = (): WindowInfo[] => [
    ...(state.open ? [{ hwnd: HWND, title: 'Bank – Max', process: APP, pid: 9, rect: state.rect, minimized: false, foreground: state.foreground, app: false }] : []),
    { hwnd: 7, title: 'Autark', process: 'Autark', pid: 1, rect: [0, 0, 1200, 900], minimized: false, foreground: !state.foreground, app: true },
  ];
  const deps: ComputerInputDeps = {
    supervisor: {
      spawn: (input) => {
        spawned.push([input.command, ...input.args]);
        const stdout = new EventEmitter();
        let done!: (code: number) => void;
        const exited = new Promise<number | null>((resolve) => { done = resolve; });
        setTimeout(() => {
          if (options.moveDuringRecord) state.rect = [WX + 30, WY, WW, WH];
          stdout.emit('data', Buffer.from(`${(options.recorder ?? recorderAnswer)()}\n`));
          done(0);
        }, 1);
        return { child: { stdout }, exited, release: async () => { done(1); } } as never;
      },
    },
    recorder: 'C:\\app\\resources\\computer\\windows-record.ps1',
    helper: () => helper,
    lease: new PointerLease({ now: () => Date.now() }),
    guardHuman: async () => {},
    windows: async () => windowsOverride ?? windows(),
    setRecording: (on) => { recording.push(on); },
    platform: 'win32',
  };
  const services = { db, secrets: vault, settings: { get: () => ({ profile: { language: options.language ?? 'en' } }) }, devices: { self: () => ({ id: 'dev_desk', name: 'Desk PC' }), list: () => [] } } as unknown as RuntimeServices;
  const ctx = { agent: { id: 'ag_konrad', name: 'Konrad' }, runId: 'run_1', mode: 'computer', services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  const tools = new Map(computerInputTools({ inputDeps: () => deps }).map((tool) => [tool.name, tool]));
  const run = (name: string, args: Record<string, unknown>) => tools.get(name)!.run(args as never, ctx);
  const pathCalls = () => calls.filter((call) => call.op === 'path');
  return { vault, state, calls, pathCalls, spawned, recording, run, windows, override: (list: WindowInfo[]) => { windowsOverride = list; } };
}
const text = (out: ToolOutput) => out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');
const DESCRIPTION = 'Bank app sign-in window, number pad 0–9 in the middle.';

async function recorded(f: ReturnType<typeof setup>) {
  const out = await f.run('computer.record_input', { name: 'Bank PIN pad', description: DESCRIPTION });
  assert.equal(out.isError ?? false, false, text(out));
  const secret = /secret:\/\/[\w-]+/.exec(text(out))![0];
  return { out, secret, id: secret.slice('secret://'.length) };
}
// 3.4.9 (Stanislaus 08.12.2026 tapped ✕ on a bar he didn't understand): the bar speaks the Autark profile language, like the
// phone's, never Windows' own; the agent's name is no longer on it.
test('record: the bar is German exactly when the profile language is German', async () => {
  for (const [language, german] of [['de-AT', true], ['de', true], ['en', false], ['fr', false]] as const) {
    const f = setup({ language });
    await recorded(f);
    const args = f.spawned[0];
    assert.equal(JSON.parse(Buffer.from(args[args.length - 1], 'base64').toString('utf8')).german, german, language);
  }
});

const stored = async (f: ReturnType<typeof setup>, id: string) => parseInput(await f.vault.use(id, 'ag_test', 'dev_desk', true));
/** The pad back as it was (after a replay changed it). */
const reset = (f: ReturnType<typeof setup>, labels = DIGITS, dy = 0) => { f.state.nodes = pad(labels, dy); f.calls.length = 0; };

test('record: the recorder runs over the window, screenshots wait meanwhile, and the agent gets only the handle and a description', async () => {
  const f = setup();
  const { out, id } = await recorded(f);
  const said = text(out);
  assert.match(said, /Stored the person's input as secret:\/\//);
  assert.match(said, /computer\.enter_input on Desk PC, a window of bankpad, 800×600 window/);
  assert.match(said, /10 clickable areas at record time/);
  for (const leak of ['autark-input', '"strokes"', String(centre('5').x), String(centre('8').y), 'Max', '"label"']) assert.ok(!said.includes(leak), `output leaks ${leak}`);
  assert.deepEqual(f.recording, [true, false], 'agents\' screenshots are blocked exactly while the recorder runs');
  const [command, ...args] = f.spawned[0];
  assert.equal(command, 'powershell.exe');
  assert.deepEqual(args.slice(-4), ['-File', 'C:\\app\\resources\\computer\\windows-record.ps1', '-Request', args[args.length - 1]]);
  assert.deepEqual(JSON.parse(Buffer.from(args[args.length - 1], 'base64').toString('utf8')), { seconds: RECORD_SECONDS, rect: [WX, WY, WW, WH], german: false });
  const value = await stored(f, id);
  assert.equal(value.surface, 'windows');
  assert.equal(value.device, 'dev_desk');
  assert.equal(value.app, APP);
  assert.equal(value.title, 'Bank – Max', 'the window title stays inside the secret');
  assert.deepEqual(value.screen, { w: WW, h: WH });
  assert.deepEqual(value.elements.map((element) => element.label), PIN, 'the pressed keys\' labels stay inside the secret');
  assert.equal(value.fingerprint.length, 10);
  assert.equal(value.changes, false, 'the fake window stayed the same at record time');
  assert.equal(value.strokes[0].p[0][0], Math.round(((centre('2').x - WX) / WW) * 10_000) / 10_000, 'window-relative and normalized');
  assert.equal(f.vault.list().find((entry) => entry.id === id)!.hint, 'Ready · PC input');
});

test('record: ✕, the timeout, a recorder error, Autark in front and a window that moved store nothing', async () => {
  for (const result of ['cancelled', 'timeout', 'error']) {
    const f = setup({ recorder: () => recorderAnswer(result) });
    const out = await f.run('computer.record_input', { name: 'PIN', description: DESCRIPTION });
    assert.equal(out.isError, true);
    assert.match(text(out), /Nothing was recorded/);
    assert.equal(f.vault.list().length, 0);
  }
  const front = setup();
  front.state.foreground = false;
  const out = await front.run('computer.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.match(text(out), /Autark's own window/);
  assert.equal(front.spawned.length, 0, 'nothing was shown to the person');
  const moved = setup({ moveDuringRecord: true });
  const outMoved = await moved.run('computer.record_input', { name: 'PIN', description: DESCRIPTION });
  assert.match(text(outMoved), /moved or changed its size during the recording, so nothing was stored/);
  assert.equal(moved.vault.list().length, 0);
});

test('replay: the same window gets the recorded points as path drags, after it came to the front', async () => {
  const f = setup();
  const { id } = await recorded(f);
  reset(f);
  const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /Entered secret:\/\/[\w-]+ once/);
  const ops = f.calls.map((call) => call.op);
  assert.ok(ops.indexOf('focus_window') < ops.indexOf('path'), 'the window comes to the front before anything is pressed');
  const drags = f.pathCalls();
  assert.equal(drags.length, PIN.length);
  PIN.forEach((label, i) => {
    const args = drags[i].args as { end: string; drag: number[]; steps: number[] };
    assert.equal(args.end, 'drag');
    assert.deepEqual(args.drag.slice(0, 2), [centre(label).x, centre(label).y], `stroke ${i} presses its key`);
    assert.deepEqual(args.steps.slice(-3, -1), [centre(label).x, centre(label).y], 'the way there ends on the first point');
  });
  assert.equal((await stored(f, id)).status, 'ready');
});

test('replay: a pad moved 40 px down inside the window is followed', async () => {
  const f = setup();
  const { id } = await recorded(f);
  reset(f, DIGITS, 40);
  const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /shifted a little/);
  assert.deepEqual((f.pathCalls()[0].args as { drag: number[] }).drag.slice(0, 2), [centre('2').x, centre('2').y + 40]);
});

test('replay: a shuffled pad, a resized window and another process are refused with nothing touched', async () => {
  const f = setup();
  const { id } = await recorded(f);
  reset(f, ['5', '2', '3', '4', '1', '6', '7', '9', '8', '0']);
  let out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.equal(out.isError, true);
  assert.match(text(out), /other labels .* Nothing was touched/s);
  reset(f);
  f.state.rect = [WX, WY, WW + 200, WH];
  out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.match(text(out), /1000×600 .* Resize the window to the recorded size/s);
  assert.equal(f.calls.filter((call) => call.op === 'path' || call.op === 'focus_window').length, 0, 'nothing was pressed or brought up');
  f.state.open = false;
  await assert.rejects(f.run('computer.enter_input', { secret: `secret://${id}` }), /No window of bankpad is open.*Nothing was touched/);
  assert.equal((await stored(f, id)).status, 'ready');
});

test('replay: a window that looks the same afterwards marks check needed; the next replay waits for the person\'s OK in Settings', async () => {
  const f = setup({ works: () => false });
  const { id } = await recorded(f);
  // At record time the window moved on (a sign-in that worked); the fake window stays → changes must be true for the check.
  const value = await stored(f, id);
  await f.vault.save({ id, label: 'Bank PIN pad', kind: 'input-sequence', value: `autark-input/1\n${JSON.stringify({ ...value, changes: true })}` });
  reset(f);
  let out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.equal(out.isError, true);
  assert.match(text(out), /still looks the same .* I do not try again/s);
  assert.equal((await stored(f, id)).status, 'check');
  reset(f);
  out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.match(text(out), /Settings › Secrets/);
  assert.equal(f.pathCalls().length, 0, 'no second try without the person');
  await f.vault.inputLog(id, true);
  assert.equal((await stored(f, id)).status, 'ready');
});

test('replay: the person moving the mouse before the first press touches nothing; a stop after it marks check needed', async () => {
  const human = new WorkforceError('conflict', 'The person moved the mouse, so the pointer stopped on its way and nothing was pressed.', { details: { humanActive: true } });
  const f = setup({ pathFails: (index) => (index === 0 ? human : undefined) });
  const { id } = await recorded(f);
  reset(f);
  let out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.match(text(out), /Not entered: .*Nothing was touched/s);
  assert.equal((await stored(f, id)).status, 'ready');
  const later = setup({ pathFails: (index) => (index === 2 ? new WorkforceError('conflict', 'The person moved the mouse during the drag, so it was let go early.') : undefined) });
  const second = await recorded(later);
  reset(later);
  out = await later.run('computer.enter_input', { secret: `secret://${second.id}` });
  assert.match(text(out), /stopped part-way/);
  assert.ok(!/\d+ of \d+/.test(text(out)), 'no stroke count');
  assert.equal((await stored(later, second.id)).status, 'check');
});

// Review 06.12.2026, #200 finding 1: the helper's own message can name a screen point; it never reaches the agent or the log.
test('replay: a helper error reaches the agent and the log in fixed words, never with a screen point', async () => {
  const cases: Array<[number, WorkforceError, RegExp, 'ready' | 'check']> = [
    [2, new WorkforceError('conflict', 'The person moved the mouse during the drag, so it was let go early at 812,433. Look at the screen before you go on.'), /stopped part-way \(The person moved the mouse during a press/, 'check'],
    [0, new WorkforceError('bad_request', 'The point (1234, 567) is outside the screen (0,0 1920x1080).'), /Not entered: A point of the recording lies outside the screen now\. Nothing was touched/, 'ready'],
    [1, new WorkforceError('internal', 'helper crashed at 777,888'), /stopped part-way \(The computer refused the step/, 'check'],
  ];
  for (const [index, error, said, status] of cases) {
    const f = setup({ pathFails: (i) => (i === index ? error : undefined) });
    const { id } = await recorded(f);
    reset(f);
    const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
    assert.equal(out.isError, true);
    assert.match(text(out), said);
    const value = await stored(f, id);
    for (const leak of ['812', '433', '1234', '567', '1920', '777', '888']) {
      assert.ok(!text(out).includes(leak), `output leaks ${leak}`);
      assert.ok(!JSON.stringify(value.log.map(({ at: _at, ...entry }) => entry)).includes(leak), `log leaks ${leak}`); // `at` is a clock time in ms – its digits may match by chance
    }
    assert.equal(value.status, status);
  }
});

// Review 06.12.2026, #200 finding 2: a toast or an always-on-top popup over the target never gets the press.
test('replay: every press names its target window; a window over it stops before the press', async () => {
  const covered = () => new WorkforceError('conflict', 'Another window lies over the target window where a press would land, so nothing was pressed.', { details: { covered: true } });
  const f = setup({ pathFails: (i) => (i === 0 ? covered() : undefined) });
  const { id } = await recorded(f);
  reset(f);
  let out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.match(text(out), /Not entered: Another window \(a popup or a notification\) lay over the recorded window.*Nothing was touched/s);
  assert.equal((f.pathCalls()[0].args as { target?: number }).target, HWND, 'the helper checks the window under the press points');
  assert.equal((await stored(f, id)).status, 'ready', 'nothing was pressed: no failed try');
  const later = setup({ pathFails: (i) => (i === 2 ? covered() : undefined) });
  const second = await recorded(later);
  reset(later);
  out = await later.run('computer.enter_input', { secret: `secret://${second.id}` });
  assert.match(text(out), /stopped part-way \(Another window/);
  assert.equal((await stored(later, second.id)).status, 'check', 'earlier strokes went in: the person checks first');
  assert.equal(errorCodeOf(TARGET_COVERED), 'conflict');
  const source = readFileSync(new URL('../../../resources/computer/windows-helper.ps1', import.meta.url), 'utf8');
  const drag = source.slice(source.indexOf('if (end == "drag")'), source.indexOf('if (end != "none"'));
  assert.ok(drag.indexOf('OnTarget(a, held)') > 0 && drag.indexOf('OnTarget(a, held)') < drag.indexOf('Start(a)'), 'every held point before the pointer moves');
  assert.ok(drag.lastIndexOf('OnTarget(') < drag.indexOf('Input.SendMouse(flags[0])'), 'the press point again right before the button goes down');
  assert.match(source, /throw new HelperException\("target_covered"/);
});

// Review 06.12.2026, #200 finding 3: with nothing pressed that the tree shows (a canvas, a page outside the tree), the title decides.
test('replay: without a checkable element the window title must match; the recorded title is picked first', async () => {
  const canvas = () => [pad()[0]];
  const f = setup();
  f.state.nodes = canvas();
  const { id } = await recorded(f);
  f.state.nodes = canvas();
  f.calls.length = 0;
  const windows = f.windows();
  windows[0].title = 'Bank – Other';
  f.override(windows);
  const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.equal(out.isError, true);
  assert.match(text(out), /title is not the one at record time.*Nothing was touched/s);
  assert.ok(!text(out).includes('Max') && !text(out).includes('Other'), 'no title in the output');
  assert.equal(f.pathCalls().length, 0);
  const list = [
    { hwnd: 1, title: 'Shop', process: 'chrome', pid: 1, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false },
    { hwnd: 2, title: 'Bank – Max', process: 'chrome', pid: 1, rect: [0, 0, 800, 600], minimized: false, foreground: false, app: false },
  ] as WindowInfo[];
  assert.equal(replayWindow(list, { app: 'chrome', screen: { w: 800, h: 600 }, title: 'Bank – Max' })?.hwnd, 2, 'the recorded title before the window in front');
  assert.equal(replayWindow(list, { app: 'chrome', screen: { w: 800, h: 600 } })?.hwnd, 1);
});

test('record: a drag that left the window is not stored', async () => {
  const outside = () => JSON.stringify({ result: 'done', strokes: [{ t: 0, d: 200, p: [[centre('5').x, centre('5').y, 0], [WX + WW + 40, centre('5').y, 200]] }] });
  const f = setup({ recorder: outside });
  await assert.rejects(f.run('computer.record_input', { name: 'PIN', description: DESCRIPTION }), /outside the window, so nothing was stored/);
  assert.equal(f.vault.list().length, 0);
});

test('replay: a dialog that closes after the input counts as changed', async () => {
  const f = setup({ works: () => false }); // the pad itself stays: only the closing says it worked
  const { id } = await recorded(f);
  const value = await stored(f, id);
  await f.vault.save({ id, label: 'Bank PIN pad', kind: 'input-sequence', value: `autark-input/1\n${JSON.stringify({ ...value, changes: true })}` });
  reset(f);
  const original = f.state;
  let presses = 0;
  // The window disappears once the last key went in.
  const watch = setInterval(() => { presses = f.pathCalls().length; if (presses === PIN.length) original.open = false; }, 1);
  const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  clearInterval(watch);
  assert.equal(out.isError ?? false, false, text(out));
  assert.match(text(out), /The screen changed/);
});

test('a phone recording is refused by computer.enter_input; picking the window and the element under a point', async () => {
  const f = setup();
  const { id } = await recorded(f);
  const value = await stored(f, id);
  await f.vault.save({ id, label: 'x', kind: 'input-sequence', value: `autark-input/1\n${JSON.stringify({ ...value, surface: 'android' })}` });
  const out = await f.run('computer.enter_input', { secret: `secret://${id}` });
  assert.match(text(out), /recorded on a phone; use phone\.enter_input/);
  const list = [
    { hwnd: 1, title: 'a', process: 'bankpad', pid: 1, rect: [0, 0, 400, 300], minimized: false, foreground: false, app: false },
    { hwnd: 2, title: 'b', process: 'BankPad', pid: 1, rect: [0, 0, 800, 600], minimized: false, foreground: false, app: false },
    { hwnd: 3, title: 'c', process: 'other', pid: 2, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false },
  ] as WindowInfo[];
  assert.equal(replayWindow(list, { app: APP, screen: { w: 800, h: 600 } })?.hwnd, 2, 'its process at the recorded size');
  assert.equal(replayWindow(list, { app: APP, screen: { w: 800, h: 600 } }, 3)?.hwnd, 3, 'a named window wins');
  const nodes = windowNodes(pad() as never, [WX, WY, WW, WH]);
  assert.deepEqual(nodes[1].b, [200, 100, 280, 180], 'window-relative');
  assert.equal(nodes[1].label, '1');
  assert.equal(nodes[0].clickable, undefined);
  assert.equal(hitIndex(nodes, 240, 140), 1);
  assert.equal(hitIndex(nodes, 10, 10), -1, 'the window itself is no element');
});

test('ComputerService: screenshots for agents wait while a recording runs; the recorder path is unpacked', async () => {
  const helper: HelperClient = { call: async () => ({}) as never, running: () => true, dispose: async () => {} };
  const computer = new ComputerService({
    host: { encrypt: async () => new Uint8Array(), decrypt: async () => '', idleSeconds: async () => 60 } as never,
    supervisor: { spawn: () => { throw new Error('no processes'); } }, resourcesDir: 'C:\\app\\resources\\app.asar\\resources', log: new MemoryLogger(), helper, platform: 'win32',
  });
  const deps = computer.inputDeps();
  assert.equal(deps.recorder, 'C:\\app\\resources\\app.asar.unpacked\\resources\\computer\\windows-record.ps1');
  deps.setRecording(true);
  await assert.rejects(computer.screenshot({ agentId: 'ag_x' }), /recording a private input/);
  // Review 06.12.2026: the window's elements wait too (computer.ui_tree, computer.find).
  await assert.rejects(computer.uiTree({}), /recording a private input.*computer\.ui_tree/);
  await assert.rejects(computer.find({ name: 'OK' }), /recording a private input.*computer\.find/);
  deps.setRecording(false);
  await computer.dispose();
});
