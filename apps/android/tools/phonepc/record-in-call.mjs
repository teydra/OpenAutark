// The proof that a recording into a message hears a call running on the same phone (ui/lib/microphone.ts recordingPlain): a throwaway
// company (company.mjs) and a phone in an emulator whose loudspeaker is led back into its microphone on the machine under it.
// A call runs in the page, "Record audio" is tapped beside it, and speech comes out of the page as a call's voice does. Twice: as the
// page asks for the microphone now, and with the switches it asked for before.
// Judged by what Android says of each recording (its source, whether it is silenced) and by the file that reached the PC.
// Owns: the order of the steps and what must hold. Never: a real company, account, model or phone; a real room's echo.
// Run: node record-in-call.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk> --speech <wav>

import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk, speech] = ['runtime', 'relay', 'out', 'apk', 'speech'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk || !speech) { console.error('usage: node record-in-call.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk> --speech <wav>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };

/** Every WAV file under a folder that was written since then: what the page uploaded lies there without a name of its own. */
function wavsSince(folder, since) {
  const found = [];
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath, entry.name);
    try {
      const { mtimeMs, size } = statSync(file);
      if (mtimeMs < since || size < 4000) continue;
      const head = Buffer.alloc(12), at = openSync(file, 'r');
      readSync(at, head, 0, 12, 0); closeSync(at);
      if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE') found.push({ file, size });
    } catch { /* a file that went while it was looked at */ }
  }
  return found.sort((a, b) => b.size - a.size);
}

