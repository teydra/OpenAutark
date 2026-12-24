// The proof that a recording into a message hears a call running on the same phone (ui/lib/microphone.ts recordingPlain): a throwaway
// company (company.mjs) and a phone in an emulator with speech in its microphone (mic-feed.py) while each recording runs.
// First a recording without a call, which must hold the speech: else the setup is silent and nothing here says anything of the app.
// Then a call runs in the page and "Record audio" is tapped beside it, twice: both times it must come from the app's own microphone
// (blocks/ui/take-microphone.ts), and the call must keep its own. Last the floating bubble records beside the call, over the home screen.
// Judged by what Android says of each recording (its source, whether it is silenced) and by the file that reached the PC.
// Owns: the order of the steps and what must hold. Never: a real company, account, model or phone; a real room's echo (the page plays nothing).
// Run: node record-in-call.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk> --speech <wav>
//      --sink <PulseAudio sink whose monitor is the emulator's microphone> | --python <python with grpcio-tools>; --old: an app from before the change, for comparison

import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { soundCard, withoutCard } from './card.mjs';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { measure, said as inNumbers, soundsSince, takesSince, wavSamples } from './sound.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk, speech] = ['runtime', 'relay', 'out', 'apk', 'speech'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk || !speech) { console.error('usage: node record-in-call.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk> --speech <wav>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);
const python = arg('python') ?? 'python3', sink = arg('sink'), old = process.argv.includes('--old');
const need = (ok, what) => { if (!ok) throw new Error(what); };

