// apps/android/tools/phonepc/emulator-anr.mjs, 7.1.34. The log lines are like the call hang of 25 Dec (job 160048147778).
// Owns: finding this app's main thread among other reports. Never: a device, adb, a real stack or a call.

import test from 'node:test';
import assert from 'node:assert/strict';
import { lastHang, mainThread, ownThreads } from '../../../../android/tools/phonepc/emulator-anr.mjs';

const APP = 'com.teydralab.autark.android.phonepc', OTHER = 'com.google.android.apps.nexuslauncher';
const file = '/data/anr/anr_2026-12-25-10-57-35-204';
const dumping = `12-25 10:57:35.204   687  6172 I ActivityManager: Dumping to ${file}`;
const line = `12-25 10:57:36.321   687  6172 E ActivityManager: ANR in ${APP} (${APP}/com.teydralab.autark.android.MainActivity)`;
const pid = '12-25 10:57:36.321   687  6172 E ActivityManager: PID: 5986';
const log = [dumping, line, pid].join('\n');

test('only the exact app; an intervening report and another newer one do not change the file or pid', () => {
  const other = (s: string) => s.replace('6172', '6173').replace(file, file + '1').replaceAll(APP, OTHER).replace('5986', '1234');
  const mixed = [dumping, other(dumping), line, other(line), other(pid), pid, other(log.replaceAll('6172', '6173'))].join('\n');
  assert.deepEqual(lastHang(mixed, APP), { line, file, pid: '5986' });
  for (const name of [OTHER, APP + ':remote', APP.replace('.', 'X')]) assert.equal(lastHang(log.replaceAll(APP, name), APP), undefined);
});

test('one writer reports twice: a new hang counts even if its file and pid are missing, never taking the old ones', () => {
  const next = line.replace('36.321', '44.301').split(' (')[0]!;
  const found = lastHang([log, next, pid.replace('6172', '6173')].join('\n'), APP);
  assert.equal(found?.line, next);
  assert.equal(found?.file, undefined);
  assert.equal(found?.pid, undefined);
  assert.equal(lastHang(log.replace(file, file + '/bad'), APP)?.file, undefined);
});

const header = '----- pid 5986 at 2026-12-25 10:57:35.200+0000 -----';
const cmd = `Cmd line: ${APP}`;
const thread = '"main" prio=5 tid=1 Native\n  | sysTid=5986\n  native: #00 example\n  at test.drawing(Example.java:45)';
const report = ['Subject: Input dispatching timed out', header, cmd, 'other details', '', thread, '', '"drawing" tid=2', '  unrelated', '----- end 5986 -----'].join('\n');

test('keeps the frames of the main thread, neither the whole report nor just the thread name', () => {
  const expected = [header, cmd, thread].join('\n');
  assert.equal(mainThread(report, APP, '5986'), expected);
  assert.equal(mainThread(report.replace('\n\n"drawing"', '\n"drawing"'), APP, '5986'), expected);
  assert.equal(mainThread(report.split('\n\n"drawing"')[0]!, APP, '5986'), expected);
});

test('the file gets every thread of the app that hung, and nothing of the other processes', () => {
  const all = ownThreads(report + '\n' + report.replace(APP, OTHER).replaceAll('5986', '1234').replace('unrelated', 'the launcher'), APP, '5986');
  assert.ok(all?.startsWith(header) && all.includes(thread) && all.endsWith('"drawing" tid=2\n  unrelated'), all);
  assert.equal(ownThreads(report, APP, '1234'), undefined);
  assert.equal(ownThreads(report, OTHER, '5986'), undefined);
});

test('wrong pid, missing pid, another app, a bystander or a main thread without frames are not evidence', () => {
  const other = report.replace(APP, OTHER);
  assert.equal(mainThread(report, APP, '5666'), undefined);
  assert.equal(mainThread(report, APP, undefined), undefined);
  assert.equal(mainThread(other + '\n' + report, APP, '5986'), undefined);
  assert.equal(mainThread(report.replace(thread, '') + '\n' + other, APP, '5986'), undefined);
  assert.equal(mainThread(report.replace(thread, '"main" tid=1'), APP, '5986'), undefined);
});
