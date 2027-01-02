// The person's own Chrome as browser.open's fourth place (where: 'chrome' – their default profile, a new window found
// among the open ones, its UI tree for computer.*), and steps in the person's browser named by their words (one find
// there; several or none answer with the lines; css stays mine).
// The start runs under the caller's pointer lease (ComputerService.inFront), and the window counted is one of exactly the
// started browser's process on a screen – not an agent's own off-screen Chrome, a WebView2 app or Edge. It is brought to
// the front inside the lease before its tree is read; the person working by then leaves the window behind and the open
// still answers with it.
// Owns: these assertions only. Never: a real browser, Chrome, screen or host.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { openInOwnChrome } from '../../../src/runtime/browser/own-chrome.ts';
import type { LaunchProof } from '../../../src/runtime/computer/own-windows.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import { SIDE_CSS } from '../../../src/runtime/browser/side.ts';
import type { ChannelEnv } from '../../../src/runtime/browser/channel.ts';
import type { ComputerCaller } from '../../../src/runtime/computer/lease.ts';
import { humanActive } from '../../../src/runtime/computer/presence.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { ComputerService, WindowInfo } from '../../../src/runtime/computer/service.ts';
import type { ToolDef } from '../../../src/runtime/tools/types.ts';
import type { SideBrowserCall, SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import { cleanupB055, scriptBrowser, textOf, toolCtx } from './b055-fakes.ts';

after(cleanupB055);

const tool = (tools: ToolDef[], name: string) => tools.find((entry) => entry.name === name)!;
const CHROME = 'C:\\Users\\p\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe';
const env = (installed: string[]): ChannelEnv => ({
  platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local', PROGRAMFILES: 'C:\\Program Files' }, exists: (file) => installed.includes(file),
});
const win = (hwnd: number, process: string, title = '', rect?: [number, number, number, number]): WindowInfo => ({ hwnd, title, process, pid: hwnd, ...(rect ? { rect } : {}), minimized: false, foreground: false, app: false });

/**
 * A computer whose window list gains `appears` after the browser started; `fronts` records the lease step around the start,
 * `focuses` each focus_window (B-080: with the lease and the reads so far); `state` sets its answer and the tree read.
 */
function fakeComputer(...appears: WindowInfo[]) {
  let started = false;
  let leased = false;
  const state: { focused: boolean; tree: string; title: string; truncated: boolean; focusError?: Error } = { focused: true, tree: '- document "Login" [ref=e1]\n  - edit "Email" [ref=e2]', title: 'Login – Google Chrome', truncated: false };
  const reads: Array<{ window?: number; leased?: boolean }> = [];
  const fronts: Array<{ caller?: ComputerCaller; startedInside: boolean }> = [];
  const focuses: Array<{ hwnd: number; caller?: ComputerCaller; leased: boolean; started: boolean; readsBefore: number }> = [];
  const computer = {
    screens: async () => [{ index: 0, x: 0, y: 0, width: 1920, height: 1080, primary: true, name: 'DISPLAY1' }],
    windows: async () => (started ? [win(1, 'explorer', 'Files'), ...appears] : [win(1, 'explorer', 'Files'), win(2, 'chrome', 'Mail – Google Chrome')]),
    inFront: async <T>(caller: ComputerCaller | undefined, run: () => Promise<T>): Promise<T> => {
      leased = true;
      try { return await run(); } finally { leased = false; fronts.push({ caller, startedInside: started }); }
    },
    focusWindow: async (hwnd: number, _signal?: AbortSignal, caller?: ComputerCaller) => {
      focuses.push({ hwnd, caller, leased, started, readsBefore: reads.length });
      if (state.focusError) throw state.focusError;
      return { focused: state.focused };
    },
    uiTree: async (input: { window?: number }) => {
      reads.push({ window: input.window, ...(leased ? { leased } : {}) });
      return { text: state.tree, count: state.tree.split('\n').length, truncated: state.truncated, window: { hwnd: input.window!, title: state.title } };
    },
  } as unknown as ComputerService;
  return { computer, reads, fronts, focuses, state, start: () => { started = true; } };
}

test("browser.open where: 'chrome' starts the person's own Chrome with a new window and answers with that window's tree; the other tools stay where they were", async () => {
  const rig = scriptBrowser();
  const fake = fakeComputer(win(9, 'chrome', 'Login – Google Chrome'));
  const started: Array<{ exe: string; args: string[] }> = [];
  const tools = browserTools(rig.browser, fake.computer, { env: env([CHROME, EDGE]), start: (exe, args) => { started.push({ exe, args }); fake.start(); return () => undefined; } });
  const t = toolCtx({ side: async (call: SideBrowserCall): Promise<SideBrowserResult> => ({ ok: true, tab: 'web-a1', url: 'https://x.test/', title: 'X', text: '' , ...(call.action === 'tabs' ? { tabs: [] } : {}) }) });
  const out = await tool(tools, 'browser.open').run({ url: 'dash.cloudflare.com/login', where: 'chrome' }, t.ctx);
  assert.deepEqual(started, [{ exe: CHROME, args: ['--new-window', 'https://dash.cloudflare.com/login'] }], 'his Chrome, no profile folder of mine, no debugging port');
  assert.deepEqual(fake.reads, [{ window: 9 }], 'the window that was not there before, read after the lease step');
  assert.deepEqual(fake.fronts, [{ caller: { key: 'ag_ada', id: 'ag_ada', name: 'Ada' }, startedInside: true }], 'started under my pointer lease');
  assert.deepEqual(fake.focuses, [{ hwnd: 9, caller: { key: 'ag_ada', id: 'ag_ada', name: 'Ada' }, leased: true, started: true, readsBefore: 0 }], 'B-080: brought to the front inside the lease, before the tree');
  const text = textOf(out);
  assert.match(text, /^Opened in the person's own Chrome, window 9 "Login – Google Chrome" – their profile and logins\. I go on there with computer\.ui_tree \/ computer\.act \(a password as its secret:\/\/ handle\)\.\n2 elements\./);
  assert.match(text, /- edit "Email" \[ref=e2\]/);
  assert.doesNotMatch(text, /no automation|bot checks? pass/i, 'facts only');
  assert.deepEqual(out.structured, { url: 'https://dash.cloudflare.com/login', window: 9, app: 'chrome' });
  assert.equal(t.sideCalls.length, 0);
  // Places never learned 'chrome': the next call goes to my own browser
  assert.match(textOf(await tool(tools, 'browser.snapshot').run({}, t.ctx)), /^Tab t1 · my own browser · /);
  const enumOf = (name: string) => ((tool(tools, name).inputSchema.properties as Record<string, { enum?: string[] }>).where!.enum);
  assert.deepEqual(enumOf('browser.open'), ['own', 'chat', 'global', 'chrome']);
  assert.deepEqual(enumOf('browser.snapshot'), ['own', 'chat', 'global']);
  assert.match(tool(tools, 'browser.open').describe!({ url: 'https://a.test', where: 'chrome' }, t.ctx).summary, /in the person's own Chrome$/);
  await rig.browser.close();
});

test("where: 'chrome' with only Edge installed opens Edge and says so; a start failure and a missing computer are one sentence", async () => {
  const rig = scriptBrowser();
  const fake = fakeComputer(win(5, 'msedge', 'Login – Microsoft Edge'));
  const started: string[] = [];
  const edge = browserTools(rig.browser, fake.computer, { env: env([EDGE]), start: (exe) => { started.push(exe); fake.start(); return () => undefined; } });
  const t = toolCtx();
  assert.match(textOf(await tool(edge, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, t.ctx)), /^Opened in the person's own Edge, window 5 /);
  assert.deepEqual(started, [EDGE]);
  const broken = browserTools(rig.browser, fakeComputer(win(6, 'chrome')).computer, { env: env([CHROME]), start: () => () => new Error('spawn EACCES') });
  await assert.rejects(tool(broken, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, t.ctx), /Chrome did not start: spawn EACCES/);
  const never = browserTools(rig.browser, fakeComputer(win(6, 'chrome')).computer, { env: env([CHROME]), start: () => () => undefined, findMs: 0 });
  await assert.rejects(tool(never, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, t.ctx), /no new window of it showed within 0 s; computer\.windows lists what is open/);
  await assert.rejects(tool(browserTools(rig.browser), 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, t.ctx), /reached through computer use on this PC/);
  await assert.rejects(tool(edge, 'browser.open').run({ url: 'file:///C:/x', where: 'chrome' }, t.ctx), /Only http and https/);
  await rig.browser.close();
});

test("the window counted is the started browser's own on a screen: an agent's off-screen Chrome, a WebView2 popup or Edge are not", async () => {
  const rig = scriptBrowser();
  const fake = fakeComputer(
    win(20, 'chrome', 'about:blank – Google Chrome', [-32000, -32000, 1280, 800]), // an agent's own browser (launch.ts OFF_SCREEN)
    win(21, 'msedgewebview2', 'Teams', [100, 100, 600, 400]),
    win(22, 'msedge', 'New tab – Microsoft Edge', [200, 100, 1200, 800]),
    win(23, 'chrome', 'Login – Google Chrome', [1900, 50, 1280, 800]), // reaches onto the screen
  );
  const tools = browserTools(rig.browser, fake.computer, { env: env([CHROME, EDGE]), start: () => { fake.start(); return () => undefined; } });
  assert.match(textOf(await tool(tools, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, toolCtx().ctx)), /^Opened in the person's own Chrome, window 23 /);
  const only = fakeComputer(win(30, 'chrome', 'about:blank – Google Chrome', [-32000, -32000, 1280, 800])); // off every screen, its title names Chrome
  const offScreen = browserTools(rig.browser, only.computer, { env: env([CHROME]), start: () => { only.start(); return () => undefined; }, findMs: 0 });
  await assert.rejects(tool(offScreen, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, toolCtx().ctx), /no new window of it showed within 0 s/);
  await rig.browser.close();
});

test('B-080 review: the person working by the time the window is found leaves it behind – the open still answers with that window; another focus failure stays an error', async () => {
  const rig = scriptBrowser();
  const busy = fakeComputer(win(50, 'chrome', 'Unbenannt - Google Chrome'));
  busy.state.focusError = humanActive();
  const tools = browserTools(rig.browser, busy.computer, { env: env([CHROME]), start: () => { busy.start(); return () => undefined; } });
  const lines = textOf(await tool(tools, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, toolCtx().ctx)).split('\n');
  assert.match(lines[0]!, /^Opened in the person's own Chrome, window 50 /);
  assert.equal(lines[1], 'I did not bring this window to the front; Chrome draws a page only in a window that is not covered.');
  assert.deepEqual(busy.reads, [{ window: 50 }], 'its tree is read as usual');
  const broken = fakeComputer(win(51, 'chrome', 'Unbenannt - Google Chrome'));
  broken.state.focusError = new WorkforceError('unavailable', 'The computer-use helper stopped. Re-observe before trying again.');
  const failing = browserTools(rig.browser, broken.computer, { env: env([CHROME]), start: () => { broken.start(); return () => undefined; } });
  await assert.rejects(tool(failing, 'browser.open').run({ url: 'https://a.test', where: 'chrome' }, toolCtx().ctx), /helper stopped/);
  await rig.browser.close();
});

test("in the person's browser a step named by its words takes the ref of the one element that matches; several or none say so; css stays mine", async () => {
  const lines = ['- textbox "Email" [ref=s12]', '- text: Your email stays private', '- button "Send" [ref=s20]', '- button "Send later" [ref=s21]'];
  const side = async (call: SideBrowserCall): Promise<SideBrowserResult> => {
    if (call.action === 'find') {
      const words = (call.query ?? '').toLowerCase().split(/\s+/);
      const hits = lines.filter((line) => words.every((word) => line.toLowerCase().includes(word)));
      return { ok: true, tab: 'web-a1', url: 'https://person.test/', title: 'Person', text: hits.join('\n') || 'Nothing on the page matches.' };
    }
    return { ok: true, tab: 'web-a1', url: 'https://person.test/', title: 'Person', changes: '', done: call.steps?.length };
  };
  const { browser } = scriptBrowser();
  const tools = browserTools(browser);
  const t = toolCtx({ side });
  const act = tool(tools, 'browser.act');
  await act.run({ action: 'fill', label: 'Email', value: 'a@b.test', where: 'global' }, t.ctx);
  assert.deepEqual(t.sideCalls.map((call) => [call.action, call.query, call.space]), [['find', 'Email', 'global'], ['act', undefined, 'global']]);
  assert.deepEqual(t.sideCalls[1]!.steps, [{ action: 'fill', ref: 's12', value: 'a@b.test' }]);
  await assert.rejects(act.run({ action: 'click', role: 'button', name: 'Send', where: 'global' }, t.ctx), (error: Error) => {
    assert.match(error.message, /^2 elements match button "Send": - button "Send" \[ref=s20\]; - button "Send later" \[ref=s21\] – I take the ref of the one I mean, or nth\.$/);
    return true;
  });
  await act.run({ action: 'click', role: 'button', name: 'Send', exact: true, where: 'global' }, t.ctx);
  assert.deepEqual(t.sideCalls.at(-1)!.steps, [{ action: 'click', ref: 's20' }], 'exact: the quoted name');
  await act.run({ action: 'click', role: 'button', name: 'Send', nth: 1, where: 'global' }, t.ctx);
  assert.deepEqual(t.sideCalls.at(-1)!.steps, [{ action: 'click', ref: 's21' }], 'nth picks one of them');
  await assert.rejects(act.run({ action: 'click', text: 'Checkout', where: 'global' }, t.ctx), /^WorkforceError: Nothing in the person's tab matches "Checkout"\.$/);
  await assert.rejects(act.run({ action: 'click', css: '#send', where: 'global' }, t.ctx), (error: Error) => error.message === SIDE_CSS);
  await assert.rejects(act.run({ action: 'click', where: 'global' }, t.ctx), /This step needs an element/);
  const before = t.sideCalls.length;
  await act.run({ action: 'press', key: 'Enter', where: 'global' }, t.ctx);
  assert.deepEqual(t.sideCalls.slice(before).map((call) => call.action), ['act'], 'a page step needs no element');
});

test('the launcher supplies the focused handle and checks the child is still alive at proof time', async () => {
  for (const mode of ['live', 'exited', 'behind']) {
    const fake = fakeComputer(win(9, 'chrome', 'Login – Google Chrome'));
    fake.state.focused = mode !== 'behind';
    let alive = true;
    let checked = false;
    fake.computer.inFront = async <T>(_caller: ComputerCaller | undefined, run: () => Promise<T>, proof?: LaunchProof) => {
      const result = await run();
      alive = mode !== 'exited';
      assert.deepEqual(proof?.(), mode === 'live' ? { hwnd: 9, pid: 87 } : undefined);
      checked = true;
      return result;
    };
    await openInOwnChrome('https://x.test/', fake.computer, {}, {
      env: env([CHROME]),
      start: (_exe, _args, started) => {
        fake.start();
        started(() => alive ? 87 : undefined);
        return () => undefined;
      },
    });
    assert.equal(checked, true);
  }
});
