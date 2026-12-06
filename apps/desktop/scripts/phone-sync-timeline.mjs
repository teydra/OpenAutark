#!/usr/bin/env node
// Emits only allowlisted diagnostic columns. Never forward a raw runtime.log or logcat line.
import { readFileSync } from 'node:fs';

const [phoneFile, ...pcFiles] = process.argv.slice(2);
if (!phoneFile || !pcFiles.length) {
  console.error('Usage: node phone-sync-timeline.mjs <adb-logcat> <runtime.log> [runtime.1.log ...]');
  process.exit(2);
}

const pc = /^phone-sync-trace ([0-9a-f]{32}) (pc-(?:queue|wire-write|send-failed|receive-result|receive-error|timeout|channel-end|cancelled)) ms=(\d+) path=(direct|relay|unknown)$/;
const phone = /^phone-sync-trace ([0-9a-f]{32}) ((?:android-(?:receive|no-page|reply-route|reply-fallback|wire-write|send-closed)|port-(?:queue|post|post-error|skip-generation|generation-change|reply|reply-no-link|reply-skip-generation)|pwa-(?:receive|socket-closed|handler-start|handler-end|no-handler|reply-post|reply-skip))) ms=(\d+) path=(direct|relay|port|unknown|none) front=(fg|bg) web=(paused|resumed) gen=(\d+)(?: expected-gen=(\d+))?(?: pwa-ms=(\d+))?$/;

const groups = new Map();
function read(file, source) {
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    let line;
    if (source === 'pc') {
      try { line = JSON.parse(raw.replace(/^\uFEFF/, '')).msg; } catch { continue; }
    } else {
      const prefix = raw.indexOf('phone-sync-trace ');
      if (prefix < 0) continue;
      line = raw.slice(prefix);
    }
    if (typeof line !== 'string') continue;
    const match = (source === 'pc' ? pc : phone).exec(line);
    if (!match) continue;
    const [, tag, stage, ms, path, front, web, gen, expected, pwaMs] = match;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push({ source, stage, ms: Number(ms), path, front, web, gen, expected, pwaMs });
  }
}
for (const file of pcFiles) read(file, 'pc');
read(phoneFile, 'phone');

if (!groups.size) {
  console.error('No safe trace rows found. Check the flag, build, and capture files.');
  process.exitCode = 1;
}
for (const [tag, rows] of groups) {
  // Independent monotonic clocks: pin phone receive to PC write for display. This is a lower-bound
  // alignment, NOT a measurement of one-way transit or ordering between unsynchronized hosts.
  const write = rows.find((row) => row.stage === 'pc-wire-write');
  const receive = rows.find((row) => row.stage === 'android-receive');
  const offset = write && receive ? write.ms - receive.ms : null;
  const aligned = (row) => row.ms + (row.source === 'phone' ? (offset ?? 0) : 0);
  rows.sort((a, b) => offset === null && a.source !== b.source
    ? (a.source === 'pc' ? -1 : 1)
    : aligned(a) - aligned(b) || (a.source === b.source ? 0 : a.source === 'pc' ? -1 : 1));
  console.log(`\n${tag} (${offset === null ? 'local clocks; not aligned' : 'approx. aligned at PC-write → Android-receive'})`);
  for (const row of rows) {
    const state = row.front ? ` front=${row.front} web=${row.web} gen=${row.gen}` : '';
    const expected = row.expected ? ` expected-gen=${row.expected}` : '';
    const pwa = row.pwaMs ? ` pwa-ms=${row.pwaMs}` : '';
    console.log(`  ${aligned(row)}ms ${row.source}:${row.ms}ms ${row.stage} path=${row.path}${state}${expected}${pwa}`);
  }
}
