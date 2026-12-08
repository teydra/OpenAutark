// Settings › General on a Wayland PC (ui/settings/BubbleRow.tsx): one plain line says the floating bubble is not there;
// nothing otherwise. The real component and DesktopBubbleHandle's state run here (bundled with esbuild, in node:vm); the
// Row and the bridge to main are stubbed.
// Owns: these assertions. Never: renders into a page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const STUBS: Record<string, string> = {
  'settings/controls.tsx': 'export const Row = () => null;',
  'lib/platform.ts': 'export const bridge = undefined;',
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { BubbleRow } from './settings/BubbleRow.tsx'; export { desktopBubble } from './shell/DesktopBubbleHandle.tsx';
      export { Row } from './settings/controls.tsx';`,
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
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js' }));
    },
  }],
});

const context: Record<string, any> = { console, setTimeout, clearTimeout, queueMicrotask };
context.window = context.self = context;
vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
const page = context.page;

test('Wayland: one line with exactly these words and no control', () => {
  page.desktopBubble.value = { available: false, out: false, wayland: true };
  const row = page.BubbleRow();
  assert.equal(row.type, page.Row);
  assert.deepEqual(Object.keys(row.props), ['label'], 'no hint, no switch');
  assert.equal(row.props.label, "Floating bubble isn't available on Wayland yet");
});

test('elsewhere no line: Windows, macOS, X11, a company without the bubble, a phone', () => {
  for (const state of [{ available: true, out: true }, { available: false, out: false }]) {
    page.desktopBubble.value = state;
    assert.equal(page.BubbleRow(), null);
  }
});

test('the line stands in Settings › General, Behavior', () => {
  const general = readFileSync(path.join(UI, 'settings', 'GeneralPage.tsx'), 'utf8');
  assert.match(general, /<Group title="Behavior">(?:(?!<\/Group>)[\s\S])*<BubbleRow \/>/);
});
