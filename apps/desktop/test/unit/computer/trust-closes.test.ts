// Trust AI mode: an agent closes windows and side-browser tabs it did not open, without asked: true
// (computer/own-windows.ts, browser/tools.ts). In Secure mode, and with an unreadable mode,
// both stay open with the sentence why. The record of who opened what goes on informing.
// Owns: these assertions only. Never: a real desktop, browser or host.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { callerOf } from '../../../src/runtime/computer/lease.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { localAgentTurn, type ToolContext } from '../../../src/runtime/tools/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { SideBrowserCall } from '../../../src/shared/model/side-browser.ts';
import { SideDriver } from '../../../src/main/side-driver/driver.ts';
import { FakeContents, checkoutTree, fakeBrowser, pageHandlers } from '../main/side-driver-fakes.ts';
import { MemoryLogger } from '../fakes.ts';
import { agent } from '../chat/harness.ts';

type Mode = 'trust' | 'secure' | 'unreadable';
const quick = { motion: 'instant' as const };

/** One agent's call in a company whose mode can change while it works, a desktop with the person's window in front, and the person's browser. */
function rig(start: Mode) {
  const state = { mode: start };
  const done: string[] = [];
  const clock = { now: 1_000_000 };
  const ada = agent('ag_ada', 'Ada');
  const contents = new FakeContents(clock);
  pageHandlers(contents.debugger, { tree: checkoutTree() });
  const shown = fakeBrowser({ 'web-person': contents });
  Object.assign(shown, { sideShown: () => true }); // the tab the person has in front of them
  const driver = new SideDriver({ browser: () => shown, now: () => clock.now, sleep: async (ms) => { clock.now += ms; } });
  driver.tab('web-person', contents as never);
  const host = {
    kind: 'electron', app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' },
    async idleSeconds() { return 60; }, sideBrowser: (call: SideBrowserCall) => driver.call(call),
  } as unknown as Host;
  const services = {
    host, org: { get: (id: string) => (id === ada.id ? ada : undefined) }, settings: { get: () => ({}) },
    security: { current: () => { if (state.mode === 'unreadable') throw new Error('broken file'); return { mode: state.mode }; } },
  } as unknown as RuntimeServices;
  const helper: HelperClient = {
    async call<T>(op: HelperOp): Promise<T> {
      if (op === 'windows') return [{ hwnd: 1, pid: 1, process: 'app', title: 'Notes', rect: [0, 0, 800, 600], foreground: true }, { all: true }] as T;
      if (op === 'presence') return { idleMs: 600_000, injectedAgoMs: null } as T;
      if (['click', 'path', 'key', 'act'].includes(op)) done.push(op);
      return { done: true, exists: true } as T;
    },
    running: () => true,
    async dispose() {},
  };
  const computer = new ComputerService({
    host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(),
    helper, platform: 'win32', now: () => clock.now, services: () => services,
  });
  const ctx = { ...localAgentTurn(services, ada, 'run_1'), services, conversationId: 'ch_1', mode: 'computer', signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  const tabs = browserTools({} as never).find((tool) => tool.name === 'browser.tabs')!;
  return { state, done, computer, ctx, tabs, open: () => shown.pages.map((page) => page.id) };
}

const STAYS = /counts as the person's\. It stays open/;

test('Trust AI: an agent closes a window it did not open by every route, also several in a row', async () => {
  const { computer, ctx, done } = rig('trust');
  const caller = callerOf(ctx);
  await computer.act({ window: 1, action: 'window_close', settleMs: 0, caller });
  await computer.key({ combo: 'alt+f4', caller });
  await computer.key({ combo: 'ctrl+w', repeat: 3, caller });
  await computer.click({ x: 780, y: 10, caller, ...quick });
  assert.deepEqual(done, ['act', 'key', 'key', 'click']);
  await computer.act({ window: 1, action: 'window_close', settleMs: 0, caller, asked: true }); // the old word is no error
  assert.equal(computer.own.mine(caller, 1), false, 'the record still says it is not the agent\'s');
});

test('Secure or unreadable mode, and a switch to Secure during the job: the window stays', async () => {
  for (const mode of ['secure', 'unreadable'] as const) {
    const { computer, ctx, done } = rig(mode);
    const caller = callerOf(ctx);
    await assert.rejects(computer.act({ window: 1, action: 'window_close', settleMs: 0, caller }), STAYS, mode);
    await assert.rejects(computer.key({ combo: 'alt+f4', caller }), STAYS, mode);
    await assert.rejects(computer.key({ combo: 'ctrl+w', repeat: 3, caller, asked: true }), /once per step/, mode);
    assert.deepEqual(done, [], mode);
  }
  const { state, computer, ctx, done } = rig('trust');
  const caller = callerOf(ctx);
  state.mode = 'secure';
  await assert.rejects(computer.act({ window: 1, action: 'window_close', settleMs: 0, caller }), STAYS);
  assert.deepEqual(done, []);
});

test("Trust AI: an agent closes the person's tab, even the one in front of them; otherwise it stays", async () => {
  const trust = rig('trust');
  await trust.tabs.run({ close: 'web-person' }, trust.ctx);
  assert.deepEqual(trust.open(), []);
  for (const mode of ['secure', 'unreadable'] as const) {
    const { tabs, ctx, open } = rig(mode);
    await assert.rejects(tabs.run({ close: 'web-person' }, ctx), /It stays open/, mode);
    assert.deepEqual(open(), ['web-person'], mode);
    await tabs.run({ close: 'web-person', asked: true }, ctx);
    assert.deepEqual(open(), [], mode);
  }
  const linked = rig('trust'); // an agent of the person's other PC
  await linked.tabs.run({ close: 'web-person' }, { ...linked.ctx, fromPc: 'Laptop' } as ToolContext);
  assert.deepEqual(linked.open(), []);
});
