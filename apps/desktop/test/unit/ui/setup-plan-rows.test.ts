// Sara's older-user setup run (10.12.2026): "Step 1 of 2 · AI" listed every plan twice – a row "Claude plan · Not
// installed" and a button "Claude plan" below. Since 15.12.2026 (spec A) each provider is one tile, a missing plan has no
// row, a found login stands above the tiles and a declined one under "My plans".
// The real ModelSetup.tsx, plan-actions.tsx and plan-setup.ts run here (bundled with esbuild, in node:vm over a small DOM
// stand-in); the runtime, the store and the other rows are stubbed.
// Owns: these assertions. Never: lays anything out or runs a real CLI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const empty = (...names: string[]) => names.map((name) => `export const ${name} = () => null;`).join('\n');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const accounts = signal([]); export const settings = signal({ preferences: {} }); export const signInFailures = signal({});
    export const forgetSignInFailure = () => {}; export const loadModels = async () => {};`,
  'lib/rpc.ts': `export const rpc = { call: (method, params) => {
      calls.push([method, params?.provider ?? params?.key]);
      if (method === 'accounts.declineFound' || method === 'accounts.useFound') {
        const found = report.found.flatMap((f) => f.key !== params.key ? [f] : method === 'accounts.declineFound' ? [{ ...f, declined: true }] : []);
        Object.assign(report, { found });
        return Promise.resolve({});
      }
      if (method === 'accounts.detect') return Promise.resolve({ ...report });
      if (method === 'accounts.list') return Promise.resolve([]);
      return new Promise(() => {}); // an install or a sign-in stays under way
    } };`,
  'lib/ui.tsx': `import { h } from 'preact';
    export const Button = (p) => h('button', { class: p.class, 'aria-busy': p.busy ? 'true' : undefined, disabled: p.disabled, onClick: p.onClick }, p.children);`,
  'settings/controls.tsx': `import { h } from 'preact';
    export const useBusy = () => [false, (run) => run()];
    export const ActionButton = (p) => h('button', { onClick: p.onClick }, p.label);
    export const Row = (p) => h('div', { class: 'set-row' }, h('div', { class: 'set-row-label' }, p.label), h('div', { class: 'set-row-hint' }, p.hint), p.children);`,
  'settings/accounts-running.ts': 'export const useAccountsRunning = () => ({});',
  'lib/dialog.tsx': empty('choose'),
  'lib/icons.tsx': empty('Icon'),
  'lib/toasts.ts': empty('pushToast'),
  'lib/platform.ts': empty('openExternal'),
  'lib/limits.ts': empty('quotaLabel'),
  'onboarding/sign-in-link.tsx': empty('SignInLink'),
  'settings/away-sign-in.ts': empty('openAwaySignIn'),
  'settings/account-actions.ts': empty('signInStarted'),
  'settings/account-forms.tsx': empty('ConnectionForm'),
  'settings/AccountRow.tsx': empty('AccountRow'),
  'settings/ConnectionRow.tsx': empty('ConnectionRow'),
  'settings/SignInSheet.tsx': empty('SignInSheet'),
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { ModelSetup } from './settings/ModelSetup.tsx';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});

/** As much of the DOM as Preact's renders touch here. */
class Node {
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  attributes: Record<string, string> = {};
  listeners: Record<string, (event: { type: string }) => void> = {};
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  localName: string;
  data: string;
  nodeType: number;
  constructor(localName: string, data = '') { this.localName = localName; this.data = data; this.nodeType = localName === '#text' ? 3 : 1; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const all = this.parentNode?.childNodes ?? []; return all[all.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? String(this.data) : this.childNodes.map((child) => child.textContent).join(''); }
  insertBefore(child: Node, before: Node | null) {
    child.parentNode?.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child: Node) { return this.insertBefore(child, null); }
  removeChild(child: Node) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; return child; }
  setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener(type: string, listener: (event: { type: string }) => void) { this.listeners[type] = listener; }
  removeEventListener() {}
  all(): Node[] { return this.childNodes.flatMap((child) => [child, ...child.all()]); }
  click() {
    const [type, listener] = Object.entries(this.listeners).find(([name]) => name.toLowerCase() === 'click')!;
    listener.call(this, { type });
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200 && !check(); i += 1) await tick();
  assert.ok(check(), label);
}

/** The three plan programs missing from the PC, unless `found` says there is a login to offer. */
async function setup(props: object, found: object[] = []) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data) });
  const calls: unknown[] = [];
  const report = { clis: [{ provider: 'claude' }, { provider: 'codex' }, { provider: 'antigravity' }], localServers: [], envKeys: [], found, checkedAt: 1 };
  /** The flow's six-minute install deadline must not keep the test process alive. */
  const timer = (run: () => void, ms?: number) => { const id = setTimeout(run, ms); (id as unknown as { unref?: () => void }).unref?.(); return id; };
  const context: Record<string, any> = { document, console, calls, report, setTimeout: timer, clearTimeout, queueMicrotask, requestAnimationFrame: (run: () => void) => timer(run, 0), cancelAnimationFrame: clearTimeout };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const root = body.appendChild(new Node('div'));
  context.page.render(context.page.h(context.page.ModelSetup, props), root);
  const withClass = (node: Node, name: string) => node.all().filter((child) => (child.attributes.class ?? '').split(' ').includes(name));
  const buttonsIn = (node: Node) => node.all().filter((child) => child.localName === 'button');
  const rows = (within: Node = root) => withClass(within, 'set-row').map((row) => ({
    label: withClass(row, 'set-row-label')[0]!.textContent,
    hint: withClass(row, 'set-row-hint')[0]!.textContent,
    buttons: buttonsIn(row),
  }));
  const tiles = () => withClass(root, 'model-setup-tile');
  const names = () => tiles().map((tile) => withClass(tile, 'model-setup-tile-name')[0]!.textContent);
  const tile = (name: string) => tiles().find((one) => withClass(one, 'model-setup-tile-name')[0]!.textContent === name)!;
  const status = () => withClass(root, 'model-setup-status')[0]!.textContent;
  const part = (name: string) => withClass(root, name)[0];
  await until(() => calls.some((call) => (call as string[])[0] === 'accounts.list'), 'the scan is in');
  await tick();
  return { rows, tiles, names, tile, status, part, calls };
}

const shown = (rows: Array<{ label: string; hint: string; buttons: Node[] }>) => rows.map((row) => [row.label, row.hint, row.buttons.map((button) => button.textContent).join(', ')]);
const OTHERS = ['Grok Build', 'Kimi Code', 'Gemini CLI', 'Copilot CLI', 'API key', 'Local server'];

test('the first run: nine tiles, a plan named as the person knows it, no row per missing plan', async () => {
  const card = await setup({ connections: true });
  assert.deepEqual(card.names(), ['Claude plan', 'ChatGPT plan', 'Google plan', ...OTHERS]);
  assert.deepEqual(card.rows(), [], 'a plan program that is not there has no row of its own – its tile is the one way in');
});

test('a plan tile starts that plan\'s flow: add installs the missing program, busy on that tile only', async () => {
  const card = await setup({ connections: true });
  card.tile('ChatGPT plan').click();
  await until(() => JSON.stringify(card.calls).includes('["accounts.add","codex"]'), 'the Codex flow adds (add installs first)');
  assert.ok(!JSON.stringify(card.calls).includes('accounts.install'), 'no separate install call');
  await until(() => card.tile('ChatGPT plan').attributes['aria-busy'] === 'true', 'the pressed tile is busy');
  assert.deepEqual(card.tiles().filter((one) => one.attributes['aria-busy'] === 'true').length, 1, 'busy on that tile only');
});

test('fresh offers above the tiles move under My plans after Not here, where Use still works', async () => {
  const card = await setup({}, [
    { key: 'k1', provider: 'codex', where: 'this-pc', email: 'a@example.com' },
    { key: 'k2', provider: 'claude', where: 'other-company', company: 'Studio', declined: true },
  ]);
  const fresh = () => card.rows(card.part('model-setup-found')!);
  const later = () => card.rows(card.part('model-setup-plans')!);
  const choices = () => JSON.parse(JSON.stringify(card.calls)).filter(([method]: string[]) => method?.endsWith('Found'));
  assert.deepEqual(choices(), []);
  assert.deepEqual(shown(fresh()), [['Codex · a@example.com', 'CLI on this PC', 'Use, Not here']]);
  assert.deepEqual(shown(later()), [['Claude Code', 'Studio · Not used here', 'Use']]);
  fresh()[0]!.buttons[1]!.click();
  await until(() => fresh().length === 0 && later().length === 2, 'Not here moves the row');
  const codex = later().find((row) => row.label.startsWith('Codex'))!;
  assert.deepEqual(shown([codex]), [['Codex · a@example.com', 'CLI on this PC · Not used here', 'Use']]);
  codex.buttons[0]!.click();
  await until(() => later().length === 1, 'Use removes that offer');
  assert.deepEqual(choices(), [['accounts.declineFound', 'k1'], ['accounts.useFound', 'k1']]);
});

test('Settings names the programs; Copilot without its CLI says what to do, in the status line', async () => {
  const models = await setup({});
  assert.deepEqual(models.names(), ['Claude Code', 'Codex', 'Google Antigravity', ...OTHERS]);
  models.tile('Copilot CLI').click();
  await until(() => models.status() === 'Install Copilot CLI on this PC, then check again.', 'the note');
  assert.ok(!JSON.stringify(models.calls).includes('"copilot"'), 'nothing is added while the CLI is missing');
});
