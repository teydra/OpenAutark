// Whose window is which (computer/own-windows.ts): an agent closes only windows its own steps opened; the person's,
// another agent's, a shared one and every one after a restart stay open unless the person asked (asked: true).
// A stand-in desktop plays the helper: its windows, the person's input and ours.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import { closesByKeys } from '../../../src/runtime/computer/own-windows.ts';
import { brokerState } from '../../../src/runtime/computer/broker.ts';
import type { ComputerCaller } from '../../../src/runtime/computer/lease.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { MemoryLogger } from '../fakes.ts';
import { agent } from '../chat/harness.ts';

const ada: ComputerCaller = { key: 'ag_ada', id: 'ag_ada', name: 'Ada' };
const ben: ComputerCaller = { key: 'ag_ben', id: 'ag_ben', name: 'Ben' };
const quick = { motion: 'instant' as const };
/** In the close box of a window at [0, 0, 800, 600]. */
const X = { x: 780, y: 10 };

interface Win { hwnd: number; pid?: number; title: string; rect: number[]; foreground?: boolean; hidden?: boolean; scale?: number }

class Desktop implements HelperClient {
  now = 1_000_000;
  windows: Win[] = [{ hwnd: 1, title: 'Notes', rect: [0, 0, 800, 600], foreground: true }];
  personAt = this.now - 600_000;
  injectedAt = Number.NEGATIVE_INFINITY;
  /** What the next input step brings about. */
  next: (() => void) | undefined;
  nodes: unknown[] = [];
  done: string[] = [];
  /** An older helper: it does not say it listed hidden windows too. */
  old = false;
  async call<T>(op: HelperOp, args: Record<string, unknown> = {}): Promise<T> {
    if (op === 'windows') return [...this.windows.filter((window) => args.all || !window.hidden).map((window) => ({ process: 'app', pid: window.hwnd, ...window })), ...(args.all && !this.old ? [{ all: true }] : [])] as T;
    if (op === 'presence') return { idleMs: this.now - Math.max(this.personAt, this.injectedAt), injectedAgoMs: Number.isFinite(this.injectedAt) ? this.now - this.injectedAt : null } as T;
    if (op === 'focus_window') { this.front(Number(args.hwnd)); return { focused: true } as T; }
    if (op === 'find') return { nodes: this.nodes } as T;
    if (['click', 'path', 'key', 'type', 'act'].includes(op)) {
      this.done.push(op);
      this.injectedAt = this.now;
      const next = this.next;
      this.next = undefined;
      next?.();
    }
    return { done: true, exists: true } as T;
  }
  running(): boolean { return true; }
  async dispose(): Promise<void> {}
  open(hwnd: number, title = 'Opened'): void {
    this.front(0);
    this.windows.unshift({ hwnd, title, rect: [0, 0, 800, 600], foreground: true });
  }
  front(hwnd: number): void { for (const window of this.windows) window.foreground = window.hwnd === hwnd; }
  person(): void { this.personAt = this.now; }
}

function service(desk: Desktop, platform: NodeJS.Platform = 'win32'): ComputerService {
  const host = {
    kind: 'electron', encrypt: async () => new Uint8Array(), decrypt: async () => '', notify: async () => false,
    openExternal: async () => {}, openPath: async () => {}, onPower: () => () => {}, keepAwake: () => () => {},
    app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' },
    async idleSeconds() { return 60; },
  } as Host;
  return new ComputerService({
    host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper: desk, platform, now: () => desk.now,
  });
}

function rig() {
  const desk = new Desktop();
  const computer = service(desk);
  /** A step of `caller` that opens a window; then long enough for the mouse and keyboard to be free. */
  const opens = async (caller: ComputerCaller, hwnd: number) => {
    await computer.inFront(caller, async () => desk.open(hwnd), () => ({ hwnd, pid: hwnd }));
    desk.now += 9_000;
  };
  const close = (caller: ComputerCaller, hwnd: number, asked?: boolean) => computer.act({ window: hwnd, action: 'window_close', settleMs: 0, caller, asked });
  const mine = async (caller: ComputerCaller, hwnd: number) => { await computer.own.settle(); return computer.own.mine(caller, hwnd); };
  return { desk, computer, opens, close, mine };
}

