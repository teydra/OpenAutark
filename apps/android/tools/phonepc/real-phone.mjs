// The proof of a recording beside a call on a phone somebody uses: the test app beside the person's own Autark, a throwaway company on
// this PC, a call in which only our two voices speak – the "person" from this PC's speakers, the agent from the phone's own – and four
// takes: in the chat, in the floating bubble, one that a dictation ends, one with the screen locked. The rooms' sound is real, so
// nothing is fed into anything.
// The phone stays as it was: everything this changes is read and written down first (restore.json) and put back at the end, also when a
// step fails or this is broken off; `--restore` does it later if this PC itself went down.
// Owns: the order of the steps, what must hold, and leaving nothing behind. Never: is root on the phone, looks at its screen or at another
// app's log, touches the person's own Autark, opens a lock, or runs without being told which phone.
// Run: node real-phone.mjs --serial <adb serial> --runtime <folder with app/> --relay <services/remote-relay> --out <new folder> --apk <phonepc.apk>
//      [--adb <folder of adb>] [--sink <PulseAudio sink of an emulator's microphone>] | --restore --serial <serial> --out <that folder>
//      | --pc-only --runtime … --relay … --out …: the throwaway company, the voice and the agent's ears on this PC; no phone, no adb, no sound

import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { soundCard, withoutCard } from './card.mjs';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { adb, APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { measure, RATE, said, soundsSince, wavSamples } from './sound.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const serial = arg('serial'), sink = arg('sink'), restoring = process.argv.includes('--restore'), pcOnly = process.argv.includes('--pc-only');
const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if ((!pcOnly && (!serial || serial.startsWith('--'))) || !out || (!restoring && (!appRoot || !relayDir || (!pcOnly && !apk)))) { console.error('usage: node real-phone.mjs --serial <adb serial> --runtime <folder> --relay <folder> --out <new folder> --apk <apk>\nThe serial has no default: name the phone.'); process.exit(2); }
process.env.ANDROID_SERIAL = pcOnly ? 'none' : serial; // every adb call of this process, and of nothing else
if (arg('adb')) process.env.PATH = `${arg('adb')}${path.delimiter}${process.env.PATH}`;

const { log, fact, step, cleanup, run, end } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };
const USE = `${APP}/com.teydralab.autark.android.phoneuse.UseService`;
const PERSON = 'Good morning. This is the voice of the call. The blue boat leaves the harbour at seven, and nine people are on board.';
const AGENT = 'Thank you, I hear you well. Fourteen green lamps are burning in the old town tonight, and the last train goes at eleven.';
const NOTICE = 'Another recording took the microphone.'; // ui/lib/phone-audio.ts
const BOOK = path.join(out, 'restore.json');

// ---- the phone as it was -----------------------------------------------------------------------------------------------------------------

const SETTINGS = ['enabled_accessibility_services', 'accessibility_enabled'];
/** Nothing here writes these; they are compared, because they are what the app could take over. */
const WATCHED = ['assistant', 'voice_interaction_service', 'default_input_method', 'enabled_input_methods', 'enabled_notification_listeners'];
const setting = (name) => shell(`settings get secure ${name}`);
const volume = async (stream) => { const [, now, , most] = /volume is (\d+) in range \[(\d+)\.\.(\d+)\]/.exec(await look(`cmd media_session volume --stream ${stream} --get`)) ?? []; return now === undefined ? undefined : { now: Number(now), most: Number(most) }; };

async function before() {
  const book = { serial, settings: {}, watched: {}, volumes: {}, ports: [] };
  for (const name of SETTINGS) book.settings[name] = await setting(name);
  for (const name of WATCHED) book.watched[name] = await setting(name);
  for (const stream of [0, 3]) book.volumes[stream] = (await volume(stream))?.now;
  return book;
}
const keep = (book) => writeFileSync(BOOK, JSON.stringify(book, null, 1));

