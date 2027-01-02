// The composer's Plus menu and the Send button's right-click menu (owner 04.11.2026: "warum sind die eigentlich fast immer
// ausgeblendet und ausgegraut?"): no entry is greyed out. With nothing to send, "Send as important" sets
// the draft's level like /important (a second pick sets it back, the tick shows it); with a draft it sends
// at that level. There is no silent entry (owner 15.12.2026). Task is always there – an empty field gets "/task ".
// F23 (16.11.2026): Photos & videos, Take photo (a phone's camera app), Record audio and Record video (composer/RecordBar.tsx).
// Owns: these assertions only. Never: renders or calls a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SendLevel } from '../../../src/ui/chat/composer/draft.ts';
import { sendMenuItems, type SendActions } from '../../../src/ui/chat/composer/slash.ts';
import { session } from '../../../src/ui/lib/session.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(UI, file), 'utf8');

session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };

/** The menu for a draft at `level`; `content`: there is something to send. Records what a pick did. */
function menu(level: SendLevel, content: boolean) {
  const done: string[] = [];
  const actions: SendActions = {
    level, setLevel: (next) => done.push(`level ${next}`),
    ...(content ? { sendAs: (next: SendLevel) => done.push(`send ${next}`) } : {}),
  };
  const items = sendMenuItems(actions);
  const pick = (label: RegExp) => { items.find((item) => label.test(item.label))!.onSelect(); return done; };
  return { items, pick };
}

test('with a draft the entry sends at once', () => {
  assert.deepEqual(menu('normal', true).pick(/important/), ['send important']);
});

test('F23: the RecordBar is one row of fixed cells; audio records at once, a fresh take attaches at once, a waiting one on Attach', () => {
  const bar = read('chat/composer/RecordBar.tsx');
  assert.match(bar, /if \(here\(\) && mode === 'audio' && rec\.state === 'ready'\) rec\.start\(\);/);
  assert.match(bar, /if \(rec\.take && fresh\.current\) \{ fresh\.current = false; void attach\(\); \}/);
  assert.match(bar, /if \(rec\.resumable && !fresh\.current\) rec\.resume\(\);/, 'an unsent take comes back as the take');
  assert.match(bar, /confirm\(\{ title: 'Discard recording\?'/, '× asks while a take is at stake');
  assert.match(bar, /useRecorder\(mode, \{ draftKey: key \}\)/);
  assert.match(read('blocks/ui/recorder.ts'), /resume, forget, reset, discard \};/);
  const css = read('styles/composer.css');
  assert.match(css, /\.record-bar \{[^}]*height: 36px; box-sizing: content-box;/);
  assert.match(css, /\.record-bar\.mode-video \{ height: 72px; \}/);
  assert.match(css, /\.record-bar > \.record-primary \{ min-width: 96px; \}/);
});
