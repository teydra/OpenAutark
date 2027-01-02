// One act and one snapshot (0.3.70): the names until 0.3.69 (browser.batch, browser.find, browser.extract, browser.wait) and
// today's form go through the real registry and the real security gate side by side – the gate sees the same needs, the
// journal's description and the answer are the same. Then what is new: steps that wait, files in steps at the gate, a
// snapshot that waits first, the commit gate in each part of a run, and what a linked PC of either version is sent.
// Owns: these assertions and the rig. Never: a real page, a real card or a linked PC.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { browserTools } from '../../../src/runtime/browser/tools.ts';
import type { GateRequest } from '../../../src/runtime/security/gate-types.ts';
import type { SideBrowserCall, SideBrowserResult } from '../../../src/shared/model/side-browser.ts';
import type { TargetRead } from '../../../src/shared/model/commit-target.ts';
import { ctxFor, setup } from '../tools/helpers.ts';
import { MemoryLogger } from '../fakes.ts';
import { cleanupB055, scriptBrowser, toolCtx } from './b055-fakes.ts';

const files = mkdtempSync(path.join(os.tmpdir(), 'wf-one-tool-'));
after(() => { cleanupB055(); rmSync(files, { recursive: true, force: true }); });

const BOUNDED = { timeout: 20_000 };
const PAGE = 'https://shop.test/signup';
const FORM = [
  '- heading "Sign up" [level=1] [ref=e1]',
  '- textbox "Name" [ref=e2]',
  '- button "Save" [ref=e3]',
  '- button "Send" [ref=e4]',
  '- link "Help" [ref=e5]',
].join('\n');
const SAVED = `${FORM}\n- text: Saved`;
const SEND: TargetRead = { role: 'button', name: 'Send', url: PAGE, inForm: true, formHasText: true, formHasPayment: false, textHash: 'h', preview: 'Hello' };
type Args = Record<string, unknown>;

/** The browser tools in the real registry behind the real gate, with one page open in the agent's own browser and one
 *  in the person's; `gate` is what the gate was asked, `clicks` what reached the page. */
async function rig(options: { mode?: 'trust' | 'secure'; switches?: Args } = {}) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: { ...securityDefaults(options.mode ?? 'trust'), ...options.switches } } as never);
  const sideCalls: SideBrowserCall[] = [];
  const side = async (call: SideBrowserCall): Promise<SideBrowserResult> => {
    sideCalls.push(call);
    const at = { ok: true, tab: 'web-1', url: PAGE, title: 'Shop' };
    if (call.action === 'act') return { ...at, changes: 'No visible changes.', done: call.steps!.length };
    if (call.action === 'describe') return { ...at, target: { ...SEND, name: 'Save', inForm: false, formHasText: false } };
    if (call.action === 'wait') return { ...at, text: '"Saved" is there.' }; // as the page's driver does: the wait says that it came, the next look what changed
    if (call.action === 'snapshot' && !call.full) return { ...at, changes: '+ text: Saved' };
    if (call.action === 'find') return { ...at, text: '- button "Save" [ref=s3]' };
    return { ...at, text: call.action === 'text' ? 'Sign up. Save.' : FORM };
  };
  const t = toolCtx({ conversationId: h.chat.id, side });
  const services = h.services as unknown as Args;
  Object.assign(services, { host: t.services.host, pointers: t.services.pointers, secrets: { ...(t.services.secrets as object), list: () => [] } });
  services.paths = { data: path.join(files, 'data'), workspace: path.join(files, 'work'), resources: files, temp: files };
  const security = new Security({ services: () => h.services as never, waitMs: 5_000 });
  services.security = security;
  const gate: Array<Partial<GateRequest>> = [];
  const asked = security.gate.bind(security);
  security.gate = (request: GateRequest) => {
    const { capability, web, site, path: file, summary } = request;
    gate.push({ capability, ...(web ? { web } : {}), ...(site ? { site } : {}), ...(file ? { path: file } : {}), summary });
    return asked(request);
  };
  const own = scriptBrowser();
  const registry = new Registry({ services: () => h.services });
  h.services.tools = registry; // a wait looks through it
  for (const tool of browserTools(own.browser)) registry.register(tool);
  // what a step waits for beside the page: a file, and a window on a screen without any
  for (const tool of fileTools()) if (tool.name === 'files.list') registry.register(tool);
  const helper: HelperClient = { async call<T>(op: string): Promise<T> { return (op === 'windows' ? [] : { done: true }) as T; }, running: () => true, async dispose() {} };
  const screen = new ComputerService({ host: t.services.host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform: 'win32' });
  for (const tool of computerTools(screen)) registry.register({ ...tool, worksWhen: undefined });
  let calls = 0;
  const call = async (name: string, args: Args) => {
    gate.length = 0;
    sideCalls.length = 0;
    const out = await registry.call(name, args, ctxFor(h, { mode: 'browser' }), `call_${++calls}`);
    const text = out.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
    // what reached the person's browser, as it travels (no undefined), with this rig's own chat id read as one name
    const reached = JSON.parse(JSON.stringify(sideCalls).replaceAll(h.chat.id, 'ch_here')) as SideBrowserCall[];
    return { out, text, gate: [...gate], side: reached };
  };
  await call('browser.open', { url: PAGE, where: 'own' });
  const page = own.page();
  page.snapshot = FORM;
  page.bodyText = 'Sign up. Save.';
  await call('browser.snapshot', { where: 'own' });
  /** Waits for the card, declines it and says which switch asked. */
  const decline = async (): Promise<string> => {
    for (let n = 0; n < 400; n++) {
      const [request] = security.requests();
      if (request) { security.answer(request.id, 'decline'); return request.capability; }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('nobody asked');
  };
  return { h, registry, page, call, decline, close: () => own.browser.close() };
}

