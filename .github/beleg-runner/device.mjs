// Runner only: phone operations are real PC runtime phone.* tool calls, not Android shell input.
// The sole device is an explicitly paired, disposable release-app emulator.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { virtualClick } from './finger.mjs';
import { x11Finger } from './finger-x11.mjs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const pkg = 'com.teydralab.autark.android';
const service = pkg + '/.phoneuse.UseService';
const sentence = 'synthetic runner bubble task lighthouse';

export async function deviceProof({ pc, phone, adb, xml, clickButton, shot, waitFor, log, out }, stage) {
  const sh = (...args) => adb('shell', ...args).toString().replace(/\r/g, '');
  const save = name => writeFileSync(join(out, name + '.png'), shot());
  const powerReport = () => sh('dumpsys', 'power');
  const wakefulness = report => report.match(/mWakefulness=(\w+)/)?.[1] ?? null;
  const displayState = report => report.match(/(?:Display Power: state=|mScreenState=)(ON|OFF|DOZE(?:_SUSPEND)?|ON_SUSPEND)\b/)?.[1]
    ?? sh('dumpsys','display').match(/DisplayDeviceInfo.*?(?:committedState|state) (ON|OFF|DOZE(?:_SUSPEND)?|ON_SUSPEND)\b/)?.[1]
    ?? null;
  const power = () => wakefulness(powerReport());
  const locked = () => {
    const p = sh('dumpsys', 'window', 'policy');
    const m = p.match(/(?:isKeyguardShowing|mKeyguardShowing)=(true|false)/) ?? p.match(/KeyguardServiceDelegate[\s\S]*?showing=(true|false)/);
    return m ? m[1] === 'true' : null;
  };
  const rendered = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  async function tool(name, args) {
    const r = await pc.call('companies.tool', { name, args: name === 'phone.devices' ? args : { ...args, serial: phone.id },
      agentId: 'ag_runnerphone', agentName: 'Runner Lab', runId: 'run_android_evidence', mode: 'general', from: 'Runner fixture' });
    if (r?.isError) throw new Error('tool error: ' + name);
    if (name !== 'phone.devices') log('[PC → Autark app] ' + name + ' returned');
    return rendered(r);
  }
  function bounds(raw, match) {
    for (const tag of raw.match(/<node\b[^>]+>/g) ?? []) {
      if (!match(tag)) continue;
      const b = tag.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
      if (b) return b.slice(1).map(Number);
    }
    return null;
  }
  const center = b => ({ x: Math.round((b[0]+b[2])/2), y: Math.round((b[1]+b[3])/2) });
  const doc = () => { try { return xml(); } catch { return ''; } };
  const wm = sh('wm','size').trim().match(/(\d+)x(\d+)$/);
  assert(wm, 'screen size unavailable');
  const [w,h] = wm.slice(1).map(Number);
  const rec = {};
  if (stage === 'bubble') sh('pm', 'grant', pkg, 'android.permission.RECORD_AUDIO');
  // Test setup: enable Android accessibility only on this otherwise empty emulator.
  // The actual app disclosure still requires the test user's affirmative button.
  sh('settings', 'put', 'secure', 'enabled_accessibility_services', service);
  sh('settings', 'put', 'secure', 'accessibility_enabled', '1');
  await waitFor(async () => {
    const raw = doc();
    if (clickButton(raw, 'Agree and continue')) log('[adb setup] acknowledged actual app disclosure');
    const text = await tool('phone.devices', {});
    return text.includes(phone.id + ' · device · Autark app');
  }, 'phone use not attached and ready through the Autark app', 40000);
  log('[PC] phone.devices confirms serial + device + Autark app (no ADB transport for any measured command)');

  if (stage === 'unlock') {
    // All lock state changes below, except creating the made-up pattern and putting
    // the screen to sleep initially, are driven solely by actual Autark app tools.
    sh('settings', 'put', 'system', 'screen_off_timeout', '30000');
    sh('settings', 'put', 'global', 'stay_on_while_plugged_in', '0');
    sh('settings', 'put', 'secure', 'lock_screen_lock_after_timeout', '0');
    const setup = sh('cmd', 'lock_settings', 'set-pattern', '14789');
    assert(/pattern set/i.test(setup), 'emulator fixture failed to set invented pattern');
    sh('input', 'keyevent', 'KEYCODE_SLEEP');
    log('[adb setup] set invented pattern and slept display; remaining adb commands only observe');
    await waitFor(() => power() !== 'Awake', 'fixture display remained awake', 7000);
    async function wake() {
      const t = await tool('phone.key',{key:'wakeup'});
      assert(/pressed wakeup/i.test(t), 'phone.key did not report wakeup');
      assert.equal(power(), 'Awake', 'app did not light display');
    }
    async function openGrid() {
      for (const [a,b,d] of [[.85,.22,495],[.94,.13,650],[.8,.18,380]]) {
        const x = Math.round(w/2);
        await tool('phone.swipe',{ x1:x, y1:Math.round(h*a), x2:x, y2:Math.round(h*b), durationMs:d });
        const grid = bounds(doc(), tag => tag.includes('lockPatternView'));
        if (grid) return grid;
      }
      throw new Error('app swipe did not expose system pattern grid');
    }
    function draw(grid, points) {
      const [x,y,x2,y2] = grid;
      const coords = points.map(n => ({x:Math.round(x+((n-1)%3+.5)*(x2-x)/3), y:Math.round(y+(Math.floor((n-1)/3)+.5)*(y2-y)/3)}));
      return tool('phone.swipe', { x1:coords[0].x, y1:coords[0].y, x2:coords.at(-1).x, y2:coords.at(-1).y, via:coords.slice(1,-1), durationMs:1100 });
    }
    await wake();
    assert.equal(locked(), true, 'wakeup did not leave keyguard showing');
    log('[adb observation] App wake: display awake, Android keyguard still shown');
    save('unlock-01-app-wake');
    const grid = await openGrid();
    save('unlock-02-grid-after-app-swipe');
    await draw(grid,[1,2,3,6]);
    await sleep(350);
    save('unlock-03-wrong-locked');
    const present = doc();
    rec.wrongPattern = locked() === true && /wrong pattern|try again/i.test(present);
    log('[adb observation] wrong pattern rejected by Android: ' + rec.wrongPattern);
    await sleep(3500);
    assert(bounds(doc(), tag => tag.includes('lockPatternView')), 'pattern grid gone after wrong attempt');
    await draw(grid,[1,4,7,8,9]);
    await waitFor(() => locked() === false, 'right pattern did not dismiss keyguard', 12000);
    rec.rightPattern = true;
    log('[adb observation] right pattern dismissed Android keyguard');
    save('unlock-04-right-unlocked');
    const off = await waitFor(() => /^(Asleep|Dozing)$/.test(power() ?? '') && Date.now(), 'screen did not time out naturally', 190000);
    log('[adb observation] natural screen-off; no input or reconnect for the next five minutes');
    await sleep(301000);
    rec.offSeconds = Math.floor((Date.now() - off)/1000);
    assert.notEqual(power(), 'Awake', 'display is already awake before five minute PC probe');
    await wake();
    rec.reachedSamePairedDevice = (await pc.call('devices.list')).some(d => d.id === phone.id && d.kind === 'phone');
    save('unlock-05-app-wake-after-5min');
    writeFileSync(join(out, 'unlock.json'), JSON.stringify(rec,null,2));
    assert(rec.wrongPattern && rec.rightPattern && rec.reachedSamePairedDevice, 'unlock criteria not all met');
  }
  if (stage === 'bubble') {
    // Real virtual finger via the X11 emulator window. Autark tool gestures intentionally pass through this overlay.
    // Only the app creates and sends the image. ADB is used to configure the fixture and read state.
    sh('settings', 'put', 'global', 'stay_on_while_plugged_in', '0');
    sh('settings', 'put', 'system', 'screen_off_timeout', '5000');
    sh('input', 'keyevent', 'KEYCODE_HOME');
    const controlStart = performance.now();
    const asleep = () => /^(Asleep|Dozing)$/.test(power() ?? '');
    await waitFor(asleep, 'idle fixture never turned off the unheld display', 28000);
    rec.idleOffMs = Math.round(performance.now() - controlStart);
    rec.idleControl = { wakefulness: power(), display: displayState(powerReport()) };
    save('bubble-idle-control');
    log('[adb observation] control: idle display went off after ' + rec.idleOffMs + ' ms');
    // Locate the non-focusable overlay before reapplying the short sleep setting.
    sh('settings', 'put', 'system', 'screen_off_timeout', '60000');
    sh('input', 'keyevent', 'KEYCODE_WAKEUP');
    sh('wm', 'dismiss-keyguard');
    sh('input', 'keyevent', 'KEYCODE_HOME');
    await waitFor(() => power() === 'Awake', 'bubble fixture display did not wake', 6000);
    const overlayDoc = () => {
      try {
        const response = sh('am', 'instrument', '-w', '-r', 'org.teydra.runnerprobe/.WindowProbe');
        const b64 = response.match(/INSTRUMENTATION_RESULT: overlay=([A-Za-z0-9+/=]+)/)?.[1];
        return b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
      } catch { return ''; }
    };
    const windowBlocks = () => sh('dumpsys','window','windows')
      .split(/\n\s*Window #\d+/).slice(1).filter(w => w.includes(pkg) && w.includes('ACCESSIBILITY_OVERLAY'));
    const dot = () => waitFor(() => {
      const shown = bounds(overlayDoc(), tag => /content-desc="(?:Show )?Autark to-do"/i.test(tag));
      return shown ?? windowBlocks().map(b => b.match(/\bframe=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/i)?.slice(1).map(Number))
        .find(b => b && b[2] - b[0] > 28 && b[2] - b[0] < w * .28 && b[3] - b[1] > 28 && b[3] - b[1] < h * .16);
    }, 'bubble dot missing', 16000);
    const overlay = (match, why, ms=16000) => waitFor(() => bounds(overlayDoc(), match), why, ms);
    const isField = tag => tag.includes('class="android.widget.EditText"');
    const onTouchTarget = () => {
      const report = sh('dumpsys', 'input');
      const touched = report.split('TouchStatesByDisplay:')[1]?.split(/\n {2}\w/)[0];
      return touched?.includes(pkg) ?? false;
    };
    const keepScreenOn = () => windowBlocks().some(b => b.includes('KEEP_SCREEN_ON'));
    const point = center(await dot());
    assert(point.x > w*.87 && point.x < w*.98 && point.y > h*.26 && point.y < h*.44, 'reported dot does not match the observed launcher position');
    save('bubble-00-ready-on-launcher');
    const x11 = x11Finger(shot(), point, log);
    let touchPoint;
    const touch = (action,p) => sh('input','touchscreen','motionevent',action,String(p.x),String(p.y));
    const android = {
      async down(p) { touchPoint = p; touch('DOWN',p); },
      async up() { if (touchPoint) { touch('UP',touchPoint); touchPoint = null; } },
      async text(value) { await x11.text(value); },
    };
    let finger = x11;
    try {
      await virtualClick(x11,point);
      try {
        await overlay(isField,'bubble X11 tap did not open the panel',3500);
      } catch {
        finger = android;
        await virtualClick(android,point);
        await overlay(isField,'bubble neither X11 nor Android tap opened the panel',6000);
      }
      rec.touch = finger === x11 ? 'X11 GUI' : 'Android touchscreen DOWN and UP only';
      log('[fixture] confirmed short tap opened Autark panel: ' + rec.touch);
      save('bubble-tap-confirmed');
      writeFileSync(join(out, 'bubble.json'), JSON.stringify(rec,null,2));
      const collapse = await overlay(t => /content-desc="Collapse"/i.test(t),'bubble Collapse control missing',5000);
      await virtualClick(finger,center(collapse));
      const p = center(await dot());
      await waitFor(() => !keepScreenOn(), 'bubble previous panel grace did not clear', 22000);
      assert(!keepScreenOn(), 'bubble flag must be clear before measured touch');
      sh('input','keyevent','KEYCODE_HOME'); // last setup input, same as the idle control
      sh('settings', 'put', 'system', 'screen_off_timeout', '5000');
      const before = powerReport();
      rec.beforeHold = { wakefulness: wakefulness(before), display: displayState(before), bubbleFlag: keepScreenOn() };
      writeFileSync(join(out, 'bubble.json'), JSON.stringify(rec,null,2));
      assert(rec.beforeHold.wakefulness === 'Awake' && rec.beforeHold.display !== 'OFF' &&
        !rec.beforeHold.bubbleFlag, 'bubble fixture cannot start timed hold from an inactive display or an already-held flag');
      // Outlast both the measured idle timeout and the app's one-touch grace of 15 s.
      const measureFor = Math.max(22000, rec.idleOffMs + 4000);
      assert(measureFor < 29000, 'idle setup too variable for the timed hold fixture');
      await finger.down(p);
      const began = performance.now();
      let flagWhileHeld = false;
      try {
        rec.displayOnWhileHeld = true;
        rec.holdSamples = [];
        while (performance.now() - began < measureFor) {
          await sleep(900);
          const state = powerReport();
          const sample = { atMs: Math.round(performance.now() - began),
            wakefulness: wakefulness(state), display: displayState(state), bubbleFlag: keepScreenOn(), touchOnAutark: onTouchTarget() };
          rec.holdSamples.push(sample);
          rec.displayOnWhileHeld &&= sample.wakefulness === 'Awake' && sample.display === 'ON';
          flagWhileHeld ||= sample.bubbleFlag;
          if (!rec.earlyHoldFrame && performance.now() - began > 1700) { save('bubble-hold-gesture-early'); rec.earlyHoldFrame = true; }
        }
        rec.heldMs = Math.round(performance.now() - began);
        rec.bubbleWindowKeepScreenOn = flagWhileHeld;
        save('bubble-01-display-during-hold');
        writeFileSync(join(out, 'bubble.json'), JSON.stringify(rec,null,2));
        log('[touch + adb observation] stationary finger held past measured idle timeout: ' + JSON.stringify(rec));
      } finally {
        await finger.up();
      }
      const release = powerReport();
      rec.afterRelease = { wakefulness: wakefulness(release), display: displayState(release),
        atMs: Math.round(performance.now() - began), bubbleFlag: keepScreenOn() };
      save('bubble-01b-after-release-before-recovery');
      writeFileSync(join(out, 'bubble.json'), JSON.stringify(rec,null,2));
      sh('settings', 'put', 'system', 'screen_off_timeout', '60000');
      if (asleep()) {
        sh('input', 'keyevent', 'KEYCODE_WAKEUP'); // fixture recovery only, cannot make the measured hold pass
        sh('wm', 'dismiss-keyguard');
      }
      if (!bounds(overlayDoc(),isField)) await virtualClick(finger,center(await dot()));
      const field = await overlay(isField, 'bubble text field missing');
      log('[Android UI] touch confirmed: Autark bubble opened its input panel');
      await virtualClick(finger,center(field));
      await sleep(450);
      const sender = raw => raw.toLowerCase().includes(sentence);
      try { await finger.text(sentence); } catch { log('[fixture] X11 keyboard unavailable; will check Android keyboard'); }
      const entered = overlayDoc();
      if (!sender(entered)) {
        const fieldTag = (entered.match(/<node\b[^>]+>/g) ?? []).find(isField);
        assert(!fieldTag?.match(/text="([^"]+)"/i) || fieldTag.includes('Ask or write something'),
          'bubble partial keyboard text refused, no task sent');
        // If the host keyboard cannot reach the guest, type with physical taps
        // on the visible Android software keyboard, never by setting field text.
        const keyRect = c => bounds(entered, tag => tag.includes('scope="keyboard"') &&
          (c === ' ' ? /(?:content-desc|text)="(?:space|space bar)"/i : new RegExp('(?:content-desc|text)="' + c + '"','i')).test(tag));
        const layout = new Map([...new Set(sentence)].map(c => [c,keyRect(c)]));
        assert([...layout.values()].every(Boolean), 'bubble Android keyboard did not expose visible letter coordinates');
        for (const c of sentence) {
          const p = center(layout.get(c));
          sh('input','touchscreen','tap',String(p.x),String(p.y));
        }
      }
      await waitFor(() => sender(overlayDoc()), 'bubble field did not receive virtual keyboard text', 10000);
      save('bubble-02-text-before-send');
      const send = await overlay(tag => /(?:text|content-desc)="Send as a task"/i.test(tag), 'bubble Send control missing');
      await virtualClick(finger,center(send));
      const task = await waitFor(async () => {
        const r = await pc.call('tasks.list', {search:sentence});
        return (Array.isArray(r) ? r : (r?.tasks ?? [])).find(t => t.title?.toLowerCase().includes(sentence));
      }, 'bubble text did not become a PC task', 45000);
      const confirmed = await pc.call('tasks.get',{id:task.id});
      const attachment = confirmed.files?.find(a => a.mime?.startsWith('image/'));
      rec.taskId = task.id;
      rec.taskOrigin = confirmed.origin?.source ?? null;
      rec.imageAttached = false;
      if (attachment && /^[0-9a-f]{64}$/.test(attachment.fileId)) {
        const image = await pc.call('files.read', {id: attachment.fileId, maxBytes: 2000000});
        const bytes = Buffer.from(image?.dataBase64 ?? '', 'base64');
        rec.imageSha256 = createHash('sha256').update(bytes).digest('hex');
        rec.imageAttached = image?.mime === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 &&
          bytes.length === attachment.size && rec.imageSha256 === attachment.fileId;
        if (rec.imageAttached) writeFileSync(join(out,'bubble-04-image-stored-on-pc.jpg'),bytes);
      }
      save('bubble-03-after-send');
      writeFileSync(join(out, 'bubble.json'), JSON.stringify(rec,null,2));
      log('[PC] fictional bubble text stored with task ID and screenshot bytes: ' + JSON.stringify(rec));
      assert(rec.displayOnWhileHeld && flagWhileHeld && rec.imageAttached && rec.taskOrigin === 'phone',
        'bubble hold/image criteria not all met');
    } finally { try { await finger.up(); } finally { x11.close(); } }
  }
}
