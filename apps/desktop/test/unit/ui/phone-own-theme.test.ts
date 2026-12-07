// Feedback 16.11.2026 F15 ("Kommt eigentlich irgendwie der Code vom PC?"): the phone shows the PC's UI and got the PC's
// theme setting, so a change on the PC flipped the phone between light and dark. The setting is the PCs' now: a phone
// (or any browser) follows its own light/dark, and Settings › General shows the Theme row only in the PC's window.
// Owns: these assertions only. Never: a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveTheme, shownTheme } from '../../../src/ui/lib/theme.ts';

test('the PC window shows the setting; a phone keeps to its own light/dark whatever the PC chose', () => {
  for (const setting of ['system', 'light', 'dark'] as const) {
    assert.equal(shownTheme(setting, 'desktop'), setting);
    assert.equal(shownTheme(setting, 'pwa'), 'system', setting);
  }
  assert.equal(effectiveTheme('system', true), 'dark');
  assert.equal(effectiveTheme('system', false), 'light');
  assert.equal(effectiveTheme('light', true), 'light', 'the PC can choose to ignore the OS');
  assert.equal(effectiveTheme('dark', false), 'dark');
});

test('Settings › General: the Theme row only in the PC window', () => {
  const general = readFileSync(new URL('../../../src/ui/settings/GeneralPage.tsx', import.meta.url), 'utf8');
  // The group stays for the text size and the rest; only the Theme row sits behind the PC-window check.
  assert.match(general, /<Group title="Appearance">\s*\{bridge && \( \/\/ feedback 16\.11\.2026 F15[^\n]*\n\s+<Row label="Theme"/); // [^\n]* takes a \r too
});
