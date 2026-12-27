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
// The voice comes two ways: from a service with a key, over a socket (gpt-realtime), or, with --live, from the person's ChatGPT login
// (codex-live, WebRTC). There the login is set up on the PC and travels to the phone, the other end is a real browser (live-stand-in.mjs),
// and the runtime and the app are copies that lead to it (voice/live-apk.sh). Two steps more belong to it: a second question in the same
// call, and what the person sees and hears once that login has run out or the service is gone. ChatGPT itself takes no part.
// Owns: the sentences, the order of the steps and what must hold after each. Never: a real company, account, key or a person's voice.
// Run: node voice.mjs --out <empty folder> (--process | --apk <apk>) [--joined [--live]] [--runtime <folder with app/>, not for --apk alone]
//      --relay <services/remote-relay> --kit <what voice/kit.sh made, or VOICE_KIT> [--break sound|phone]
//      --break: to see it fail. sound: nobody speaks where somebody should; phone: the phone's runtime is ended before the steps.
//      It ends red either way; summary.txt says "red where it should be" only when the steps failed for that reason and the rest held.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { codexIn } from './live-runtime.mjs';
import { inventedLogin, liveStandIn } from './live-stand-in.mjs';
import { sleep, standIn } from './stand-in.mjs';
import { Office, OnProcess, OnProcessJoined } from './voice-runtime.mjs';
import { alike, bare, heardIn, HEARING_MODEL, joined, JUDGING_MODEL, judgeStandIn, keeper, LIVE_MODEL, LOUD, RATE, room, voiceStandIn, wavOf, wavSamples } from './voice-stand-in.mjs';