/** Puts everything back and says what differs. Each step by itself and up to three times: one that fails must not keep the others from it. */
async function restore(book, forwards = []) {
  need(book.serial === serial, `restore.json is of another phone (${book.serial})`);
  const left = [];
  const back = async (what, work) => {
    for (let go = 1; ; go += 1) {
      try { await work(); return; } catch (error) { if (go === 3) { left.push(`${what}: ${clip(error.message, 160)}`); return; } await sleep(4000); }
    }
  };
  for (const [name, value] of Object.entries(book.settings)) await back(`the setting ${name}`, async () => {
    await shell(value === 'null' ? `settings delete secure ${name}` : `settings put secure ${name} '${value}'`);
    const now = await setting(name); need(now === value, 'it does not take its old value');
  });
  await back('the test app', async () => { if ((await shell(`pm list packages ${APP}`)).includes(APP)) await adb('uninstall', APP); need(!(await shell(`pm list packages ${APP}`)).includes(APP), 'it is still there'); });
  for (const [stream, value] of Object.entries(book.volumes)) if (value !== undefined && value !== null) await back(`the volume ${stream}`, async () => { await shell(`cmd media_session volume --stream ${stream} --set ${value}`); });
  for (const port of book.ports) await back(`the way from the phone's port ${port}`, async () => { if ((await adb('reverse', '--list')).includes(`tcp:${port} `)) await adb('reverse', '--remove', `tcp:${port}`); });
  for (const port of forwards) await adb('forward', '--remove', `tcp:${port}`).catch(() => undefined); // this PC's side
  await back('the look afterwards', async () => {
    const files = await look(`ls -d /sdcard/Android/data/${APP} /sdcard/Android/media/${APP} 2>/dev/null`);
    if (files) left.push(`files: ${files}`);
    for (const [name, value] of Object.entries({ ...book.settings, ...book.watched })) { const now = await setting(name); if (now !== value) left.push(`the setting ${name} is another one than before`); }
  });
  fact(left.length ? `FAILED: NOT AS BEFORE ON THE PHONE: ${left.join('; ')}. Again with: --restore --serial ${serial} --out "${out}"` : 'the phone is as before: the test app and its files are gone, its settings, volumes and ports as they were');
  return left.length === 0;
}

