// computer.memory and the reading behind it (19.12.2026, computer/memory-tool.ts, computer/programs.ts): what an agent sees, what
// it may close, and that an answer Windows did not give clearly closes nothing. Also the wiring of the regular cleaning
// (compose/pc-cleanup.ts). Programs, processes and the script are made up; nothing on the PC is read or closed.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createPcCleanup } from '../../../src/runtime/compose/pc-cleanup.ts';
import { memoryTool } from '../../../src/runtime/computer/memory-tool.ts';
import { PcPrograms, sceneOf, type CloseResult, type ProgramsDeps } from '../../../src/runtime/computer/programs.ts';
import type { ComputerService } from '../../../src/runtime/computer/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { PcScene } from '../../../src/runtime/system/unused-programs.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const GIB = 1024 ** 3;
const ROWS = [
  { pid: 10, parent: 1, name: 'chrome.exe', bytes: 1.5 * GIB }, { pid: 20, parent: 1, name: 'WINWORD.EXE', bytes: 0.8 * GIB },
];
const SCENE: PcScene = {
  idleMs: 60 * 60_000, sound: [], sampleMs: 2000, cpu: new Map([[10, 0], [20, 0]]),
  windows: [{ hwnd: 1, pid: 10, title: 'News hunter2 – Google Chrome', enabled: true }, { hwnd: 2, pid: 20, title: 'Letter – Word', enabled: true }],
};

