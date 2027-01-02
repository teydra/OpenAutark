// `waitFor` through the real registry path (waits/step.ts, tools/registry.ts) with a fake acting tool: one test per
// condition kind, and the rules around the step.
// Owns: these assertions only. Never: a real screen, phone or browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { runsTool } from '../../../src/runtime/computer/runs-tool.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { SurfaceWatch, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { surfaceAnswer } from '../../../src/runtime/waits/says.ts';
import type { WaitSurface } from '../../../src/runtime/waits/short.ts';
import { ctxFor, setup, tool } from '../tools/helpers.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const BOUNDED = { timeout: 15_000 };
const SOON = 150;
const textOf = (out: ToolOutput) => out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n');
const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };

/** A registry with an acting tool per surface, and fake surfaces that show `shown` (a step changes it a little later). */
function rig() {
  const h = setup();
  const registry = new Registry({ services: () => h.services });
  h.services.tools = registry;
  const shown = { text: '', windows: '', url: '' };
  const ran: Array<Record<string, unknown>> = [];
  const asked: Array<[WaitSurface, string, string]> = [];
  let effect: () => void = () => {};
  const looked: number[] = [];
  let answer: ToolOutput = { content: [{ type: 'text', text: 'Done.' }] };
  const looker = (surface: WaitSurface): Partial<ToolDef> => ({
    watches: { surface, minMs: 20, maxMs: 1_000, stateMs: 10, args: ({ kind, value }, _step, ms) => ({ kind, value, ms }) },
    run: async (args) => {
      const { kind, value, ms } = args as { kind: string; value: string; ms: number };
      if (!asked.some((one) => one.join() === [surface, kind, value].join())) asked.push([surface, kind as never, value]);
      // Each look notes how many steps had run by then.
      if (kind === 'changed') { looked.push(ran.length); return { content: [{ type: 'text', text: shown.text }] }; }
      const there = () => (kind === 'window' ? shown.windows : kind === 'url' ? shown.url : shown.text).includes(value) === (kind !== 'gone');
      for (const end = Date.now() + ms; !there() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5));
      return { content: [{ type: 'text', text: surfaceAnswer(there() ? '' : undefined) }] };
    },
  });
  const acting = (name: string, waitsOn: ToolDef['waitsOn']) => tool(name, 'device', {
    inputSchema: { type: 'object', properties: { n: { type: 'integer' } }, additionalProperties: false }, waitsOn, needs: {},
    run: async (args) => { ran.push(args); setTimeout(effect, SOON); return answer; },
  });
  for (const surface of ['phone', 'screen', 'page'] as const) registry.register(tool(`${surface}.look`, 'read', looker(surface)));
  for (const one of [...fileTools({}), ...chatTools, runsTool(async () => [{ name: 'Render.exe', bytes: 1 }])]) if (['files.list', 'chat.answers', 'computer.runs'].includes(one.name)) registry.register(one);
  registry.register(acting('screen.press', 'screen'));
  registry.register(acting('page.press', 'page'));
  registry.register(acting('line.send', 'none'));
  registry.register(tool('plain.read', 'read', { inputSchema: NO_ARGS }));
  let calls = 0;
  const call = async (name: string, args: Record<string, unknown>) => {
    const started = Date.now();
    const out = await registry.call(name, args, ctxFor(h), `call_${++calls}`);
    return { out, text: textOf(out), ms: Date.now() - started };
  };
  return { h, registry, shown, ran, looked, asked, call, then: (next: () => void) => { effect = next; }, answers: (next: ToolOutput) => { answer = next; } };
}

const CAME = /^Done\.\nWaited \d+(\.\d)? s: it came\b/;
const LATE = /\nWaited 0\.\d s: it did not come in time\.$/;

test('waitFor.text: back the moment it shows on the step\'s surface, else not in time', BOUNDED, async () => {
  const r = rig();
  r.then(() => { r.shown.text = 'Gespeichert'; });
  const came = await r.call('screen.press', { n: 1, waitFor: { text: 'Gespeichert', timeoutMs: 5_000 } });
  assert.match(came.text, CAME);
  assert.ok(came.ms >= SOON - 20 && came.ms < 3_000, `${came.ms}`);
  assert.deepEqual(r.ran, [{ n: 1 }], 'the tool never sees waitFor');
  assert.deepEqual(r.asked, [['screen', 'text', 'Gespeichert']]);
  r.then(() => {});
  assert.match((await r.call('screen.press', { waitFor: { text: 'Nie', timeoutMs: 200 } })).text, LATE);
});