const plain = (text: string) => text.replace(/Waited [\d.]+ s/g, 'Waited N s').replace(/^"browser\.\w+" is now [^\n]*\n/, '').replace(/^browser\.\w+ is now [^\n]*\n/, '');
const WEB = { capability: 'web', web: 'tab' };

// [the old name and its arguments, today's, what the gate saw at 0.3.69]
const SAME: Array<[string, string, Args, string, Args, string]> = [
  ['several actions', 'browser.batch', { steps: [{ action: 'fill', ref: 'e2', value: 'Ada' }, { action: 'click', ref: 'e3' }], motion: 'instant' }, 'browser.act', { steps: [{ action: 'fill', ref: 'e2', value: 'Ada' }, { action: 'click', ref: 'e3' }], motion: 'instant' }, 'Batch of 2: fill element e2; click element e3'],
  ['the elements that match', 'browser.find', { query: 'button save' }, 'browser.snapshot', { query: 'button save' }, 'Find "button save" on the browser page'],
  ['the visible text', 'browser.extract', { maxChars: 600 }, 'browser.snapshot', { text: true, maxChars: 600 }, 'Read text from the browser page'],
];

for (const where of ['own', 'chat'] as const) {
  test(`${where === 'own' ? "my own browser" : "the person's browser"}: the old name and today's form ask the gate the same and answer the same`, BOUNDED, async () => {
    for (const [what, oldName, oldArgs, name, args, summary] of SAME) {
      const before = await rig();
      const old = await before.call(oldName, { ...oldArgs, where });
      const after = await rig();
      const now = await after.call(name, { ...args, where });
      assert.deepEqual(old.gate, [{ ...WEB, summary }], `${what}: what 0.3.69 asked the gate`);
      assert.deepEqual(now.gate, old.gate, what);
      assert.deepEqual([now.out.isError, now.out.structured, now.out.effect], [old.out.isError, old.out.structured, old.out.effect], what);
      assert.equal(plain(old.text), plain(now.text), what);
      assert.ok(old.text.includes(`is now ${name}`), `${what}: the old name learns today's: ${old.text.slice(0, 120)}`);
      assert.deepEqual(now.side, old.side, `${what}: the same reaches the person's browser`);
      assert.deepEqual(before.page.actions, after.page.actions, what);
      await before.close();
      await after.close();
    }
  });
}

