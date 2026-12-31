// Settings' company header through a join, a departure and a change of session. The real header, owner checks,
// text field and picture controls run in a tiny DOM with a PC that can answer late.
// Owns: these assertions. Never: real files, network or layout.

import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const stubs: Record<string, string> = {
  'lib/avatar.tsx': 'import { h } from "preact"; export const CompanyLogo = ({ size }) => h("img", { width: size });',
  'lib/panel.tsx': 'export const Panel = ({ open, children }) => open ? children : null;',
  'lib/ui.tsx': `import { h } from 'preact'; export const Button = () => null;
    export const IconButton = ({ label, onClick }) => h('button', { 'aria-label': label, onClick });`,
  'pwa/native.ts': 'export const inNativeApp = () => false;',
  'pwa/phone-companies.ts': 'export const phoneCompanies = { value: [] };',
  'lib/platform.ts': 'export const platform = "pwa", bridge = undefined;',
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const settings = signal({ profile: { company: 'Northlight', logoFileId: 'old' } });
    export const systemInfo = signal({ deviceId: 'desk' }); // cached before the join
    export const loadSystemInfo = async (current) => { const info = await pc.call('system.info'); if (!current || current()) systemInfo.value = info; };
    export const updateSettings = async (patch) => pc.saved.push(patch.profile);`,
  'lib/rpc.ts': 'export const rpc = pc; export const errorText = String;',
  'lib/field/pick-files.ts': 'export const pickFiles = async () => pc.pick ?? [{}];',
  'lib/files.ts': 'export const uploadFile = () => pc.upload();',
  'lib/context-menu.tsx': 'export const useContextMenu = () => ({});',
  'lib/popover.tsx': 'export const useBackStep = () => {};',
  'lib/dialog.tsx': 'export const DialogActions = () => null;',
  'lib/select.tsx': 'export const Select = () => null;',
  'lib/toasts.ts': 'export const pushToast = () => {}; export const toastError = (error) => { throw error; };',
  'shell/LocalProfile.tsx': 'export const JoinProfileForm = () => null, OwnFace = () => null, otherProfiles = () => [];',
  'settings/settings-lists.ts': 'export const companyList = { use() {}, items: { value: [] } };',
  'chat/call/ring-tone.ts': 'export const tryTone = () => {};',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `import { h, render } from 'preact'; import { act } from 'preact/test-utils';
    import { CompanyHead } from './settings/CompanyHead.tsx'; import { session } from './lib/session.ts';
    export const identity = (kind) => { session.value = { kind, secure: true, allowedMethods: ['settings.update', 'files.upload', 'files.uploadChunk'] }; };
    export const show = (root) => act(() => render(h(CompanyHead, {}), root));
    export const leave = (root) => act(() => render(null, root));` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const name = path.relative(UI, path.resolve(args.resolveDir, args.path)).split(path.sep).join('/');
        return name in stubs ? { path: name, namespace: 'stub' } : undefined;
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path]!, loader: 'js', resolveDir: UI }));
    },
  }],
});

const settle = () => new Promise<void>((done) => setImmediate(done));
const own = { deviceId: 'desk', dataDir: 'Northlight' }; // also the answer of an older runtime
const joined = { ...own, seat: true };
type Info = typeof own & { seat?: boolean };

async function header(info: Info, kind = 'owner') {
  const events = new Map<string, () => void>();
  const root = new Node('body');
  const upload = Promise.withResolvers<{ fileId: string }>();
  const saved: { company?: string; logoFileId?: string }[] = [];
  const pc = {
    info, saved, uploads: 0,
    pick: undefined as Promise<object[]> | undefined,
    nextRead: undefined as Promise<Info> | undefined,
    upload() { pc.uploads++; return upload.promise; },
    async call(method: string): Promise<Info> {
      assert.equal(method, 'system.info');
      const read = pc.nextRead;
      pc.nextRead = undefined;
      return read ?? pc.info;
    },
    on: (name: string, run: () => void) => { events.set(name, run); return () => events.delete(name); },
    onOpen: () => () => {},
  };
  const element = (name: string) => Object.assign(new Node(name), { onclick: null, onblur: null, value: '' });
  const document = { ...tinyDocument, createElementNS: (_: string, name: string) => element(name) };
  const context = vm.createContext({ document, pc, setTimeout, clearTimeout, queueMicrotask, console });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = context.page as { show(body: Node): Promise<void>; leave(body: Node): Promise<void>; identity(kind: string): void };
  page.identity(kind);
  await page.show(root);
  await settle();
  const pencil = () => root.all('button').find((node) => node.attributes['aria-label'] === 'Edit the company name and logo');
  const edit = async () => { pencil()!.fire('click'); await settle(); };
  const fire = (name: string) => events.get(name)?.();
  return { root, pc, page, saved, upload, pencil, edit, fire };
}

test('a seat still shows the name and a large logo; neither an owner nor their secure phone sees a pencil there', async () => {
  for (const kind of ['owner', 'device']) {
    const { root, pencil } = await header(joined, kind);
    assert.ok(root.textContent.includes('Northlight'));
    assert.equal(pencil(), undefined);
    root.all('button')[0]!.fire('click');
    await settle();
    assert.ok(root.all('img').some((img) => img.attributes.width === '192'));
  }
});

test('joining closes the editor without saving a blur or a delayed upload, leaving does not reopen it', async () => {
  const { root, pc, pencil, edit, fire, saved, upload } = await header(own);
  await edit();
  const field = root.all('input')[0]!;
  root.all('button').find((b) => b.textContent === 'Change')!.fire('click');
  await settle();
  assert.equal(pc.uploads, 1);
  pc.info = joined;
  fire('numbers.changed');
  Object.assign(field, { value: 'Unfinished' });
  field.fire('blur'); // the PC already knows; the answer to the window is still on its way
  await settle();
  assert.deepEqual(saved, []);
  assert.equal(pencil(), undefined);
  assert.equal(root.all('input').length, 0);
  pc.info = own;
  fire('device.upserted');
  await settle();
  assert.ok(pencil());
  assert.equal(root.all('input').length, 0);
  upload.resolve({ fileId: 'late' });
  await settle();
  assert.deepEqual(saved, []);
});

test('without the flag the owner can still save, but losing the owner session closes the editor', async () => {
  const { root, page, edit, saved, pencil } = await header(own, 'device');
  await edit();
  Object.assign(root.all('input')[0]!, { value: ' New name ' }).fire('blur');
  await settle();
  assert.equal(saved[0]?.company, 'New name');
  page.identity('person');
  await settle();
  assert.equal(pencil(), undefined);
  assert.equal(root.all('input').length, 0);
});

test('leaving Settings lets a pending name check and logo upload finish for the same owner', async () => {
  const { root, pc, page, edit, saved, upload } = await header(own);
  await edit();
  root.all('button').find((b) => b.textContent === 'Change')!.fire('click');
  await settle();
  assert.equal(pc.uploads, 1);
  const check = Promise.withResolvers<Info>();
  pc.nextRead = check.promise;
  Object.assign(root.all('input')[0]!, { value: ' Bluebird ' }).fire('blur');
  assert.equal(pc.nextRead, undefined);
  await page.leave(root);
  assert.equal(root.all('input').length, 0);
  check.resolve(own);
  await settle();
  upload.resolve({ fileId: 'picked' });
  await settle();
  assert.deepEqual(saved.map((entry) => entry.company ?? entry.logoFileId), ['Bluebird', 'picked']);
});

test('only the latest name is saved when the first check answers last', async () => {
  const { root, pc, edit, saved } = await header(own);
  await edit();
  const check = Promise.withResolvers<Info>();
  pc.nextRead = check.promise;
  Object.assign(root.all('input')[0]!, { value: 'First' }).fire('blur');
  Object.assign(root.all('input')[0]!, { value: 'Second' }).fire('blur');
  await settle();
  check.resolve(own);
  await settle();
  assert.deepEqual(saved.map((entry) => entry.company), ['Second']);
});

test('a late picker sends no logo to a new session, company or seat', async () => {
  for (const change of ['session', 'company', 'seat']) {
    const { root, pc, page, edit, saved } = await header(own, 'device');
    await edit();
    const pick = Promise.withResolvers<object[]>();
    pc.pick = pick.promise;
    root.all('button').find((b) => b.textContent === 'Change')!.fire('click');
    await page.leave(root);
    if (change === 'session') page.identity('device');
    else pc.info = change === 'seat' ? joined : { ...own, dataDir: 'Other' };
    pick.resolve([{}]);
    await settle();
    assert.equal(pc.uploads, 0, change);
    assert.deepEqual(saved, []);
  }
});

test('a later removal wins over an upload, and an upload never follows the window to another company', async () => {
  for (const later of ['remove', 'reopen-remove', 'switch', 'save', 'reopen-save']) {
    const { root, pc, page, edit, saved, upload } = await header(own);
    await edit();
    root.all('button').find((b) => b.textContent === 'Change')!.fire('click');
    await settle();
    assert.equal(pc.uploads, 1);
    if (later.startsWith('reopen-')) {
      await page.leave(root);
      pc.info = { ...own };
      await page.show(root);
      await settle();
      await edit();
    }
    if (later.endsWith('remove')) root.all('button').find((b) => b.textContent === 'Remove')!.fire('click');
    if (later === 'switch') pc.info = { ...own, dataDir: 'Other' }; // before the new window state arrives
    upload.resolve({ fileId: 'picked' });
    await settle();
    assert.deepEqual(saved.map((entry) => entry.logoFileId), later.endsWith('remove') ? [null] : later === 'switch' ? [] : ['picked']);
  }
});