/** What a recording holds: its length, how much of it is exact silence, and how loud its louder tenth is (0 to 1). */
function measure(file) {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 64 << 20 });
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1), levels = [];
  let zeros = 0;
  for (const one of samples) if (one === 0) zeros += 1;
  for (let at = 0; at + 1600 <= samples.length; at += 1600) { let sum = 0; for (let k = at; k < at + 1600; k += 1) sum += (samples[k] / 32768) ** 2; levels.push(Math.sqrt(sum / 1600)); }
  levels.sort((a, b) => b - a);
  const loud = levels.slice(0, Math.max(1, Math.ceil(levels.length / 10)));
  return { seconds: samples.length / 16000, zeros: samples.length ? zeros / samples.length : 1, loud: loud.reduce((sum, one) => sum + one, 0) / loud.length, sounding: levels.filter((one) => one > 0.003).length / 10 };
}

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  const model = await standIn({ log, plan: () => [] });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = (await pc.call('chats.create', { title: 'Manager', agentIds: [manager.id] })).id;
  let uid;

  /** The recordings Android knows of this app now: source and whether it gives them silence. The whole of what it says goes to a file. */
  const recordings = async (name) => {
    const said = await shell('dumpsys audio'), policy = await look('dumpsys media.audio_policy');
    writeFileSync(path.join(out, `audio-${name}.txt`), `${said}\n\n=== media.audio_policy\n${policy}`);
    const active = said.slice(Math.max(0, said.indexOf('RecordActivityMonitor')));
    const seen = new Map(); // the newest word on each session; the log of events under it repeats the older ones
    // whether it is silenced stands in the log of events, the last word on each session holds
    const silenced = (session) => { const last = active.split('\n').filter((line) => /rec (?:start|update)/.test(line) && new RegExp(`session:${session}\\b`).test(line)).at(-1) ?? ''; return / silenced/.test(last) && !/not silenced/.test(last); };
    for (const line of active.split('\n')) {
      const session = /session:(\d+)/.exec(line)?.[1], source = /source client=(\w+)/.exec(line)?.[1];
      if (session && source && new RegExp(`uid:${uid}\\b`).test(line) && !/rec (?:start|stop|update|release)/.test(line) && !seen.has(session)) seen.set(session, { source, silenced: silenced(session), line: line.trim() });
    }
    const mode = /(?:mMode|Actual mode|mode).*?(MODE_\w+)/i.exec(said)?.[1] ?? 'unknown';
    log(`Android on the recordings (${name}), mode ${mode}: ${clip(JSON.stringify([...seen.values()]), 1200)}`);
    return { active: [...seen.values()], mode };
  };
  const inCall = () => phone.page.eval(`!!document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')`);
  const asked = () => phone.page.eval('JSON.stringify(window.microphones ?? [])').then(JSON.parse);
  /** Speech out of the page's own loudspeaker, as the voice of a call comes; resolves when it has ended. */
  const speak = () => phone.page.eval(`(async () => { const sound = new Audio(window.spoken); sound.volume = 1; await sound.play(); await new Promise((done) => { sound.onended = done; setTimeout(done, 20000); }); return sound.currentTime; })()`);

  await step('the app, paired, in its chat', async () => {
    await phone.install(apk, model.port);
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
    for (const stream of [0, 3]) await look(`cmd media_session volume --stream ${stream} --set ${stream ? 15 : 7}`);
    uid = /uid:(\d+)/.exec(await shell(`pm list packages -U ${APP}`))?.[1]; need(uid, 'the app has no uid');
    await phone.pair(pc);
    await phone.openSettings(); need(phone.withPage, 'the emulator’s WebView is too old for Autark’s page');
    await phone.page.go(`#/chat/${chat}`);
    await until(() => phone.page.eval('location.hash'), (hash) => hash?.startsWith?.(`#/chat/${chat}`), 'the chat on the phone’s page', 60_000);
    // What the page asks the microphone for, and with `window.before` the three switches as they were before this change.
    await phone.page.eval(`void (() => {
      window.microphones = []; window.before = false;
      const devices = navigator.mediaDevices, open = devices.getUserMedia.bind(devices);
      devices.getUserMedia = async (wants) => {
        const audio = wants.audio && typeof wants.audio === 'object' ? { ...wants.audio, ...(window.before ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : {}) } : wants.audio;
        const stream = await open({ ...wants, audio }), got = stream.getAudioTracks()[0]?.getSettings();
        window.microphones.push({ asked: audio, got: got && { echo: got.echoCancellation, noise: got.noiseSuppression, gain: got.autoGainControl, rate: got.sampleRate } });
        return stream;
      };
      window.spoken = URL.createObjectURL(new Blob([Uint8Array.from(atob('${readFileSync(speech).toString('base64')}'), (one) => one.charCodeAt(0))], { type: 'audio/wav' })); // blob: is what the page may play
    })()`);
    await phone.picture('chat');
  }, true);

  await step('a call runs on the phone', async () => {
    await phone.touch(() => phone.page.spot('button.call-start'), 'the chat’s Call');
    await phone.touch(() => phone.page.spot('button.call-main'), 'the main button of the call sheet');
    await until(inCall, (on) => on === true, 'the call on the page', 60_000);
    await sleep(4000); await phone.picture('call');
    const { active, mode } = await recordings('call'), live = (await pc.call('calls.live')).calls;
    fact(`a call runs (${live.map((call) => call.state).join(', ') || 'the PC names none'}), Android's mode ${mode}; its microphone: ${active.map((one) => `${one.source}${one.silenced ? ', silenced' : ''}`).join(' + ') || 'none seen'}; the page got ${JSON.stringify((await asked()).at(-1))}`);
    need(active.length, 'the call has no microphone at Android');
  }, true);

  /** One recording beside the call, with the speech in its middle; gives what Android said of it and what the file holds. */
  const record = async (name) => {
    need(await inCall(), 'the call has ended before the recording');
    // The call fills the phone's screen until it is shrunk; the chat's own buttons lie under it.
    if (await phone.page.eval(`!!document.querySelector('[aria-label="Shrink the call"]')`)) { await phone.tap('button', 'Shrink the call'); await until(() => phone.page.eval(`!document.querySelector('[aria-label="Shrink the call"]')`), (gone) => gone === true, 'the call to shrink', 10_000); }
    need(await inCall(), 'the call has ended with the shrinking');
    const since = Date.now(), opened = (await asked()).length;
    await phone.tap('button', 'Add'); await phone.tap('menuitem', 'Record audio');
    await until(() => phone.page.eval(`document.querySelector('.record-bar .record-clock')?.textContent ?? ''`), (text) => /\d:\d\d/.test(text), 'the recording to run', 40_000);
    await sleep(2000);
    const spoke = speak().catch((error) => `no: ${error.message}`); await sleep(3000);
    const android = await recordings(name); await phone.picture(name);
    fact(`${name}: the page played the speech, seconds: ${await spoke}`); await sleep(1500);
    need(await inCall(), 'the call has ended while the recording ran');
    const microphone = (await asked())[opened];
    await phone.touch(() => phone.page.spot('.record-bar .record-primary'), 'Stop');
    await until(() => phone.page.eval(`!document.querySelector('.record-bar')`), (gone) => gone === true, 'the recording to be attached', 60_000);
    const [take] = await until(() => wavsSince(path.join(out, 'pc'), since), (found) => found?.length > 0, 'the recording at the PC', 30_000);
    const kept = path.join(out, `${name}.wav`); copyFileSync(take.file, kept);
    const holds = measure(kept);
    fact(`${name}: asked ${JSON.stringify(microphone)}; Android beside the call: ${android.active.map((one) => `${one.source}${one.silenced ? ', silenced' : ''}`).join(' + ')}; the file: ${holds.seconds.toFixed(1)} s, ${(holds.zeros * 100).toFixed(1)} % exact silence, ${holds.sounding.toFixed(1)} s with sound, loud part ${holds.loud.toFixed(4)}`);
    return { ...android, microphone, holds };
  };

  let now;
  await step('Record audio beside the call, as the page asks now', async () => {
    now = await record('recording-now');
    need(now.microphone?.asked?.echoCancellation === false, 'the recording asked for echo cancellation');
    need(now.active.length > 1, 'Android names no second recording beside the call');
    need(now.active.every((one) => !one.silenced), 'Android silences one of the two');
    need(now.active.some((one) => one.source !== 'VOICE_COMMUNICATION'), 'the recording is a call’s for Android, too');
  });
  await step('Record audio beside the call, as the page asked before', async () => {
    await phone.page.eval('void (window.before = true)');
    const before = await record('recording-before');
    if (now) fact(`the speech in the file: ${now.holds.sounding.toFixed(1)} s now, ${before.holds.sounding.toFixed(1)} s before`);
  });
  await step('the speech is in the recording', async () => {
    need(now, 'there is no recording to look at');
    need(now.holds.sounding > 2, `only ${now.holds.sounding.toFixed(1)} s of the recording have sound`);
  });
}

await run(main, 25);