test('a wait for the page: browser.wait and the snapshot that waits ask the gate for the same, and the snapshot gives what changed', BOUNDED, async () => {
  for (const where of ['own', 'chat'] as const) {
    const answers = [];
    for (const [name, args] of [['browser.wait', { text: 'Saved', timeoutMs: 2_000 }], ['browser.snapshot', { waitFor: { text: 'Saved', timeoutMs: 2_000 } }]] as const) {
      const r = await rig();
      r.page.onEvaluate = async () => { r.page.snapshot = SAVED; return true; };
      const { out, text, gate, side } = await r.call(name, { ...args, where });
      const { met: _met, ...structured } = out.structured as Args; // a snapshot that waited says it in its line
      answers.push({ text: plain(text).replace(' · page changed', ''), structured, gate: gate.map(({ summary: _, ...need }) => need), side });
      await r.close();
    }
    if (where === 'own') assert.deepEqual(answers[1], answers[0]);
    else assert.deepEqual(answers.map(({ side }) => side.map((call) => [call.action, call.full])), [[['wait', undefined]], [['wait', undefined], ['snapshot', false]]]);
    for (const answer of answers) assert.deepEqual(answer.gate, [WEB]);
    assert.match(answers[1]!.text, /^Waited N s: it came.*\+ text: Saved/s);
  }
});

test('browser.wait is out of sight, and names guessed for a click or an address run as today\'s', BOUNDED, async () => {
  const r = await rig();
  assert.equal(r.registry.get('browser.wait')?.hidden, 'browser.snapshot');
  const clicked = await r.call('browser.click', { ref: 'e3', where: 'own' });
  assert.deepEqual([clicked.out.isError ?? false, r.page.actions.at(-1)?.name, clicked.gate], [false, 'click', [{ ...WEB, summary: 'click element e3' }]]);
  const opened = await r.call('browser.navigate', { url: 'https://other.test/', where: 'own' });
  assert.deepEqual([opened.out.isError ?? false, opened.gate.map((need) => need.site)], [false, ['other.test']]);
  await r.close();
});

test('one action or steps: both, neither or a wrong step runs nothing and says why', BOUNDED, async () => {
  const r = await rig();
  for (const [args, why] of [
    [{ action: 'click', ref: 'e3', steps: [{ action: 'click', ref: 'e3' }] }, /one action or steps: with steps, action, ref goes into a step/],
    [{ ref: 'e3' }, /"action" is missing – or steps/],
    [{ steps: [{ action: 'click', ref: 'e3' }, { ref: 'e4' }] }, /steps\[1\]\.action: required/],
    [{ steps: [{ action: 'click', ref: 'e3', waitFor: { text: 'a', gone: 'b' } }] }, /steps\[0\]/],
  ] as Array<[Args, RegExp]>) {
    const { out, text, gate } = await r.call('browser.act', { ...args, where: 'own' });
    assert.equal(out.isError, true);
    assert.match(text, why);
    assert.deepEqual(gate, [], 'refused before the gate');
  }
  assert.deepEqual(r.page.actions, []);
  const both = await r.call('browser.snapshot', { query: 'save', text: true, where: 'own' });
  assert.match(both.text, /one of them in a call/);
  await r.close();
});

test('what steps read passes the gate like a single action: files they upload, a file or a window they wait for', BOUNDED, async () => {
  const file = path.join(files, 'offer.pdf');
  writeFileSync(file, 'x');
  const r = await rig();
  const one = await r.call('browser.act', { action: 'upload', ref: 'e2', files: [file], where: 'own' });
  const steps = await r.call('browser.act', { steps: [{ action: 'click', ref: 'e3' }, { action: 'upload', ref: 'e2', files: [file] }], where: 'own' });
  const needs = (call: typeof one) => call.gate.map(({ summary: _, ...need }) => need);
  assert.deepEqual(needs(one), [WEB, { capability: 'read', path: file }]);
  assert.deepEqual(needs(steps), needs(one));
  // What a step waits for is asked when its turn comes, as the tool that reads it asks.
  for (const [waitFor, need] of [[{ file }, { capability: 'read', path: file }], [{ window: 'No such window 4711' }, { capability: 'computer' }]] as const) {
    const waits = await r.call('browser.act', { steps: [{ action: 'click', ref: 'e3', waitFor: { ...waitFor, timeoutMs: 100 } }], where: 'own' });
    assert.deepEqual(needs(waits), [WEB, need]);
  }
  await r.close();

  const secure = await rig({ mode: 'secure', switches: { web: 'yes', read: 'chosen' } });
  const held = secure.call('browser.act', { steps: [{ action: 'click', ref: 'e3' }, { action: 'upload', ref: 'e2', files: [path.join(os.homedir(), 'private.pdf')] }], where: 'own' });
  assert.equal(await secure.decline(), 'read', 'Secure mode asks for a file no one opened to me');
  assert.equal((await held).out.isError, true);
  assert.deepEqual(secure.page.actions, [], 'declined: no step runs, the click before it neither');
  await secure.close();
});

