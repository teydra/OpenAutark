// The routes of the hash router (src/ui/lib/router.ts): the Tasks page (#/tasks, the default; a to-do or quest open in
// its detail as #/tasks/<id>, the calendar's day as ?date=, "AI at work" narrowed by ?owner=), a person's page and a
// split – parsed and formatted both ways, unknown or broken parts falling back to the plain view.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginLink } from '../../../src/shared/model/plugins.ts';
import { appAddress, formatRoute, parseRoute, SETTINGS_PAGES, settingsPage } from '../../../src/ui/lib/router.ts';
import type { Route } from '../../../src/ui/lib/router.ts';

const TASK = 'task_0123456789ab';

test("a page's link: an address of the app is its route, a website none, and anything else is refused with the right form", () => {
  assert.deepEqual(appAddress('#/chat/2.1.25'), { view: 'chat', id: '2.1.25' });
  assert.deepEqual(appAddress('#/chat/2.1.25?call=1'), { view: 'chat', id: '2.1.25' }, 'a link never starts a call');
  assert.deepEqual(appAddress('#/tasks/1.1.56'), { view: 'tasks', task: '1.1.56' });
  assert.deepEqual(appAddress('#/tasks'), { view: 'tasks' });
  assert.deepEqual(appAddress('#/settings/models'), { view: 'settings', section: 'models' });
  for (const site of ['https://example.test/#/chat/1', 'example.test', '']) assert.equal(appAddress(site), undefined, site);
  for (const wrong of ['#', '#/', '#top', '#/nothing', '#/tasks/for-you', '#/chat/%E0%A4%A']) assert.throws(() => appAddress(wrong), /no address in Autark/, wrong);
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

test('every new route survives a round trip', () => {
  const routes: Route[] = [
    { view: 'tasks' }, { view: 'tasks', date: '2027-01-01' },
    { view: 'tasks', task: TASK }, { view: 'tasks', task: TASK, date: '2027-01-01', owner: 'a b&c' },
    { view: 'team', personId: 'per_x y' }, { view: 'team', agentId: 'ag_1' }, { view: 'team', agentId: 'ag_1', splitId: 'sp_1' },
  ];
  for (const route of routes) assert.deepEqual(parseRoute(formatRoute(route)), route, formatRoute(route));
});
