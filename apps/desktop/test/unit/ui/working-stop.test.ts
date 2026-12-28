// Owns: feedback 16.11.2026 F20/F21 – which live bar line gets its own Stop (src/ui/chat/live-text.ts barStopRun).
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

test('F21: every non-split live bar line has its own Stop for its own run, however many agents work', () => {
  const runs = [{ runId: 'run_1' }, { runId: 'run_2' }, { runId: 'run_3', split: { groupId: 'grp_1' } }];
  assert.deepEqual(runs.map((run) => barStopRun(run, true)), ['run_1', 'run_2', undefined], 'each agent its own; a split part none');
  assert.deepEqual(runs.map((run) => barStopRun(run, false)), [undefined, undefined, undefined], 'no right to cancel');
});

test('F21: the bar holds each Stop in a fixed slot beside the line (never nested), the header line has none', () => {
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  const bar = read('chat/LiveBar.tsx');
  // 19.11.2026: a ▾ cell comes first in each row (LiveBarMore.tsx); the Stop slot still follows the line button.
  assert.match(bar, /<div class=\{`live-bar-row\$\{needs \? ' needs' : ''\}`\}>\s*<button type="button" class="live-bar-caret"[\s\S]*?<\/button>\s*<button type="button" class=\{`live-bar-line\$\{line \? ' has-progress' : ''\}`\}[\s\S]*?<\/button>\s*\{stops && <span class="live-bar-stop">/, 'row = caret, line button, then the slot');
  assert.match(read('styles/live-bar.css'), /\.live-bar-stop \{[^}]*flex: none;[^}]*width: \d+px;/, 'the slot has a fixed width');
  assert.doesNotMatch(read('chat/ChatHeader.tsx'), /StopRun/, 'one run has one Stop in view');
});

test('2.1.189: a narrow chat gives the line\'s room to its words: the time without its total, Stop as a square with its icon and its name for a screen reader', () => {
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  assert.match(read('chat/LiveBar.tsx'), /<span class="live-bar-time tabular" data-waiting=\{run\.waiting \|\| undefined\}>\{time\.said && <span class="live-bar-more-time">\{time\.said\}<\/span>\}\{time\.now\}\{time\.total && <span class="live-bar-more-time">\{time\.total\}<\/span>\}<\/span>/);
  const css = read('styles/live-bar.css');
  assert.match(css, /@container chat-column \(max-width: 400px\)\s*\{\s*\.live-bar-time:not\(\[data-waiting\]\) \{ display: none; \}/);
  const at = css.indexOf('@container chat-column (max-width: 599px)');
  assert.ok(at > 0, 'the chat column\'s width decides, not the window\'s');
  const wide = css.slice(0, at), narrow = css.slice(at, css.indexOf('\n}', at));
  assert.match(narrow, /\.live-bar-more-time \{ display: none; \}/);
  assert.match(narrow, /\.live-bar-stop \{ width: 28px; \}/);
  assert.match(narrow, /@media \(pointer: coarse\) \{ \.live-bar-stop \{ width: 34px; \} \}/, 'a thumb hits it');
  assert.match(narrow, /\.stop-run > span:not\(\.icon\) \{ display: none; \}/, 'the word alone: the icon is a span too, and without it the square stood empty on a phone');
  assert.match(read('lib/icons.tsx'), /<span\s+class=\{`icon/);
  assert.match(wide, /\.live-bar-stop \{[^}]*width: 92px;/, 'a wide bar keeps icon and word');
  assert.doesNotMatch(wide, /live-bar-more-time/);
  assert.match(read('chat/StopRun.tsx'), /aria-label=\{stopping \? `Stopping \$\{props\.name\}` : `Stop \$\{props\.name\}`\}/);
  assert.match(read('styles/chat.css'), /container: chat-column \/ inline-size;/);
});

test('20.11.2026: a Stop that went through offers Stop again when its line still shows after AGAIN_MS; only a non-task run sends the line\'s agent and chat', () => {
  const source = readFileSync(new URL('../../../src/ui/chat/StopRun.tsx', import.meta.url), 'utf8');
  assert.match(source, /export const AGAIN_MS = 5_000;/);
  assert.match(source, /await rpc\.call\('runs\.cancel', \{ runId: props\.runId, \.\.\.props\.shown \}\);\s*again\.current = setTimeout\(\(\) => setStopping\(false\), AGAIN_MS\);/, 'after the call, not only on an error');
  assert.match(source, /useEffect\(\(\) => \(\) => clearTimeout\(again\.current\), \[\]\)/, 'a line that goes takes its timer along');
  const read = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');
  assert.match(read('chat/LiveBar.tsx'), /<StopRun [^>]*shown=\{run\.taskId \? undefined : \{ agentId: run\.agentId, chatId: props\.chat\.id \}\}/);
});

test('a split part has its own Stop on the PC it runs on; one of a linked PC has none here', () => {
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, true), 'sp_1');
  assert.equal(barStopPart({ split: { id: 'sp_1' } }, false), undefined, 'no right to stop parts');
  assert.equal(barStopPart({ deviceId: 'pc_b', split: { id: 'sp_1' } }, true), undefined, 'parts are kept where they run');
  assert.equal(barStopPart({}, true), undefined, 'an agent\'s own run is no part');
});