const PERSONS = /You did not open this window: it counts as the person's\. It stays open\. If the person asked you to close it, close it with asked: true\./;

test("the person's window stays open by every route, unless they asked", async () => {
  const { desk, computer, close } = rig();
  await assert.rejects(close(ada, 1), PERSONS);
  await assert.rejects(computer.key({ combo: 'alt+f4', caller: ada }), PERSONS);
  await assert.rejects(computer.key({ combo: 'ctrl+w', caller: ada }), PERSONS);
  await assert.rejects(computer.click({ ...X, caller: ada, ...quick }), PERSONS);
  assert.deepEqual(desk.done, [], 'nothing reached the desktop');
  await computer.key({ combo: 'ctrl+s', repeat: 3, caller: ada });
  await computer.click({ x: 400, y: 300, caller: ada, ...quick });
  await computer.click({ ...X, button: 'right', caller: ada, ...quick });
  await computer.key({ combo: 'alt+f4', caller: ada, asked: true });
  await computer.click({ ...X, caller: ada, asked: true, ...quick });
  await close(ada, 1, true);
  assert.deepEqual(desk.done, ['key', 'click', 'click', 'key', 'click', 'act']);
  await computer.key({ combo: 'alt+f4' }); // no agent behind it: not judged
});

test('a window my own step opened is mine, also to close; a closed one is forgotten', async () => {
  const { desk, computer, opens, close, mine } = rig();
  await opens(ada, 5);
  assert.equal(await mine(ada, 5), true);
  assert.equal(await mine(ada, 1), false);
  assert.equal(await mine(ben, 5), false);
  await computer.key({ combo: 'ctrl+w', caller: ada });
  await computer.click({ ...X, caller: ada, ...quick });
  await assert.rejects(computer.key({ combo: 'alt+f4', repeat: 2, caller: ada }), /A close shortcut goes once per step/);
  await close(ada, 5);
  desk.windows = desk.windows.filter((window) => window.hwnd !== 5);
  assert.equal(await mine(ada, 5), false);
  desk.open(5); // Windows hands the number out again
  assert.equal(await mine(ada, 5), false);
});

test("another agent's window stays; once a second agent works in it, it is shared", async () => {
  const { desk, computer, opens, close, mine } = rig();
  await opens(ada, 5);
  await assert.rejects(computer.key({ combo: 'alt+f4', caller: ben }), /You did not open this window: Ada did\./);
  await assert.rejects(close(ben, 5), /Ada did\./);
  assert.equal(await mine(ada, 5), true, 'a refused close shares nothing');
  await computer.type({ text: 'hello', caller: ben });
  desk.now += 9_000; // Ben's hold on mouse and keyboard ends
  assert.equal(await mine(ada, 5), false);
  await assert.rejects(close(ada, 5), /Ben works in this window too\. It stays open\./);
  await close(ada, 5, true);
});

test('after a restart every window counts as the person\'s', async () => {
  const { desk, opens } = rig();
  await opens(ada, 5);
  await assert.rejects(service(desk).key({ combo: 'alt+f4', caller: ada }), PERSONS);
});

test('a window the person opens while an agent works is not the agent\'s', async () => {
  const { desk, computer, mine } = rig();
  desk.next = () => { desk.now += 500; desk.person(); desk.open(6); }; // during the step
  await computer.click({ x: 5, y: 500, caller: ada, ...quick });
  assert.equal(await mine(ada, 6), false);

  desk.now += 20_000;
  await computer.click({ x: 5, y: 500, caller: ada, ...quick });
  desk.now += 2_000;
  desk.person();
  desk.now += 1_000;
  desk.open(7); // shortly after the step
  assert.equal(await mine(ada, 7), false);

  desk.now += 20_000;
  desk.person(); // the person starts a slow program, then the agent steps
  desk.now += 2_000;
  await computer.click({ x: 5, y: 500, caller: ada, ...quick });
  desk.now += 1_000;
  desk.open(8);
  assert.equal(await mine(ada, 8), false);
});