test('waitFor.gone: back once it left', BOUNDED, async () => {
  const r = rig();
  r.shown.text = 'Saving…';
  r.then(() => { r.shown.text = ''; });
  const out = await r.call('screen.press', { waitFor: { gone: 'Saving', timeoutMs: 5_000 } });
  assert.match(out.text, CAME);
  assert.ok(out.ms >= SOON - 20, `${out.ms}`);
});

test('waitFor.window: a PC window title, also after a step on another surface', BOUNDED, async () => {
  const r = rig();
  r.then(() => { r.shown.windows = 'Save as'; });
  assert.match((await r.call('page.press', { waitFor: { window: 'Save as', timeoutMs: 5_000 } })).text, CAME);
  assert.deepEqual(r.asked, [['screen', 'window', 'Save as']]);
});

test('waitFor.url: the page address, only after a page step', BOUNDED, async () => {
  const r = rig();
  r.then(() => { r.shown.url = 'https://x.test/done'; });
  assert.match((await r.call('page.press', { waitFor: { url: '/done', timeoutMs: 5_000 } })).text, CAME);
  const refused = await r.call('screen.press', { waitFor: { url: '/done' } });
  assert.match(refused.text, /^Nothing ran\. waitFor\.url reads a browser page's address/);
  assert.equal(r.ran.length, 1);
});

test('waitFor.file: a file that appears or changes – not one that only was there', BOUNDED, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-wait-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'out.txt');
  const r = rig();
  r.then(() => writeFileSync(file, 'one'));
  assert.match((await r.call('line.send', { waitFor: { file, timeoutMs: 5_000 } })).text, /it came – file out\.txt · 3 bytes · changed \S+\.$/);
  r.then(() => {});
  assert.match((await r.call('line.send', { waitFor: { file, timeoutMs: 700 } })).text, /it did not come in time\.$/);
  r.then(() => writeFileSync(file, 'longer'));
  assert.match((await r.call('line.send', { waitFor: { file, timeoutMs: 5_000 } })).text, /it came – file out\.txt · 6 bytes · changed \S+\.$/);
});

test('waitFor.process: back once it ended, by pid or by name', BOUNDED, async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 500)'], { stdio: 'ignore' });
  const r = rig();
  const out = await r.call('screen.press', { waitFor: { process: String(child.pid), timeoutMs: 8_000 } });
  assert.match(out.text, new RegExp(`it came – not running – process ${child.pid} has ended\\.$`));
  assert.match((await r.call('screen.press', { waitFor: { process: 'render', timeoutMs: 200 } })).text, LATE);
  const running = async () => [{ name: 'Render.exe', bytes: 1 }, { name: 'gnome-terminal-', bytes: 1 }];
  const check = async (program: string, platform: NodeJS.Platform) => textOf(await runsTool(running, platform).run({ program }, ctxFor(r.h)));
  assert.equal(await check('render', 'win32'), 'running – render');
  assert.equal(await check('gnome-terminal-server', 'linux'), 'running – gnome-terminal-server', 'Linux keeps 15 characters');
  assert.equal(await check('ffmpeg', 'linux'), 'not running – no process "ffmpeg" runs');
});

test('waitFor.reply: the next line someone else writes in the chat, not my own', BOUNDED, async () => {
  const r = rig();
  const say = (authorId: string, authorKind: 'human' | 'agent', body: string) => r.h.chats.send({ conversationId: r.h.chat.id, authorId, authorKind, body });
  r.then(() => { say('ag_tom', 'agent', 'My own line'); setTimeout(() => say('human', 'human', 'Yes, do it'), 50); });
  const out = await r.call('line.send', { waitFor: { reply: true, timeoutMs: 5_000 } });
  assert.match(out.text, /it came – .*Yes, do it/);
  assert.doesNotMatch(out.text, /My own line/);
  const other = await r.call('line.send', { waitFor: { reply: 'ch_nope' } });
  assert.match(other.text, /^Nothing ran\. waitFor\.reply: I am no member of a chat ch_nope\./);
});

test('waitFor with no condition just waits timeoutMs', BOUNDED, async () => {
  const r = rig();
  const out = await r.call('screen.press', { waitFor: { timeoutMs: 200 } });
  assert.match(out.text, /^Done\.\nWaited 0\.\d s\.$/);
  assert.ok(out.ms >= 190, `${out.ms}`);
});

