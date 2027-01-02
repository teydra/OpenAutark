// b1 G3 (person: "dass du 19 Minuten den gleichen Kommand läuft" · "Oder ist es nur die Zeit, wie lange er arbeitet
// insgesamt?"): a job's title says which time it shows – the whole run, and a step that runs long; a part's page says
// when the part started and since when its current step runs; the runtime keeps when a step became the run's step.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobTime, runTimes, sinceText } from '../../../src/ui/chat/live-text.ts';
import { readFileSync } from 'node:fs';
import type { SplitView } from '../../../src/shared/model/splits.ts';
import { laneRows, newestRows } from '../../../src/ui/splits/split-lanes.ts';
import { SPLIT_STATUS_LABEL, partInLine, partReason, partStartedText, shownStatus } from '../../../src/ui/splits/split-text.ts';

const MIN = 60_000;
const T0 = 1_000_000;

test('a step running a minute or longer shows before the total, so a stuck command is seen at once', () => {
  const out = runTimes({ startedAt: T0, stepSince: T0 + 22 * MIN }, T0 + 41 * MIN);
  assert.equal(out.text, 'this step 19 min · 41 min total');
  assert.equal(out.title, 'The same step for 19 min · working 41 min in all');
  assert.equal(runTimes({ startedAt: T0, stepSince: T0 }, T0 + 9 * MIN).text, '9 min total', 'the first step since the start is the total – said once');
});

const readUi = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
