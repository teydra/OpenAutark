// One release-app measurement, not an installer or a retry.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { baseSha, feedGate, targetSha } from './lite-feed.mjs';

const pkg = 'com.teydralab.autark.android';
const installerUi = /packageinstaller|Install(Start|Staging|Confirm)|com\.android\.permissioncontroller.*install/i;
const stagedUi = /ready – waiting until Autark is idle/;

export async function updateProof({ adb, xml, out }) {
  const sh = (...args) => adb('shell', ...args).toString().replace(/\r/g, '');
  const code = () => Number(sh('pm', 'list', 'packages', '--show-versioncode', pkg).match(/versionCode:(\d+)/)?.[1] ?? 0);
  const installer = () => {
    const name = sh('pm', 'list', 'packages', '-i', pkg).match(/installer=(\S+)/)?.[1];
    return name === pkg ? 'Autark' : name === 'com.android.shell' ? 'shell' : !name || name === 'null' ? 'none' : 'other';
  };
  const sha = () => {
    const path = sh('pm', 'path', pkg).split('\n').find(line => /^package:\/data\/app\/[\w/=.~-]+\/base\.apk$/.test(line));
    assert(path, 'base APK missing');
    return createHash('sha256').update(adb('exec-out', 'cat', path.slice(8))).digest('hex');
  };
  const rec = { paired: true, startedUtc: new Date().toISOString(), verdict: 'harness-error', installerWindowObserved: false,
    focusSamples: 0, focusMissing: 0, largestFocusGapMs: 0, stagedUiObserved: false };
  let t = -1;
  const observe = () => {
    const now = performance.now();
    if (t >= 0) rec.largestFocusGapMs = Math.max(rec.largestFocusGapMs, Math.round(now - t));
    const focus = sh('dumpsys', 'window').match(/^\s*mCurrentFocus=(.+)$/m)?.[1];
    t = now;
    rec.focusSamples++;
    if (!focus || focus === 'null') rec.focusMissing++;
    if (focus && installerUi.test(focus)) rec.installerWindowObserved = true;
    return code();
  };
  const ms = (start) => Math.round(performance.now() - start);
  try {
    rec.step = 'validate-baseline';
    rec.before = { code: code(), sha256: sha(), installer: installer(), sdk: Number(sh('getprop', 'ro.build.version.sdk').trim()) };
    assert(rec.before.code === 30 && rec.before.sha256 === baseSha && rec.before.sdk === 34 && ['none', 'shell'].includes(rec.before.installer));
    rec.step = 'feed-gate';
    await feedGate('measurement', out);
    rec.step = 'grant-existing-install-switch';
    sh('appops', 'set', pkg, 'REQUEST_INSTALL_PACKAGES', 'allow');
    rec.installSwitchAllowed = /REQUEST_INSTALL_PACKAGES:\s+allow/i.test(sh('appops', 'get', pkg, 'REQUEST_INSTALL_PACKAGES'));
    assert(rec.installSwitchAllowed);
    rec.step = 'stage';
    sh('am', 'force-stop', pkg);
    sh('am', 'start', '-W', '-n', pkg + '/.MainActivity');
    const start = performance.now();
    let seenCode = observe();
    while (!rec.installerWindowObserved && seenCode === 30 && ms(start) < 150000) {
      try { rec.stagedUiObserved = stagedUi.test(xml()); } catch { /* No raw UI leaves this process. */ }
      seenCode = observe();
      if (rec.stagedUiObserved) break;
      await sleep(900);
    }
    rec.beforeHomeCode = seenCode;
    if (!rec.installerWindowObserved && seenCode === 30) {
      rec.step = 'idle';
      sh('input', 'keyevent', 'KEYCODE_HOME');
      const idle = performance.now();
      do {
        seenCode = observe();
        if (rec.installerWindowObserved || seenCode !== 30) break;
        await sleep(900);
      } while (ms(idle) < 480000);
      rec.idleObservationMs = ms(idle);
    }
    rec.step = 'record-after';
    rec.after = { code: code(), sha256: sha(), installer: installer() };
    if (rec.after.code === 31 && rec.after.sha256 !== targetSha) rec.verdict = 'unexpected-apk';
    else if (rec.after.code !== 30 && rec.after.code !== 31) rec.verdict = 'unexpected-version';
    else if (rec.installerWindowObserved) rec.verdict = 'installer-window-observed';
    else if (rec.after.code === 31 && rec.beforeHomeCode !== 30) rec.verdict = 'updated-before-home';
    else if (rec.after.code === 31) rec.verdict = 'updated-no-installer-window-observed';
    else rec.verdict = 'no-update-observed';
    assert(!rec.verdict.startsWith('unexpected'));
    rec.step = 'done';
  } finally {
    rec.endedUtc = new Date().toISOString();
    writeFileSync(join(out, 'result.json'), JSON.stringify(rec, null, 2));
  }
}
