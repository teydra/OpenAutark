// The routes of the hash router (src/ui/lib/router.ts): the Tasks page (#/tasks, the default; a to-do or quest open in
// its detail as #/tasks/<id>, the calendar's day as ?date=, "AI at work" narrowed by ?owner=), a person's page and a
// split – parsed and formatted both ways, unknown or broken parts falling back to the plain view.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginLink } from '../../../src/shared/model/plugins.ts';
import { appAddress, formatRoute, parseRoute, SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';
import type { Route } from '../../../src/ui/lib/router.ts';

const TASK = 'task_0123456789ab';

test('any other address opens the Tasks page; an older agent Work link opens its Activity, a prompt link the agent', () => {
  for (const link of ['', '#/', '#/home', '#/day/2026-10-24', '#/work', '#/nothing']) assert.deepEqual(parseRoute(link), { view: 'tasks' }, link);
  assert.deepEqual(parseRoute('#/team/ag_1/prompt'), { view: 'team', agentId: 'ag_1' });
  for (const link of ['#/team/ag_1/work', '#/team/ag_1/activity']) assert.deepEqual(parseRoute(link), { view: 'team', agentId: 'ag_1', activity: true }, link);
  assert.equal(formatRoute({ view: 'team', agentId: 'ag_1', activity: true }), '#/team/ag_1/activity');
});

test("a page's link: an address of the app is its route, a website none, and anything else is refused with the right form", () => {
  assert.deepEqual(appAddress('#/chat/2.1.25'), { view: 'chat', id: '2.1.25' });
  assert.deepEqual(appAddress('#/chat/2.1.25?call=1'), { view: 'chat', id: '2.1.25' }, 'a link never starts a call');
  assert.deepEqual(appAddress('#/tasks/1.1.56'), { view: 'tasks', task: '1.1.56' });
  assert.deepEqual(appAddress('#/tasks'), { view: 'tasks' });
  assert.deepEqual(appAddress('#/settings/models'), { view: 'settings', section: 'models' });
  for (const site of ['https://example.test/#/chat/1', 'example.test', '']) assert.equal(appAddress(site), undefined, site);
  for (const wrong of ['#', '#/', '#top', '#/nothing', '#/tasks/for-you', '#/chat/%E0%A4%A']) assert.throws(() => appAddress(wrong), /no address in Autark/, wrong);
});

test('the profile can open Context directly, including on the phone and after reload', () => {
  const route = parseRoute('#/team/1.1.1/context');
  assert.deepEqual(route, { view: 'team', agentId: '1.1.1', activity: 'context' });
  assert.equal(formatRoute(route), '#/team/1.1.1/context');
});

test('Settings › AI is gone', () => {
  assert.ok(!(SETTINGS_PAGES as readonly string[]).includes('ai'), 'the AI page is gone: its texts are files the AI edits');
});

test('#/tasks/<id>: the open to-do or quest; an older ?task= opens it too; an old Work filter is no task', () => {
  assert.deepEqual(parseRoute(`#/tasks/${TASK}`), { view: 'tasks', task: TASK });
  assert.deepEqual(parseRoute(`#/tasks?task=${TASK}`), { view: 'tasks', task: TASK });
  // A new task's id is a stamp (04.12.2026): a reload, a Back or a link must open it all the same.
  assert.deepEqual(parseRoute('#/tasks/2.3.158'), { view: 'tasks', task: '2.3.158' });
  assert.equal(formatRoute(parseRoute('#/tasks/1.1.8')), '#/tasks/1.1.8');
  assert.deepEqual(parseRoute('#/tasks/1.2'), { view: 'tasks' });
  assert.deepEqual(parseRoute('#/tasks/done?owner=ag_mara'), { view: 'tasks', owner: 'ag_mara' });
  assert.deepEqual(parseRoute('#/tasks/for-you'), { view: 'tasks' });
  assert.deepEqual(parseRoute(`#/tasks/${TASK}?date=2026-11-21&owner=ag_mara`), { view: 'tasks', task: TASK, date: '2026-11-21', owner: 'ag_mara' });
  assert.deepEqual(parseRoute('#/tasks?date=2026-13-01'), { view: 'tasks' }, 'no such day: today');
  assert.equal(formatRoute({ view: 'tasks', task: TASK }), `#/tasks/${TASK}`);
  assert.equal(formatRoute({ view: 'tasks', date: '2026-11-21', owner: 'a b' }), '#/tasks?date=2026-11-21&owner=a%20b');
});

test('#/team/person/<id>; an agent page stays as it was', () => {
  assert.deepEqual(parseRoute('#/team/person/per_anna'), { view: 'team', personId: 'per_anna' });
  assert.deepEqual(parseRoute('#/team/person'), { view: 'settings', section: 'team' }, 'no id: the team');
  assert.deepEqual(parseRoute('#/team/ag_mara'), { view: 'team', agentId: 'ag_mara' });
  assert.equal(formatRoute({ view: 'team', personId: 'per_anna' }), '#/team/person/per_anna');
  assert.equal(formatRoute({ view: 'team', agentId: 'ag_mara' }), '#/team/ag_mara');
  assert.equal(formatRoute({ view: 'team' }), '#/settings/team');
});

test('#/team/person/new, the former Add person page, is the team list – never looked up as a person id', () => {
  assert.deepEqual(parseRoute('#/team/person/new'), { view: 'settings', section: 'team' });
  assert.deepEqual(parseRoute('#/team/person/per_new00001'), { view: 'team', personId: 'per_new00001' }, 'a person id stays one');
});

test('#/settings/agents opens Team; a settings page stays the section', () => {
  assert.deepEqual(parseRoute('#/settings/agents'), { view: 'settings', section: 'team' });
  assert.deepEqual(parseRoute('#/team'), { view: 'settings', section: 'team' });
  assert.deepEqual(parseRoute('#/settings/models'), { view: 'settings', section: 'models' });
  assert.deepEqual(parseRoute('#/settings'), { view: 'settings' });
});

test('every page opens itself, an older name the page that holds its rows, an unknown one the first page', () => {
  for (const page of SETTINGS_PAGES) assert.deepEqual(parseRoute('#/settings/' + page), { view: 'settings', section: page });
  assert.deepEqual(parseRoute('#/settings/remote'), { view: 'settings', section: 'devices' });
  assert.deepEqual(parseRoute('#/settings/abilities'), { view: 'settings', section: 'models' });
  assert.deepEqual(parseRoute('#/settings/advanced'), { view: 'settings', section: 'about' });
  assert.deepEqual(parseRoute('#/settings/usage'), { view: 'settings', section: 'models' });
  assert.deepEqual(parseRoute('#/settings/profile'), { view: 'settings', section: 'preferences' });
  assert.deepEqual(parseRoute('#/settings/memory'), { view: 'settings', section: 'skills' });
  assert.deepEqual(parseRoute('#/settings/nothing-like-it'), { view: 'settings' });
  assert.equal(settingsPage('Models'), 'models', 'the name is not case sensitive');
  // B-078: the Voice page joined Models – older links open Models
  assert.equal(settingsPage('Voice'), 'models');
  assert.deepEqual(parseRoute('#/settings/speech'), { view: 'settings', section: 'models' });
  assert.ok(!(SETTINGS_PAGES as readonly string[]).includes('voice'));
  assert.equal(settingsPage(undefined), undefined);
});

test('#/settings/plugins/<id> is the Plugins page at one plugin; no other page takes such an id', () => {
  const named = parseRoute(pluginLink('discover'));
  assert.deepEqual(named, { view: 'settings', section: 'plugins', entry: '/discover' });
  assert.equal(formatRoute(named), pluginLink('discover'));
  assert.deepEqual(parseRoute('#/settings/plugins/maria-k.tides'), { view: 'settings', section: 'plugins', entry: 'maria-k.tides' });
  assert.equal(formatRoute({ view: 'settings', section: 'plugins', entry: 'maria-k.tides' }), '#/settings/plugins/maria-k.tides');
  assert.deepEqual(parseRoute('#/settings/plugins'), { view: 'settings', section: 'plugins' });
  assert.deepEqual(parseRoute('#/settings/devices/maria-k.tides'), { view: 'settings', section: 'devices' });
});

test('every new route survives a round trip', () => {
  const routes: Route[] = [
    { view: 'tasks' }, { view: 'tasks', date: '2027-01-01' },
    { view: 'tasks', task: TASK }, { view: 'tasks', task: TASK, date: '2027-01-01', owner: 'a b&c' },
    { view: 'team', personId: 'per_x y' }, { view: 'team', agentId: 'ag_1' }, { view: 'team', agentId: 'ag_1', splitId: 'sp_1' },
  ];
  for (const route of routes) assert.deepEqual(parseRoute(formatRoute(route)), route, formatRoute(route));
});

test('3.1.184: a meeting is #/meeting/<chat>, its chat on a phone #/meeting/<chat>/chat; bare #/meeting is the Meetings page', () => {
  assert.deepEqual(parseRoute('#/meeting/ch_a'), { view: 'meeting', chat: 'ch_a' });
  assert.deepEqual(parseRoute('#/meeting/ch_a/chat'), { view: 'meeting', chat: 'ch_a', messages: true });
  assert.equal(formatRoute(parseRoute('#/meeting/ch_a')), '#/meeting/ch_a');
  assert.equal(formatRoute(parseRoute('#/meeting/ch_a/chat')), '#/meeting/ch_a/chat');
  assert.deepEqual(parseRoute('#/meeting'), { view: 'calls' });
});
