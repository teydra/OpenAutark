// The person's own Moonwalk job as a line in the notice band (src/ui/shell/moon-notice.ts) while it runs.
// Owns: when the line stands, what it says and what its buttons do. Never: the panel itself or the runtime's list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoonwalkJob } from '../../../src/shared/model/moonwalk.ts';
import { MOON_NOTICE_ID, moonNotice } from '../../../src/ui/shell/moon-notice.ts';

const running = { id: 'mw_1', job: 'How many orders are open?', step: 'reading shop.test', startedAt: 1 } as MoonwalkJob;

test('a running job says its step and can be shown in the panel and stopped; an ended one brings no line', () => {
  const did: string[] = [];
  const stop = (id: string) => { did.push(`stop ${id}`); };
  assert.equal(moonNotice(undefined, { stop }), null);
  assert.equal(moonNotice({ ...running, end: { kind: 'answer', text: 'Three.', did: [], ms: 5 } }, { stop }), null);
  const notice = moonNotice(running, { show: () => { did.push('panel'); }, stop })!;
  assert.equal(notice.id, MOON_NOTICE_ID);
  for (const action of notice.actions ?? []) void action.run();
  assert.deepEqual(did, ['panel', 'stop mw_1']);
  assert.deepEqual(moonNotice(running, { stop })!.actions?.map((action) => action.label), ['Stop'], 'no panel, no Show');
});

test('a job that asks says its whole question with Answer, and elsewhere where it is answered', () => {
  const stop = () => {};
  const asks = { ...running, ask: { text: 'The white lamp or the black one?' } } as MoonwalkJob;
  const here = moonNotice(asks, { show: () => {}, stop })!;
  assert.equal(here.text, 'Moonwalk asks: The white lamp or the black one?');
  assert.equal(here.whole, true);
  assert.deepEqual(here.actions?.map((action) => action.label), ['Answer', 'Stop']);
  const there = moonNotice({ ...asks, phone: 'Pixel', device: 'd1' }, { stop })!;
  assert.equal(there.text, 'Moonwalk asks on Pixel: The white lamp or the black one?');
  assert.deepEqual(there.actions?.map((action) => action.label), ['Stop']);
});
