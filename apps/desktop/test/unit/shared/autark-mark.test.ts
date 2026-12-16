// Owner 15.12.2026 ("muss einfach eben ein Logo sein … nicht so ein komischer Block"): the bubble is the Autark mark on
// one round colour, the same on the phone and the PC. The mark's paths equal the Android app's ic_stat_autark.xml; the
// PC's floating dot, the PC sidebar icon and the phone page's icon all draw it from shared/brand/autark-mark.ts, on
// the same colour; the old tick-in-a-box icon is gone from the dot.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUBBLE_BG, MARK_PATHS } from '../../../src/shared/brand/autark-mark.ts';
import { floatPage } from '../../../src/main/float-bar-page.ts';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (file: string) => readFileSync(path.join(DESKTOP, file), 'utf8');
const squash = (d: string) => d.replace(/\s+/g, ' ').trim();

test('the mark is the Android app\'s own ic_stat_autark, path for path', () => {
  const xml = read('../android/app/src/main/res/drawable/ic_stat_autark.xml');
  const android = [...xml.matchAll(/android:pathData="([^"]+)"/g)].map((m) => squash(m[1]!));
  assert.deepEqual(MARK_PATHS.map(squash), android);
});

test('the PC dot is the mark on the bubble colour, not the tick-in-a-box', () => {
  const page = floatPage();
  const dot = /<div id="dot"[^>]*>([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
  for (const d of MARK_PATHS) assert.ok(dot.includes(`d="${d}"`), 'the dot draws the mark');
  assert.ok(!page.includes('M9 11l3 3 8-8'), 'the tick icon is gone');
  assert.match(page, new RegExp(`#dot \\{[^}]*background: ${BUBBLE_BG.replace(/[().]/g, '\\$&')}`));
});

test('the PC sidebar icon and the phone page icon draw the same mark on the same colour', () => {
  for (const file of ['src/ui/shell/DesktopBubbleHandle.tsx', 'src/ui/pwa/bubble-handle.tsx']) {
    const source = read(file);
    assert.match(source, /MARK_PATHS\.map/, `${file} draws the shared mark`);
    assert.ok(!/d="M2\d\d,\d+ a48/.test(source), `${file} keeps no copy of its own`);
  }
  assert.match(read('src/ui/pwa/bubble-handle.tsx'), /background: BUBBLE_BG/);
  const token = /--bubble-handle-bg: ([^;]+);/.exec(read('src/ui/styles/tokens.css'))?.[1];
  assert.equal(token, BUBBLE_BG);
});

// "wenn man das Logo runterzieht … wirklich von der Größe her gleich": nothing of the bubble grows while dragged.
test('nothing grows while dragged: the phone keeps the dot and its ✕ at their size; the PC icon snaps with the shared radius', () => {
  const java = read('../android/app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java');
  assert.doesNotMatch(java, /setScale[XY]\(/, 'no view of the phone bubble is scaled');
  const handle = read('src/ui/shell/DesktopBubbleHandle.tsx');
  assert.match(handle, /<= HOME_SNAP/);
  assert.doesNotMatch(handle, /SNAP_RADIUS/);
});
