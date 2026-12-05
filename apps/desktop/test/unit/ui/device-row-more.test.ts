// task_ke7pzza3: a device row of Settings › Devices on a PC shows a visible "…" button that opens the same
// Rename/Communication only/Remove menu as the right click: one builder, so the same rights and the same Remove confirmation.
// Owns: these assertions on the source (a .tsx file cannot run under node --test). Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const code = readFileSync(path.join(here, '../../../src/ui/settings/DevicesGroup.tsx'), 'utf8');
const menu = readFileSync(path.join(here, '../../../src/ui/lib/context-menu.tsx'), 'utf8');
const popover = readFileSync(path.join(here, '../../../src/ui/lib/popover.tsx'), 'utf8');
/** The device row alone (the unseen-devices clean-up further down has its own confirmation and must not count). */
const row = code.slice(code.indexOf('function DeviceRow('), code.indexOf('// ----', code.indexOf('function DeviceRow(')));
const count = (text: string, part: string) => text.split(part).length - 1;

test('the "…" button and the right click open the same sections (one builder, not a second list)', () => {
  assert.match(row, /const sections = \(\): MenuSection\[\] => \[\{ items: \[/);
  assert.match(row, /menu=\{sections\}/);
  assert.match(row, /openContextMenu\(box\.left, box\.bottom, sections\(\)/);
  assert.equal(count(row, "label: 'Rename'"), 1);
  assert.equal(count(row, "label: 'Remove'"), 1);
});

test('rights are unchanged: each entry keeps its own gate and the button is not shown when nothing is offered', () => {
  assert.match(row, /can\('devices\.rename'\) \? \[\{ label: 'Rename'/);
  assert.match(row, /can\('devices\.commOnly'\) && device\.status !== 'revoked' \? \[\{ label: commOnly/);
  assert.match(row, /removable \? \[\{ label: 'Remove', danger: true/);
  assert.match(row, /const removable = !device\.self && props\.ceo && can\('devices\.revoke'\)/);
  assert.match(row, /const more = !isMobile\.value && sections\(\)\[0\]!\.items\.length > 0/);
});

test('Remove is only ever asked through remove(), which confirms before it revokes', () => {
  assert.equal(count(row, "rpc.call('devices.revoke'"), 1);
  const remove = row.slice(row.indexOf('const remove = async'), row.indexOf('// P5: the runtime refuses'));
  assert.ok(remove.indexOf('await confirm(') > 0 && remove.indexOf('await confirm(') < remove.indexOf("rpc.call('devices.revoke'"));
  assert.equal(count(row, 'onSelect: () => void remove()'), 1); // and the touch button below uses the same function
});

test('the button is a real, named, keyboard-reachable button of the PC row; touch keeps its own Remove', () => {
  assert.match(row, /<button type="button" class="button ghost small device-more"/);
  assert.match(row, /aria-label=\{`More for \$\{device\.name\}`\}/);
  assert.match(row, /aria-haspopup="menu"/);
  assert.doesNotMatch(row, /device-more[^>]*tabIndex=\{-1\}/);
  assert.match(row, /\{more\}\s*<\/Row>/);
  assert.match(row, /\{isMobile\.value && removable \? <button type="button" class="button ghost small danger" onClick=\{\(\) => void remove\(\)\}>Remove<\/button> : undefined\}/);
});

test('Wake and Update stay where they were: the same slot, the same gates', () => {
  assert.match(row, /action === 'update' && <ActionButton label="Update" busy=\{props\.updating\} onClick=\{props\.onUpdate\} \/>/);
  assert.match(row, /action === 'wake' && <ActionButton label="Wake" busy=\{waking\} onClick=\{\(\) => void wake\(\)\} \/>/);
  assert.match(row, /props\.action === 'update' && can\('system\.update'\) \? 'update' : props\.action === 'wake' && can\('devices\.wake'\) \? 'wake' : undefined/);
});

test('keyboard: Escape returns the focus to the \u201c\u2026\u201d button that opened the menu (opt-in; the right click has no opener)', () => {
  assert.match(row, /openContextMenu\(box\.left, box\.bottom, sections\(\), event\.currentTarget\.closest<HTMLElement>\('dialog\[open\]'\), event\.currentTarget\)/);
  assert.match(menu, /export function openContextMenu\(x: number, y: number, sections: MenuSection\[\], host\?: HTMLElement \| null, opener\?: HTMLElement \| null\)/);
  assert.match(menu, /returnFocusTo=\{open\?\.opener \?\? null\}/); // no opener: skip focus restoration
  assert.doesNotMatch(menu, /\.focus\s*=/);
  assert.match(popover, /props\.returnFocusTo === undefined \? props\.anchor : props\.returnFocusTo/); // preserve the default for other popovers
  assert.match(popover, /if \(target\?\.isConnected\) target\.focus\(\{ preventScroll: true \}\)/);
});
