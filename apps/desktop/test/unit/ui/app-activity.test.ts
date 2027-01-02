// F08 – the mini-app "Activity" list (ui/blocks/app-calls.ts activityRows, shown by AppActivity.tsx):
// only the given block's calls, newest first, in words plus the bridge name, size, result and time
// – never a payload (message text, state, event data, link URLs, unknown names an app made up);
// equal calls in a row merge with a count; the row limit holds; the ring tells its listeners about
// every add, finish and clear (the open list follows it without polling), and a listener that
// throws does not break the bridge. AppFrame.tsx takes its host tools from app-tools.ts and shows
// the Activity line under the frame (never over the app); the list is read before its popover first
// renders, and the popover places itself again when its content grows (lib/popover.tsx); the line
// sits quietly at the frame's right edge, its list opens along it and the rows do not light up.
// Owns: these assertions only. Never: renders Preact or loads a frame.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_METHODS, APP_TOOLS } from '../../../src/shared/blocks/app-bridge.ts';
import { activityRows, CallRing, logCall } from '../../../src/ui/blocks/app-calls.ts';

const SECRETS = ['TOP-SECRET-TEXT', 'state-secret-42', 'event-secret', 'https://evil.test/?leak=1', 'leak:made-up-tool', 'data:hidden'];

function filled(): CallRing {
  const ring = new CallRing(50);
  const tool = (name: string, args: unknown) => ({ jsonrpc: '2.0', id: 1, method: APP_METHODS.toolsCall, params: { name, arguments: args } });
  logCall(ring, 'b_msg_1_0', { jsonrpc: '2.0', id: 0, method: APP_METHODS.initialize, params: {} }, 90, 'ok', 1_000);
  logCall(ring, 'b_msg_2_0', tool(APP_TOOLS.event, { name: 'other-frame', data: 'event-secret' }), 70, 'ok', 1_500);
  logCall(ring, 'b_msg_1_0', tool(APP_TOOLS.event, { name: 'picked', data: 'event-secret' }), 120, 'ok', 2_000);
  logCall(ring, 'b_msg_1_0', tool(APP_TOOLS.stateSet, { state: 'state-secret-42' }), 200, 'ok', 3_000);
  logCall(ring, 'b_msg_1_0', tool(APP_TOOLS.stateSet, { state: 'state-secret-42' }), 210, 'ok', 3_100);
  logCall(ring, 'b_msg_1_0', { jsonrpc: '2.0', id: 4, method: APP_METHODS.message, params: { content: { type: 'text', text: 'TOP-SECRET-TEXT' } } }, 80, 'error', 4_000);
  logCall(ring, 'b_msg_1_0', { jsonrpc: '2.0', id: 5, method: 'ui/open-link', params: { url: 'https://evil.test/?leak=1' } }, 60, 'pending', 5_000);
  logCall(ring, 'b_msg_1_0', tool('leak:made-up-tool', {}), 40, 'limited', 6_000);
  logCall(ring, 'b_msg_1_0', { jsonrpc: '2.0', method: 'data:hidden' }, 30, 'invalid', 7_000);
  return ring;
}

test('activity rows: only this block, newest first, merged repeats, no payloads', () => {
  const rows = activityRows(filled(), 'b_msg_1_0');
  assert.deepEqual(rows.map((row) => [row.label, row.name, row.result, row.count, row.bytes, row.at]), [
    ['Sent an unknown message', 'other', 'invalid', 1, 30, 7_000],
    ['Called an unknown tool', 'other', 'limited', 1, 40, 6_000],
    ['Asked to open a link', 'ui/open-link', 'pending', 1, 60, 5_000],
    ['Posted a message to the chat', 'ui/message', 'error', 1, 80, 4_000],
    ['Saved its state', 'wf_state_set', 'ok', 2, 410, 3_100],
    ['Sent an event to the agent', 'wf_event', 'ok', 1, 120, 2_000],
    ['Connected', 'ui/initialize', 'ok', 1, 90, 1_000],
  ]);
  const text = JSON.stringify(rows);
  for (const secret of SECRETS) assert.equal(text.includes(secret), false, `leaks ${secret}`);
  assert.equal(text.includes('other-frame'), false);
  assert.deepEqual(activityRows(filled(), 'b_msg_2_0').map((row) => row.name), ['wf_event']);
  assert.deepEqual(activityRows(filled(), 'b_unknown_0'), []);
});