test('a failed or held step does not wait', BOUNDED, async () => {
  const r = rig();
  r.answers({ content: [{ type: 'text', text: 'No such button.' }], isError: true });
  const failed = await r.call('screen.press', { waitFor: { reply: true, timeoutMs: 5_000 } });
  assert.deepEqual([failed.text, failed.ms < 2_000], ['No such button.', true]);
  r.answers({ content: [{ type: 'text', text: 'Held.' }], structured: { held: true } });
  const held = await r.call('line.send', { waitFor: { reply: true, timeoutMs: 5_000 } });
  assert.equal(held.text, 'Held.');
});

test('one condition, no screen text without a screen, no waitFor on a tool that does not act; a broken wait keeps the step done', BOUNDED, async () => {
  const r = rig();
  assert.match((await r.call('screen.press', { waitFor: { text: 'a', gone: 'b' } })).text, /^Nothing ran\. waitFor takes one condition, not text and gone\./);
  assert.match((await r.call('line.send', { waitFor: { text: 'a' } })).text, /^Nothing ran\. line\.send has no screen/);
  assert.match((await r.call('plain.read', { waitFor: { timeoutMs: 200 } })).text, /waitFor/);
  assert.equal(r.ran.length, 0);
  r.registry.register(tool('screen.look', 'read', { watches: { surface: 'screen', minMs: 20, maxMs: 1_000, stateMs: 10, args: () => ({}) }, run: async () => { throw new WorkforceError('unavailable', 'screen locked'); } }));
  const broken = await r.call('screen.press', { waitFor: { text: 'a' } });
  assert.deepEqual([broken.out.isError ?? false, broken.text.replace(/failed: .*screen locked/, 'failed: screen locked')], [false, 'Done.\nThe step is done; waiting after it failed: screen locked']);
});

test('on a linked PC the wait goes with the call: nothing waits here', BOUNDED, async () => {
  const r = rig();
  const sent: unknown[] = [];
  r.h.services.devices = {
    self: () => ({ id: 'dev_self' }), list: () => [{ id: 'dev_tower', n: 3, name: 'Tower', kind: 'pc', status: 'online' }],
    call: async (_id: string, _method: string, params: { args: unknown }) => { sent.push(params.args); return { content: [{ type: 'text', text: 'Done there.' }] }; },
  } as never;
  r.registry.register(tool('far.press', 'device', { remote: true, waitsOn: 'screen', needs: {}, inputSchema: NO_ARGS }));
  const out = await r.call('far.press', { device: 3, waitFor: { text: 'x', timeoutMs: 60_000 } });
  assert.equal(out.text, 'Done there.');
  assert.deepEqual(sent, [{ waitFor: { text: 'x', timeoutMs: 60_000 } }]);
  assert.equal(r.asked.length, 0);
});

test('waitFor.file takes a full path only', BOUNDED, async () => {
  const r = rig();
  for (const file of ['out.txt', '~/.ssh/id_ed25519']) {
    assert.match((await r.call('line.send', { waitFor: { file } })).text, /^Nothing ran\. waitFor\.file needs a full path\./);
  }
  assert.equal(r.ran.length, 0);
});

test('registration refuses waitsOn without needs, and a second tool watching a surface', () => {
  const r = rig();
  assert.throws(() => r.registry.register(tool('free.press', 'device', { waitsOn: 'screen' })), /free\.press has waitsOn but no needs/);
  const watches: SurfaceWatch = { surface: 'phone', minMs: 20, maxMs: 1_000, stateMs: 10, args: () => ({}) };
  assert.throws(() => r.registry.register(tool('other.look', 'read', { watches })), /another tool already watches the phone/);
  r.registry.register(tool('phone.look', 'read', { watches }));
});

