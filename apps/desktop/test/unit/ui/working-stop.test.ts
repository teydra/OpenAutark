// Owns: feedback 16.11.2026 F20/F21 – which job of the work view gets its own Stop (src/ui/chat/live-text.ts barStopRun).
// Never: renders the bar, or cancels a run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { barStopPart, barStopRun } from '../../../src/ui/chat/live-text.ts';

test('only an agent\'s own known run gets a Stop, and only for whoever may cancel runs', () => {
  assert.equal(barStopRun({ runId: 'run_1' }, true), 'run_1');
  assert.equal(barStopRun({ runId: 'run_1' }, false), undefined, 'no right to cancel');
  assert.equal(barStopRun({ runId: '' }, true), undefined, 'working without a known run');
  assert.equal(barStopRun({ runId: 'run_1', split: { groupId: 'grp_1' } }, true), undefined, 'a split part is not the agent\'s own run');
});

test('a split part has its own Stop on the PC it runs on; one of a linked PC has none here', () => {
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, true), 'sp_1');
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, false), undefined, 'no right to stop parts');
  assert.equal(barStopPart({ deviceId: 'pc_b', split: { id: 'sp_1' } }, true), undefined, 'parts are kept where they run');
  assert.equal(barStopPart({}, true), undefined, 'an agent\'s own run is no part');
});
