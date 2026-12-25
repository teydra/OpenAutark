// The proof that the voice works on a phone with no PC anywhere: the company lives on the phone alone ("Start without a PC"), a line is
// dictated there and stands in a chat, an agent there is called, hears a spoken sentence and answers it aloud, and "Hey Autark" with a
// request behind it, said to the locked phone, becomes a to-do in that company.
//   --process     the runtime alone, started the way the app starts it, as in own.mjs; the call goes through the same methods the app's
//                 page uses (calls.realtimeOpen, …Send, …Pull: apps/desktop/src/ui/chat/call/realtime-call.ts). Without the locked phone.
//   --apk <apk>   on the emulator with a microphone and a loudspeaker: tapped, spoken to and listened to (voice-phone.mjs)
// The voice service is a stand-in that knows a few sentences by their sound (voice-stand-in.mjs): it gives no text and no answer to
// anything else, and what comes back is compared with the answer it sent. So a green step means that this very sound went the whole way.
// Beside each step stands its counter-check: a room in which nobody speaks gives no line, no text and no answer, and neither does a
// sentence the service does not know, which must have arrived there: with a dead microphone that step is red.
// Not shown here: a call over the ChatGPT login (codex-live, WebRTC to a fixed address); that needs a real login.
// Owns: the sentences, the order of the steps and what must hold after each. Never: a real company, account, key or a person's voice.
// Run: node voice.mjs --out <empty folder> (--process --runtime <folder with app/> | --apk <apk>) --relay <services/remote-relay, for its ws>
//      --kit <what voice/kit.sh made, or VOICE_KIT> [--break sound|phone]
//      --break: to see it fail. sound: nobody speaks where somebody should; phone: the phone's runtime is ended before the steps.
//      It ends red either way; summary.txt says "red where it should be" only when the steps failed for that reason and the rest held.

import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { arg, proof, until } from './company.mjs';
import { rpcTo, sleep, standIn, startRuntime, useStandIn } from './stand-in.mjs';
import { alike, bare, HEARING_MODEL, joined, JUDGING_MODEL, judgeStandIn, LIVE_MODEL, RATE, room, voiceStandIn, wavOf, wavSamples } from './voice-stand-in.mjs';

const [out, appRoot, apk, relay] = ['out', 'runtime', 'apk', 'relay'].map((name) => arg(name) && path.resolve(arg(name)));
const kit = path.resolve(arg('kit') ?? process.env.VOICE_KIT ?? ''), inKit = (...names) => path.join(kit, ...names);
const broken = arg('break');
const onProcess = process.argv.includes('--process');
if (!out || !relay || !['voice.onnx', 'sound.jar'].every((name) => existsSync(inKit(name))) || !(onProcess ? appRoot : apk) || ![undefined, 'sound', 'phone'].includes(broken)) {
  console.error('usage: node voice.mjs --out <folder> (--process --runtime <folder> | --apk <apk>) --relay <folder> --kit <what voice/kit.sh made> [--break sound|phone]');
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

/** One standing connection, as the app's page holds one: a call ends with the connection that opened it (runtime/calls/realtime/session.ts). */
async function standing(WebSocket, port, token) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { handshakeTimeout: 10_000 }), waiting = new Map();
  let id = 0, gone;
  const over = (why) => { gone ??= new Error(why); for (const { reject } of waiting.values()) reject(gone); waiting.clear(); };
  socket.on('close', (code) => over(`the runtime closed the connection (${code})`));
  socket.on('message', (raw) => {
    const answer = JSON.parse(String(raw)), asked = waiting.get(answer.id);
    if (!asked) return; // an event
    waiting.delete(answer.id);
    if (answer.error) asked.reject(new Error(`${asked.method}: ${answer.error.code ?? ''} ${answer.error.message ?? JSON.stringify(answer.error)}`));
    else asked.resolve(answer.result);
  });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.on('error', (error) => { over(error.message); reject(error); }); });
  socket.send(JSON.stringify({ protocol: 1, token, client: 'pwa' }));
  return (method, params = {}) => new Promise((resolve, reject) => {
    if (gone) { reject(gone); return; }
    const mine = ++id, late = setTimeout(() => { waiting.delete(mine); reject(new Error(`${method}: no answer within 60 s`)); }, 60_000);
    const done = (end) => (value) => { clearTimeout(late); end(value); };
    waiting.set(mine, { method, resolve: done(resolve), reject: done(reject) });
    socket.send(JSON.stringify({ id: mine, method, params }));
  });
}