function rig(t: TestContext) {
  const dir = mkdtempSync(path.join(tmpdir(), 'memory-tool-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pc = {
    scene: SCENE as PcScene | undefined, rows: ROWS as typeof ROWS | undefined, result: 'closed' as CloseResult | undefined, closed: [] as string[],
    holder: undefined as { id: string; name: string } | undefined, closeUnused: undefined as boolean | undefined, mode: 'trust', free: 1.2 * GIB,
    answer: { choice: 'close', outcome: 'choice', confidence: 0.9, by: 'test' } as object, asked: [] as string[],
  };
  const computer = {
    platform: 'win32', lease: { current: () => pc.holder && { caller: pc.holder, untilMs: 0 } }, activity: { current: () => ({ active: false, stopped: false, at: 0 }) },
    programs: () => ({ look: async () => pc.scene, close: async (one: { name: string }) => { pc.closed.push(one.name); return pc.result; } }),
  } as unknown as ComputerService;
  const s = {
    deviceInfo: { read: () => ({ ram: { free: pc.free, total: 12 * GIB }, disk: { free: 4.6 * GIB, total: 237 * GIB, name: 'C:' } }) },
    host: { app: {}, idleSeconds: async () => 3600, memory: { info: async () => ({ totalKb: 0, freeKb: 0, swapTotalKb: 0, swapFreeKb: 3 * 1024 ** 2 }) } },
    pcMemory: { alone: async () => pc.rows },
    secrets: { redact: (text: string) => text.replaceAll('hunter2', '•••') },
    settings: { get: () => ({ preferences: { closeUnused: pc.closeUnused }, security: { mode: pc.mode } }) },
    decisions: { available: () => true, decide: async (request: { context: string }) => { pc.asked.push(request.context); return pc.answer; } },
    paths: { logs: path.join(dir, 'logs'), temp: path.join(dir, 'tmp'), data: path.join(dir, 'data') }, clock: { now: () => Date.UTC(2026, 11, 19, 12) }, log: { info: () => undefined, warn: () => undefined },
  } as unknown as RuntimeServices;
  const ctx = { agent: { id: 'ag_1', name: 'Mira' }, services: s, status: () => undefined, signal: new AbortController().signal } as unknown as ToolContext;
  const tool = memoryTool(computer);
  const call = async (args: object = {}) => JSON.stringify(await tool.run(args as never, ctx));
  const list = () => { const file = path.join(dir, 'logs', 'pc-cleanup.md'); return existsSync(file) ? readFileSync(file, 'utf8') : ''; };
  return { pc, s, computer, call, list };
}

test('without a program: free memory, commit and disk, and which programs stand unused or why they stay', async (t) => {
  const r = rig(t);
  const said = await r.call();
  assert.match(said, /Free: 1\.2 GB of 12\.0 GB RAM, 3\.0 GB Windows can still give to programs, 4\.6 GB on C:\./);
  assert.match(said, /- chrome: 1\.5 GB – stands unused .*News ••• – Google Chrome/);
  assert.match(said, /- WINWORD: 0\.8 GB – stays open: it may hold work/);
  assert.deepEqual([r.pc.closed, r.list()], [[], '']);
});

test('with a program nobody uses: it is asked to close and stands in the list with the agent\'s name', async (t) => {
  const r = rig(t);
  assert.match(await r.call({ program: 'Chrome.exe' }), /chrome is closed; it held 1\.5 GB/);
  assert.deepEqual(r.pc.closed, ['chrome']);
  assert.match(r.list(), /chrome, 1\.5 GB · closed · by Mira · windows: News ••• – Google Chrome/);
  r.pc.result = 'open';
  assert.match(await r.call({ program: 'chrome' }), /still open: it may ask about unsaved work/);
});

test('a program that only closes its window, e.g. to the tray, is not called closed, and its memory not free', async (t) => {
  const r = rig(t);
  r.pc.result = 'hidden';
  const said = await r.call({ program: 'chrome' });
  assert.match(said, /chrome closed its window but runs on in the background, so its 1\.5 GB are not free/);
  assert.doesNotMatch(said, /is closed|Free now/);
  assert.match(r.list(), /chrome, 1\.5 GB · window closed, runs on in the background · by Mira/);
});

test('the description promises only what the tool checks: a program nobody uses, whether memory is short or not', async (t) => {
  const r = rig(t);
  assert.doesNotMatch(memoryTool(r.computer).description, /when memory is short/);
  r.pc.free = 6 * GIB;
  assert.match(await r.call({ program: 'chrome' }), /chrome is closed/);
});

test('refused, with nothing closed: in use, unknown, switched off, another agent at work, or not readable', async (t) => {
  const r = rig(t);
  await assert.rejects(r.call({ program: 'winword' }), /WINWORD stays open: it may hold work/);
  await assert.rejects(r.call({ program: 'steam' }), /No heavy program "steam" runs here/);
  r.pc.closeUnused = false;
  await assert.rejects(r.call({ program: 'chrome' }), /switched "Close programs nobody uses" off/);
  r.pc.closeUnused = undefined;
  r.pc.holder = { id: 'ag_2', name: 'Ben' };
  await assert.rejects(r.call({ program: 'chrome' }), /Ben is working at this PC/);
  r.pc.holder = { id: 'ag_1', name: 'Mira' }; // the agent itself
  r.pc.scene = { ...SCENE, idleMs: 60_000 };
  await assert.rejects(r.call({ program: 'chrome' }), /somebody used this PC 1 min ago/);
  r.pc.scene = undefined;
  await assert.rejects(r.call({ program: 'chrome' }), /could not be read just now/);
  assert.deepEqual([r.pc.closed, r.list()], [[], '']);
  r.pc.scene = SCENE;
  r.pc.result = 'used';
  await assert.rejects(r.call({ program: 'chrome' }), /came into use meanwhile/);
  assert.equal(r.list(), '');
});

test('the regular cleaning closes only on a clear yes, in a mode in which Autark decides, with the switch on', async (t) => {
  const taskNotes: string[] = []; // stands in for the change of this PC's real scheduled tasks
  const run = async (change: (pc: ReturnType<typeof rig>['pc']) => void) => {
    const r = rig(t);
    change(r.pc);
    const cleanup = createPcCleanup(r.s, r.computer, async (note) => { taskNotes.push(path.basename(note)); return []; });
    await cleanup.tick();
    cleanup.stop();
    return r;
  };
  const yes = await run(() => undefined);
  assert.deepEqual(yes.pc.closed, ['chrome']);
  assert.match(yes.pc.asked[0]!, /News ••• – Google Chrome/);
  assert.match(yes.list(), /chrome, 1\.5 GB · closed · by the regular cleaning, 1\.2 GB of memory was free/);
  for (const change of [
    (pc) => { pc.answer = { choice: 'close', outcome: 'unsure', confidence: 0.4, by: 'test' }; },
    (pc) => { pc.answer = { outcome: 'unsure', confidence: 0, by: 'none' }; },
    (pc) => { pc.answer = { choice: 'keep', outcome: 'choice', confidence: 0.9, by: 'test' }; },
    (pc) => { pc.closeUnused = false; },
    (pc) => { pc.mode = 'secure'; },
    (pc) => { pc.free = 6 * GIB; },
  ] satisfies ((pc: ReturnType<typeof rig>['pc']) => void)[]) assert.deepEqual((await run(change)).pc.closed, []);
  assert.deepEqual(taskNotes, ['hidden-tasks.md'], 'one look at the scheduled tasks for all these rounds');
});

function script(answer: string, platform: NodeJS.Platform = 'win32') {
  const requests: unknown[] = [];
  const supervisor = {
    spawn: (spec: { args: string[] }) => {
      requests.push(JSON.parse(Buffer.from(spec.args.at(-1)!, 'base64').toString('utf8')));
      const stdout = new EventEmitter();
      return { child: { stdout }, exited: Promise.resolve().then(() => { stdout.emit('data', Buffer.from(answer)); }), release: async () => undefined };
    },
  } as unknown as ProgramsDeps['supervisor'];
  return { requests, programs: new PcPrograms({ supervisor, script: 'windows-programs.ps1', platform }) };
}

test('the script\'s look becomes a scene; a missing or malformed part is no scene, so nothing can close', async () => {
  const look = { idleMs: 5, front: 10, windows: [{ hwnd: 1, pid: 10, title: 'A', enabled: true }], sound: [10], cpu: [{ pid: 10, ms: 31 }] };
  const scene = await script(JSON.stringify(look)).programs.look();
  assert.deepEqual([scene?.idleMs, scene?.front, scene?.sound, scene?.cpu.get(10), scene?.windows.length], [5, 10, [10], 31, 1]);
  assert.equal(sceneOf({ ...look, sound: null })?.sound, undefined, 'the rule then keeps everything');
  for (const broken of [undefined, {}, { ...look, idleMs: 'x' }, { ...look, windows: undefined }, { ...look, cpu: [{ pid: 10 }] }, { result: 'error', message: 'x' }]) assert.equal(sceneOf(broken), undefined);
  assert.equal(await script('not json').programs.look(), undefined);
  const elsewhere = script(JSON.stringify(look), 'linux');
  assert.deepEqual([await elsewhere.programs.look(), elsewhere.requests], [undefined, []]);
});

test('a close names the program\'s windows and processes, and only a clear answer counts', async () => {
  const chrome = { pids: [10, 11], windows: [{ hwnd: 1, pid: 10, title: 'A', enabled: true }] };
  const good = script('{"result":"closed"}');
  assert.equal(await good.programs.close(chrome), 'closed');
  assert.deepEqual(good.requests, [{ close: [1], pids: [10, 11], idleMs: 30 * 60_000 }]);
  for (const result of ['hidden', 'open', 'used']) assert.equal(await script(JSON.stringify({ result })).programs.close(chrome), result);
  for (const unclear of ['{"result":"error","message":"x"}', '{"result":"gone"}', '{}']) assert.equal(await script(unclear).programs.close(chrome), undefined);
});
