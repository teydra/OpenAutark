// State without quirks (rebuild tasks P8, 30.11.2026): paused is a kind of wait (`waitingOn.on 'paused'`, who stopped it) –
// the person's Stop writes it and resuming ends it; one repeat form – a task repeats by a word (ledger.repeat, the timer
// card shows the same), its Done moves to the next time, and a to-do an older build stored with its repeat in the widget
// only (a word or a rule) takes the word over at start and goes on repeating.
// Owns: these assertions only. Never: real timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { isPaused } from '../../../src/shared/model/tasks.ts';
import { addDays, wallOf, wallTime, weekdayOf } from '../../../src/shared/text/when.ts';
import { dayZone } from '../../../src/runtime/day/clock.ts';
import { adoptSchedules } from '../../../src/runtime/tasks/old-schedules.ts';
import { waitIn } from '../../../src/runtime/tasks/transitions.ts';
import { waitingLine } from '../../../src/ui/tasks/waiting.ts';
import { agent, harness } from '../chat/harness.ts';

const M = 60_000;
const H = 60 * M;

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const zone = dayZone({}); // the harness has no settings: the process zone, as the runtime reads it
  return { ...h, zone };
}

test('an older build\'s wait with a follow-up date gets that time on its task, once; one already followed up stays as it is', () => {
  const h = setup();
  const wait = (title: string, extra: Record<string, unknown>) => {
    const task = h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: HUMAN_ID });
    h.db.run("UPDATE tasks SET status = 'waiting', waiting_on = ? WHERE id = ?", [JSON.stringify({ on: 'outside', why: 'A reply', since: h.clock.now(), ...extra }), task.id]);
    return task.id;
  };
  const due = wait('Ask again', { until: h.clock.now() + H });
  const done = wait('Asked already', { until: h.clock.now() - H, followedUp: true });
  adoptSchedules(h.services as never);
  assert.equal(h.tasks.get(due)!.at, h.clock.now() + H);
  assert.equal(h.tasks.get(done)!.at, undefined);
  h.clock.advance(H);
  h.ring();
  assert.equal(h.tasks.get(due)!.status, 'open', 'its time came: it opens for its agent');
});
