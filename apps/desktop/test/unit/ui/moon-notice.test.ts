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
