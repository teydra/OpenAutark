// The proof that the voice works on a phone without a PC: a line is dictated there and stands in a chat, an agent there is called, hears a
// spoken sentence and answers it aloud, and "Hey Autark" with a request behind it, said to the locked phone, becomes a to-do there.
// Two beginnings, the same steps after them:
//   (none)        no PC anywhere: the company lives on the phone alone ("Start without a PC", own.mjs)
//   --joined      the company runs on a PC, the phone has joined it as a second one and an agent works there (join.mjs); the voice service
//                 is set up on the PC, and then the PC is switched off
// Each of them two ways:
//   --process     the runtime alone, started the way the app starts it (voice-runtime.mjs); the call goes through the same methods the
//                 app's page uses (calls.realtimeOpen, …Send, …Pull: apps/desktop/src/ui/chat/call/realtime-call.ts). No locked phone.
//   --apk <apk>   on the emulator with a microphone and a loudspeaker: tapped, spoken to and listened to (voice-phone.mjs)
// The voice service is a stand-in that knows a few sentences by their sound (voice-stand-in.mjs): it gives no text and no answer to
// anything else, and what comes back is compared with the answer it sent. So a green step means that this very sound went the whole way.
// Beside each step stands its counter-check: a room in which nobody speaks gives no line, no text and no answer, and neither does a
// sentence the service does not know, which must have arrived there: with a dead microphone that step is red.
// Not shown here: a call over the ChatGPT login (codex-live, WebRTC to a fixed address); that needs a real login.
// Owns: the sentences, the order of the steps and what must hold after each. Never: a real company, account, key or a person's voice.
// Run: node voice.mjs --out <empty folder> (--process | --apk <apk>) [--joined] [--runtime <folder with app/>, not for --apk alone]
//      --relay <services/remote-relay> --kit <what voice/kit.sh made, or VOICE_KIT> [--break sound|phone]
//      --break: to see it fail. sound: nobody speaks where somebody should; phone: the phone's runtime is ended before the steps.
//      It ends red either way; summary.txt says "red where it should be" only when the steps failed for that reason and the rest held.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { sleep, standIn } from './stand-in.mjs';
import { Office, OnProcess, OnProcessJoined } from './voice-runtime.mjs';
import { alike, bare, heardIn, HEARING_MODEL, joined, JUDGING_MODEL, judgeStandIn, LIVE_MODEL, LOUD, RATE, room, spoken, voiceStandIn, wavOf, wavSamples } from './voice-stand-in.mjs';

const [out, appRoot, apk, relay] = ['out', 'runtime', 'apk', 'relay'].map((name) => arg(name) && path.resolve(arg(name)));
const kit = path.resolve(arg('kit') ?? process.env.VOICE_KIT ?? ''), inKit = (...names) => path.join(kit, ...names);
const broken = arg('break');
const onProcess = process.argv.includes('--process'), isJoined = process.argv.includes('--joined');
if (!out || !relay || !['voice.onnx', 'sound.jar'].every((name) => existsSync(inKit(name))) || (onProcess || isJoined) && !appRoot || !onProcess && !apk || ![undefined, 'sound', 'phone'].includes(broken)) {
  console.error('usage: node voice.mjs --out <folder> (--process | --apk <apk>) [--joined] [--runtime <folder>] --relay <folder> --kit <what voice/kit.sh made> [--break sound|phone]');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };
const NOT_ARRIVED = 'did not reach the voice service';

const TEXTS = {
  dictated: 'Please buy two bottles of milk and some fresh bread.',
  asked: 'What is on my list for tomorrow morning?',
  answer: 'Tomorrow morning you have one appointment, at the dentist, at half past nine.',
  request: 'Please water the plants in the office tomorrow.',
  end: 'Mission complete.', // SpokenTurn.END_WORD: without it a locked phone sends nothing
  other: 'The train to the airport leaves from platform seven.', // nobody knows this one
};
// The name comes from the app's own test voices, which its ear surely takes (test/phoneuse/hotword/clips.txt: the words end at 1.3 s).
const NAME = { text: 'Hey Autark.', file: new URL('../../test/phoneuse/hotword/vctk-3.wav', import.meta.url), s: 1.3 };

