import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';
import { SECTIONS, searchSections, visibleSections } from '../../../src/ui/settings/sections.ts';

test('Team is the second settings page and names find it on a narrow session too', () => {
  assert.equal(SETTINGS_PAGES[1], 'team');
  assert.equal(settingsPage('team'), 'team');
  const pages = visibleSections(() => false);
  assert.ok(pages.some((page) => page.id === 'team'));
  assert.ok(searchSections('Synthetic Alice', pages, { team: 'synthetic alice' }).some((page) => page.id === 'team'));
  assert.equal(SECTIONS.find((page) => page.id === 'team')?.requires.length, 0);
});
