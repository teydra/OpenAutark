// The log line about a runtime that ended unasked (src/main/runtime-exit.ts, 22.12.2026): the code in words, and this PC's memory
// now and just before it – read on that day, the line would have named the full PC by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryTrail, TRAIL_MS, exitWords, type MemoryNow } from '../../../src/main/runtime-exit.ts';

const KIB_PER_MB = 1024;
const pc = (free: number, commit?: number): MemoryNow => ({ total: 12_012 * KIB_PER_MB, free: free * KIB_PER_MB, ...(commit === undefined ? {} : { swapTotal: 28_351 * KIB_PER_MB, swapFree: commit * KIB_PER_MB }) });

test('runtime exit: a native code is named, signed or unsigned; a small one stays as it is; an unknown one shows its hex', () => {
  assert.match(exitWords(4294930435), /^4294930435 \(0xFFFF7003, native crash, no crash handler connected/);
  assert.match(exitWords(-1073741819), /^-1073741819 \(0xC0000005, access violation\)$/);
  assert.equal(exitWords(1), '1');
  assert.equal(exitWords(134), '134');
  assert.equal(exitWords(0xc0000135), '3221225781 (0xC0000135)');
});

test('runtime exit: the line names memory now and the lowest before it, RAM and commit each', () => {
  let at = 0;
  let info = pc(900, 700);
  const trail = new MemoryTrail(() => info, () => at);
  trail.read();
  at = 3000; info = pc(300, 26); trail.read();
  at = 6000; info = pc(400, 60); trail.read();
  at = 49_000; info = pc(1_200, 1_500);
  assert.equal(trail.words('win32'), 'free now: 1200 MB of 12012 MB RAM, 1500 MB of 28351 MB commit; lowest of 3 readings before it: 300 MB RAM, 26 MB commit, the last one 43 s ago');
});

test('runtime exit: readings older than the trail and those ahead of a clock set back do not count; without any the line has memory now alone', () => {
  let at = 0;
  let info = pc(100, 20);
  const trail = new MemoryTrail(() => info, () => at);
  trail.read();
  at = TRAIL_MS + 1; info = pc(2_000, 9_000);
  assert.equal(trail.words('win32'), 'free now: 2000 MB of 12012 MB RAM, 9000 MB of 28351 MB commit');
  at = 10;
  assert.equal(trail.words('win32'), 'free now: 2000 MB of 12012 MB RAM, 9000 MB of 28351 MB commit');
  at = 5010; trail.read();
  at = 4010; // set back by a second: the reading at 10 is the last that counts
  assert.match(trail.words('win32'), /; lowest of 1 readings before it: .* the last one 4 s ago$/);
});

test('runtime exit: swap is no commit limit outside Windows, so only RAM is named there', () => {
  let at = 0;
  const trail = new MemoryTrail(() => pc(500, 100), () => at);
  trail.read(); at = 2000;
  assert.equal(trail.words('linux'), 'free now: 500 MB of 12012 MB RAM; lowest of 1 readings before it: 500 MB RAM, the last one 2 s ago');
});

test('runtime exit: what the cache holds counts as free on Linux and macOS, else a healthy PC reads as a full one', () => {
  const words = (more: Partial<MemoryNow>, platform: NodeJS.Platform) => new MemoryTrail(() => ({ ...pc(200), ...more })).words(platform);
  assert.equal(words({ available: 7000 * KIB_PER_MB }, 'linux'), 'free now: 7000 MB of 12012 MB RAM');
  assert.equal(words({ fileBacked: 5000 * KIB_PER_MB, purgeable: 300 * KIB_PER_MB }, 'darwin'), 'free now: 5500 MB of 12012 MB RAM');
});
