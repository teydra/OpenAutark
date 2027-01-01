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
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const empty = (...names: string[]) => names.map((name) => `export const ${name} = () => null;`).join('\n');

/** The modules replaced, by their path under src/ui. */
const STUBS: Record<string, string> = {
  'shell/my-id/door.ts': `let devices = [];
    export const myIdHere = () => true;
    export const askMyId = async () => ({ is: 'in', devices });
    export const onMyIdChange = (heard) => { listeners['myId.updated'] = (next) => { devices = next; heard(false); }; };
    export const onShowRequest = () => {}; export const scanMyId = () => {}; export const myIdPort = () => undefined; export const onPhone = () => false;`,
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const accounts = signal([]); export const settings = signal({ preferences: {} }); export const signInFailures = signal({});
    export const forgetSignInFailure = () => {}; export const loadModels = async () => {};`,
  'lib/rpc.ts': `export const rpc = { on: (event, heard) => { listeners[event] = heard; return () => {}; }, call: (method, params) => {
      calls.push([method, params?.provider ?? params?.key, ...(params?.detected ? ['detected'] : []), ...(params?.force ? ['force'] : []), ...(params?.everyone ? ['everyone'] : [])]);
      if (method === 'accounts.declineFound' || method === 'accounts.useFound') {
        const found = report.found.flatMap((f) => f.key !== params.key ? [f] : method === 'accounts.declineFound' ? [{ ...f, declined: true }] : []);
        Object.assign(report, { found });
        return Promise.resolve({});
      }
      if (method === 'accounts.detect') return Promise.resolve({ ...report });
      if (method === 'accounts.list') return Promise.resolve(list);
      if (method === 'accounts.install') return new Promise((resolve) => { listeners.installed = () => resolve({ ok: true }); });
      return new Promise(() => {}); // an install or a sign-in stays under way
    } };`,
  'lib/ui.tsx': `import { h } from 'preact';
    export const Button = (p) => h('button', { class: p.class, 'aria-busy': p.busy ? 'true' : undefined, disabled: p.disabled, onClick: p.onClick }, p.children);
    export const Spinner = () => null;`,
  'settings/controls.tsx': `import { h } from 'preact';
    export const useBusy = () => [false, (run) => run()];
    export const Note = (p) => h('div', { class: 'set-note' }, p.children);
    export const ActionButton = (p) => h('button', { onClick: p.onClick }, p.label);
    export const Row = (p) => h('div', { class: 'set-row' }, h('div', { class: 'set-row-label' }, p.label), h('div', { class: 'set-row-hint' }, p.hint), p.children);`,
  'settings/use-plan-place.ts': `import { ON_THIS_PC } from './plan-place.ts'; export const usePlanPlace = () => ON_THIS_PC;`,
  'lib/phone-pc.ts': 'export const usePhonePc = () => null;',
  'settings/PhoneProgramRows.tsx': empty('PhoneProgramRows'),
  'settings/accounts-running.ts': 'export const useAccountsRunning = () => ({});',
  'lib/dialog.tsx': `export const choose = () => null; export const confirm = async (question) => { calls.push(['confirm', question.title, question.body]); return answer.yes; };`,
  'lib/icons.tsx': empty('Icon', 'EngineIcon'),
  'lib/toasts.ts': empty('pushToast', 'toastError'),
  'lib/platform.ts': empty('openExternal'),
  'lib/limits.ts': empty('quotaLabel', 'resetClock'),
  'onboarding/sign-in-link.tsx': empty('SignInLink'),
  'settings/away-sign-in.ts': empty('openAwaySignIn', 'awayAsk', 'appOpens', 'cancelledMeanwhile', 'onAwayCancel'),
  'settings/account-actions.ts': empty('signInStarted'),
  // the one inline form, a plan login's row with its "+ API key" and a first-run key row with Enter again: just what ModelSetup hands them
  'settings/account-forms.tsx': `import { h } from 'preact';
    export const ConnectionForm = (p) => h('div', { class: 'connection-form', 'data-form': [p.kind, p.plan?.accountId, p.again ? 'again' : undefined].filter(Boolean).join(' ') });`,
  'settings/AccountRow.tsx': `import { h } from 'preact';
    export const canShare = () => answer.canShare;
    export const AccountRow = (p) => h('div', { class: 'account-row' }, p.account.label, p.download && h('i', { class: 'row-download' }, String(p.download.fetchMb)), p.onAddKey && h('button', { class: 'add-key', onClick: p.onAddKey }, '+ API key'));`,
  'settings/ConnectionRow.tsx': `import { h } from 'preact';
    export const ConnectionRow = (p) => h('div', { class: 'connection-row' }, p.account.label, h('button', { class: 'enter-again', onClick: () => p.onAgain({ kind: 'api', service: 'openai' }) }, 'Enter again'));`,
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

/** By default the three plan programs missing from the PC; `found`: logins to offer, `clis`: the scan's programs, `list`: the accounts. */
async function setup(props: object, more: { found?: object[]; clis?: object[]; list?: object[]; phone?: true; yes?: boolean; canShare?: boolean } = {}) {
  const body = new Node('body');
  const document = Object.assign(new Node('#document'), { body, createElement: (name: string) => new Node(name), createElementNS: (_: string, name: string) => new Node(name), createTextNode: (data: string) => new Node('#text', data) });
  const calls: unknown[] = [];
  const report = { clis: more.clis ?? [{ provider: 'claude' }, { provider: 'codex' }, { provider: 'antigravity' }], localServers: [], envKeys: [], found: more.found ?? [], checkedAt: 1, ...(more.phone ? { phone: true } : {}) };
  const listeners: Record<string, (event?: unknown) => void> = {};
  /** The flow's six-minute install deadline must not keep the test process alive. */
  const timer = (run: () => void, ms?: number) => { const id = setTimeout(run, ms); (id as unknown as { unref?: () => void }).unref?.(); return id; };
  /** The look for a local server started later (use-server-look.ts): the page is never `visible` here, so it asks nothing. */
  const every = (run: () => void, ms?: number) => { const id = setInterval(run, ms); (id as unknown as { unref?: () => void }).unref?.(); return id; };
  const context: Record<string, any> = { document, console, calls, report, listeners, answer: { yes: more.yes ?? true, canShare: more.canShare ?? false }, list: more.list ?? [], setTimeout: timer, clearTimeout, setInterval: every, clearInterval, addEventListener: () => {}, removeEventListener: () => {}, queueMicrotask, requestAnimationFrame: (run: () => void) => timer(run, 0), cancelAnimationFrame: clearTimeout };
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
  const forms = () => withClass(root, 'connection-form').map((form) => form.attributes['data-form']);
  const button = (text: string) => buttonsIn(root).find((one) => one.textContent === text)!;
  await until(() => calls.some((call) => (call as string[])[0] === 'accounts.list'), 'the scan is in');
  await tick();
  return { rows, tiles, names, tile, status, part, calls, forms, button, buttonsIn, withClass, root, listeners, report };
}

const shown = (rows: Array<{ label: string; hint: string; buttons: Node[] }>) => rows.map((row) => [row.label, row.hint, row.buttons.map((button) => button.textContent).join(', ')]);
/** The scan of Autark's Linux on a phone, with neither program there. */
const ON_PHONE = { phone: true as const, clis: [{ provider: 'claude', download: { fetchMb: 160, keepMb: 330 } }, { provider: 'codex', download: { fetchMb: 155, keepMb: 415 } }, { provider: 'antigravity' }] };

test('on a phone (2.1.101): only what runs there has a tile, and Claude is fetched after a yes to its size, with its progress in the line', async () => {
  const page = await setup({ connections: true }, ON_PHONE);
  assert.deepEqual(page.names(), ['Claude plan', 'ChatGPT plan', 'Grok Build', 'Kimi Code', 'Gemini CLI', 'Copilot CLI', 'API key', 'Local server']);
  page.tile('Claude plan').click();
  await until(() => Boolean(page.listeners.installed), 'the install was asked for');
  const said = page.calls.slice(-2) as string[][];
  assert.deepEqual([...said[0]!], ['confirm', 'Get Claude Code?', 'It then runs on this phone. The download is about 160 MB, and it takes about 330 MB of storage. Wi-Fi is best.']);
  assert.equal(said[1]![0], 'accounts.install');
  page.listeners['account.installing']!({ provider: 'claude', state: 'downloading', done: 45_000_000, total: 160_000_000 });
  await until(() => page.status() === 'Getting Claude Code: 45 of 160 MB', 'the line says how far it is');
  page.listeners['account.installing']!({ provider: 'claude', state: 'unpacking', done: 160_000_000, total: 160_000_000 });
  await until(() => page.status() === 'Unpacking Claude Code…', 'and that it unpacks');
  assert.ok(!page.calls.some((call) => (call as string[])[0] === 'accounts.add'), 'no sign-in before the program is there');
  page.listeners.installed!();
  await until(() => page.calls.some((call) => (call as string[])[0] === 'accounts.add'), 'then it signs in');
});

test('on a phone: a no fetches nothing and the tile works again', async () => {
  const page = await setup({}, { ...ON_PHONE, yes: false });
  page.tile('Codex').click();
  await until(() => page.calls.some((call) => (call as string[])[0] === 'confirm'), 'the person was asked');
  await until(() => page.tile('Codex').attributes['aria-busy'] !== 'true', 'the tile is free again');
  assert.ok(!page.calls.some((call) => ['accounts.install', 'accounts.add'].includes((call as string[])[0]!)));
  assert.equal(page.status(), '');
});

test('on a phone: a plan that came by sync gets its program from its own row', async () => {
  const list = [{ id: 'acc_1', provider: 'claude', auth: 'cli', label: 'Claude Max', enabled: true, state: 'error', priority: 0, detected: false, createdAt: 1 }];
  const missing = await setup({}, { ...ON_PHONE, list });
  assert.deepEqual(missing.withClass(missing.root, 'row-download').map((one) => one.textContent), ['160']);
  const there = await setup({}, { phone: true, clis: [{ provider: 'claude', path: '/root/.autark/programs/claude' }], list });
  assert.equal(there.withClass(there.root, 'row-download').length, 0);
});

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
  const card = await setup({}, { found: [
    { key: 'k1', provider: 'codex', where: 'this-pc', email: 'a@example.com' },
    { key: 'k2', provider: 'claude', where: 'other-company', company: 'Studio', declined: true },
  ] });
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

const writes = (card: Awaited<ReturnType<typeof setup>>) => JSON.parse(JSON.stringify(card.calls))
  .filter(([method]: string[]) => method !== 'accounts.detect' && method !== 'accounts.list');

test('My ID: an open Models page follows peer reachability and departure, not every last-seen update', async () => {
  const card = await setup({});
  const scans = () => card.calls.filter((call) => (call as string[])[0] === 'accounts.detect');
  const update = card.listeners['myId.updated']!;
  const laptop = { key: 'other', name: 'Laptop' };
  card.tile('API key').click();
  await until(() => card.forms().length === 1, 'a form is open');
  update([laptop]);
  await until(() => scans().length === 2, 'the offline peer joined');
  card.report.found = [{ key: 'id-plan', provider: 'claude', where: 'other-device', device: 'Laptop', email: 'me@example.com', providerSignIn: true }];
  update([{ ...laptop, online: true }]);
  await until(() => card.rows().some(({ hint }) => hint.includes('My ID · Laptop')), 'the new offer appears');
  update([{ ...laptop, online: true, lastSeen: 42 }]);
  await tick();
  await tick();
  assert.equal(scans().length, 3, 'a timestamp alone does not ask again');
  card.report.found = [];
  update([{ ...laptop, left: 43 }]);
  await until(() => card.rows().length === 0, 'a departed peer no longer offers a plan');
  assert.equal(scans().length, 4);
  assert.ok(scans().every((call) => !(call as string[]).includes('force')));
  assert.equal(card.forms().length, 1, 'the open form stays open');
});

test('My ID: sign in privately, even with colleagues; only a ready login offers immediate sharing', async () => {
  const card = await setup({}, { canShare: true, found: [
    { key: 'id-plan', provider: 'claude', where: 'other-device', device: 'Laptop', email: 'me@example.com', providerSignIn: true },
    { key: 'ready', provider: 'codex', where: 'this-pc' },
  ] });
  assert.deepEqual(shown(card.rows()), [
    ['Claude Code · me@example.com', 'My ID · Laptop · Sign in here with the same account. To share it, choose “Everyone” under My plans.', 'Sign in for me, Not here'],
    ['Codex', 'CLI on this PC', 'Use for me, Use for everyone, Not here'],
  ]);
  card.button('Sign in for me').click();
  await until(() => card.tile('Claude Code').attributes['aria-busy'] === 'true', 'the Claude tile flow starts');
  assert.deepEqual(writes(card), [['accounts.add', 'claude']]);
});

test('first run: a My ID offer still starts ChatGPT sign-in under My plans after Not here', async () => {
  const card = await setup({ connections: true }, { found: [
    { key: 'other', provider: 'codex', where: 'other-device', device: 'Desktop', off: true, providerSignIn: true },
  ] });
  card.button('Not here').click();
  await until(() => Boolean(card.part('model-setup-plans')), 'the offer moves');
  assert.deepEqual(shown(card.rows(card.part('model-setup-plans')!)), [
    ['Codex', 'My ID · Desktop · Sign in here with the same account. · Not used here', 'Sign in'],
  ]);
  card.button('Sign in').click();
  await until(() => card.tile('ChatGPT plan').attributes['aria-busy'] === 'true', 'the ChatGPT tile flow starts');
  assert.deepEqual(writes(card), [['accounts.declineFound', 'other'], ['accounts.add', 'codex']]);
});

// Seam 1 (16.12.2026): the first run's card and Settings › Models are one ModelSetup – the same action matrix holds in both.
const HOSTS = [['first run', { connections: true }], ['Settings', {}]] as const;
/** Codex installed but its status command did not answer (Check again); Grok's login removed by the person (Add again); Copilot installed. */
const SCAN = [{ provider: 'claude' }, { provider: 'codex', path: '/bin/codex' }, { provider: 'antigravity' },
  { provider: 'grok-cli', path: '/bin/grok', loggedIn: true, dismissed: true }, { provider: 'kimi-cli' }, { provider: 'gemini-cli' }, { provider: 'copilot', path: '/bin/copilot' }];
const byClass = (card: Awaited<ReturnType<typeof setup>>, provider: string) => card.withClass(card.root, `tile-${provider}`)[0]!;
const added = (card: Awaited<ReturnType<typeof setup>>) => JSON.parse(JSON.stringify(card.calls)).filter(([method]: string[]) => method === 'accounts.add' || method === 'accounts.detect');

for (const [host, props] of HOSTS) {
  test(`${host}: every tile adds through one path, the scan's two exceptions each offer their one action`, async () => {
    const card = await setup(props, { clis: SCAN });
    const before = added(card).length;
    for (const provider of ['claude', 'grok-cli', 'kimi-cli', 'gemini-cli', 'copilot']) byClass(card, provider).click();
    await until(() => added(card).some(([method, provider]: string[]) => method === 'accounts.add' && provider === 'claude'), 'the Claude flow adds');
    assert.deepEqual(added(card).slice(before).filter(([method]: string[]) => method === 'accounts.add').map(([, provider]: string[]) => provider).sort(),
      ['claude', 'copilot', 'gemini-cli', 'grok-cli', 'kimi-cli'], 'a plan tile signs in through its flow, the other programs through accounts.add (it installs)');
    // no row per program: only the removed Grok login and Codex's unknown sign-in stand under My plans
    assert.deepEqual(shown(card.rows(card.part('model-setup-plans')!)), [
      ['Codex', 'Installed · sign-in unknown', 'Check again'],
      ['Grok Build', 'Signed in · not used by Autark', 'Add again'],
    ]);
    card.button('Add again').click();
    card.button('Check again').click();
    await until(() => added(card).some(([method, , flag]: string[]) => method === 'accounts.detect' && flag === 'force'), 'Check again scans anew');
    assert.ok(added(card).some((call: string[]) => JSON.stringify(call) === '["accounts.add","grok-cli","detected"]'), 'Add again adopts the removed login, only on its own button');
  });

  test(`${host}: API key and Local server open one inline form, never two`, async () => {
    const card = await setup(props, { clis: SCAN });
    assert.deepEqual(card.forms(), []);
    byClass(card, 'api').click();
    await until(() => card.forms().length === 1, 'the key form opens');
    assert.deepEqual(card.forms(), ['api']);
    byClass(card, 'local').click();
    await until(() => card.forms()[0] === 'local', 'the server form replaces it');
    assert.equal(card.forms().length, 1);
    byClass(card, 'local').click();
    await until(() => card.forms().length === 0, 'its tile again closes it');
  });

  test(`${host}: a connected plan adds another profile through its tile, takes a key under its row, and a key repairs inline`, async () => {
    const plan = { id: 'acc_codex', provider: 'codex', label: 'Codex', auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 1 };
    const key = { id: 'acc_key', provider: 'openai', label: 'OpenAI', auth: 'api_key', state: 'key_refused', priority: 0, enabled: true, detected: false, createdAt: 1 };
    const card = await setup(props, { clis: SCAN, list: [plan, key] });
    const codex = byClass(card, 'codex');
    assert.equal(card.withClass(codex, 'model-setup-tile-state')[0]?.textContent, 'Connected');
    assert.ok(!card.rows().some((row) => row.label === 'Codex'), 'a connected program has no detected row');
    codex.click();
    await until(() => added(card).some(([method, provider]: string[]) => method === 'accounts.add' && provider === 'codex'), 'the same tile adds another login');
    card.button('+ API key').click();
    await until(() => card.forms()[0] === 'api acc_codex', 'the key form opens under that plan');
    if (host === 'first run') {
      card.button('Enter again').click();
      await until(() => card.forms()[0] === 'api again', 'a failed key is entered again in the same one form');
    }
    assert.equal(card.forms().length, 1);
  });
}

test('Settings names the programs; Copilot without its CLI says what to do, in the status line', async () => {
  const models = await setup({});
  assert.deepEqual(models.names(), ['Claude Code', 'Codex', 'Google Antigravity', ...OTHERS]);
  models.tile('Copilot CLI').click();
  await until(() => models.status() === 'Install Copilot CLI on this PC, then check again.', 'the note');
  assert.ok(!JSON.stringify(models.calls).includes('"copilot"'), 'nothing is added while the CLI is missing');
});
