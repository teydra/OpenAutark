// wf.call, the whole way inside the window: the helper every dashboard gets and the frame around it run for real (wf-view.ts).
// The way is the same in the PC's window, a browser and the phone app: all three put this helper into the document and this
// frame around it. What the frame's owner does with a call is in plugins-dashboard.test.ts.
// Owns: these assertions. Never: a runtime, or a plugin's code.

import assert from 'node:assert/strict';
import { test } from '../../helpers/esbuild-gate.ts';
import { plain, view } from './wf-view.ts';

test('wf.call hands over the name and the input, and gives back the value as it is', async () => {
  const asked: unknown[][] = [];
  const { wf } = await view({ call: async (...args) => { asked.push(args); return args[0] === 'nothing' ? null : { rain: [1, 0, 3] }; } });
  assert.deepEqual(plain(await wf.call('rain', { days: 3 })), { rain: [1, 0, 3] });
  assert.equal(await wf.call('nothing'), null);
  assert.deepEqual(plain(asked), [['rain', { days: 3 }], ['nothing', null]], 'the view names no plugin');
});

test('a refusal reaches the view as an Error with the text the runtime gave', async () => {
  const { wf } = await view({ call: () => Promise.reject(new Error('plugin.ts, line 12: days is not defined')) });
  await assert.rejects(wf.call('rain'), { message: 'plugin.ts, line 12: days is not defined' });
});

test('a page has no code: wf.call says so and what has some, and wf.rpc goes on working', async () => {
  const { wf } = await view();
  await assert.rejects(wf.call('rain'), { message: "wf.call runs a method of a plugin's own code, and a page has none. A plugin with a dashboard and a plugin.ts has both." });
  assert.deepEqual(plain(await wf.rpc('tasks.list')), { method: 'tasks.list' });
});
