// An agent's input into Autark's own window (computer/own-window.ts, My ID 24.12.2026): the note is there before the input is,
// only for that window, and wherever the helper cannot tell. Against a stand-in helper that refuses the way the real one does;
// its second look right before a press is read from its source, because only a real screen could show it.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ComputerActivity } from '../../../src/runtime/computer/activity.ts';
import { HelperRoute } from '../../../src/runtime/computer/helper-route.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import { handsOnScreen, intoOwnWindow, letGo, notesFolder, OUTSIDE_SLACK_MS, useOutsideFolder } from '../../../src/runtime/computer/outside.ts';
import { noteOwnWindow, type OwnWindow } from '../../../src/runtime/computer/own-window.ts';
import type { AppWindowHit, HelperOp } from '../../../src/runtime/computer/protocol.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { closedText } from '../../../src/runtime/security/policy.ts';
import { MemoryLogger } from '../fakes.ts';

const temp = mkdtempSync(path.join(tmpdir(), 'own-window-'));
let round = 0;
beforeEach(() => useOutsideFolder(path.join(temp, String(++round))));
after(() => rmSync(temp, { recursive: true, force: true }));

const AUTARK = 77;
interface Step { op: HelperOp; args: Record<string, unknown>; hands: ReturnType<typeof handsOnScreen> }
/** The helper: `hits` says what an input would reach in Autark's window; refused until it is cleared for exactly that. */
function helper(hits: (step: Step) => AppWindowHit | undefined = () => undefined) {
  const asked: Step[] = [], done: Step[] = [];
  const client: HelperClient = {
    call: async <T>(op: HelperOp, args: Record<string, unknown> = {}) => {
      const step = { op, args, hands: handsOnScreen() };
      asked.push(step);
      const hit = hits(step);
      if (hit && args.app !== (hit.window ?? true)) throw new WorkforceError('forbidden', "That is Autark's own window", { details: { appWindow: hit } });
      done.push(step);
      return { ok: op } as T;
    },
    running: () => true, dispose: async () => {},
  };
  return { asked, done, client, noted: (state: OwnWindow) => noteOwnWindow(client, () => state) };
}
const PRESSES: Array<[HelperOp, Record<string, unknown>]> = [['click', { x: 5, y: 6 }], ['act', { rid: '1', action: 'invoke' }], ['type', { text: '47' }], ['key', { vks: [13] }], ['path', { end: 'click' }], ['path', { end: 'drag' }]];
const LOOKS: Array<[HelperOp, Record<string, unknown>]> = [['tree', {}], ['cursor', {}], ['move', { x: 5, y: 6 }], ['scroll', { dy: 1 }], ['path', { end: 'none' }], ['path', { end: 'wheel' }], ['focus_window', { hwnd: AUTARK }]];

test('every press and key into Autark\'s window: refused first, then noted, then the same input once more for that window', async () => {
  for (const [op, args] of PRESSES) {
    useOutsideFolder(path.join(temp, String(++round)));
    const { client, asked, done } = helper(() => ({ window: AUTARK }));
    assert.deepEqual(await noteOwnWindow(client, () => 'told').call(op, args), { ok: op });
    assert.deepEqual(asked.map(({ hands }) => hands), [undefined, 'agent'], `${op}: the note stands before the input goes in`);
    assert.deepEqual(done.map((step) => step.args), [{ ...args, app: AUTARK }]);
    assert.equal(handsOnScreen(), 'agent', 'and a moment longer');
    assert.equal(handsOnScreen(Date.now() + OUTSIDE_SLACK_MS + 100), undefined);
  }
});

test('in another app nothing is refused and nothing noted', async () => {
  for (const [op, args] of [...PRESSES, ...LOOKS]) {
    const { noted, asked } = helper();
    await noted('told').call(op, args);
    assert.deepEqual(asked, [{ op, args, hands: undefined }]);
  }
  assert.equal(handsOnScreen(), undefined);
});

