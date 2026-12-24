// `waitFor` on the real tools of each surface, through the registry: a PC step (computer.wait's probe over a fake helper),
// a phone step (phone.wait's probe over a fake phone), a page step in the person's browser (fake host op) – and the
// in-page script that hears a text go.
// Owns: these assertions only. Never: a real screen, phone or browser.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import type { BrowserService } from '../../../src/runtime/browser/service.ts';
import type { SideBrowserCall, SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { toolCtx } from '../browser/b055-fakes.ts';
import { ctxFor, setup } from '../tools/helpers.ts';
import { MemoryLogger } from '../fakes.ts';

const BOUNDED = { timeout: 20_000 };
const textOf = (out: ToolOutput) => out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n');

function registryOf(tools: ToolDef[], extra: Partial<ToolContext> = {}) {
  const h = setup();
  const registry = new Registry({ services: () => h.services });
  for (const tool of tools) registry.register({ ...tool, worksWhen: undefined });
  let calls = 0;
  return { h, registry, call: async (name: string, args: Record<string, unknown>) => textOf(await registry.call(name, args, ctxFor(h, extra), `call_${++calls}`)) };
}

const SAVED = { d: 0, p: -1, rid: '1.4', role: 'text', name: 'Gespeichert' };

function pc(find: (args: Record<string, unknown>) => unknown) {
  const helper: HelperClient = {
    async call<T>(op: HelperOp, args: Record<string, unknown> = {}): Promise<T> {
      if (op === 'find') return find(args) as T;
      if (op === 'windows') return [{ hwnd: 7, title: 'Editor', process: 'editor', pid: 1, foreground: true }] as T;
      return { done: true } as T;
    },
    running: () => true,
    async dispose() {},
  };
  const host = { kind: 'electron', app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' }, async idleSeconds() { return 60; }, onPower: () => () => {} } as unknown as Host;
  const computer = new ComputerService({ host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform: 'win32' });
  return registryOf(computerTools(computer));
}

test('computer.act waitFor.text: the element\'s line with its ref comes back with the step', BOUNDED, async () => {
  let looks = 0;
  const r = pc(() => ({ hwnd: 7, nodes: ++looks < 2 ? [] : [SAVED] }));
  const out = await r.call('computer.act', { action: 'press', key: 'ctrl+s', waitFor: { text: 'Gespeichert', timeoutMs: 5_000 } });
  assert.match(out, /^Pressed ctrl\+s\.[\s\S]*\nWaited \d+(\.\d)? s: it came\.\n.*"Gespeichert".*\[ref=/);
});

test('computer.key waitFor.text with no window in front yet: not yet, not a failure (seen on a real Linux screen)', BOUNDED, async () => {
  let looks = 0;
  const r = pc(() => {
    if (++looks < 2) throw new WorkforceError('not_found', 'No window is in front. Name one (window).');
    return { hwnd: 7, nodes: [SAVED] };
  });
  assert.match(await r.call('computer.key', { keys: 'ctrl+s', waitFor: { text: 'Gespeichert', timeoutMs: 5_000 } }), /\nWaited \d+(\.\d)? s: it came\./);
});

test('computer.key waitFor.gone: stays in the window that was in front, and a closed window counts as gone', BOUNDED, async () => {
  const windows: unknown[] = [];
  let looks = 0;
  const r = pc((args) => {
    windows.push(args.hwnd);
    if (++looks < 2) return { hwnd: 7, nodes: [SAVED] };
    throw new WorkforceError('not_found', 'The window is gone. List the windows again.');
  });
  assert.match(await r.call('computer.key', { keys: 'esc', waitFor: { gone: 'Gespeichert', timeoutMs: 5_000 } }), /\nWaited \d+(\.\d)? s: it came\.$/);
  assert.deepEqual(windows, [7, 7]);
});

test('computer.key waitFor.window and computer.batch waitFor after all its steps', BOUNDED, async () => {
  const r = pc(() => ({ hwnd: 7, nodes: [SAVED] }));
  assert.match(await r.call('computer.key', { keys: 'enter', waitFor: { window: 'edit' } }), /it came – window 7 "Editor" · editor\.$/);
  assert.match(await r.call('computer.batch', { steps: [{ tool: 'key', args: { keys: 'enter' } }], waitFor: { text: 'Gespeichert' } }), /^computer\.batch is now computer\.act\.\nRan 1 of 1 steps\.[\s\S]*\nWaited \d+(\.\d)? s: it came\./);
});

function phone(answer?: string) {
  let looks = 0;
  const adb = {
    tap: async () => {},
    state: async () => ({ serial: 'S9', interactive: true, locked: false, front: { pkg: 'app.notes' } }),
    uiTree: async () => ({ nodes: [{ parent: -1, pkg: 'app.notes', text: ++looks < 2 ? 'Speichern' : 'Gespeichert' }], truncated: false }),
    say: async () => ({ serial: 'S9', answer }),
  };
  return registryOf(phoneTools(adb as never));
}

test('phone.tap waitFor.text: back the moment the phone shows it', BOUNDED, async () => {
  const r = phone();
  const out = await r.call('phone.tap', { x: 1, y: 2, waitFor: { text: 'gespeichert', timeoutMs: 5_000 } });
  assert.match(out, /^phone\.tap is now phone\.act\.\nTapped 1,2\.[\s\S]*\nWaited \d+(\.\d)? s: it came\.$/);
  const now = await r.call('phone.act', { action: 'tap', x: 1, y: 2, waitFor: { text: 'gespeichert', timeoutMs: 5_000 } });
  assert.match(now, /^Tapped 1,2\.[\s\S]*\nWaited \d+(\.\d)? s: it came\.$/, 'the new form waits the same');
});

test('phone.say waits like any step: text, and window as the app in front of the phone', BOUNDED, async () => {
  const r = phone();
  assert.match(await r.call('phone.say', { text: 'Saving', waitFor: { text: 'Gespeichert', timeoutMs: 5_000 } }), /The bubble shows my line.*\nWaited \d+(\.\d)? s: it came\.$/);
  assert.match(await r.call('phone.say', { text: 'Saving', waitFor: { window: 'app.notes' } }), /\nWaited \d+(\.\d)? s: it came\.$/);
  assert.match(await r.call('phone.say', { text: 'Saving', waitFor: { window: 'app.other', timeoutMs: 200 } }), /it did not come in time\.$/);
  assert.match(await r.call('phone.say', { text: 'Unlock', waitFor: { for: 'unlocked' } }), /waitFor\.for: unknown property/);
});

test('phone.say asking: waitFor runs after ✓, not after ✕, another button or no answer', BOUNDED, async () => {
  const wanted = { text: 'May I?', ask: true, waitFor: { window: 'app.notes' } };
  assert.match(await phone('yes').call('phone.say', wanted), /answered ✓[\s\S]*\nWaited \d+(\.\d)? s: it came\.$/);
  for (const answer of ['no', 'Later', 'none']) assert.doesNotMatch(await phone(answer).call('phone.say', wanted), /Waited/, answer);
});

test('waitFor.window on a phone is the phone\'s, so it asks no PC screen from the gate', () => {
  const say = registryOf(phoneTools({} as never)).registry.get('phone.say')!;
  assert.deepEqual(say.needs!.more!({ waitFor: { window: 'x' } }, {} as never), []);
});

test('browser.act waitFor on a page: the person\'s browser listens on the step\'s tab, in turns of its own longest wait', BOUNDED, async () => {
  const sent: SideBrowserCall[] = [];
  const t = toolCtx({ side: async (call: SideBrowserCall): Promise<SideBrowserResult> => {
    sent.push(call);
    if (call.action === 'wait') return { ok: true, tab: 'web-1', url: 'https://x.test/done', title: 'Done', changes: '+ text: Saved' };
    return { ok: true, tab: 'web-1', url: 'https://x.test/form', title: 'Form', changes: 'No visible changes.', done: 1 };
  } });
  const r = registryOf(browserTools({} as BrowserService));
  Object.assign(r.h.services, { host: t.services.host, pointers: t.services.pointers, secrets: t.services.secrets });
  const out = await r.call('browser.act', { action: 'click', ref: 's5', where: 'global', waitFor: { url: '/done', timeoutMs: 60_000 } });
  assert.match(out, /\nWaited \d+(\.\d)? s: it came\.\n[\s\S]*\+ text: Saved$/);
  const wait = sent.find((call) => call.action === 'wait')!;
  assert.deepEqual([wait.tab, wait.wait!.url, wait.wait!.timeoutMs], ['web-1', '/done', 30_000]);
});

test('the in-page script hears a text go (gone)', BOUNDED, async () => {
  const body = { innerText: 'Saving…' };
  let changed: () => void = () => {};
  const page = {
    document: { body, documentElement: {} },
    MutationObserver: class { constructor(heard: () => void) { changed = heard; } observe() {} disconnect() {} },
    setTimeout, clearTimeout, Promise,
  };
  const { wait } = await import('../../../src/runtime/browser/inspect.ts');
  const browser = {
    tabOf: async () => ({ session: {}, page: { evaluate: async (expression: string) => {
      const heard = runInNewContext(expression, page) as Promise<boolean>;
      setTimeout(() => { body.innerText = 'Saved'; changed(); }, 20);
      return heard;
    } } }),
    mark: () => undefined, review: async () => ({}),
  };
  const outcome = await wait(browser as never, 'ag_tom', { for: { gone: 'saving', timeoutMs: 2_000 } });
  assert.equal(outcome.met, true);
});

test('the in-page wait ends with the signal: observer and timer go at once, not at the wait\'s own time', BOUNDED, async () => {
  const ends: string[] = [];
  const page = {
    document: { body: { innerText: 'Saving…' }, documentElement: {} },
    MutationObserver: class { observe() {} disconnect() { ends.push('observer'); } },
    setTimeout, clearTimeout: (timer: never) => { ends.push('timer'); clearTimeout(timer); }, Promise,
  };
  const { wait } = await import('../../../src/runtime/browser/inspect.ts');
  const browser = {
    tabOf: async () => ({ session: {}, page: { evaluate: async (expression: string) => runInNewContext(expression, page) as Promise<boolean> } }),
    mark: () => undefined, review: async () => ({}),
  };
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 30);
  const started = Date.now();
  const outcome = await wait(browser as never, 'ag_tom', { for: { text: 'never there', timeoutMs: 20_000 }, signal: stop.signal });
  assert.equal(outcome.met, false);
  assert.ok(Date.now() - started < 2_000, `${Date.now() - started}`);
  assert.deepEqual(ends, ['observer', 'timer']);
});