test('a step waits before the next one, in my own browser and in the person\'s, and the answer counts the whole run', BOUNDED, async () => {
  const r = await rig();
  r.page.onEvaluate = async (expression) => (expression.includes('MutationObserver') ? ((r.page.snapshot = SAVED), true) : null);
  const steps = [{ action: 'click', ref: 'e3', waitFor: { text: 'Saved', timeoutMs: 2_000 } }, { action: 'fill', ref: 'e2', value: 'Ada' }];
  const own = await r.call('browser.act', { steps, where: 'own', motion: 'instant' });
  assert.equal(own.out.isError ?? false, false, own.text);
  assert.deepEqual(r.page.actions.map((entry) => entry.name), ['click', 'fill']);
  assert.match(own.text, /Waited [\d.]+ s: it came/);
  assert.deepEqual([(own.out.structured as Args).done, (own.out.structured as Args).total], [2, 2]);
  const side = await r.call('browser.act', { steps: steps.map((step) => ({ ...step, ref: 's3' })), where: 'chat' });
  assert.deepEqual(side.side.filter((call) => call.action !== 'describe').map((call) => call.action), ['act', 'wait', 'act'], side.text);
  assert.ok(side.side.filter((call) => call.action === 'act').every((call) => call.steps!.every((step) => !('waitFor' in step))), 'the page driver never sees the wait');

  r.page.onEvaluate = async () => false;
  r.page.actions.length = 0;
  const stopped = await r.call('browser.act', { steps: [{ ...steps[0], waitFor: { text: 'Never', timeoutMs: 120 } }, { action: 'click', ref: 'e4', submit: true }], where: 'own', motion: 'instant' });
  assert.deepEqual(r.page.actions.map((entry) => entry.name), ['click'], 'what it waited for did not come: the sending step never ran');
  assert.match(stopped.text, /Step 2 did not run\./);
  assert.equal(stopped.out.effect?.status, 'failed', 'nothing went out');
  await r.close();
});

test('the commit gate stands before each part: a Send after a wait still asks, and a no runs no click there', BOUNDED, async () => {
  const r = await rig({ mode: 'secure', switches: { web: 'yes', message: 'ask', publish: 'yes' } }); // only Secure asks (21.12.2026)
  r.page.onLocatorEvaluate = (selector) => (selector === 'aria-ref=e4' ? SEND : { ...SEND, name: 'Save', inForm: false, formHasText: false });
  const running = r.call('browser.act', { steps: [{ action: 'fill', ref: 'e2', value: 'Hello', waitFor: { timeoutMs: 100 } }, { action: 'click', ref: 'e4' }], where: 'own', motion: 'instant' });
  assert.equal(await r.decline(), 'message');
  await running;
  assert.deepEqual(r.page.actions.map((entry) => entry.name), ['fill'], 'declined: no click');
  await r.close();
});

