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

test('F21: every job that is no split part has its own Stop for its own run, however many agents work', () => {
  const runs = [{ runId: 'run_1' }, { runId: 'run_2' }, { runId: 'run_3', split: { groupId: 'grp_1' } }];
  assert.deepEqual(runs.map((run) => barStopRun(run, true)), ['run_1', 'run_2', undefined], 'each agent its own; a split part none');
  assert.deepEqual(runs.map((run) => barStopRun(run, false)), [undefined, undefined, undefined], 'no right to cancel');
});

test('F21: a job holds its Stop beside its words, never nested in their button; the header line has none', () => {
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  const row = read('chat/WorkRow.tsx');
  assert.match(row, /class=\{`work-tap[^\n]* data-run-id=[\s\S]*?<\/button>\s*<End [^>]*>\s*\{stop && <StopRun /, 'the words\' button ends before the Stop');
  assert.doesNotMatch(read('chat/ChatHeader.tsx'), /StopRun/, 'one run has one Stop in view');
});

test('2.1.189: a line\'s room is its words\': only how long one waits stays, the time and Stop lie over its end while it is in hand, on touch once it is open', () => {
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  const css = read('styles/work-view.css');
  assert.match(css, /\.work-end \{ position: absolute;[^}]*opacity: 0; pointer-events: none; \}/);
  assert.match(css, /\.work-end:has\(> \[data-waiting\]\) \{ position: static;[^}]*opacity: 1; \}/, 'how long it waits always shows');
  assert.match(css, /:has\(> \.work-head :focus-visible\)\) > \.work-head > \.work-end \{ opacity: 1; pointer-events: auto; \}/, 'the keyboard finds Stop too');
  assert.match(css, /@media \(hover: none\) \{ \.work-job:not\(\.open\) \.work-act \{ display: none; \} \}/, 'a thumb cannot hit what it does not see');
  assert.match(css, /@media \(pointer: coarse\) \{[\s\S]*?\.work-act > \.stop-run \{ min-width: 44px; height: 44px;/, 'a thumb hits it');
  assert.match(read('chat/StopRun.tsx'), /aria-label=\{stopping \? `Stopping \$\{props\.name\}` : `Stop \$\{props\.name\}`\}/);
  assert.match(read('styles/chat.css'), /container: chat-column \/ inline-size;/);
});

test('20.11.2026: a Stop that went through offers Stop again when its line still shows after AGAIN_MS; only a non-task run sends the line\'s agent and chat', () => {
  const source = readFileSync(new URL('../../../src/ui/chat/StopRun.tsx', import.meta.url), 'utf8');
  assert.match(source, /export const AGAIN_MS = 5_000;/);
  assert.match(source, /await rpc\.call\('runs\.cancel', \{ runId: props\.runId, \.\.\.props\.shown \}\);\s*again\.current = setTimeout\(\(\) => setStopping\(false\), AGAIN_MS\);/, 'after the call, not only on an error');
  assert.match(source, /useEffect\(\(\) => \(\) => clearTimeout\(again\.current\), \[\]\)/, 'a line that goes takes its timer along');
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  assert.match(read('chat/WorkRow.tsx'), /<StopRun [\s\S]*?shown=\{run\.taskId \? undefined : \{ agentId: run\.agentId, chatId \}\}/);
});

test('a split part has its own Stop on the PC it runs on; one of a linked PC has none here', () => {
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, true), 'sp_1');
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, false), undefined, 'no right to stop parts');
  assert.equal(barStopPart({ deviceId: 'pc_b', split: { id: 'sp_1' } }, true), undefined, 'parts are kept where they run');
  assert.equal(barStopPart({}, true), undefined, 'an agent\'s own run is no part');
});