/** Each text spoken by the test voice, as samples: without its random part, so that a sentence sounds the same in every run. */
function spokenTexts() {
  const folder = path.join(out, 'sound'); mkdirSync(folder, { recursive: true });
  return Object.fromEntries(Object.entries(TEXTS).map(([name, text]) => {
    const file = path.join(folder, `${name}.wav`);
    execFileSync(inKit('python', 'bin', 'python'), ['-m', 'piper', '-m', inKit('voice.onnx'), '--noise-scale', '0', '--noise-w', '0', '-f', file, '--', text], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 120_000 });
    return [name, wavSamples(readFileSync(file))];
  }));
}

async function main() {
  const sound = { ...spokenTexts(), name: wavSamples(readFileSync(NAME.file)).slice(0, NAME.s * RATE) }, key = `stand-in-${randomBytes(8).toString('hex')}`;
  const { WebSocket, WebSocketServer } = createRequire(path.join(relay, 'package.json'))('ws');
  const most = Math.max(...Object.keys(sound).flatMap((a, _, all) => all.filter((b) => b !== a).map((b) => alike(sound[a], sound[b]))));
  fact(`the test sentences are alike by at most ${most.toFixed(2)}; the same one counts from 0.70`);
  need(most < 0.67, 'two test sentences are too alike to be told apart');
  const service = await voiceStandIn({ WebSocketServer, key, log, sentences: [
    { text: TEXTS.dictated, samples: sound.dictated },
    { text: TEXTS.asked, samples: sound.asked, answer: { text: TEXTS.answer, samples: sound.answer } },
    { text: NAME.text, samples: sound.name }, { text: TEXTS.request, samples: sound.request }, { text: TEXTS.end, samples: sound.end },
  ] });
  const judge = await judgeStandIn({ request: TEXTS.request, log });
  cleanup.push(() => { service.close(); judge.close(); });
  const model = await standIn({ plan: () => [], log });
  cleanup.push(() => model.close());
  const office = isJoined ? await Office.open({ relay, appRoot, out, WebSocket, cleanup }) : undefined;
  const { SpokenTo, SpokenToJoined } = onProcess ? {} : await import('./voice-phone.mjs');
  const phone = onProcess ? new (office ? OnProcessJoined : OnProcess)({ WebSocket, out, appRoot, office }) : new (office ? SpokenToJoined : SpokenTo)({ apk, out, log, fact, soundJar: inKit('sound.jar'), office });
  // The loudspeaker also gives the call's own sounds, and the phone changes what passes it; the runtime alone gives the answer or nothing.
  const least = onProcess ? 0.95 : 0.7;
  const failed = new Map();
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { failed.set(title, String(error?.message ?? error)); await phone.failed?.(title).catch((gone) => log(`nothing kept: ${gone.message}`)); throw error; } }, must);
  cleanup.push(() => phone.close());
  const lines = async () => (await phone.call('messages.list', { conversationId: phone.chat, limit: 50 })).map((message) => message.body ?? '');
  const speak = (samples) => (broken === 'sound' ? room(samples.length / RATE * 1000) : joined(room(400), samples, room(400)));

  if (office) await part('a company on an office PC', () => office.start(model), true);
  await phone.begin(part, model, service, judge);
  const at = office ?? phone; // where its person sets things up
  await part('a voice service for that company', async () => {
    const pcs = (await at.call('devices.list')).filter((device) => device.status !== 'revoked' && device.kind === 'pc');
    need(pcs.length === (office ? 2 : 1), `the company has ${pcs.length} PCs, not ${office ? 'the office PC and this phone' : 'this phone alone'}`);
    const account = await at.call('accounts.add', { provider: 'compatible', label: 'Voice stand-in', apiKey: key, baseUrl: `http://127.0.0.1:${service.port}/v1` });
    const id = account.id ?? account.account?.id;
    need(id, `the voice service was not added: ${JSON.stringify(Object.keys(account))}`);
    // A key is billed per use, and only the person allows that, by a call of its own (runtime/security/person-click.ts).
    await at.asPerson('settings.update', { routing: { allowPaidFallback: true } });
    // A model counts once the catalog has it from the service's own list, a moment after the account is there.
    const listed = (who, model, what) => until(async () => (await who.call('models.list')).find((one) => one.model === model && one.available), (one) => one?.id, what, 60_000);
    const hearing = await listed(at, HEARING_MODEL, 'the voice service’s dictation in the list of models');
    await at.call('accounts.add', { provider: 'vllm', label: 'Judge stand-in', baseUrl: `http://127.0.0.1:${judge.port}/v1` });
    const judging = await listed(at, JUDGING_MODEL, 'the judge in the list of models');
    const uses = { voice: `${id}:${LIVE_MODEL}`, stt: hearing.id, decision: judging.id }, voice = { realtime: 'auto', engine: 'gpt-realtime' };
    await at.call('settings.update', { routing: uses, voice });
    if (office) {
      const same = (is, want) => Object.entries(want).every(([key, value]) => is?.[key] === value);
      await until(() => phone.call('settings.get'), (all) => same(all?.routing, { ...uses, allowPaidFallback: true }) && same(all.voice, voice), 'the phone to have the settings of the voice from the PC', 120_000);
      await listed(phone, HEARING_MODEL, 'the voice service on the phone, with what came over from the PC'); await listed(phone, JUDGING_MODEL, 'the judge on the phone');
      fact('set up on the PC, and the phone has it: the voice service with its key, the models for call, dictation and judging, and the person’s yes to paid use');
    } else fact('a company with the phone as its only PC; no meeting server; calls and dictation go to a voice service that knows a few sentences');
  }, true);
  if (office) await part('the office PC is switched off', async () => {
    fact(`the PC is off; the phone’s own PC lists: ${await office.off(phone)}`);
    await phone.alone?.();
  }, true);
  if (broken === 'phone') { await phone.end(); fact(`--break phone: ${onProcess ? 'the runtime was ended' : 'the app was stopped, and the phone’s runtime with it'}`); }

  const [called, dictated, silent, named] = ['an agent on the phone is called and answers aloud', 'a line is dictated and stands in the chat', 'nobody speaks, or somebody says what the service does not know: nothing comes back', '"Hey Autark" and a request, said to the locked phone, become a to-do there'];
  await part(called, async () => {
    const { sound: back, kinds } = await phone.talk(speak(sound.asked), 9000);
    writeFileSync(path.join(out, 'sound', 'came-back.wav'), wavOf(back));
    const { like, s, loud } = heardIn(sound.answer, back);
    need(like >= least && loud > LOUD, `in ${(back.length / RATE).toFixed(1)} s of listening nothing was the answer: at best ${like.toFixed(2)} like it, ${loud} loud; events: ${kinds.join(', ') || 'none'}; the service heard ${JSON.stringify(service.seen.calls.at(-1)?.sentences ?? [])}`);
    await until(lines, (all) => Array.isArray(all) && all.includes(TEXTS.asked) && all.includes(TEXTS.answer), 'both lines of the call in the chat', 20_000);
    fact(`called: the spoken question reached the voice service, its answer came out of the phone (${s.toFixed(1)} s, ${loud} loud of 32768, ${like.toFixed(2)} like it), and both lines stand in the chat`);
  });

  await part(dictated, async () => {
    const text = await phone.dictate(speak(sound.dictated));
    need(text === TEXTS.dictated, `the dictation came back as ${JSON.stringify(text)}; the service heard ${JSON.stringify(service.seen.dictated)}`);
    await until(lines, (all) => Array.isArray(all) && all.includes(TEXTS.dictated), 'the dictated line in the chat', 20_000);
    fact('dictated: the recording became its text, and the line stands in the chat');
  });

  await part(silent, async () => {
    const before = (await lines()).length;
    for (const [what, samples, loud] of [['a quiet room', room(4000)], ['another sentence', speak(sound.other), true]]) {
      const { sound: back } = await phone.talk(samples, 4000), inCall = service.seen.calls.at(-1)?.sentences ?? [];
      const like = alike(sound.answer, back);
      need(onProcess ? !back.length : like < least, `after ${what} something came back that is ${like.toFixed(2)} like the answer`);
      const sent = service.seen.dictated.length, text = await phone.dictate(samples), dictated = service.seen.dictated.slice(sent);
      need(!text, `${what} was dictated as ${JSON.stringify(text)}`);
      // Silence proves something only where sound would have come through.
      if (loud) for (const [where, heard] of [['call', inCall], ['dictation', dictated]]) need(heard.some((one) => one.loud > 300 && one.s > sound.other.length / RATE / 2 && !one.text), `${what} ${NOT_ARRIVED} by ${where}: ${JSON.stringify(heard)}`);
    }
    const after = await lines();
    need(!after.slice(before).some((line) => Object.values(TEXTS).includes(line)), 'a line nobody said stands in the chat');
    fact('a quiet room, and an unknown sentence that reached the voice service by call and by dictation: no answer, no text, no line in the chat');
  });

  // Throwaway (ci/phone-voice-16): the microphone of a call with a loudspeaker behind it (old) and without (new), on one phone in one run.
  if (!onProcess && !broken) await part('compared: a call\'s microphone with a loudspeaker behind it and without', async () => {
    const { look, shell } = await import('./emulator-page.mjs');
    // Every graph the call opens is noted: the rate it was asked for, the rate it reports, and whether it has a loudspeaker.
    const way = (name) => phone.page.eval(`(() => { const real = window.realAudioContext ??= window.AudioContext; window.sinksDropped = 0; window.graphs = [];
      window.AudioContext = class extends real { constructor(options = {}) {
        const { sinkId, ...rest } = options, drop = ${name === 'old'} && sinkId; if (drop) window.sinksDropped++;
        super(drop ? rest : options);
        window.graphs.push({ asked: options.sampleRate ?? null, rate: this.sampleRate, microphone: Boolean(sinkId), sinkless: this.sinkId?.type === 'none' });
      } }; })()`);
    // The question as it would sound at another speed, length and pitch together, which is what a wrong rate does to it.
    const atSpeed = (samples, speed) => Int16Array.from({ length: Math.floor(samples.length / speed) }, (_, i) => samples[Math.floor(i * speed)]);
    const speeds = [0.5, 0.67, 0.92, 0.96, 0.98, 1, 1.02, 1.04, 1.088, 1.5, 2].map((speed) => ({ speed, samples: atSpeed(sound.asked, speed) }));
    const saidS = spoken(sound.asked).length / RATE;
    const mark = (text) => shell(`log -t autark-compare '${text}'`);
    await shell('logcat -G 16M');
    const rows = [];
    for (let at = 0; at < 20; at++) {
      const name = at % 2 ? 'new' : 'old', row = { call: at + 1, way: name }, before = service.seen.calls.length, sentences = service.seen.samples.length;
      rows.push(row);
      try {
        await phone.inTheChat(); await way(name); await mark(`call ${at + 1} ${name}`);
        const { sound: back } = await phone.talk(speak(sound.asked), 8000), { like, loud } = heardIn(sound.answer, back);
        Object.assign(row, { answerLike: Number(like.toFixed(2)), answerLoud: loud, dropped: await phone.page.eval('window.sinksDropped'), graphs: await phone.page.eval('window.graphs') });
      } catch (error) { row.fault = String(error?.message ?? error).slice(0, 200); }
      const seen = service.seen.calls.length > before ? service.seen.calls.at(-1) : undefined;
      Object.assign(row, seen && { ms: seen.ms, loudMs: seen.loudMs, answered: seen.answered, text: seen.sentences.map(({ text }) => text).join(' | ') });
      const heard = service.seen.samples.slice(sentences).sort((a, b) => b.length - a.length)[0];
      if (heard) {
        const all = speeds.map(({ speed, samples }) => ({ speed, like: Number(alike(samples, heard).toFixed(3)) })), best = all.reduce((a, b) => (b.like > a.like ? b : a));
        Object.assign(row, { saidS: Number(saidS.toFixed(2)), heardS: Number((spoken(heard).length / RATE).toFixed(2)), speed: best.speed, speedLike: best.like, likeAtOne: all.find(({ speed }) => speed === 1).like });
        writeFileSync(path.join(out, 'sound', `compared-${at + 1}-${name}.wav`), wavOf(heard));
      }
      log(`   compared: ${JSON.stringify(row)}`);
    }
    const alone = { old: { moved: 0, stood: 0 }, new: { moved: 0, stood: 0 } }, stood = [];
    await phone.page.eval('void (window.AudioContext = window.realAudioContext)');
    for (let at = 0; at < 100; at++) {
      const name = at % 2 ? 'new' : 'old';
      await mark(`graph ${at + 1} ${name}`);
      const is = await phone.page.eval(`(async () => {
        const wait = (ms) => new Promise((done) => setTimeout(done, ms)), context = new AudioContext(${name === 'new' ? `{ sinkId: { type: 'none' } }` : ''});
        const from = performance.now();
        await context.audioWorklet.addModule('pcm-worklet.js');
        const ready = Math.round(performance.now() - from), node = new AudioWorkletNode(context, 'workforce-pcm-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { blockFrames: 4096 } });
        node.connect(context.destination);
        await Promise.race([context.resume(), wait(600)]); await wait(300);
        const began = context.currentTime; await wait(500);
        const moved = context.currentTime - began, state = context.state;
        await Promise.race([context.close(), wait(1000)]);
        return { ready, moved, state, rate: context.sampleRate };
      })()`);
      alone[name][is.moved > 0.1 ? 'moved' : 'stood']++; (alone[name].rates ??= {})[is.rate] = (alone[name].rates[is.rate] ?? 0) + 1;
      if (is.moved <= 0.1) stood.push({ graph: at + 1, way: name, ...is });
    }
    await mark('end');
    const told = (await look("logcat -d -v time | grep -E 'autark-compare|already started|AudioContext encountered|AAudioStream_requestSt|AAudioStream_openStream|setCommunicationRouteForClient'")).split('\n');
    writeFileSync(path.join(out, 'compare-log.txt'), told.join('\n'));
    let here; const refused = {};
    for (const line of told) { const at = /autark-compare\S*\s*:? *(.*)$/.exec(line)?.[1]; if (at) here = at; else if (/already started|AudioContext encountered/.test(line) && here) refused[here] = (refused[here] ?? 0) + 1; }
    writeFileSync(path.join(out, 'compare.json'), JSON.stringify({ rows, alone, stood, refused }, null, 1));
    const deaf = (name) => rows.filter((row) => row.way === name && !(row.loudMs > 500)), mute = (name) => rows.filter((row) => row.way === name && row.answered && !(row.answerLike >= least));
    for (const name of ['old', 'new']) fact(`compared, ${name} way: ${deaf(name).length} of 10 calls heard nothing (ms at the service: ${rows.filter((row) => row.way === name).map((row) => row.ms ?? row.fault).join(', ')}); ${mute(name).length} answered without a sound; of 50 graphs opened alone ${alone[name].stood} stood still`);
    for (const name of ['old', 'new']) { const of = rows.filter((row) => row.way === name && row.speed);
      fact(`compared, ${name} way, the sound at the service: said ${saidS.toFixed(2)} s, arrived ${of.map((row) => row.heardS).join(', ')} s; speed ${of.map((row) => row.speed).join(', ')} (${of.map((row) => row.speedLike).join(', ')} like it); understood ${of.filter((row) => row.text === TEXTS.asked).length} of ${of.length}; the microphone's graph ran at ${[...new Set(rows.filter((row) => row.way === name).flatMap((row) => row.graphs ?? []).filter((one) => one.microphone).map((one) => `${one.rate} Hz, sinkless ${one.sinkless}, asked ${one.asked}`))].join(' and ')}; alone ${JSON.stringify(alone[name].rates)}`); }
    fact(`compared, what Android refused: ${JSON.stringify(refused)}`);
    need(rows.filter((row) => row.way === 'old').every((row) => row.dropped > 0), 'an old call did not run the old way');
    need(!deaf('new').length && !alone.new.stood, 'the new way failed too');
  });
  if (!onProcess) await part(named, async () => {
    const todos = async () => (await phone.call('tasks.list', { limit: 200 })).filter((task) => JSON.stringify(task).includes(bare(TEXTS.request)));
    await phone.locked();
    if (broken === 'phone') await phone.end();
    // The same request without the name first: the phone listens, and leaves it alone.
    const pause = room(400), request = joined(sound.request, pause, sound.end), heard = service.seen.dictated.length;
    await phone.speak(speak(request)); await sleep(25_000);
    need(service.seen.dictated.length === heard && !(await todos()).length, 'words without the name left the locked phone');
    await phone.speak(speak(joined(sound.name, pause, request)));
    const [task] = await until(todos, (all) => all?.length > 0, 'the to-do from the locked phone', 60_000, 1000);
    need(JSON.stringify(task).includes('Sent from the locked phone'), `the to-do does not say where it comes from: ${JSON.stringify(task).slice(0, 600)}`);
    fact(`"Hey Autark" to the locked phone: the request stands as to-do ${task.id} on the phone's own PC, marked as sent from the locked phone; the same request without the name left it alone`);
  });

  // Broken on purpose: without sound the call still reaches the service, which knows nothing, while a dictation without speech is sent to
  // nobody (apps/desktop/src/shared/voice/voiced.ts); without the runtime nothing reaches it.
  const reached = [service.seen.calls.length > 0, service.seen.dictated.length > 0];
  const works = [called, dictated, ...(onProcess ? [] : [named])].every((title) => failed.has(title));
  const as = { sound: works && failed.get(silent)?.includes(NOT_ARRIVED) && reached[0] && !reached[1], phone: works && failed.has(silent) && !reached.some(Boolean) };
  if (broken) fact(as[broken] ? `--break ${broken}: red where it should be` : `--break ${broken}: NOT as it should be; failed: ${[...failed].join('; ') || 'nothing'}; the service was reached by a call: ${reached[0]}, by a dictation: ${reached[1]}`);
}

await run(main, 66);