test('a snapshot that waits first: what changed, the lines, the text or with full everything', BOUNDED, async () => {
  const r = await rig();
  const wait = { text: 'Saved', timeoutMs: 2_000 };
  const look = async (args: Args) => {
    r.page.snapshot = FORM;
    await r.call('browser.snapshot', { where: 'own' });
    r.page.onEvaluate = async () => { r.page.snapshot = SAVED; r.page.bodyText = 'All Saved.'; return true; };
    return (await r.call('browser.snapshot', { ...args, where: 'own' })).text;
  };
  const changed = await look({ waitFor: wait });
  assert.ok(changed.includes('+ text: Saved') && !changed.includes('link "Help"'), changed);
  assert.match(await look({ waitFor: wait, full: true }), /^Waited.*link "Help".*text: Saved/s);
  const lines = await look({ waitFor: wait, query: 'button save' });
  assert.ok(/^Waited/.test(lines) && lines.includes('button "Save"') && !lines.includes('link "Help"'), lines);
  assert.match(await look({ waitFor: wait, text: true }), /^Waited.*All Saved\./s);

  // a pause, or a file: the wait is not the page's own, and what changed meanwhile still comes
  r.page.snapshot = FORM;
  await r.call('browser.snapshot', { where: 'own' });
  setTimeout(() => { r.page.snapshot = SAVED; }, 40);
  const paused = await r.call('browser.snapshot', { waitFor: { timeoutMs: 200 }, where: 'own' });
  assert.ok(paused.text.startsWith('Waited') && paused.text.includes('+ text: Saved') && !paused.text.includes('link "Help"'), paused.text);
  const file = path.join(files, 'export.csv');
  setTimeout(() => writeFileSync(file, 'a;b'), 60);
  const there = await r.call('browser.snapshot', { waitFor: { file, timeoutMs: 8_000 }, text: true, where: 'own' });
  assert.ok(there.text.startsWith('Waited') && there.text.includes('All Saved.'), there.text);
  assert.deepEqual(there.gate.map((need) => need.path), [undefined, file], 'the file it waits for passes the gate');

  const side = await r.call('browser.snapshot', { waitFor: wait, full: true, where: 'chat' });
  assert.deepEqual(side.side.map((call) => call.action), ['wait', 'snapshot'], 'the person\'s browser answers a wait with changes only: full is one more look');
  assert.ok(side.text.includes('link "Help"'), side.text);
  await r.close();
});

test('a linked PC gets the call in the words it knows, and only what it cannot do needs a newer Autark there', () => {
  const tools = browserTools(scriptBrowser().browser);
  const wire = (name: string, args: Args) => tools.find((tool) => tool.name === name)!.wire!(args as never);
  const steps = [{ action: 'click', ref: 'e3' }, { action: 'fill', ref: 'e2', value: 'Ada' }];
  const waiting = { steps: [{ ...steps[0], waitFor: { text: 'Saved' } }, steps[1]], tab: 't1' };
  assert.deepEqual(wire('browser.act', { steps, motion: 'instant' }), { name: 'browser.batch', args: { steps, motion: 'instant' } });
  assert.deepEqual(wire('browser.act', { action: 'click', ref: 'e3' }), { name: 'browser.act', args: { action: 'click', ref: 'e3' } });
  assert.deepEqual(wire('browser.act', waiting), { name: 'browser.batch', args: waiting, since: '0.3.70' });
  assert.deepEqual(wire('browser.snapshot', { tab: 't1' }), { name: 'browser.snapshot', args: { tab: 't1' } });
  assert.deepEqual(wire('browser.snapshot', { query: 'save', where: 'own' }), { name: 'browser.find', args: { query: 'save', where: 'own' } });
  assert.deepEqual(wire('browser.snapshot', { text: true, css: 'main' }), { name: 'browser.extract', args: { css: 'main' } });
  assert.deepEqual(wire('browser.snapshot', { waitFor: { url: '/done', timeoutMs: 5_000 }, full: true }), { name: 'browser.wait', args: { url: '/done', timeoutMs: 5_000, full: true } });
  for (const args of [{ waitFor: { gone: 'Loading' } }, { waitFor: { timeoutMs: 500 } }, { waitFor: { text: 'Saved', timeoutMs: 60_000 } }, { waitFor: { text: 'Saved' }, query: 'save' }]) {
    assert.deepEqual(wire('browser.snapshot', args), { name: 'browser.snapshot', args, since: '0.3.70' }, JSON.stringify(args));
  }
  // A PC of today reads each of these names as today's tool.
  for (const name of ['browser.batch', 'browser.find', 'browser.extract']) assert.ok(tools.some((tool) => tool.replaces && name in tool.replaces), name);
});