const [out, appRoot, apk, relay] = ['out', 'runtime', 'apk', 'relay'].map((name) => arg(name) && path.resolve(arg(name)));
const kit = path.resolve(arg('kit') ?? process.env.VOICE_KIT ?? ''), inKit = (...names) => path.join(kit, ...names);
const broken = arg('break');
const onProcess = process.argv.includes('--process'), isJoined = process.argv.includes('--joined'), isLive = process.argv.includes('--live');
if (!out || !relay || !['voice.onnx', 'sound.jar'].every((name) => existsSync(inKit(name))) || (onProcess || isJoined) && !appRoot || !onProcess && !apk || isLive && (onProcess || !isJoined) || ![undefined, 'sound', 'phone'].includes(broken)) {
  console.error('usage: node voice.mjs --out <folder> (--process | --apk <apk> [--live, with --joined]) [--joined] [--runtime <folder>] --relay <folder> --kit <what voice/kit.sh made> [--break sound|phone]');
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
  ...(isLive ? { more: 'And who is going to pick up the children from school?', moreAnswer: 'Your brother collects them today, shortly after three.' } : {}),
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
  const talks = [['asked', 'answer'], ...(isLive ? [['more', 'moreAnswer']] : [])]; // what is asked in one call, and its answer
  const sentences = [
    { text: TEXTS.dictated, samples: sound.dictated },
    ...talks.map(([asked, answer]) => ({ text: TEXTS[asked], samples: sound[asked], answer: { text: TEXTS[answer], samples: sound[answer] } })),
    { text: NAME.text, samples: sound.name }, { text: TEXTS.request, samples: sound.request }, { text: TEXTS.end, samples: sound.end },
  ];
  const login = isLive ? inventedLogin() : undefined, keep = keeper(path.join(out, 'sound')); // in these calls only the test voice speaks
  const service = isLive ? await liveStandIn({ WebSocketServer, login, profile: mkdtempSync(path.join(tmpdir(), 'peer-')), log, keep, sentences }) : await voiceStandIn({ WebSocketServer, key, log, keep, sentences });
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

  if (isLive) process.env.PATH = `${codexIn(mkdtempSync(path.join(tmpdir(), 'codex-')), login.file)}${path.delimiter}${process.env.PATH}`; // the office PC's; the phone has no such program
  if (office) await part('a company on an office PC', () => office.start(model), true);
  await phone.begin(part, model, service, judge);
  const at = office ?? phone; // where its person sets things up
  // A model counts once the catalog has it from the service's own list, a moment after the account is there.
  const listed = (who, model, what) => until(async () => (await who.call('models.list')).find((one) => one.model === model && one.available), (one) => one?.id, what, 60_000);
  const same = (is, want) => Object.entries(want).every(([key, value]) => is?.[key] === value);
  if (isLive) await part('a ChatGPT login, set up on that PC, arrives on the phone', async () => {
    await phone.noWayOut();
    await at.call('accounts.add', { provider: 'vllm', label: 'Judge stand-in', baseUrl: `http://127.0.0.1:${judge.port}/v1` });
    const routing = { decision: (await listed(at, JUDGING_MODEL, 'the judge in the list of models')).id }, voice = { realtime: 'off', engine: 'codex-live' }; // off: no voice that is paid per use steps in
    await at.call('settings.update', { routing, voice });
    await at.asPerson('accounts.add', { provider: 'codex', label: 'ChatGPT stand-in' });
    const plan = (who) => async () => (await who.call('accounts.list')).filter((account) => account.provider === 'codex').map(({ label, state, checkMessage }) => ({ label, state, checkMessage }));
    await until(plan(at), (rows) => rows?.some?.((row) => row.state === 'ok'), 'the PC to be signed in to ChatGPT', 90_000);
    await until(() => phone.call('settings.get'), (all) => same(all?.routing, routing) && same(all.voice, voice), 'the phone to have the settings of the voice from the PC', 120_000);
    await listed(phone, JUDGING_MODEL, 'the judge on the phone');
    await until(plan(phone), (rows) => rows?.length > 0, 'the login on the phone', 120_000);
    const offered = () => phone.call('calls.engines', { conversationId: phone.chat });
    try { await until(offered, (all) => all?.engines?.find((engine) => engine.id === 'codex-live')?.available, 'the phone to offer the live voice of that login', 60_000); } catch (error) { throw new Error(`${error.message}; there: ${JSON.stringify(await plan(phone)())}; offered: ${JSON.stringify((await offered()).engines)}`); }
    fact(`signed in to ChatGPT on the PC, and the phone has that login (its account there: ${JSON.stringify(await plan(phone)())}); it offers codex-live and no voice that is paid per use`);
  }, true);
  else await part('a voice service for that company', async () => {
    const pcs = (await at.call('devices.list')).filter((device) => device.status !== 'revoked' && device.kind === 'pc');
    need(pcs.length === (office ? 2 : 1), `the company has ${pcs.length} PCs, not ${office ? 'the office PC and this phone' : 'this phone alone'}`);
    const account = await at.call('accounts.add', { provider: 'compatible', label: 'Voice stand-in', apiKey: key, baseUrl: `http://127.0.0.1:${service.port}/v1` });
    const id = account.id ?? account.account?.id;
    need(id, `the voice service was not added: ${JSON.stringify(Object.keys(account))}`);
    // A key is billed per use, and only the person allows that, by a call of its own (runtime/security/person-click.ts).
    await at.asPerson('settings.update', { routing: { allowPaidFallback: true } });
    const hearing = await listed(at, HEARING_MODEL, 'the voice service’s dictation in the list of models');
    await at.call('accounts.add', { provider: 'vllm', label: 'Judge stand-in', baseUrl: `http://127.0.0.1:${judge.port}/v1` });
    const judging = await listed(at, JUDGING_MODEL, 'the judge in the list of models');
    const uses = { voice: `${id}:${LIVE_MODEL}`, stt: hearing.id, decision: judging.id }, voice = { realtime: 'auto', engine: 'gpt-realtime' };
    await at.call('settings.update', { routing: uses, voice });
    if (office) {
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
    const { sound: first, sounds = [first], kinds } = await phone.talk(isLive ? talks.map(([asked]) => speak(sound[asked])) : speak(sound.asked), 9000);
    for (const [no, [asked, answer]] of talks.entries()) {
      const back = sounds[no], { like, s, loud } = heardIn(sound[answer], back);
      writeFileSync(path.join(out, 'sound', `came-back${no || ''}.wav`), wavOf(back));
      need(like >= least && loud > LOUD, `in ${(back.length / RATE).toFixed(1)} s of listening nothing was the answer: at best ${like.toFixed(2)} like it, ${loud} loud; events: ${kinds.join(', ') || 'none'}; the service heard ${JSON.stringify(service.seen.calls.at(-1)?.sentences ?? [])}`);
      await until(lines, (all) => Array.isArray(all) && all.includes(TEXTS[asked]) && all.includes(TEXTS[answer]), 'both lines of the call in the chat', 20_000);
      fact(`called${no ? ', the second question of the same call' : ''}: the spoken question reached the voice service, its answer came out of the phone (${s.toFixed(1)} s, ${loud} loud of 32768, ${like.toFixed(2)} like it), and both lines stand in the chat`);
    }
    if (!isLive) return;
    const { opened, others } = await phone.engineLines();
    need(opened.length && !others.length, `the phone's runtime did not hold this call on codex-live alone: ${JSON.stringify({ opened, others })}`);
    fact(`the phone's own log: ${opened.at(-1)}; peer ${service.seen.calls.at(-1).peer.join(' > ')}`);
  });

  // A microphone that opens and gives nothing, whatever the reason (7.1.33): the call opens it again by itself, and where that does not help
  // the screen says so. The page is given such microphones, and all else is as before; over ChatGPT's own line the app takes no blocks.
  if (!onProcess && !isLive) {
    await part('the call’s microphone gives nothing: the call opens it again by itself, and the agent hears the person', async () => {
      const microphones = await phone.deafMicrophones(1);
      try {
        const { sound: back } = await phone.talk(speak(sound.asked), 9000, () => until(microphones.seen, (now) => now?.given > 0, 'the call to open a microphone that gives sound', 20_000));
        const { like, loud } = heardIn(sound.answer, back), { opened, withheld } = await microphones.seen();
        writeFileSync(path.join(out, 'sound', 'came-back-after-a-dead-microphone.wav'), wavOf(back));
        need(like >= least && loud > LOUD, `nothing that came back was the answer: at best ${like.toFixed(2)} like it, ${loud} loud; the service heard ${JSON.stringify(service.seen.calls.at(-1).sentences)}`);
        need(opened === 2 && withheld > 0, `the call opened ${opened} microphones, not the dead one and one more; ${withheld} blocks of the dead one were kept back`);
        fact(`the first microphone of this call gave the app nothing (${withheld} blocks kept back); the call opened a second one by itself, and the answer to the spoken question came out of the phone (${like.toFixed(2)} like it, ${loud} loud)`);
      } finally { await microphones.end(); }
    });
    await part('no microphone gives anything: the call’s screen says so', async () => {
      const microphones = await phone.deafMicrophones(Infinity);
      try {
        const { sound: back, screens } = await phone.tryCall(speak(sound.asked), 3000), { opened, given } = await microphones.seen();
        fact(`with every microphone dead (${opened} opened) the call’s screen shows, one after the other: ${JSON.stringify(screens)}`);
        need(opened > 1 && !given, `${opened} microphones were opened, and ${given} blocks of them came through`);
        need(alike(sound.answer, back) < least, 'an answer came although no microphone gave any sound');
        need(/No sound from your microphone/.test(screens.at(-1)) && !/\bListening\b/.test(screens.at(-1)), `in the end the screen says ${JSON.stringify(screens.at(-1))}`);
      } finally { await microphones.end(); }
    });
  }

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

  // The day a login has run out, or ChatGPT is not there: a call that looks like one and hears nobody would be the worst answer.
  if (isLive) for (const [doors, says] of [['login run out', /sign.?in/i], ['gone', /./]]) await part(`a call with ${doors === 'gone' ? 'ChatGPT not there' : 'a login that has run out'}: the person is told so`, async () => {
    service.turn(doors);
    try {
      const { sound: back, told, screens } = await phone.tryCall(speak(sound.asked), 14_000); // a recording has 8 s to become words before the screen says that it did not (UNHEARD_AFTER_MS)
      fact(`${doors}: the call says ${JSON.stringify(told)}; its screen, one after the other: ${JSON.stringify(screens)}`);
      need(alike(sound.answer, back) < least, 'an answer came although nobody could give one');
      need(told.some((line) => says.test(line)), `no line says why: ${JSON.stringify(told)}`);
      // Nothing on this phone turns speech into text either: what was just said goes to the chat as a recording, and the screen says so.
      need(/be understood here/.test(screens.at(-1)) && !/\bListening\b/.test(screens.at(-1)), `after the sentence the screen says ${JSON.stringify(screens.at(-1))}`);
    } finally { service.turn('open'); }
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

await run(main, onProcess ? 20 : isLive ? 60 : 45);
