// 6A2 (person: "In der globalen Seitentaste ist nur eins"): the person's pane's tab list also shows the websites in chats'
// and agents' areas, under the area's name (tab-list.ts websitesElsewhere, TabsMenu.tsx AllTabs); app tabs and blank
// tabs stay out, and the global pane itself is never one of the others.
// Owns: these assertions only. Never: a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acceptLayout, browserPages, otherSpaces } from '../../../src/ui/workspace/pages.ts';
import { websitesElsewhere } from '../../../src/ui/workspace/tab-list.ts';

const page = (id: string, space: string, title: string) => ({ id, url: `https://${id}.example/`, title, loading: false, back: false, forward: false, space });

test('the websites of chat and agent areas, grouped by area, without the global pane and app tabs', () => {
  browserPages.value = [page('web-g', 'global', 'Mine'), page('web-c', 'chat:c1', 'Flights'), page('web-a', 'agent:ag_1', 'Docs')];
  acceptLayout({
    global: { shown: 'web-g', tabs: [{ id: 'web-g' }] },
    'chat:c1': { shown: 'web-c', tabs: [{ id: 'web-c' }, { id: 'tasks', panel: 'tasks' }] },
    'agent:ag_1': { shown: 'web-a', tabs: [{ id: 'web-a' }] },
    'chat:c2': { shown: 'tasks', tabs: [{ id: 'tasks', panel: 'tasks' }] },
  });
  assert.deepEqual(otherSpaces().sort(), ['agent:ag_1', 'chat:c1', 'chat:c2']);
  const groups = websitesElsewhere(otherSpaces());
  assert.deepEqual(groups.map((group) => [group.space, group.tabs.map((tab) => tab.id)]).sort(), [['agent:ag_1', ['web-a']], ['chat:c1', ['web-c']]]);
  assert.match(groups.find((group) => group.space === 'agent:ag_1')!.title, /'s area$/);
  assert.equal(groups.find((group) => group.space === 'chat:c1')!.title, 'A chat', 'an unknown chat still has a name');
  acceptLayout({});
  browserPages.value = [];
});

test('only the global pane lists them, and a choice goes to that area', () => {
  const source = readFileSync(new URL('../../../src/ui/workspace/TabsMenu.tsx', import.meta.url), 'utf8');
  assert.match(source, /space === GLOBAL_SPACE && websitesElsewhere\(otherSpaces\(\)\)/);
  assert.match(source, /switchToTab\(tab\.id\)/);
});