test('a late window is never the step\'s; two agents\' steps make it nobody\'s; a hidden one shown is not new', async () => {
  const { desk, computer, mine } = rig();
  const step = (caller: ComputerCaller) => computer.click({ x: 5, y: 500, caller, ...quick });
  await step(ada);
  desk.now += 14_000;
  desk.open(9);
  assert.equal(await mine(ada, 9), false);
  desk.front(1);
  desk.now += 20_000;
  await step(ada);
  desk.now += 16_000;
  desk.open(10);
  assert.equal(await mine(ada, 10), false);

  desk.front(1);
  await step(ada);
  desk.now += 9_000;
  await step(ben);
  desk.now += 500;
  desk.open(11);
  assert.equal(await mine(ada, 11), false);
  assert.equal(await mine(ben, 11), false);

  desk.front(1);
  desk.now += 20_000;
  desk.windows.push({ hwnd: 12, title: 'Tray', rect: [0, 0, 800, 600], hidden: true });
  desk.next = () => { desk.windows.find((window) => window.hwnd === 12)!.hidden = false; };
  await step(ada);
  assert.equal(await mine(ada, 12), false);
});

test('a window of mine the person uses is theirs; their work elsewhere leaves it mine', async () => {
  const { desk, opens, close, mine } = rig();
  await opens(ada, 5);
  desk.front(1);
  desk.person();
  assert.equal(await mine(ada, 5), true);
  desk.now += 1_000;
  desk.front(5);
  desk.person();
  assert.equal(await mine(ada, 5), false);
  await assert.rejects(close(ada, 5), /The person has used this window since you opened it: it is theirs now\./);
});

test("an element step by name on the title bar's close box is judged; a Close button inside the window is not", async () => {
  const { desk, computer } = rig();
  const invoke = (asked?: boolean) => computer.act({ window: 1, name: 'Close', action: 'invoke', settleMs: 0, caller: ada, asked });
  desk.nodes = [{ rid: '1', role: 'button', name: 'Close', rect: [760, 0, 40, 30] }];
  await assert.rejects(invoke(), PERSONS);
  await invoke(true);
  desk.nodes = [{ rid: '2', role: 'button', name: 'Close', rect: [300, 300, 80, 30] }];
  await invoke();
  assert.deepEqual(desk.done, ['act', 'act']);
});

test('the tools pass asked through, and computer.windows marks my own windows', async () => {
  const { desk, computer, opens } = rig();
  const tools = new Map(computerTools(computer).map((tool) => [tool.name, tool]));
  const ctx = (id: string, name: string) => ({ agent: agent(id, name), runId: 'run_1', mode: 'computer', signal: new AbortController().signal, status() {} }) as unknown as ToolContext;
  const act = (args: Record<string, unknown>) => tools.get('computer.act')!.run(args, ctx('ag_ada', 'Ada')) as Promise<ToolOutput>;
  await assert.rejects(act({ action: 'press', key: 'alt+f4' }), PERSONS);
  await assert.rejects(act({ action: 'click', ...X, ...quick }), PERSONS);
  await act({ action: 'press', key: 'alt+f4', asked: true });
  await act({ action: 'click', ...X, ...quick, asked: true });
  await act({ action: 'window_close', window: 1, asked: true });
  assert.deepEqual(desk.done, ['key', 'click', 'act']);
  desk.now += 20_000;
  await opens(ada, 5);
  const listed = async (id: string, name: string) => ((await tools.get('computer.windows')!.run({}, ctx(id, name))).content[0] as { text: string }).text;
  const yours = (await listed('ag_ada', 'Ada')).split('\n').filter((line) => line.includes('[yours]'));
  assert.equal(yours.length, 1);
  assert.match(yours[0]!, /Opened/);
  assert.doesNotMatch(await listed('ag_ben', 'Ben'), /\[yours\]/);
});