/** The phone of the emulator proofs without everything only an emulator may be done to. */
class RealPhone extends EmulatorPhone {
  constructor(options) { super(options); this.told = (Math.floor(Date.now() / 1000) % 1_000_000) * 1000; this.forwards = []; } // numbers no older line in the phone's log has
  async asRoot() { throw new Error('never root on a phone somebody uses'); }
  async noForeignDialogs() { throw new Error('never another app’s end on a phone somebody uses'); }
  async uninstall() { throw new Error('restore() does that'); }
  async install(file, modelPort, book) {
    this.modelPort = modelPort; this.cablePort = await this.cable.listen();
    const taken = await adb('reverse', '--list');
    for (const port of [this.relayPort, modelPort]) need(!taken.includes(`tcp:${port} `), `the phone's port ${port} leads somewhere already; start again`);
    book.ports = [this.relayPort, modelPort]; keep(book);
    await this.ways();
    await adb('install', file);
    for (const right of ['POST_NOTIFICATIONS', 'RECORD_AUDIO']) await shell(`pm grant ${APP} android.permission.${right}`);
  }
  async open() { await super.open(); if (this.page) this.forwards.push(this.page.port); }
  /** Only what the app's own page draws. */
  async picture(name) {
    try { writeFileSync(path.join(out, `${String(++this.pictures).padStart(2, '0')}-${name}.png`), Buffer.from((await this.page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } catch (error) { log(`no picture ${name}: ${error.message}`); }
  }
  async failed(title) { await this.picture(`failed-${title.replace(/[^a-z]+/gi, '-').toLowerCase().slice(0, 40)}`); log(clip(await this.page?.text().catch((error) => error.message) ?? 'no page', 1500)); }
  async close() { this.page?.close(); this.cable.close(); }
}

// ---- the voices --------------------------------------------------------------------------------------------------------------------------

const file = promisify(execFile), windows = process.platform === 'win32';
const speech = path.join(out, 'person.wav');
function makeSpeech() {
  if (windows) execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $en = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1; if ($en) { $s.SelectVoice($en.VoiceInfo.Name) }; $s.SetOutputToWaveFile('${speech.replaceAll("'", "''")}'); $s.Speak('${PERSON}'); $s.Dispose()`]);
  else execFileSync('espeak-ng', ['-s', '140', '-w', speech, PERSON]);
  return wavSamples(readFileSync(speech)).length / RATE;
}
let long = 0;
/** The person speaks once, from this PC's speakers (an emulator: into the sink that is its microphone); from when to when. */
async function say() {
  if (windows) await file('powershell.exe', ['-NoProfile', '-Command', `(New-Object System.Media.SoundPlayer '${speech.replaceAll("'", "''")}').PlaySync()`]);
  else await file('paplay', [...(sink ? [`--device=${sink}`] : []), speech]);
  const to = Date.now(); return { from: to - long * 1000, to };
}

/** The runtime on this PC sees none of its person's logins, keys or programs. */
function bareEnvironment() {
  const home = path.join(out, 'home'); mkdirSync(home, { recursive: true });
  if (!windows) return { PATH: process.env.PATH, HOME: home, LANG: 'C.UTF-8' };
  const system = process.env.SystemRoot ?? 'C:\\Windows', kept = Object.fromEntries(['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS'].filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  const temp = path.join(home, 'tmp'); mkdirSync(temp, { recursive: true });
  return { ...kept, TEMP: temp, TMP: temp, PATH: `${path.dirname(process.execPath)};${system}\\System32;${system}`, USERPROFILE: home, HOME: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local') };
}

// ---- the proof ---------------------------------------------------------------------------------------------------------------------------

/** The phone is there, unlocked and free, and holds nothing of ours: else nothing is done to it. What stands on it goes into the book. */
async function readyPhone(book) {
  need(await adb('get-state') === 'device', 'that phone does not answer');
  need(!(await shell(`pm list packages ${APP}`)).includes(APP), 'the test app is on that phone already, and it is not this run’s');
  need(/mWakefulness=Awake/.test(await look('dumpsys power')), 'the phone’s screen is off: its person unlocks it first');
  need(!/^\s*showing=true/m.test(await look('dumpsys window policy')), 'the phone is locked: its person unlocks it first');
  need(!/Actual mode\s*=\s*MODE_(?!NORMAL)/.test(await look('dumpsys audio')), 'somebody is on the phone, or it rings');
  Object.assign(book, await before()); keep(book);
}

async function main() {
  need(!existsSync(BOOK), `${out} holds an earlier run: take a new folder (or --restore)`);
  const book = { serial, settings: {}, watched: {}, volumes: {}, ports: [] }, began = Date.now();
  if (!pcOnly) await readyPhone(book);
  let phone, call, chat;
  cleanup.push(() => rmSync(path.join(out, 'home'), { recursive: true, force: true }), () => rmSync(path.join(out, 'pc'), { recursive: true, force: true })); // the throwaway company with its keys
  if (!pcOnly) cleanup.push(async () => { const good = await restore(book, phone?.forwards); fact(`the phone was occupied for ${((Date.now() - began) / 60_000).toFixed(1)} minutes`); if (!good) process.exitCode = 1; });
  long = makeSpeech();

  const relay = await meetingServer(relayDir); cleanup.push(() => relay.child.kill());
  phone = new RealPhone({ apk, out, log, fact, until, relayPort: relay.port }); cleanup.push(() => phone.close());
  /** What the agent's ears got: every request for words, with the sound in it. */
  const ears = [];
  const model = await standIn({ log, plan: () => [], says: () => AGENT, hears: (body) => {
    const at = body.indexOf('RIFF', 0, 'latin1'); let holds;
    try { holds = measure(wavSamples(body.subarray(at))); } catch (error) { log(`a request for words without a WAV: ${error.message}`); return ''; }
    ears.push({ at: Date.now(), ...holds }); log(`the agent's ears got ${said(holds)}, ${holds.sounding.toFixed(1)} s with sound`);
    return holds.sounding > 1 ? `${PERSON} CHAT=${chat} WORKDIR=none` : '';
  } });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out, base: bareEnvironment() }); cleanup.push(() => pc.stop(true));

  await step('the throwaway company on this PC', async () => {
    await pc.start(); call = pc.call;
    need((await useStandIn(call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
    await until(() => call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
    chat = (await call('chats.create', { title: 'Manager', agentIds: [(await call('agents.list')).find((agent) => agent.template === 'manager').id] })).id;
  }, true);
  /** What the phone would send: the voice as a file to the agent's ears, and the words as a turn. */
  const onlyThisPc = () => step('the voice, the ears and one turn, all on this PC', async () => {
    const heard = await (await fetch(`http://127.0.0.1:${model.port}/v1/audio/transcriptions`, { method: 'POST', body: readFileSync(speech) })).json();
    need(heard.text?.startsWith(PERSON), `the ears gave ${JSON.stringify(heard)}`);
    const turns = model.seen.turns.length; await call('messages.send', { conversationId: chat, body: heard.text });
    await until(() => model.seen.turns.length, (count) => count > turns, 'the agent to get the words', 60_000);
    const answered = await until(async () => JSON.stringify(await call('messages.list', { conversationId: chat, limit: 50 })), (text) => text.includes('Fourteen green lamps'), 'the agent’s answer in the chat', 60_000);
    fact(`this PC alone: the voice is ${long.toFixed(1)} s, ${said(ears.at(-1))}; the agent got the words and answered (${answered.length} characters in the chat)`);
  });

  if (pcOnly) { await onlyThisPc(); return; }
  await step('the test app, paired, in its chat', async () => {
    await phone.install(apk, model.port, book);
    await phone.pair(pc);
    need(phone.withPage, 'the phone’s WebView is too old for Autark’s page');
    await phone.open(); await phone.tell('awake', { to: 'on' });
    await until(() => phone.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page', 90_000);
    await phone.page.go(`#/chat/${chat}`);
    await until(() => phone.page.eval(`location.hash.startsWith('#/chat/${chat}') && !!document.querySelector('button.call-start')`), (on) => on === true, 'the chat with its Call button', 60_000);
    for (const stream of [0, 3]) { const one = await volume(stream); if (one) await shell(`cmd media_session volume --stream ${stream} --set ${Math.round(one.most * 0.7)}`); }
  }, true);

  const card = sink ? soundCard({ log, fact }) : withoutCard(); cleanup.push(() => card.stop()); // only an emulator's card dies
  const inCall = () => phone.page.eval(`!!document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')`);
  /** What sounds on the phone now, by Android's own list. */
  const players = async () => (await look("dumpsys audio | grep 'AudioPlaybackConfiguration' | grep 'state:started'")).split('\n').map((line) => /piid:(\d+)/.exec(line)?.[1]).filter(Boolean);
  const microphones = async () => {
    const uid = /uid:(\d+)/.exec(await shell(`pm list packages -U ${APP}`))?.[1], text = await look('dumpsys audio'), seen = new Map();
    for (const line of text.slice(Math.max(0, text.indexOf('RecordActivityMonitor'))).split('\n')) {
      const session = /session:(\d+)/.exec(line)?.[1], source = /source client=(\w+)/.exec(line)?.[1];
      if (session && source && line.includes(`uid:${uid}`) && !/rec (?:start|stop|update|release)/.test(line) && !seen.has(session)) seen.set(session, `${source}${/silenced:true/.test(line) ? ' SILENCED' : ''}`);
    }
    return [...seen.values()];
  };
  /** The person says the sentence, the agent gets it and answers aloud: when each of them spoke, and what the ears got. */
  const talk = async (name) => {
    const turns = model.seen.turns.length, got = ears.length, resting = new Set(await players()), person = await say();
    await until(() => model.seen.turns.length, (count) => count > turns, `the agent to get what was said (${name})`, 45_000, 200);
    const speaks = async () => (await players()).filter((one) => !resting.has(one));
    const spoken = await until(speaks, (list) => list?.length > 0, `the phone to speak the answer (${name})`, 30_000, 200), from = Date.now();
    await until(speaks, (list) => Array.isArray(list) && !list.some((one) => spoken.includes(one)), 'the answer to end', 45_000, 300);
    const heard = ears.slice(got).filter((one) => one.sounding > 1).at(-1);
    fact(`${name}: the agent got the person's words (${heard ? `${heard.sounding.toFixed(1)} s with sound` : 'no sound noted'}) and answered aloud for ${((Date.now() - from) / 1000).toFixed(1)} s`);
    return { person, agent: { from, to: Date.now() } };
  };
  const shrink = async () => { if (await phone.page.eval(`!!document.querySelector('[aria-label="Shrink the call"]')`)) { await phone.tap('button', 'Shrink the call'); await until(() => phone.page.eval(`!document.querySelector('[aria-label="Shrink the call"]')`), (gone) => gone === true, 'the call to shrink', 10_000); } };

  /** One take in the chat. `during` runs while it records and may end it itself (`ends`); the times in it become places in the file, whose end is the moment it stopped. */
  const take = async (name, during, { ends = false, stop } = {}) => {
    need(await inCall(), 'the call has ended'); await shrink();
    const since = Date.now();
    await phone.tap('button', 'Add'); await phone.tap('menuitem', 'Record audio');
    await until(() => phone.page.eval(`document.querySelector('.record-bar .record-clock')?.textContent ?? ''`), (text) => /\d:\d\d/.test(text), 'the take to run', 40_000);
    const started = Date.now(); await sleep(3500);
    const open = await microphones(), seen = await during() ?? {};
    let ended = Date.now();
    if (stop) { await stop(); ended = Date.now(); } else if (!ends) { await phone.touch(() => phone.page.spot('.record-bar .record-primary'), 'Stop'); ended = Date.now() - 200; }
    else ended = seen.ended;
    const [found] = await until(() => soundsSince(path.join(out, 'pc'), since, 'wav').filter((one) => one.size > 32_000 * 3), (list) => list?.length > 0, `the file of ${name} at the PC`, 60_000);
    const kept = path.join(out, `${name}.wav`); copyFileSync(found.file, kept);
    const samples = wavSamples(readFileSync(kept)), at = (time) => samples.length / RATE - (ended - time) / 1000;
    fact(`${name}.wav: ${said(measure(samples))}; it ran ${((ended - started) / 1000).toFixed(1)} s; the app's microphones meanwhile: ${open.join(' + ') || 'none seen'}`);
    return { samples, at, seen, started, ended, open, kept };
  };
  /** Both voices stand out from the stretch in which nobody spoke, and neither lies in zeros. */
  const holdsBoth = (name, { samples, at, seen, started }) => {
    const quiet = measure(samples, at(started) + 0.7, at(started) + 3), floor = Math.max(0.003, quiet.loud * 2.5);
    const parts = Object.fromEntries(['person', 'agent'].map((who) => [who, measure(samples, at(seen[who].from) + 0.3, at(seen[who].to) - 0.3)]));
    fact(`${name}: nobody speaks: loud part ${quiet.loud.toFixed(4)} | the person: ${said(parts.person)} | the agent: ${said(parts.agent)} | before the change the whole file had 96.9 % exact zeros`);
    for (const [who, one] of Object.entries(parts)) need(one.loud > floor && one.zeros < 0.6, `the ${who}'s voice is not in it`);
  };

  const startCall = async () => {
    await phone.touch(() => phone.page.spot('button.call-start'), 'the chat’s Call'); await phone.touch(() => phone.page.spot('button.call-main'), 'the main button of the call sheet');
    await until(inCall, (on) => on === true, 'the call', 60_000); await sleep(3000);
  };
  /** Only an emulator comes here: what its dead sound card spoiled is ended, whatever it was. */
  const tidy = async () => {
    await shell('input keyevent WAKEUP; wm dismiss-keyguard'); await phone.tell('awake', { to: 'on' }).catch(() => undefined);
    for (const to of ['stop', 'close']) await phone.tell('bubble', { to }, undefined, 5000).catch(() => undefined);
    await phone.launch(); await sleep(1500);
    await phone.page.eval(`void (document.querySelector('.record-bar .record-primary')?.click(), document.querySelector('[aria-label="Stop dictation"]')?.click())`); await sleep(2500);
    await phone.page.eval(`void document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')?.click()`);
    await until(inCall, (on) => on === false, 'the spoiled call to end', 30_000); await sleep(1500);
  };
  const onCard = (what, work) => card.onLiving(what, work, { end: tidy, begin: startCall });

  await step('a call runs, the agent hears and answers', async () => {
    await card.onLiving('the call', async () => { await startCall(); await phone.picture('call'); await talk('before any take'); }, { end: tidy });
  }, true);

  await step('(a, b) a take in the chat: the agent hears and answers beside it, and both voices are in it', () => onCard('chat', async () => {
    const one = await take('chat', () => talk('(a) while the take runs'));
    need(one.open.includes('VOICE_RECOGNITION'), 'the take is not on the app’s own microphone');
    holdsBoth('(b) chat.wav', one);
  }));
  await step('(a) after the take the agent still hears and answers', () => onCard('after the take', () => talk('(a) after the take')));

  await step('(b) a take in the floating bubble', () => onCard('bubble', async () => {
    await phone.tell('agree');
    const others = book.settings.enabled_accessibility_services.split(':').filter((one) => one && one !== 'null');
    await shell(`settings put secure enabled_accessibility_services '${[...others, USE].join(':')}'; settings put secure accessibility_enabled 1`);
    await until(() => phone.tell('bubble', { to: 'there' }, undefined, 5000), (text) => /^there/.test(text), 'the bubble', 30_000, 1000);
    await shell('input keyevent HOME'); await sleep(2500);
    const since = Date.now();
    await phone.tell('bubble', { to: 'open' }); await sleep(1500); await phone.tell('bubble', { to: 'record' });
    const started = Date.now(); await sleep(3500);
    const open = await microphones(), seen = await talk('(a) while the bubble records');
    await phone.tell('bubble', { to: 'stop' }); const ended = Date.now(); await sleep(1500); await phone.tell('bubble', { to: 'send' });
    const [found] = await until(() => soundsSince(path.join(out, 'pc'), since, 'm4a'), (list) => list?.length > 0, 'the bubble’s file at the PC', 60_000);
    const kept = path.join(out, 'bubble.m4a'); copyFileSync(found.file, kept);
    await phone.tell('bubble', { to: 'close' }); await phone.launch(); await sleep(1500);
    // the app's own page reads the file, as it does when a person plays it
    const pcm = Buffer.from(await phone.page.eval(`(async () => { const bytes = Uint8Array.from(atob('${readFileSync(kept).toString('base64')}'), (one) => one.charCodeAt(0)); const heard = (await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(bytes.buffer)).getChannelData(0); const out = Int16Array.from(heard, (one) => Math.max(-32768, Math.min(32767, Math.round(one * 32768)))), raw = new Uint8Array(out.buffer); let text = ''; for (let at = 0; at < raw.length; at += 8192) text += String.fromCharCode(...raw.subarray(at, at + 8192)); return btoa(text); })()`), 'base64');
    const samples = new Int16Array(new Uint8Array(pcm).buffer);
    fact(`bubble.m4a: ${said(measure(samples))}; it ran ${((ended - started) / 1000).toFixed(1)} s; the app's microphones meanwhile: ${open.join(' + ') || 'none seen'}`);
    holdsBoth('(b) bubble.m4a', { samples, at: (time) => samples.length / RATE - (ended - time) / 1000, seen, started });
  }));

  await step('(d) a dictation ends the take with its notice, and its file plays', () => onCard('dictation', async () => {
    let told = false;
    const one = await take('dictation', async () => {
      const person = await say(); await sleep(500);
      const ended = Date.now(); await phone.tap('button', 'Dictate');
      await until(() => phone.page.text(), (text) => text?.includes?.(NOTICE), `the notice "${NOTICE}"`, 15_000, 150); told = true;
      return { person, ended };
    }, { ends: true });
    await phone.picture('dictation-took-the-take');
    const words = measure(one.samples, one.at(one.seen.person.from), one.at(one.seen.person.to));
    need(told && words.loud > 0.003, 'the person’s voice is not in the take that ended');
    const played = await phone.page.eval(`(async () => { const one = new Audio('data:audio/wav;base64,${readFileSync(one.kept).toString('base64')}'); one.volume = 0; one.playbackRate = 4; const over = new Promise((done, fail) => { one.onended = done; one.onerror = () => fail(new Error('it does not play')); setTimeout(() => fail(new Error('it did not come to its end')), 30000); }); await one.play(); await over; return one.duration; })()`);
    fact(`(d) the notice came and the take's file plays to its end in the app's page: ${played.toFixed(1)} s; the person's part: ${said(words)}`);
    await phone.tap('button', 'Stop dictation').catch((error) => log(`the dictation: ${error.message}`)); await sleep(3000);
  }));

  await step('(c) the screen is locked for 30 s of a take', () => onCard('locked', async () => {
    const one = await take('locked', async () => {
      await phone.tell('awake', { to: 'off' }); await shell('input keyevent 223');
      const from = Date.now(); await sleep(1500);
      const dark = /mWakefulness=(\w+)/.exec(await look('dumpsys power'))?.[1]; need(dark && dark !== 'Awake', 'the screen did not go off');
      while (Date.now() - from < 30_000) await say();
      const locked = /^\s*showing=(\w+)/m.exec(await look('dumpsys window policy'))?.[1];
      return { from, to: Date.now(), dark, locked };
    }, { stop: () => phone.page.eval(`void document.querySelector('.record-bar .record-primary').click()`) });
    const { from, to, dark, locked } = one.seen, long = one.samples.length / RATE, ran = (one.ended - one.started) / 1000;
    const inside = measure(one.samples, one.at(from), one.at(to)), fives = [];
    for (let at = one.at(from); at + 5 <= one.at(to); at += 5) fives.push(measure(one.samples, at, at + 5).loud);
    fact(`(c) the phone ${dark}, locked ${locked ?? 'unknown'}, for ${((to - from) / 1000).toFixed(0)} s: ${said(inside)}; loud part of each 5 s: ${fives.map((loud) => loud.toFixed(3)).join(' ')}; the file is ${long.toFixed(1)} s of ${ran.toFixed(1)} s`);
    need(Math.abs(long - ran) < 3, 'the file is shorter than the take ran'); need(inside.hole < 3, `a hole of ${inside.hole.toFixed(1)} s`); need(fives.every((loud) => loud > 0.003), 'a stretch without the voice');
  }));

  await phone.page.eval(`void document.querySelector('[aria-label="End voice"], [aria-label="Hang up"]')?.click()`).catch(() => undefined);
  fact(`the words to look for: person "${PERSON}" agent "${AGENT}"`);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => { fact('FAILED: broken off'); void end(1); });
if (restoring) { const good = await restore(JSON.parse(readFileSync(BOOK, 'utf8'))).catch((error) => { console.error(error.message); return false; }); process.exit(good ? 0 : 1); }
await run(main, sink ? 45 : 14);