/** The voice at the emulator's microphone. */
async function voice() {
  if (sink) { // the emulator listens to this machine's sound: the speech in a loop, in a process group of its own
    let child;
    const stop = async () => { if (child) { try { process.kill(-child.pid); } catch { /* gone already */ } child = undefined; await sleep(700); } };
    return { start: async () => { if (!child) child = spawn('bash', ['-c', 'while :; do paplay --device="$0" "$1"; sleep 0.3; done', sink, speech], { detached: true, stdio: 'ignore' }); }, stop, end: stop };
  }
  const child = spawn(python, [fileURLToPath(new URL('mic-feed.py', import.meta.url)), speech], { stdio: ['pipe', 'pipe', 'inherit'] }), said = [];
  let ended = false; child.on('exit', () => { ended = true; }); child.on('error', () => { ended = true; });
  createInterface({ input: child.stdout }).on('line', (line) => { said.push(line); log(`microphone feed: ${line}`); });
  const answer = (word, from) => until(() => ended || said.slice(from).includes(word), (ok) => ok === true, `the microphone feed to say "${word}"`, 90_000, 100).then(() => need(!ended, 'the microphone feed has ended'));
  await answer('ready', 0);
  const tell = async (word) => { const from = said.length; child.stdin.write(`${word}\n`); await answer(`${word} done`, from); };
  return { start: () => tell('start'), stop: () => tell('stop'), end: () => child.kill() };
}

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  const card = sink ? soundCard({ log, fact }) : withoutCard();
  cleanup.push(() => card.stop());
  const feed = await voice();
  cleanup.push(() => feed.end());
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
    const said = await shell('dumpsys audio'), policy = await look('dumpsys media.audio_policy'), flinger = await look('dumpsys media.audio_flinger');
    writeFileSync(path.join(out, `audio-${name}.txt`), `${said}\n\n=== media.audio_policy\n${policy}\n\n=== media.audio_flinger\n${flinger}`);
    const active = said.slice(Math.max(0, said.indexOf('RecordActivityMonitor')));
    const seen = new Map(); // the newest word on each session; the log of events under it repeats the older ones
    // whether it is silenced stands in the log of events, the last word on each session holds
    const silenced = (session) => { const last = active.split('\n').filter((line) => /rec (?:start|update)/.test(line) && new RegExp(`session:${session}\\b`).test(line)).at(-1) ?? ''; return / silenced/.test(last) && !/not silenced/.test(last); };
    for (const line of active.split('\n')) {
      const session = /session:(\d+)/.exec(line)?.[1], source = /source client=(\w+)/.exec(line)?.[1];
      if (session && source && new RegExp(`uid:${uid}\\b`).test(line) && !/rec (?:start|stop|update|release)/.test(line) && !seen.has(session)) seen.set(session, { source, silenced: /silenced:true/.test(line) || silenced(session), line: line.trim() });
    }
    const mode = /Actual mode\s*=\s*(MODE_\w+)/.exec(said)?.[1] ?? 'unknown';
    log(`Android on the recordings (${name}), mode ${mode}: ${clip(JSON.stringify([...seen.values()]), 1200)}`);
    return { active: [...seen.values()], mode };
  };
  const inCall = () => phone.page.eval(`!!document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')`);
  const asked = () => phone.page.eval('JSON.stringify(window.microphones ?? [])').then(JSON.parse);
  /** What the page itself has heard so far on each microphone it opened: tenths of a second with sound, and whether the stream still lives. */
  const heard = () => phone.page.eval('JSON.stringify((window.microphones ?? []).map((one) => ({ sound: one.sound, live: one.live() })))').then(JSON.parse);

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
        const one = { asked: audio, got: got && { echo: got.echoCancellation, noise: got.noiseSuppression, gain: got.autoGainControl, rate: got.sampleRate }, sound: 0, live: () => stream.getAudioTracks().some((track) => track.readyState === 'live') };
        window.microphones.push(one);
        try { // only listens: the stream goes to the app as it is
          const context = new AudioContext(), ear = context.createAnalyser(), block = new Float32Array(ear.fftSize = 4096);
          context.createMediaStreamSource(stream).connect(ear); void context.resume();
          const beat = setInterval(() => {
            if (!one.live()) { clearInterval(beat); void context.close(); return; }
            ear.getFloatTimeDomainData(block); let sum = 0; for (const value of block) sum += value * value;
            if (Math.sqrt(sum / block.length) > 0.003) one.sound += 1;
          }, 100);
        } catch (error) { one.deaf = String(error); }
        return stream;
      };
    })()`);
    await phone.picture('chat');
  }, true);

  /** The speech runs, and counts as arrived once any open microphone of the page hears it, the call's or the recording's: a recording that
   *  stays silent beside a call that hears is the app's (or Android's) doing. */
  const feedArrives = async (name) => {
    let arrived = false;
    for (let go = 1; go <= 8 && !arrived && !card.dead(); go += 1) {
      const before = await heard(); await feed.start();
      for (let look = 0; look < 10 && !arrived; look += 1) { await sleep(500); arrived = (await heard()).some((one, at) => one.live && one.sound - (before[at]?.sound ?? 0) >= 5); }
      if (!arrived) log(`${name}: nobody hears the feed, try ${go}`);
    }
    return arrived;
  };
  /** One recording with the speech at the microphone, beside the call or without one; gives what Android said of it and what the file holds. */
  const recordOnce = async (name, { call = true, mute = false } = {}) => {
    const calls = async (when) => need(!call || await inCall(), `the call has ended ${when}`);
    await calls('before the recording');
    // The call fills the phone's screen until it is shrunk; the chat's own buttons lie under it.
    if (await phone.page.eval(`!!document.querySelector('[aria-label="Shrink the call"]')`)) { await phone.tap('button', 'Shrink the call'); await until(() => phone.page.eval(`!document.querySelector('[aria-label="Shrink the call"]')`), (gone) => gone === true, 'the call to shrink', 10_000); }
    await calls('with the shrinking');
    const since = Date.now(), opened = (await asked()).length;
    await phone.tap('button', 'Add'); await phone.tap('menuitem', 'Record audio');
    await until(() => phone.page.eval(`document.querySelector('.record-bar .record-clock')?.textContent ?? ''`), (text) => /\d:\d\d/.test(text), 'the recording to run', 40_000);
    const arrived = !mute && await feedArrives(name);
    const start = await heard(); await sleep(5000);
    const android = await recordings(name); await phone.picture(name); await sleep(5000);
    const end = await heard(), opens = await asked();
    const live = end.map((one, at) => ({ ...one, at })).filter((one) => one.live).map((one) => `${one.at >= opened ? 'the recording' : 'the call'} ${((one.sound - (start[one.at]?.sound ?? 0)) / 10).toFixed(1)} s`);
    fact(`${name}: ${mute ? 'nobody speaks (the control)' : `the speech ${arrived ? 'reaches' : 'DOES NOT REACH'} an open microphone of the page`}; sound heard live in the last 10 s and more: ${live.join(', ') || 'no open microphone'}`);
    await calls('while the recording ran');
    const microphone = opens[opened];
    await phone.touch(() => phone.page.spot('.record-bar .record-primary'), 'Stop');
    await feed.stop();
    await until(() => phone.page.eval(`!document.querySelector('.record-bar')`), (gone) => gone === true, 'the recording to be attached', 60_000);
    const [take] = await until(() => takesSince(path.join(out, 'pc'), since, pc.call, log), (found) => found?.length > 0, 'the recording at the PC', 30_000);
    const kept = path.join(out, `${name}.wav`); copyFileSync(take.file, kept);
    const holds = measure(wavSamples(readFileSync(kept)));
    fact(`${name}: asked ${JSON.stringify(microphone?.asked)}, got ${JSON.stringify(microphone?.got)}; Android's mode ${android.mode}, recordings: ${android.active.map((one) => `${one.source}${one.silenced ? ', SILENCED' : ', not silenced'}`).join(' + ') || 'none seen'}; the file: ${inNumbers(holds)}, ${holds.sounding.toFixed(1)} s with sound`);
    return { ...android, microphone, holds, arrived };
  };
  const startCall = async () => {
    await phone.touch(() => phone.page.spot('button.call-start'), 'the chat’s Call');
    await phone.touch(() => phone.page.spot('button.call-main'), 'the main button of the call sheet');
    await until(inCall, (on) => on === true, 'the call on the page', 60_000);
    await sleep(4000);
  };
  const endTake = async () => {
    await feed.stop();
    await phone.page.eval(`void document.querySelector('.record-bar .record-primary')?.click()`);
    await until(() => phone.page.eval(`!document.querySelector('.record-bar')`), (gone) => gone === true, 'the spoiled recording to end', 30_000);
  };
  const endCall = async () => {
    await phone.page.eval(`void document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')?.click()`);
    await until(inCall, (on) => on === false, 'the spoiled call to end', 30_000); await sleep(1500);
  };
  /** A take on a sound card that lived throughout; a dead one is set up anew, the call with it, for a call keeps a dead card open. */
  const record = (name, { call = true, mute = false } = {}) => card.onLiving(name, () => recordOnce(name, { call, mute }),
    call ? { end: async () => { await endTake().catch((error) => log(error.message)); await endCall(); }, begin: startCall } : { end: endTake });

  /** The bubble's own recording over the home screen, while the call goes on in the app behind it and the speech runs. */
  const bubble = (to) => phone.tell('bubble', { to });
  const bubbleOnce = async () => {
    need(await inCall(), 'the call has ended before the bubble’s recording');
    await phone.tell('agree');
    await shell(`settings put secure enabled_accessibility_services ${APP}/com.teydralab.autark.android.phoneuse.UseService; settings put secure accessibility_enabled 1`);
    await until(() => phone.tell('bubble', { to: 'there' }, undefined, 5000), (text) => /^there/.test(text), 'the bubble', 30_000, 1000);
    const arrived = await feedArrives('bubble');
    await shell('input keyevent HOME'); await sleep(2500);
    const since = Date.now();
    await bubble('open'); await sleep(1500); await bubble('record');
    await sleep(5000); const android = await recordings('bubble'); await phone.picture('bubble'); await sleep(5000);
    await bubble('stop'); await feed.stop(); await sleep(1500); await bubble('send');
    const [found] = await until(() => soundsSince(path.join(out, 'pc'), since, 'm4a'), (list) => list?.length > 0, 'the bubble’s file at the PC', 60_000);
    const kept = path.join(out, 'bubble.m4a'), plain = path.join(out, 'bubble.wav'); copyFileSync(found.file, kept);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', kept, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', plain], { timeout: 60_000 });
    const holds = measure(wavSamples(readFileSync(plain)));
    fact(`bubble: the speech ${arrived ? 'reaches' : 'DOES NOT REACH'} the call before it; Android's mode ${android.mode}, recordings: ${android.active.map((one) => `${one.source}${one.silenced ? ', SILENCED' : ', not silenced'}`).join(' + ') || 'none seen'}; bubble.m4a: ${inNumbers(holds)}, ${holds.sounding.toFixed(1)} s with sound`);
    await bubble('close'); await phone.open();
    need(await inCall(), 'the call has ended during the bubble’s recording');
    return { ...android, holds, arrived };
  };
  const endBubble = async () => {
    await feed.stop();
    for (const to of ['stop', 'close']) await phone.tell('bubble', { to }, undefined, 5000).catch(() => undefined);
    await phone.open(); await endCall(); // a new line to the page: the old one can have fallen silent behind the home screen
  };

  await step('Record audio without a call: the microphone hears', async () => {
    const alone = await record('recording-alone', { call: false });
    need(alone.holds.sounding > 2, `THE SETUP IS SILENT, NOT THE APP: without any call the recording has ${alone.holds.sounding.toFixed(1)} s of sound; this run says nothing about the change`);
    const silent = await record('recording-alone-nobody', { call: false, mute: true });
    need(silent.holds.sounding < 0.5, `without the speech the recording has ${silent.holds.sounding.toFixed(1)} s of sound: it is not the speech that is heard`);
  }, true);

  await step('a call runs on the phone', async () => {
    await card.onLiving('the call', startCall, { end: endCall }); await phone.picture('call');
    const { active, mode } = await recordings('call'), live = (await pc.call('calls.live')).calls;
    fact(`a call runs (${live.map((call) => call.state).join(', ') || 'the PC names none'}), Android's mode ${mode}; its microphone: ${active.map((one) => `${one.source}${one.silenced ? ', silenced' : ''}`).join(' + ') || 'none seen'}; the page got ${JSON.stringify((await asked()).at(-1))}`);
    need(active.length, 'the call has no microphone at Android');
  }, true);

  if (old) { // what the app before the change does in the same setup: said, not judged
    await step('two recordings beside the call, by the app before the change', async () => { await record('old-1'); await record('old-2'); });
    return;
  }
  let now;
  await step('Record audio beside the call, from the app’s own microphone', async () => {
    now = await record('recording-now');
    const own = now.active.filter((one) => one.source === 'VOICE_RECOGNITION');
    need(own.length === 1, `Android names ${own.length} recordings of the app's own microphone (VOICE_RECOGNITION) beside the call`);
    need(now.active.length > 1, 'the call’s own microphone is gone beside the recording');
    need(now.active.every((one) => !one.silenced), 'Android silences one of them');
    const after = await recordings('after');
    need(!after.active.some((one) => one.source === 'VOICE_RECOGNITION'), 'the app’s microphone stays open after the recording');
    need(after.active.length > 0 && after.active.every((one) => !one.silenced), 'the call has lost its microphone after the recording');
  });
  await step('a second recording in the same call', async () => {
    const again = await record('recording-again');
    need(again.active.some((one) => one.source === 'VOICE_RECOGNITION' && !one.silenced), 'the second one is not on the app’s microphone');
    need(again.holds.sounding > 2, `only ${again.holds.sounding.toFixed(1)} s of the second recording have sound`);
  });
  await step('the same beside the call with nobody speaking', async () => {
    const silent = await record('recording-nobody', { mute: true });
    need(silent.holds.sounding < 0.5, `without the speech the recording has ${silent.holds.sounding.toFixed(1)} s of sound: it is not the speech that is heard`);
  });
  await step('the speech is in the recording', async () => {
    need(now, 'there is no recording to look at');
    need(now.arrived || now.holds.sounding > 2, 'the feed reached no microphone, the call’s neither: this recording says nothing');
    need(now.holds.sounding > 2, `only ${now.holds.sounding.toFixed(1)} s of the recording have sound`);
  });
  await step('the floating bubble records beside the call', async () => {
    const one = await card.onLiving('bubble', bubbleOnce, { end: endBubble, begin: startCall });
    need(one.active.filter((each) => each.source === 'VOICE_RECOGNITION').length === 1, 'the bubble does not record with the source for a call (VOICE_RECOGNITION)');
    need(one.active.length > 1, 'the call’s own microphone is gone beside the bubble');
    need(one.active.every((each) => !each.silenced), 'Android silences one of them');
    need(one.arrived || one.holds.sounding > 2, 'the feed reached no microphone, the call’s neither: this recording says nothing');
    need(one.holds.sounding > 2, `only ${one.holds.sounding.toFixed(1)} s of the bubble's recording have sound`);
  });
}

await run(main, 60);