test('an element whose window has no name: cleared as that, and once more for the window its click lands on', async () => {
  const plain = helper(() => ({}));
  await plain.noted('told').call('act', { rid: '1' });
  assert.deepEqual(plain.asked.map(({ args, hands }) => [args.app, hands]), [[undefined, undefined], [true, 'agent']]);
  useOutsideFolder(path.join(temp, String(++round)));
  const click = helper(({ args }) => (args.app === undefined ? {} : { window: AUTARK }));
  await click.noted('told').call('act', { rid: '1' });
  assert.deepEqual(click.asked.map(({ args, hands }) => [args.app, hands]), [[undefined, undefined], [true, 'agent'], [AUTARK, 'agent']]);
  assert.equal(click.done.length, 1);
});

test('where the helper cannot tell, every press is noted before it goes out; looking, moving and the wheel are not', async () => {
  for (const [op, args] of LOOKS) await helper().noted('unsure').call(op, args);
  assert.equal(handsOnScreen(), undefined);
  for (const [op, args] of PRESSES) {
    useOutsideFolder(path.join(temp, String(++round)));
    const { noted, asked } = helper();
    await noted('unsure').call(op, args);
    assert.deepEqual(asked, [{ op, args, hands: 'agent' }]);
  }
});

test('where agents stay out of Autark\'s window nothing is cleared; where nobody asks nothing changes; other refusals pass', async () => {
  for (const state of ['closed', 'off'] as const) {
    const { noted, asked, done } = helper(() => ({ window: AUTARK }));
    await assert.rejects(noted(state).call('click', {}), /own window/);
    assert.deepEqual([asked.length, done.length], [1, 0], state);
  }
  let calls = 0;
  const busy: HelperClient = { call: async () => { calls++; throw new WorkforceError('conflict', 'The person moved the mouse', { details: { humanActive: true } }); }, running: () => true, dispose: async () => {} };
  await assert.rejects(noteOwnWindow(busy, () => 'told').call('click', {}), /moved the mouse/);
  assert.equal(calls, 1);
  assert.equal(handsOnScreen(), undefined);
});

/** Autark's process in these tests: above any number a system gives out, so it is never by chance the test's own process. */
const APP_PID = 4_194_305;

/**
 * The route with a given helper: what the settings, the platform and My ID make of it. `sent` is all the helper was sent, in
 * order (a 'config' as its arguments); with `starts` it starts one itself, which ends there.
 */
