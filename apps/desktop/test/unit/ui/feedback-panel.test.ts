// Owner 18.12.2026 (#275): feedback has no page of its own in the settings; it is sent from where the person is. The form shows in
// the window's fixed area (lib/panel.tsx) over every view, and the megaphone, the palette and the phone's keys open it.
// Owns: these assertions over the sources and the settings' list. Never: renders, or sends.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseRoute, SETTINGS_PAGES } from '../../../src/ui/lib/router.ts';
import { searchSections, SECTIONS } from '../../../src/ui/settings/sections.ts';

const at = (file: string) => new URL(`../../../src/ui/${file}`, import.meta.url);
const read = (file: string) => readFileSync(at(file), 'utf8');

test('the settings have no Feedback page: not in the list, the search, the addresses or the page map', () => {
  assert.ok(!SECTIONS.some((section) => (section.id as string) === 'feedback'));
  assert.ok(!(SETTINGS_PAGES as readonly string[]).includes('feedback'));
  assert.deepEqual(searchSections('feedback'), []);
  assert.deepEqual(parseRoute('#/settings/feedback'), { view: 'settings' }, 'an old address opens the settings');
  assert.doesNotMatch(read('settings/Settings.tsx'), /feedback/i);
  assert.ok(!existsSync(at('settings/FeedbackPage.tsx')));
});

test('the form is a panel of the one fixed area, mounted once for both layouts, Send in its foot', () => {
  const form = read('feedback/FeedbackPanel.tsx');
  assert.match(form, /<Panel open=\{feedbackOpen\.value\} onClose=\{closeFeedback\} title="Feedback">/);
  assert.match(form, /if \(!canSendFeedback\(\)\) return null;/);
  assert.match(form, /<PanelActions[\s\S]*?>Send<\/button>\s*<\/PanelActions>/);
  assert.match(/function Overlays\(\)[\s\S]*?\n\}/.exec(read('shell/Shell.tsx'))?.[0] ?? '', /<FeedbackPanel \/>/);
});

test('everything the page offered is in the form: text, picture, dictation, Send, and what did not arrive with its reason and Delete', () => {
  const form = read('feedback/FeedbackPanel.tsx');
  for (const part of ['maxLength={TEXT_MAX}', 'onPaste=', 'event.ctrlKey || event.metaKey', 'Add screenshot', 'Remove screenshot', '<MicCell draftKey="feedback"', 'Not sent – {entry.error}', 'Delete this report']) {
    assert.ok(form.includes(part), part);
  }
});