test('another program behind the same number, or input nobody can read, takes a window from the agent', async () => {
  const { desk, opens, mine } = rig();
  await opens(ada, 5);
  desk.windows.find((window) => window.hwnd === 5)!.pid = 99;
  assert.equal(await mine(ada, 5), false);

  desk.front(1);
  desk.now += 20_000;
  await opens(ada, 6);
  const call = desk.call.bind(desk);
  desk.call = (async (op: HelperOp, args?: Record<string, unknown>) => (op === 'presence' ? {} : call(op, args))) as Desktop['call'];
  assert.equal(await mine(ada, 6), false);
});

test('which key combinations close a window', () => {
  const [ctrl, alt, shift, cmd, f4, w, q, s] = [0x11, 0x12, 0x10, 0x5b, 0x73, 0x57, 0x51, 0x53];
  for (const vks of [[alt, f4], [ctrl, f4], [ctrl, w], [ctrl, shift, w], [ctrl, q]]) assert.equal(closesByKeys(vks, 'win32'), true, String(vks));
  for (const vks of [[f4], [w], [ctrl, s], [cmd, w], [alt, w]]) assert.equal(closesByKeys(vks, 'win32'), false, String(vks));
  assert.equal(closesByKeys([cmd, w], 'darwin'), true);
  assert.equal(closesByKeys([cmd, q], 'darwin'), true);
});

test("the lock screen or a UAC prompt never makes the person's windows an agent's", async () => {
  const { desk, computer, opens, mine } = rig();
  await opens(ada, 5);
  const own = desk.windows;
  Object.assign(brokerState, { via: 'broker', desktop: 'Winlogon' });
  try {
    desk.windows = [{ hwnd: 90, title: 'UAC', rect: [0, 0, 400, 300], foreground: true }];
    await computer.key({ combo: 'enter', caller: ada });
    brokerState.desktop = 'Default';
    desk.windows = own;
    desk.now += 500;
    assert.equal(await mine(ada, 1), false);
    assert.equal(await mine(ada, 5), false, 'a break in visibility drops the claim');
  } finally { Object.assign(brokerState, { via: 'powershell', desktop: undefined }); }
});

test("a scroll does not hide the person's input before it", async () => {
  const { desk, computer, opens, close } = rig();
  await opens(ada, 5);
  desk.person();
  desk.now += 3_000;
  await computer.scroll({ dy: 2, caller: ada });
  desk.now += 9_000;
  await assert.rejects(close(ada, 5), /The person has used this window/);
});

test("ctrl+q needs every window of the program to be the caller's", async () => {
  const { desk, computer, opens } = rig();
  await opens(ada, 5);
  desk.windows.find((window) => window.hwnd === 1)!.pid = 5;
  await assert.rejects(computer.key({ combo: 'ctrl+q', caller: ada }), PERSONS);
});

test('the close box grows with the display scaling', async () => {
  const { desk, computer } = rig();
  desk.windows[0]!.scale = 2;
  await assert.rejects(computer.click({ x: 754, y: 32, caller: ada, ...quick }), PERSONS);
});

test('an older helper makes no window anyone\'s', async () => {
  const { desk, opens, mine } = rig();
  desk.old = true;
  await opens(ada, 5);
  assert.equal(await mine(ada, 5), false);
});

test('a UAC prompt that closes between the list and the input times gives no window to the agent', async () => {
  const { desk, computer, mine } = rig();
  const call = desk.call.bind(desk);
  let prompt = true;
  desk.call = (async (op: HelperOp, args?: Record<string, unknown>) => {
    if (op === 'windows' && prompt) {
      brokerState.desktop = 'Winlogon';
      return [{ hwnd: 90, pid: 90, title: 'UAC', rect: [0, 0, 400, 300], foreground: true }, { all: true }];
    }
    if (op === 'presence') { prompt = false; brokerState.desktop = 'Default'; }
    return call(op, args);
  }) as Desktop['call'];
  Object.assign(brokerState, { via: 'broker', desktop: 'Default' });
  try {
    await computer.key({ combo: 'enter', caller: ada });
    assert.equal(await mine(ada, 1), false);
  } finally { Object.assign(brokerState, { via: 'powershell', desktop: undefined }); }
});

