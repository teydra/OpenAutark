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

test('with nothing to send the entry is not greyed out: it sets the draft\'s level, a second pick sets it back', () => {
  const empty = menu('normal', false);
  assert.deepEqual(empty.items.map((item) => item.label), ['Send as important'], 'no silent entry');
  assert.ok(empty.items.every((item) => !item.disabled), 'nothing disabled');
  assert.deepEqual(empty.pick(/important/), ['level important']);
  const important = menu('important', false);
  assert.deepEqual(important.items.map((item) => Boolean(item.checked)), [true], 'the tick shows the draft\'s level');
  assert.deepEqual(important.pick(/important/), ['level normal'], 'a second pick: back to normal');
});

test('with a draft the entry sends at once', () => {
  assert.deepEqual(menu('normal', true).pick(/important/), ['send important']);
});

test('the Plus menu greys nothing out: Task is always there and fills "/task " into an empty field', () => {
  const plus = read('chat/composer/PlusMenu.tsx');
  const slash = read('chat/composer/slash.ts');
  assert.doesNotMatch(plus + slash, /disabled:/, 'no menu entry carries disabled');
  assert.match(plus, /\{ label: 'Task', onSelect: actions\.makeTask \}/);
  const composer = read('chat/Composer.tsx');
  assert.doesNotMatch(composer, /canMakeTask/);
  assert.match(composer, /if \(!body\) composerFill\.value = \{ conversationId: chat\.id, text: '\/task ' \}/);
  assert.match(composer, /level, setLevel: \(next: SendLevel\) => \{ if \(sameAuthor\(\)\) updateDraft\(chat\.id, \{ level: next \}\)/);
});

test('Plus › Secret is the composer\'s secret mode above the text, no dialog', () => {
  const composer = read('chat/Composer.tsx');
  assert.match(composer, /\{secretOpen && target && <ChatSecretBar /);
  assert.doesNotMatch(composer, /SecretCapture|<Dialog/);
  const rows = read('settings/SecretRows.tsx');
  assert.doesNotMatch(rows, /<Dialog|from '\.\.\/lib\/dialog/);
  assert.doesNotMatch(read('settings/SecretsPage.tsx'), /<Dialog|SecretImport/);
});

test('a ticked level reads as ticked: rows with `checked` are menuitemcheckbox, and the arrow keys still reach them', () => {
  const popover = read('lib/popover.tsx');
  assert.match(popover, /role=\{item\.checked === undefined \? 'menuitem' : 'menuitemcheckbox'\}/);
  assert.match(popover, /aria-checked=\{item\.checked\}/);
  assert.match(popover, /const ROWS = 'button\[role\^=menuitem\]:not\(:disabled\)';/);
  assert.equal(popover.match(/<HTMLButtonElement>\(ROWS\)/g)?.length, 2, 'focus-first and the arrow keys take both roles');
  assert.doesNotMatch(popover, /button\[role=menuitem\]/);
});

test('F23: Plus offers Photos & videos, Record audio and Record video; Take photo where the camera app takes it (a phone)', () => {
  const plus = read('chat/composer/PlusMenu.tsx');
  const entries = [...plus.matchAll(/label: '([^']+)', onSelect: actions\.(\w+)/g)].map((match) => `${match[1]} → ${match[2]}`);
  assert.deepEqual(entries, ['Files & folders → pickFiles', 'Photos & videos → pickImages', 'Take photo → takePhoto',
    'Paste picture from clipboard → pastePicture', 'Record audio → recordAudio',
    'Record video → recordVideo', 'Secret → secret', 'Task → makeTask']);
  assert.match(plus, /\.\.\.\(actions\.takePhoto \? \[\{ label: 'Take photo'/, 'Take photo only where it is given');
  const bar = read('chat/composer/RecordBar.tsx');
  assert.match(bar, /takePhoto: phoneCamera\(\) \? \(\) => capture\('image'\) : undefined/);
  assert.match(bar, /if \(\(mode === 'video' && phoneCamera\(\)\) \|\| !canRecordLive\(mode\)\) capture\(mode\)/, 'a phone\'s video is the camera app\'s');
  assert.match(bar, /pickFiles\(\{ accept: `\$\{what\}\/\*`, \.\.\.\(what === 'audio' \? \{\} : \{ capture: 'environment' as const \}\) \}\)/,
    'no capture for audio: the Android shell reads a capture chooser as the camera (lib/field/pick-files.ts)');
  const composer = read('chat/Composer.tsx');
  assert.match(composer, /accept: 'image\/\*,video\/\*'/, 'Photos & videos takes both');
  assert.match(composer, /\{record\.bar\}\n\s+\{replyTo/, 'the bar sits in the slot above the text');
  assert.match(composer, /\.\.\.record\.actions,/);
  assert.match(composer, /disabled=\{!sendable \|\| sending \|\| record\.held \|\| !key\}/, 'Send waits while a take records, attaches or waits, and while nobody is known to send as');
  assert.match(composer, /if \(!sameAuthor\(\) \|\| preparingSend\.current \|\| record\.held\) return;/, 'Send does nothing for another author, during preparation or while a take of the RecordBar is held (a dictation is settled, voice.ts settleTake)');
  assert.match(read('../main/files-pick.ts'), /images: \{ name: 'Photos & videos', extensions: \[[^\]]*'png'[^\]]*'mp4'[^\]]*\] \}/, 'the desktop dialog lists videos too');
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
