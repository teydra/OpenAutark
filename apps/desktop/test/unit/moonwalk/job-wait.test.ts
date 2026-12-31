// What Moonwalk knows after an answer that only waited or asked to see something (job.ts `walk`, job-draw.ts).
// Owns: the page is read again then, so that the next question shows what came meanwhile and an answer may cite it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A, play } from './job-stage.ts';

// A count on a PC was finished during "z 10000", the worker named the right number, and it was refused: the page was still the old one (31.12.2026).
for (const only of ['z 20', 'z', 'i', 'e', 'z 20\ni']) {
  test(`after "${only.replace('\n', ', ')}" alone the worker sees the page as it is now`, async () => {
    const site = A([], { text: ['Counting...', 'Files: 0'] });
    const onStep = (step: string): void => { if (step === 'choosing the next step') site.same({ text: ['Finished', 'Files: 48213'] }); };
    const r = await play(site, [only, '= "There are 48213 files." "Files: 48213"'], { job: 'Wait until the count is finished. How many files are there?', onStep });
    assert.equal(r.end, 'answer', `${r.code}: ${r.answer}`);
    assert.equal(r.shown, 'Files: 48213');
    assert.equal(r.worker, 2);
    assert.deepEqual(r.done.filter((x) => !x.startsWith('open ')), [], 'nothing was touched');
  });
}