function route(options: { platform?: NodeJS.Platform; mode?: 'trust' | 'secure'; myId?: boolean; pid?: number | null; unread?: boolean; starts?: unknown[] } = {}) {
  const { platform = 'win32', mode = 'trust', myId = true, pid = APP_PID, unread = false, starts } = options;
  let pids: number[] = [];
  const sent: unknown[] = [];
  const stand = helper(({ op }) => (op !== 'config' && pids.includes(APP_PID) ? { window: AUTARK } : undefined));
  const client: HelperClient = { ...stand.client, call: async <T>(...[op, args, more]: Parameters<HelperClient['call']>) => { sent.push(op === 'config' ? args : op); if (op === 'config') { pids = args?.appPids as number[]; return undefined as T; } return stand.client.call<T>(op, args, more); } };
  const services: { myId?: object; host: unknown; security: unknown } = { ...(myId ? { myId: {} } : {}), host: { app: { pid } }, security: { current: () => { if (unread) throw new Error('unreadable'); return securityDefaults(mode); }, openApps: () => [] } };
  const made = new HelperRoute({ platform, supervisor: { spawn: (input: unknown) => { starts?.push(input); throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), unpacked: (file) => file, ...(starts ? {} : { helper: client }), services: () => services as unknown as RuntimeServices, secure: () => mode === 'secure' && platform === 'win32' });
  return { ...stand, sent, pids: () => pids, click: () => made.client().call('click', { x: 5, y: 6 }), myId: (on: boolean) => { if (on) services.myId = {}; else delete services.myId; } };
}

test('the route: with My ID the helper knows Autark\'s process in Trust AI mode too, on Windows and macOS', async () => {
  for (const platform of ['win32', 'darwin'] as const) {
    useOutsideFolder(path.join(temp, String(++round)));
    const one = route({ platform });
    await one.click();
    assert.ok(one.pids().includes(APP_PID), platform);
    assert.deepEqual(one.done.map(({ args, hands }) => [args.app, hands]), [[AUTARK, 'agent']]);
  }
});

test('the route: while My ID has not started here, an input into Autark\'s window is noted as well', async () => {
  const one = route({ myId: false }); // another company's process may have it already
  await one.click();
  assert.ok(one.pids().includes(APP_PID));
  assert.deepEqual(one.done.map(({ args, hands }) => [args.app, hands]), [[AUTARK, 'agent']]);
});

test('the route: Secure mode and settings nobody can read keep Autark\'s window closed', async () => {
  for (const closed of [route({ mode: 'secure' }), route({ mode: 'secure', platform: 'darwin' }), route({ unread: true })]) {
    await assert.rejects(closed.click(), /own window/);
    assert.equal(closed.done.length, 0);
  }
});

/** The Guard as security/policy.ts makes it, written out: Autark's processes in Secure mode, every app. */
const SECURE_GUARD = { appPids: [...new Set([APP_PID, process.pid, process.ppid])].sort((a, b) => a - b), apps: null };

test('the route: Secure mode while My ID has not started here – the Windows helper is told both looks as well', async () => {
  const one = route({ mode: 'secure', myId: false });
  await assert.rejects(one.click(), /own window/);
  assert.deepEqual(one.sent, [{ ...SECURE_GUARD, front: true, again: true }, 'click']);
});

test('the route: Secure mode starts the Windows helper with the same arguments, with My ID and without', async () => {
  for (const myId of [false, true]) {
    const starts: unknown[] = [];
    await assert.rejects(route({ mode: 'secure', myId, starts }).click(), /no processes in tests/);
    const script = path.join('/r', 'computer', 'windows-helper.ps1');
    assert.deepEqual(starts, [{
      command: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-DefaultDesktopOnly'],
      owner: 'computer:windows-helper', kind: 'light', stdio: ['pipe', 'pipe', 'pipe'],
    }], `My ID ${myId}`);
  }
});

test('the route: with My ID the helper looks again before each press, and in Secure mode a press counts for the window in front too', async () => {
  const [secure, trust] = [route({ mode: 'secure' }), route()];
  await assert.rejects(secure.click(), /own window/);
  assert.deepEqual(secure.sent, [{ ...SECURE_GUARD, front: true, again: true }, 'click']);
  await trust.click();
  assert.deepEqual(trust.sent, [{ appPids: [...new Set([APP_PID, process.pid, process.ppid])], apps: null, again: true }, 'click', 'click']);
  // Its process unknown: Secure mode closes what it can name, and the rule for the window in front holds there too.
  const nameless = route({ mode: 'secure', pid: null });
  await nameless.click();
  assert.deepEqual(nameless.sent[0], { appPids: SECURE_GUARD.appPids.filter((pid) => pid !== APP_PID), apps: null, front: true, again: true });
});

test('the route: My ID starts and ends while the helper runs – the rules stay as they are, and it is told them once', async () => {
  const secure = route({ mode: 'secure', myId: false });
  const press = () => assert.rejects(secure.click(), /own window/);
  await press();
  secure.myId(true);
  await press();
  secure.myId(false);
  await press();
  assert.deepEqual(secure.sent, [{ ...SECURE_GUARD, front: true, again: true }, 'click', 'click', 'click']);

  const trust = route({ myId: false });
  await trust.click();
  trust.myId(true);
  await trust.click();
  trust.myId(false);
  await trust.click();
  const noted = ['click', 'click']; // refused first, then cleared for that window
  assert.deepEqual(trust.sent, [{ appPids: [...new Set([APP_PID, process.pid, process.ppid])], apps: null, again: true }, ...noted, ...noted, ...noted]);
});

test('the route: Linux, or Autark\'s process unknown – every press is noted', async () => {
  for (const one of [route({ platform: 'linux' }), route({ pid: null })]) {
    useOutsideFolder(path.join(temp, String(++round)));
    await one.click();
    assert.deepEqual(one.asked.map(({ hands }) => hands), ['agent']);
  }
});

test('letting go after a Stop: noted where the agent was just in Autark\'s window, and only there', async () => {
  const seen: Array<ReturnType<typeof handsOnScreen>> = [];
  const release = async () => { seen.push(handsOnScreen(Date.now() + OUTSIDE_SLACK_MS + 100)); };
  await letGo(release);
  await intoOwnWindow(() => {});
  await letGo(release);
  assert.deepEqual(seen, [undefined, 'agent'], 'a note of its own, not the rest of the last one');
  assert.match(ComputerActivity.toString(), /letGo\(\(\) => helper\.call\('release'\)\)/);
});

/** A place where no note can be written: a file stands where the folder would be. */
function nowhere(): void {
  const file = path.join(temp, `file-${++round}`);
  writeFileSync(file, '');
  useOutsideFolder(path.join(file, 'notes'));
}

test('its note cannot be written: nothing goes into Autark\'s window, and every other window works as before', async () => {
  for (const [op, args] of PRESSES) {
    nowhere();
    const own = helper(() => ({ window: AUTARK }));
    await assert.rejects(own.noted('told').call(op, args), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /could not note/.test(error.message), op);
    assert.deepEqual([own.asked.length, own.done.length], [1, 0], `${op}: the helper refused it, and it did not go once more`);
    assert.equal(handsOnScreen(), undefined, 'nothing went in, so the person is not held up');
    const other = helper();
    await other.noted('told').call(op, args);
    assert.equal(other.done.length, 1, `${op} in another app`);
  }
});

test('its note cannot be written, and nobody can tell which window it is: the input goes out, and letting go works', async () => {
  for (const [op, args] of PRESSES) {
    nowhere();
    const { noted, done } = helper();
    await noted('unsure').call(op, args);
    assert.deepEqual(done.map(({ hands }) => hands), ['agent'], `${op}: this process knows`);
    let released = 0;
    await letGo(async () => { released++; });
    assert.equal(released, 1);
  }
});

test('the notes lie in the user\'s own data, in one place for all their companies', async () => {
  assert.equal(notesFolder('win32', 'C:\\Users\\ben'), 'C:\\Users\\ben\\AppData\\Local\\Autark\\outside-input');
  assert.equal(notesFolder('darwin', '/Users/ben'), '/Users/ben/Library/Application Support/Autark/outside-input');
  assert.equal(notesFolder('linux', '/home/ben'), '/home/ben/.local/share/Autark/outside-input');
  const names = ['AUTARK_DATA', 'TMPDIR', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME'];
  const [was, here] = [names.map((name) => process.env[name]), notesFolder()];
  try {
    for (const company of ['one', 'two']) {
      for (const name of names) process.env[name] = path.join(temp, company);
      assert.equal(notesFolder(), here, company);
    }
  } finally {
    names.forEach((name, at) => { if (was[at] === undefined) delete process.env[name]; else process.env[name] = was[at]; });
  }
  const mine = path.join(temp, String(++round), 'deep');
  useOutsideFolder(mine);
  await intoOwnWindow(() => { assert.deepEqual(readdirSync(mine), [`${process.pid}.json`]); });
});

const SOURCE = readFileSync(new URL('../../../resources/computer/windows-helper.ps1', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const method = (signature: string) => {
  const start = SOURCE.indexOf(signature);
  assert.ok(start >= 0, signature);
  const end = SOURCE.slice(start).search(/\n {8}\}\n/);
  assert.ok(end > 0, `end of ${signature}`);
  return SOURCE.slice(start, start + end);
};

test('told so, the Windows helper takes a press for the window in front too', () => {
  const body = method('public static void Point(int x, int y, long cleared, bool still = false)');
  let at = 0;
  for (const step of ['IntPtr root = AppRoot(under);', 'bool front = root == IntPtr.Zero && FrontToo;', 'if (front) root = AppRoot(Native.GetForegroundWindow());', 'if (root == IntPtr.Zero || root.ToInt64() == cleared) return;', 'throw new AppWindowException(front']) {
    const found = body.indexOf(step, at);
    assert.ok(found >= 0, step);
    at = found + step.length;
  }
});

test('a press on a normal window behind Autark brings it to the front first, then the window in front is read anew', () => {
  const body = method('public static void Point(int x, int y, long cleared, bool still = false)');
  let at = 0;
  for (const step of ['Listed(under);', 'if (front) root = AppRoot(Native.GetForegroundWindow());', 'if (front && root != IntPtr.Zero && !still && ComesForward(top))', 'Windows.Focus(top);', 'root = AppRoot(Native.GetForegroundWindow());', 'throw new AppWindowException(front']) {
    const found = body.indexOf(step, at);
    assert.ok(found >= 0, step);
    at = found + step.length;
  }
  assert.match(method('static bool ComesForward(IntPtr top)'), /== CAPTION && .*\(TOPMOST \| NOACTIVATE\)\) == 0;/); // the touch keyboard and other overlays stay out
  assert.match(method('public static void PointStill(int x, int y, long cleared)'), /Point\(x, y, cleared, true\)/); // a step under way ends instead
});

test('a refusal of Autark\'s own window names the way on, in one call', () => {
  assert.match(SOURCE, /const string WayOn = ".*in one call: steps with focus_window first, then this step\."/);
  for (const name of ['Point(int x, int y, long cleared, bool still = false)', 'Foreground(long cleared)']) {
    const lines = method(`public static void ${name}`).split('\n').filter((line) => line.includes('"') && line.includes('stays closed'));
    assert.ok(lines.length > 0 && lines.every((line) => line.includes('+ WayOn')), name);
  }
  assert.match(closedText('own-window', 'Mia'), /For another window, .*steps with focus_window first/); // the gate says it before the helper is asked
});

test('both looks of the Windows helper are off until a \'config\' names them, and each \'config\' sets both anew', () => {
  for (const [rule, key] of [['FrontToo', 'front'], ['LookAgain', 'again']]) {
    assert.deepEqual(SOURCE.match(new RegExp(`.*${rule}\\b.*=.*`, 'g'))?.map((line) => line.trim()),
      [`public static bool ${rule} = false;`, `Guard.${rule} = Args.Get(a, "${key}") is bool && (bool)Args.Get(a, "${key}");`]);
  }
  const config = SOURCE.slice(SOURCE.indexOf('case "config":'), SOURCE.indexOf('case "presence":'));
  for (const rule of ['Guard.FrontToo = ', 'Guard.LookAgain = ']) assert.ok(config.includes(rule), rule);
});

test('told so, the Windows helper looks again right before each press and each batch of keys, and what came in front then ends the step', () => {
  for (const name of ['PointStill(int x, int y, long cleared)', 'ForegroundStill(long cleared)']) assert.match(method(`public static void ${name}`), /\{\n\s+if \(!LookAgain\) return;\n\s+try \{ .*catch \(AppWindowException\) \{ throw CameInFront\(\); \}/);
  assert.match(method('static HelperException CameInFront()'), /new HelperException\("conflict", /);
  for (const [name, order] of [
    ['static void Press(', ['Guard.PointStill(x, y, cleared);', 'Input.SendMouse(flags[0]);']],
    ['public static void Click(', ['Guard.Point(x, y, cleared);', 'Guard.PointStill(x, y, cleared);', 'Send(']],
    ['public static void Type(', ['Guard.Foreground(cleared);', 'Guard.ForegroundStill(cleared);', 'Send(batch', 'Guard.ForegroundStill(cleared);', 'Send(batch']],
    ['public static void Chord(', ['Guard.Foreground(cleared);', 'if (r > 0) Guard.ForegroundStill(cleared);', 'Send(down)']],
    ['public static Dictionary<string, object> Run(Dictionary<string, object> a)', ['Guard.Point(fx, fy, cleared);', 'if (end == "drag")', 'Guard.Point(fx, fy, cleared);', 'Guard.Point(tx, ty, cleared);', 'Guard.PointStill(last.X, last.Y, cleared);', 'Input.SendMouse(flags[0]);']],
  ] as const) {
    let at = 0;
    const body = method(name);
    for (const step of order) { const found = body.indexOf(step, at); assert.ok(found >= 0, `${name} ${step}`); at = found + step.length; }
  }
});