test('a page wait after a step in the person\'s own Chrome is refused before the step', BOUNDED, async () => {
  const r = rig();
  r.registry.register(tool('own.open', 'device', { waitsOn: 'page', needs: {}, run: async () => { throw new Error('must not run'); } }));
  const out = await r.call('own.open', { where: 'chrome', waitFor: { text: 'x' } });
  assert.match(out.text, /^Nothing ran\. The person's own Chrome is read on the screen: waitFor\.window/);
});

test('a linked PC from before waitFor: said in plain words, and only for that refusal', BOUNDED, async () => {
  const r = rig();
  let message = 'Invalid arguments for far.press:\nwaitFor: unknown property – the tool takes device';
  r.h.services.devices = {
    self: () => ({ id: 'dev_self' }), list: () => [{ id: 'dev_tower', n: 3, name: 'Tower', kind: 'pc', status: 'online' }],
    call: async () => { throw new WorkforceError('bad_request', message); },
  } as never;
  r.registry.register(tool('far.press', 'device', { remote: true, waitsOn: 'screen', needs: {}, inputSchema: NO_ARGS }));
  const old = await r.call('far.press', { device: 3, waitFor: { text: 'x' } });
  assert.equal(old.text, 'PC Tower runs an Autark without waitFor – nothing ran there. Run the step without it and look afterwards (phone.ui_tree, computer.ui_tree, browser.snapshot), or update that PC.');
  message = 'Invalid arguments for far.press:\nwaitFor.timeoutMs: must be <= 120000';
  assert.equal((await r.call('far.press', { device: 3, waitFor: { text: 'x' } })).text, message);
});


// Needs a folder the OS really refuses to read: chmod 000 does that on POSIX only (Windows ignores directory modes), found by trying it.
test('waitFor.file: a folder that cannot be read ends the wait and says it has no permission, it is not taken for absent', BOUNDED, async (t) => {
  if (process.getuid?.() === 0) return t.skip('root ignores file modes');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-wait-'));
  t.after(() => { chmodSync(path.join(dir, 'locked'), 0o700); rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(path.join(dir, 'locked'));
  chmodSync(path.join(dir, 'locked'), 0o000);
  let refused = false;
  try { statSync(path.join(dir, 'locked', 'x')); } catch (error) { refused = (error as NodeJS.ErrnoException).code === 'EACCES'; }
  if (!refused) return t.skip('this OS does not enforce directory modes (Windows): a folder cannot be made unreadable with chmod here');
  const r = rig();
  const out = await r.call('line.send', { waitFor: { file: path.join(dir, 'locked', 'x'), timeoutMs: 5_000 } });
  assert.match(out.text, /^Done\.\nThe step is done; waiting after it failed: No permission for /);
  assert.ok(out.ms < 3_000, `${out.ms}`);
});

test('waitFor.file passes the gate of its own read before the step and at every look after it', BOUNDED, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-wait-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'out.txt');
  const r = rig();
  let verdict: 'open' | 'closed' = 'open';
  const seen: Array<string | undefined> = [];
  r.h.services.security = { current: () => ({ mode: 'trust' }), gate: async () => (verdict === 'open' ? { ok: true } : { ok: false, text: 'BLOCKED – this folder is closed.' }), check: (req: { path?: string }) => { seen.push(req.path); return verdict; } } as never;
  r.then(() => { verdict = 'closed'; writeFileSync(file, 'one'); });
  const out = await r.call('line.send', { waitFor: { file, timeoutMs: 5_000 } });
  assert.match(out.text, /^Done\.\nThe step is done; waiting after it failed: /);
  assert.ok(seen.length >= 2 && seen.every((p) => p === undefined || p === file), `${seen}`);
  const ran = r.ran.length;
  assert.match((await r.call('line.send', { waitFor: { file, timeoutMs: 5_000 } })).text, /^Nothing ran\. waitFor cannot look there: /);
  assert.equal(r.ran.length, ran, 'what may not be read is said before the step');
});

test('a batch that ran only in part is not waited for: the one place that decides is the step\'s wait', BOUNDED, async () => {
  const r = rig();
  r.answers({ content: [{ type: 'text', text: 'Batch: 1 of 2 steps done.' }], structured: { done: 1, total: 2 } });
  const part = await r.call('page.press', { waitFor: { text: 'Never', timeoutMs: 5_000 } });
  assert.deepEqual([part.text, part.ms < 2_000, r.asked.length], ['Batch: 1 of 2 steps done.', true, 0]);
  r.answers({ content: [{ type: 'text', text: 'Batch: 2 of 2 steps done.' }], structured: { done: 2, total: 2 } });
  assert.match((await r.call('page.press', { waitFor: { text: 'Never', timeoutMs: 200 } })).text, LATE);
});

test('changed: the screen is read before the step, so a change the step makes at once still counts', BOUNDED, async () => {
  const r = rig();
  r.then(() => { r.shown.text = 'new'; });
  assert.match((await r.call('screen.press', { waitFor: { changed: true, timeoutMs: 2000 } })).text, CAME);
  assert.equal(r.looked[0], 0);
});
