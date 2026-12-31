// Task 2.1.86 (Stanislaus 21.12.2026: one profile, the same picture everywhere, no yellow stand-in while it loads), review
// of PR 907: the person's own face (shell/LocalProfile.tsx OwnFace with useThumbOf) and the place a picture keeps while it
// loads (lib/avatar.tsx). The profile's thumbnail shows at once while it is of the picture in force; a new picture gets a
// new thumbnail once; an empty place never stays empty for good – also not when the settings never come.
// The real components run here (bundled with esbuild, in node:vm over a small DOM stand-in, on a clock of the test's own);
// what they only read from – store, files, rpc, the company list – is stubbed.
// Owns: these assertions. Never: what a phone's card shows (profile-menu.test.ts), the runtime's profiles.save.

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node } from '../../helpers/dom-node.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. `lab` is this test's side of them. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `import { signal } from '@preact/signals';
    export const settings = signal(null); export const agents = signal([]); export const knownAgentMap = signal(new Map());`,
  'lib/people.ts': `import { signal } from '@preact/signals'; export const peopleMap = signal(new Map()); export const personName = () => undefined;`,
  'lib/chat-naming.ts': 'export const personLabel = (id) => id;',
  'lib/files.ts': `import { signal } from '@preact/signals'; lab.urls = signal({});
    const loaded = new Map(); export const fileBlob = (id) => loaded.get(id);
    export const usePictureUrl = (id) => (id && lab.urls.value[id]) || null; export const fileUrlReady = async (id) => { loaded.set(id, { of: id }); return 'blob:' + id; };`,
  'lib/rpc.ts': 'export const rpc = { call: async (method, params) => { lab.calls.push([method, params]); return {}; } }; export class RpcError extends Error {}',
  'lib/ui.tsx': `export { HumanAvatar, paletteIndex } from './avatar.tsx'; export const Spinner = () => null;`,
  'lib/dialog.tsx': 'export const Dialog = () => null; export const DialogActions = () => null;',
  'lib/field/pick-files.ts': 'export const pickFiles = async () => [];',
  'lib/toasts.ts': 'export const toastError = () => {};',
  'settings/connect-text.ts': `export const findCodeHint = () => ''; export const readCode = () => ''; export const typedCode = () => '';`,
  'shell/my-id/door.ts': 'export const myIdHere = () => false;',
  'settings/settings-lists.ts': `import { signal } from '@preact/signals';
    export const pcUsers = signal(undefined);
    export const companyList = { items: signal([]), reload: () => { lab.reloads++; }, use() {} };`,
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { h, render } from 'preact'; export { act } from 'preact/test-utils';
      export { Avatar, CompanyLogo, HumanAvatar } from './lib/avatar.tsx'; export { OwnFace } from './shell/LocalProfile.tsx';
      export { settings } from './lib/store.ts'; export { appCard } from './lib/app-card.ts'; export { companyList } from './settings/settings-lists.ts';`,
  },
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

/** An element with the style object Preact writes the size into. */
class El extends Node { style: Record<string, string> = {}; }

const THUMB = 'data:image/jpeg;base64,THUMB';

/** A window with these components, on a clock that moves only when the test says so. */
function page() {
  const lab = { calls: [] as [string, Record<string, unknown>][], reloads: 0, pictures: [] as string[], urls: undefined as unknown as { value: Record<string, string> } };
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  const document = {
    createElementNS: (_: string, name: string) => new El(name),
    createTextNode: (data: string) => new El('#text', data),
    createElement: (name: string) => (name === 'canvas' ? { getContext: () => ({ drawImage() {} }), toDataURL: () => THUMB } : new El(name)),
  };
  const context = vm.createContext({
    lab, document, console, queueMicrotask,
    setTimeout: (run: () => void, ms = 0) => { const timer = { at: now + ms, run }; timers.add(timer); return timer; },
    clearTimeout: (timer: { at: number; run: () => void }) => { timers.delete(timer); },
    // Found in the installed 0.3.75 (22.12.2026): the desktop page's CSP (main/protocols/rules.ts, connect-src) refuses a fetch of
    // its own blob: URL, so a thumbnail made that way was never saved. This fetch refuses it as the page does.
    fetch: async (url: string) => { throw new TypeError(`Failed to fetch ${url}`); },
    createImageBitmap: async (source?: { of?: string }) => { assert.ok(source?.of, 'the bytes of the picture itself'); lab.pictures.push(source.of); return { width: 200, height: 100, close() {} }; },
  });
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { page: p } = context as unknown as { page: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const act = (change: () => void) => p.act(change);
  /** The clock moves on by `ms`: what was due runs. */
  const tick = (ms: number) => act(() => {
    now += ms;
    for (const timer of [...timers].sort((a, b) => a.at - b.at)) if (timer.at <= now) { timers.delete(timer); timer.run(); }
  });
  const draw = (component: string, props: object = {}) => {
    const root = new El('main');
    act(() => p.render(p.h(p[component], props), root));
    const face = () => root.childNodes[0]!;
    return { root, face, empty: () => (face().attributes.class ?? '').split(' ').includes('pending') && face().textContent === '' && !face().all('img').length, picture: () => face().all('img')[0]?.attributes.src };
  };
  const companies = (profile: object) => act(() => { p.companyList.items.value = [{ id: 'company-3', current: true, profile }]; });
  const settings = (profile: object | null) => act(() => { p.settings.value = profile && { profile }; });
  const card = (held: object | null) => act(() => { p.appCard.value = held; });
  return { lab, act, tick, draw, companies, settings, card };
}

async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 3_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('a phone app: the picture it holds stands in until the settings and the picture are here, and never for a removed one', () => {
  const { draw, tick, settings, card, lab, act } = page();
  card({ name: 'Studio', person: 'Sam', avatar: 'data:held-face', logo: 'data:held-logo' });
  const own = draw('HumanAvatar', { size: 36 });
  const logo = draw('CompanyLogo', { size: 24 });
  assert.equal(own.picture(), 'data:held-face', 'no settings yet: the held picture, no empty place');
  assert.equal(logo.picture(), 'data:held-logo');
  settings({ name: 'Sam', company: 'Studio', avatarFileId: 'face', logoFileId: 'brand' });
  tick(60_000);
  assert.equal(own.picture(), 'data:held-face', 'the picture does not come: still no initials');
  assert.equal(logo.picture(), 'data:held-logo');
  act(() => { lab.urls.value = { face: 'blob:face', brand: 'blob:brand' }; });
  assert.equal(own.picture(), 'blob:face', 'the picture itself, once here');
  settings({ name: 'Sam', company: 'Studio' });
  assert.equal(own.picture(), undefined, 'the person has no picture any more: initials');
  assert.equal(own.face().textContent, 'S');
  assert.equal(logo.picture(), undefined);
});

test('review 907: before the settings come the own bubble is an empty place – for a while only, then the initials stand in', () => {
  const { draw, tick, settings } = page();
  const own = draw('HumanAvatar', { size: 36 });
  assert.ok(own.empty(), 'no yellow "You" while it is not known who it is');
  tick(5_999);
  assert.ok(own.empty(), 'still waiting');
  tick(1);
  assert.equal(own.empty(), false, 'settings that do not come leave no empty place forever');
  assert.match(own.face().textContent, /\S/);
  settings({ name: 'Ada' });
  assert.equal(own.empty(), false);
  assert.match(own.face().textContent, /^A/i, 'the person once known');
});

test('a picture still loading keeps its place empty: then the picture, or the initials for one that does not come', () => {
  const { draw, tick, act, lab } = page();
  const comes = draw('Avatar', { name: 'Ada', avatar: { kind: 'image', value: 'f1' } });
  const never = draw('Avatar', { name: 'Ada', avatar: { kind: 'image', value: 'f2' } });
  assert.ok(comes.empty() && never.empty(), 'no coloured initials before a picture');
  act(() => { lab.urls.value = { f1: 'blob:f1' }; });
  assert.equal(comes.picture(), 'blob:f1');
  tick(6_000);
  assert.equal(never.empty(), false);
  assert.match(never.face().textContent, /^A/i);
});

test('OwnFace: the profile\'s thumbnail at once while it is of the picture in force; a new picture gets its thumbnail once', async () => {
  const { draw, companies, settings, lab } = page();
  companies({ id: 'p1', name: 'Ada', username: 'ada', photo: 'data:image/jpeg;base64,OLD', photoOf: 'f1' });
  const face = draw('OwnFace', { size: 40 });
  assert.equal(face.picture(), 'data:image/jpeg;base64,OLD', 'settings not here yet: the thumbnail of a picture, no stand-in');
  settings({ name: 'Ada', avatarFileId: 'f1' });
  assert.equal(face.picture(), 'data:image/jpeg;base64,OLD');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(lab.calls, [], 'the thumbnail is of this picture: nothing to make');

  settings({ name: 'Ada', avatarFileId: 'f2' }); // changed in another company of this PC, or on another PC
  const menu = draw('OwnFace', { size: 24 }); // another place of the window shows it too
  for (const shown of [face, menu]) {
    assert.equal(shown.picture(), undefined, 'the old picture\'s thumbnail is not shown for the new one');
    assert.ok(shown.empty(), 'its place waits for the new picture');
  }
  await until('the new thumbnail is saved', () => lab.calls.length > 0 && lab.reloads > 0);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const calls: unknown = JSON.parse(JSON.stringify(lab.calls)); // the call's array and params come from the bundle's realm (node:vm): compared as plain values
  assert.deepEqual(calls, [['profiles.save', { photo: THUMB, photoOf: 'f2' }]], 'once per picture in this window, without the name this window last read');
  assert.deepEqual(lab.pictures, ['f2'], 'made from the new picture');
  assert.equal(lab.reloads, 1, 'and the lists are read again');
  companies({ id: 'p1', name: 'Ada', username: 'ada', photo: THUMB, photoOf: 'f2' });
  assert.equal(face.picture(), THUMB);
  assert.equal(menu.picture(), THUMB);
});
