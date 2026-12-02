// task_ke7pzza3: a device row of Settings › Devices on a PC shows a visible "…" button that opens the same
// Rename/Remove menu as the right click (the row's menu builder is shared, not copied).
// Owns: these assertions on the source (a .tsx file cannot run under node --test). Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const code = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/settings/DevicesGroup.tsx'), 'utf8');

test('the "…" button and the right click open the same sections', () => {
  assert.match(code, /const sections = \(\): MenuSection\[\] => \[\{ items: \[/);
  assert.match(code, /menu=\{sections\}/);
  assert.match(code, /openContextMenu\(box\.left, box\.bottom, sections\(\)/);
});

test('the "…" button is on PCs only, has a name for screen readers and sits in the row', () => {
  assert.match(code, /const more = !isMobile\.value && sections\(\)\[0\]!\.items\.length > 0/);
  assert.match(code, /aria-label=\{`More for \$\{device\.name\}`\}/);
  assert.match(code, /\{more\}\s*<\/Row>/);
});