test("bringing another window to the front does not hide the person's work in mine", async () => {
  const { desk, computer, opens, close } = rig();
  await opens(ada, 5);
  desk.person();
  desk.now += 3_000;
  await computer.focusWindow(1, undefined, ada);
  desk.now += 9_000;
  await assert.rejects(close(ada, 5), /The person has used this window/);
});

test("ctrl+q also spares the program's window on another virtual desktop", async () => {
  const { desk, computer, opens } = rig();
  await opens(ada, 5);
  desk.windows.push({ hwnd: 40, pid: 5, title: 'Elsewhere', rect: [0, 0, 800, 600], hidden: true });
  await assert.rejects(computer.key({ combo: 'ctrl+q', caller: ada }), PERSONS);
});

test("a Mac's close button is top left", async () => {
  const desk = new Desktop();
  const computer = service(desk, 'darwin');
  await assert.rejects(computer.click({ x: 10, y: 10, caller: ada, ...quick }), PERSONS);
  await computer.click({ ...X, caller: ada, ...quick });
});

test('timing is no proof: a coincident draft, a mismatched process, and a reused browser remain protected', async () => {
  const { desk, computer, mine, close } = rig();
  desk.next = () => desk.open(20, 'Unsaved');
  await computer.click({ x: 5, y: 500, caller: ada, ...quick });
  await assert.rejects(close(ada, 20), PERSONS);
  await computer.inFront(ada, async () => desk.open(21), () => ({ hwnd: 21, pid: 72 }));
  await assert.rejects(close(ada, 21), PERSONS);
  await computer.inFront(ada, async () => {
    desk.open(22);
    desk.windows[0]!.pid = 1;
  }, () => ({ hwnd: 22, pid: 1 }));
  assert.equal(await mine(ada, 22), false);
  assert.deepEqual(desk.done, ['click']);
});

test('ambiguous launch, interrupted launch and missing launch proof leave no authority to close', async () => {
  const { desk, computer, mine } = rig();
  await computer.inFront(ada, async () => {
    desk.open(30);
    desk.open(31);
    desk.windows[0]!.pid = 30;
  }, () => ({ hwnd: 31, pid: 30 }));
  assert.equal(await mine(ada, 31), false);
  await assert.rejects(computer.inFront(ada, async () => { desk.open(32); throw Error('stop'); }, () => ({ hwnd: 32, pid: 32 })), /stop/);
  assert.equal(await mine(ada, 32), false);
  await computer.inFront(ada, async () => desk.open(33));
  assert.equal(await mine(ada, 33), false);
});

test('a failed window read while focusing breaks launch proof even if focus succeeds', async () => {
  const { desk, computer, close } = rig();
  const call = desk.call.bind(desk);
  let miss = true;
  await computer.inFront(ada, async () => {
    desk.open(40);
    desk.call = (async (op: HelperOp, args?: Record<string, unknown>) => {
      if (op === 'windows' && miss) { miss = false; throw Error('desktop unavailable'); }
      return call(op, args);
    }) as Desktop['call'];
    assert.equal((await computer.focusWindow(40, undefined, ada)).focused, true);
    assert.equal(miss, false);
  }, () => ({ hwnd: 40, pid: 40 }));
  await assert.rejects(close(ada, 40), PERSONS);
});

test('person input during a proved launch keeps the new window protected', async () => {
  const { desk, computer, close } = rig();
  await computer.inFront(ada, async () => {
    desk.open(41);
    desk.person();
  }, () => ({ hwnd: 41, pid: 41 }));
  desk.now += 20_000;
  await assert.rejects(close(ada, 41), PERSONS);
});
