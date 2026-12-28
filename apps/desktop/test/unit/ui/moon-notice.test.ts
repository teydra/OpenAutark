// The person's own Moonwalk job as a line in the notice band (src/ui/shell/moon-notice.ts) while its strip is out of sight.
// Owns: when the line stands, what it says and what its buttons do. Never: the strip itself or the runtime's list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MoonwalkJob } from '../../../src/shared/model/moonwalk.ts';
import { MOON_NOTICE_ID, moonNotice, seenJobs } from '../../../src/ui/shell/moon-notice.ts';

const running = { id: 'mw_1', job: 'How many orders are open?', step: 'reading shop.test', startedAt: 1 } as MoonwalkJob;
const answered: MoonwalkJob = { ...running, end: { kind: 'answer', text: 'Three.', did: [], ms: 5 } };
const steps = () => {
  const did: string[] = [];
  return { did, show: (job: MoonwalkJob) => { did.push(`show ${job.id}`); }, stop: (id: string) => { did.push(`stop ${id}`); }, clear: () => { did.push('clear'); } };
};

test('no line without a job or while they see it', () => {
  assert.equal(moonNotice(undefined, false, steps()), null);
  assert.equal(moonNotice(running, true, steps()), null);
  assert.equal(moonNotice(answered, true, steps()), null);
});

test('a job out of sight says where it is and can be shown and stopped there', () => {
  const s = steps();
  const notice = moonNotice(running, false, s)!;
  assert.equal(notice.id, MOON_NOTICE_ID);
  for (const action of notice.actions ?? []) void action.run();
  assert.deepEqual(s.did.sort(), ['show mw_1', 'stop mw_1']);
});

test('an answer they have seen brings no line after the pane closes; an unseen one and the next job do', () => {
  const seen = seenJobs();
  assert.equal(seen(running, true), true);
  assert.equal(seen(running, false), false, 'still running: the line tells how it goes on');
  assert.equal(seen(answered, false), false, 'they have not read this answer yet');
  assert.equal(seen(answered, true), true);
  assert.equal(seen(answered, false), true, 'read, so closing the pane is quiet');
  assert.equal(seen({ ...running, id: 'mw_2' }, false), false);
  assert.equal(seen({ ...answered, startedAt: 2 }, false), false, 'the same number after a restart is another job');
  assert.equal(seen(undefined, false), false);
});