/** The runtime with a company of its own and no PC, over the pipe the app uses (own.mjs says more about each line). */
class OnProcess {
  constructor(WebSocket) { this.WebSocket = WebSocket; }
  begin(part, model) { return part('a company on the phone alone', () => this.start(model), true); }
  async start(model) {
    const home = path.join(out, 'phone'), data = path.join(home, '.autark'), said = [];
    mkdirSync(data, { recursive: true });
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } }));
    const phone = { id: 'dev_testphoneapp', name: 'Test phone', pub: generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x };
    const running = startRuntime({ appRoot, data, cwd: home, stdin: 'pipe', env: { WORKFORCE_WORKSPACE: path.join(home, 'Workforce'), WORKFORCE_DISCOVERY_TARGETS: '127.0.0.2' },
      args: ['--peer', 'self', '--attended', '--key-in', '--name', 'Test phone (Linux)', '--own', '--phone', phone.id, '--relay', 'ws://127.0.0.1:9'], says: (line) => said.push(line) });
    this.running = running;
    running.child.stdin.on('error', () => undefined);
    running.child.stdin.write(`${JSON.stringify({ key: randomBytes(32).toString('base64') })}\n${JSON.stringify({ phone })}\n`);
    await running.ready;
    const { grant, why } = await until(() => said.find((line) => 'grant' in line), Boolean, 'the phone’s place in the company');
    need(grant, `no place for the phone: ${why}`);
    const { port, token } = JSON.parse(readFileSync(path.join(data, 'runtime.json'), 'utf8'));
    this.call = rpcTo(port, token); this.port = port; this.data = data;
    need((await useStandIn(this.call, `http://127.0.0.1:${model.port}/v1`)).length, 'the stand-in is no usable model');
    this.chat = (await this.call('onboarding.start')).conversationId;
  }
  /** What the person on this phone does, which the runtime's own door is not: with a token for the phone, as pairing leaves one (plans.mjs). */
  async asPerson(method, params) {
    this.person ??= await this.paired();
    return this.person(method, params);
  }
  async paired() {
    const phone = (await this.call('devices.list')).find((device) => device.kind === 'phone' && device.status !== 'revoked');
    need(phone, 'the phone is no device of its own company');
    const token = randomBytes(32).toString('base64url'), db = new DatabaseSync(path.join(this.data, 'workforce.db'), { timeout: 10_000 });
    try {
      db.prepare("INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_test', ?, 'device', ?, ?, 'Test phone', ?)")
        .run(phone.id, createHash('sha256').update(token).digest('hex'), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), Date.now());
    } finally { db.close(); }
    return standing(this.WebSocket, this.port, token);
  }
  /** A recording sent as the page sends one, and the text that comes back, written into the chat. */
  async dictate(samples) {
    const file = await this.asPerson('files.upload', { name: 'dictation.wav', mime: 'audio/wav', dataBase64: wavOf(samples).toString('base64') });
    const { text } = await this.asPerson('voice.transcribe', { fileId: file.id, chatId: this.chat });
    if (text) await this.asPerson('messages.send', { conversationId: this.chat, body: text });
    return text;
  }
  /** One call: `samples` go in at the speed of speech, and what comes out is gathered until `ms` after the last of them. */
  async talk(samples, ms) {
    const { sessionId } = await this.asPerson('calls.realtimeOpen', { conversationId: this.chat });
    const heard = [], kinds = new Set();
    let open = true, closed;
    const pulling = (async () => {
      for (let after = 0; open;) {
        const got = await this.asPerson('calls.realtimePull', { sessionId, after });
        after = got.next;
        for (const event of got.events) { kinds.add(event.type); if (event.type === 'audio') { const bytes = Buffer.from(event.data, 'base64'); heard.push(new Int16Array(Uint8Array.from(bytes).buffer)); } }
        if (got.closed) { closed = got.closed; return; }
      }
    })();
    pulling.catch(() => undefined);
    const all = joined(samples, room(ms)), part = RATE / 10, began = Date.now();
    for (let at = 0; at < all.length && !closed; at += part) {
      const chunk = all.slice(at, at + part);
      await this.asPerson('calls.realtimeSend', { sessionId, audio: Buffer.from(chunk.buffer).toString('base64') });
      await sleep(Math.max(0, began + (at + part) / RATE * 1000 - Date.now()));
    }
    const live = !closed; open = false;
    await this.asPerson('calls.realtimeClose', { sessionId });
    await Promise.race([pulling, sleep(30_000)]);
    need(live, `the call ended by itself: ${closed}`);
    return { sound: joined(...heard), kinds: [...kinds] };
  }
  /** Ended as Android ends an app. */
  end() { this.running.child.kill('SIGKILL'); }
  async close() { if (!this.running) return; writeFileSync(path.join(out, 'phone.log'), this.running.stderr()); if (this.running.child.exitCode === null) this.running.child.kill('SIGKILL'); }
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
  const phone = onProcess ? new OnProcess(WebSocket) : new (await import('./voice-phone.mjs')).SpokenTo({ apk, out, log, fact, soundJar: inKit('sound.jar') });
  // The loudspeaker also gives the call's own sounds, and the phone changes what passes it; the runtime alone gives the answer or nothing.
  const least = onProcess ? 0.95 : 0.7;
  const failed = new Map();
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { failed.set(title, String(error?.message ?? error)); await phone.failed?.(title).catch((gone) => log(`nothing kept: ${gone.message}`)); throw error; } }, must);
  cleanup.push(() => phone.close());
  const lines = async () => (await phone.call('messages.list', { conversationId: phone.chat, limit: 50 })).map((message) => message.body ?? '');
  const speak = (samples) => (broken === 'sound' ? room(samples.length / RATE * 1000) : joined(room(400), samples, room(400)));

  await phone.begin(part, model, service, judge);
  await part('a voice service for that company', async () => {
    const pcs = (await phone.call('devices.list')).filter((device) => device.status !== 'revoked' && device.kind === 'pc');
    need(pcs.length === 1, `the company has ${pcs.length} PCs, not this phone alone`);
    const account = await phone.call('accounts.add', { provider: 'compatible', label: 'Voice stand-in', apiKey: key, baseUrl: `http://127.0.0.1:${service.port}/v1` });
    const id = account.id ?? account.account?.id;
    need(id, `the voice service was not added: ${JSON.stringify(Object.keys(account))}`);
    // A key is billed per use, and only the person allows that, by a call of its own (runtime/security/person-click.ts).
    await phone.asPerson('settings.update', { routing: { allowPaidFallback: true } });
    // A model counts once the catalog has it from the service's own list, a moment after the account is there.
    const hearing = await until(async () => (await phone.call('models.list')).find((one) => one.model === HEARING_MODEL && one.available), (one) => one?.id, 'the voice service’s dictation in the list of models', 60_000);
    await phone.call('accounts.add', { provider: 'vllm', label: 'Judge stand-in', baseUrl: `http://127.0.0.1:${judge.port}/v1` });
    const judging = await until(async () => (await phone.call('models.list')).find((one) => one.model === JUDGING_MODEL && one.available), (one) => one?.id, 'the judge in the list of models', 60_000);
    await phone.call('settings.update', { routing: { voice: `${id}:${LIVE_MODEL}`, stt: hearing.id, decision: judging.id }, voice: { realtime: 'auto', engine: 'gpt-realtime' } });
    fact('a company with the phone as its only PC; no meeting server; calls and dictation go to a voice service that knows a few sentences');
  }, true);
  if (broken === 'phone') { await phone.end(); fact('--break phone: the phone’s runtime was ended'); }

  const [called, dictated, silent, named] = ['an agent on the phone is called and answers aloud', 'a line is dictated and stands in the chat', 'nobody speaks, or somebody says what the service does not know: nothing comes back', '"Hey Autark" and a request, said to the locked phone, become a to-do there'];
  await part(called, async () => {
    const { sound: back, kinds } = await phone.talk(speak(sound.asked), 9000);
    writeFileSync(path.join(out, 'sound', 'came-back.wav'), wavOf(back));
    const like = alike(sound.answer, back);
    need(like >= least, `${(back.length / RATE).toFixed(1)} s of sound came back, ${like.toFixed(2)} like the answer; events: ${kinds.join(', ') || 'none'}; the service heard ${JSON.stringify(service.seen.calls.at(-1)?.sentences ?? [])}`);
    await until(lines, (all) => Array.isArray(all) && all.includes(TEXTS.asked) && all.includes(TEXTS.answer), 'both lines of the call in the chat', 20_000);
    fact(`called: the spoken question reached the voice service, ${(back.length / RATE).toFixed(1)} s of its spoken answer came back (${like.toFixed(2)} like it), and both lines stand in the chat`);
  });

  await part(dictated, async () => {
    const text = await phone.dictate(speak(sound.dictated));
    need(text === TEXTS.dictated, `the dictation came back as ${JSON.stringify(text)}; the service heard ${JSON.stringify(service.seen.dictated)}`);
    need((await lines()).includes(TEXTS.dictated), 'the dictated line is not in the chat');
    fact('dictated: the recording became its text, and the line stands in the chat');
  });

  await part(silent, async () => {
    const before = (await lines()).length;
    for (const [what, samples, loud] of [['a quiet room', room(4000)], ['another sentence', speak(sound.other), true]]) {
      const { sound: back } = await phone.talk(samples, 4000), inCall = service.seen.calls.at(-1)?.sentences ?? [];
      const like = alike(sound.answer, back);
      need(onProcess ? !back.length : like < least, `after ${what} ${(back.length / RATE).toFixed(1)} s of sound came back, ${like.toFixed(2)} like the answer`);
      const sent = service.seen.dictated.length, text = await phone.dictate(samples), dictated = service.seen.dictated.slice(sent);
      need(!text, `${what} was dictated as ${JSON.stringify(text)}`);
      // Silence proves something only where sound would have come through.
      if (loud) for (const [where, heard] of [['call', inCall], ['dictation', dictated]]) need(heard.some((one) => one.loud > 300 && one.s > sound.other.length / RATE / 2 && !one.text), `${what} ${NOT_ARRIVED} by ${where}: ${JSON.stringify(heard)}`);
    }
    const after = await lines();
    need(!after.slice(before).some((line) => Object.values(TEXTS).includes(line)), 'a line nobody said stands in the chat');
    fact('a quiet room, and an unknown sentence that reached the voice service by call and by dictation: no answer, no text, no line in the chat');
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
    fact(`"Hey Autark" to the locked phone: the request stands as to-do ${task.id} in the phone's own company, marked as sent from the locked phone; the same request without the name left it alone`);
  });

  // Broken on purpose: without sound the call still reaches the service, which knows nothing, while a dictation without speech is sent to
  // nobody (apps/desktop/src/shared/voice/voiced.ts); without the runtime nothing reaches it.
  const reached = [service.seen.calls.length > 0, service.seen.dictated.length > 0];
  const works = [called, dictated, ...(onProcess ? [] : [named])].every((title) => failed.has(title));
  const as = { sound: works && failed.get(silent)?.includes(NOT_ARRIVED) && reached[0] && !reached[1], phone: works && failed.has(silent) && !reached.some(Boolean) };
  if (broken) fact(as[broken] ? `--break ${broken}: red where it should be` : `--break ${broken}: NOT as it should be; failed: ${[...failed].join('; ') || 'nothing'}; the service was reached by a call: ${reached[0]}, by a dictation: ${reached[1]}`);
}

await run(main, onProcess ? 15 : 45);
