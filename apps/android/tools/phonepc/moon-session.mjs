// The spoken Moonwalk session in the phone's bubble, as a person has it: the moon is tapped with an empty field, somebody talks, the work
// starts while they go on talking, what they add steers the same job, the answer stands in the bubble, the next words are the next job, and
// a tap on End stops it. Real taps, and a test voice in the emulator's microphone; the model and the transcription are stand-ins.
// Owns: that scene and what must hold in it. Never: a real account, or a recording of a person.
// Run: node moon-session.mjs --runtime <autark-runtime> --relay <services/remote-relay> --out <folder> --apk <phonepc.apk>
//   --reader <windows.jar> --kit <folder of voice/kit.sh> [--here]
// --here: the phone also runs its own runtime, and the job must run in that one, never on the PC. The PC still does the hearing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { adb, APP, look, shell } from './emulator-page.mjs';
import { EmulatorPhone, FRONT, PRIVATE } from './emulator-phone.mjs';
import { PhoneSound } from './phone-sound.mjs';
import { lowPort, sleep, standIn, useStandIn } from './stand-in.mjs';
import { alike, decoded, HEARING_MODEL, joined, keeper, LOUD, RATE, room, wavSamples } from './voice-stand-in.mjs';

const [appRoot, relayDir, out, apk, reader, kit] = ['runtime', 'relay', 'out', 'apk', 'reader', 'kit'].map((name) => path.resolve(arg(name)));
const SHOP = 'com.autark.probe.shop';
const HERE = process.argv.includes('--here');
const TEXTS = {
  first: 'Please put one packet of tea into my shopping basket for me.',
  more: 'And then tell me how many things are in there now.',
  next: 'Now please add a bag of coffee to the basket as well.',
};
const WHOLE = `${TEXTS.first} ${TEXTS.more}`;
const ANSWER = 'One thing is in the basket now.';
const LISTENING = 'Listening. Say what to do.';
const SAME = 0.6;
const { log, fact, step, cleanup, run } = proof(out);
const plain = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---- what is on the screen, overlays included ----

async function windows() {
  const xml = await shell('CLASSPATH=/data/local/tmp/windows.jar app_process /data/local/tmp Windows', 10_000);
  return [...xml.matchAll(/<node ([^>]*?) \/>/g)].map(([, attrs]) => {
    const n = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    const [left, top, right, bottom] = n.bounds.match(/-?\d+/g).map(Number);
    return { ...n, x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top };
  }).filter((n) => n.width > 0 && n.height > 0);
}
const node = (match, name) => until(async () => (await windows()).find(match), (n) => Boolean(n?.width), name, 25_000, 700);
const byName = (name) => (n) => n.package === APP && n['content-desc'] === name;
const basket = (count) => (n) => n.package === SHOP && n.text === `Basket: ${count}`;

// ---- the voice, and a service that knows it ----

function spokenTexts() {
  const folder = path.join(out, 'sound'); mkdirSync(folder, { recursive: true });
  return Object.fromEntries(Object.entries(TEXTS).map(([name, text]) => {
    const file = path.join(folder, `${name}.wav`);
    execFileSync(path.join(kit, 'python', 'bin', 'python'), ['-m', 'piper', '-m', path.join(kit, 'voice.onnx'), '--noise-scale', '0', '--noise-w', '0', '-f', file, '--', text], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 120_000 });
    return [name, wavSamples(readFileSync(file))];
  }));
}

/** From the first loud 20 ms to the last. */
function voice(samples) {
  const frame = RATE / 50;
  let first = -1, last = 0;
  for (let at = 0; at + frame <= samples.length; at += frame) {
    let sum = 0;
    for (let i = at; i < at + frame; i += 1) sum += samples[i] ** 2;
    if (Math.sqrt(sum / frame) > LOUD) { if (first < 0) first = at; last = at + frame; }
  }
  return first < 0 ? samples.slice(0, 0) : samples.slice(first, last);
}

/** The longest quiet inside a sentence, in ms: over 600 the app would hear two parts. */
function longestPause(samples) {
  const frame = RATE / 50;
  let quiet = 0, most = 0;
  for (let at = 0; at + frame <= samples.length; at += frame) {
    let sum = 0;
    for (let i = at; i < at + frame; i += 1) sum += samples[i] ** 2;
    quiet = Math.sqrt(sum / frame) > LOUD ? 0 : quiet + 20;
    most = Math.max(most, quiet);
  }
  return most;
}

/** /audio/transcriptions as OpenAI shapes it. A recording is compared with the known sentences: a whole one gives its text, the beginning
 *  of one gives as many of its words as the length allows, anything else gives nothing. */
async function hearingService(sound, key) {
  const seen = [], keep = keeper(path.join(out, 'sound'));
  const known = Object.entries(TEXTS).map(([name, text]) => ({ text, samples: voice(sound[name]) }));
  const words = (heard) => {
    const got = voice(heard);
    const best = known.map((one) => ({ one, like: Math.max(alike(got, one.samples), alike(one.samples, got)) })).sort((a, b) => b.like - a.like)[0];
    const part = got.length / best.one.samples.length, all = best.one.text.split(' ');
    const text = best.like < SAME ? '' : part >= 0.93 ? best.one.text : all.slice(0, Math.max(1, Math.floor(all.length * part))).join(' ');
    return { s: Number((heard.length / RATE).toFixed(1)), like: Number(best.like.toFixed(2)), text };
  };
  const server = http.createServer(async (request, response) => {
    const answer = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
    try {
      if (request.headers.authorization !== `Bearer ${key}`) return answer(401, { error: { message: 'wrong key' } });
      if (request.method === 'GET' && request.url.endsWith('/models')) return answer(200, { object: 'list', data: [{ id: HEARING_MODEL, object: 'model' }] });
      if (request.method !== 'POST' || !request.url.endsWith('/audio/transcriptions')) return answer(404, { error: { message: 'nothing here' } });
      const form = await new Response(request, { headers: { 'content-type': request.headers['content-type'] } }).formData();
      const samples = await decoded(Buffer.from(await form.get('file').arrayBuffer())), what = words(samples);
      seen.push(what);
      log(`   heard: ${JSON.stringify(what)}${what.text ? '' : ` ${keep(samples)}`}`);
      return answer(200, { text: what.text });
    } catch (error) { log(`   the hearing service failed: ${error.stack ?? error}`); return answer(500, { error: { message: 'failed' } }); }
  });
  const port = await lowPort();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { port, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

// ---- the scene ----

async function main() {
  const sound = spokenTexts(), names = Object.keys(TEXTS), key = `stand-in-${randomBytes(8).toString('hex')}`;
  const most = Math.max(...names.flatMap((a) => names.filter((b) => b !== a).map((b) => alike(sound[a], sound[b]))));
  assert.ok(most < SAME, `two test sentences are too alike: ${most.toFixed(2)}`);
  for (const name of names) assert.ok(voice(sound[name]).length / RATE < 5.5, `"${name}" is longer than one part may be`);
  for (const name of names) assert.ok(longestPause(voice(sound[name])) < 450, `"${name}" has a pause of ${longestPause(voice(sound[name]))} ms: it would be heard as two parts`);
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const service = await hearingService(sound, key);
  cleanup.push(() => service.close());

  let asked = 0, askedNext = 0, gotMore = false, freeTea, freeCoffee;
  const tea = new Promise((ok) => { freeTea = ok; }), coffee = new Promise((ok) => { freeCoffee = ok; });
  const add = (screen, what) => [...screen.matchAll(new RegExp(`${what}[^\\[\\n]*\\[(?:\\w+ )?(\\d{3,4}) Add`, 'g'))].at(-1)?.[1];
  const model = await standIn({
    log, claude: ['claude-sonnet-5-6', 'claude-haiku-5-5'], plan: () => [],
    say(body) {
      const sys = [body.system ?? ''].flat().map((one) => one.text ?? one).join('');
      if (!sys.startsWith('You work one Android phone')) return undefined;
      const all = body.messages.filter((m) => m.role === 'user').map((m) => [m.content].flat().map((p) => p.text ?? p).join('')).join('\n');
      if (plain(all).includes(plain(TEXTS.next))) { // the next job: held back until the person has stopped it
        askedNext += 1;
        return Promise.race([coffee, sleep(40_000)]).then(() => add(all, 'Coffee') ?? 'x "No coffee on this screen."');
      }
      asked += 1;
      const count = [...all.matchAll(/Basket: (\d+)/g)].at(-1)?.[1], more = plain(all).includes(plain(TEXTS.more));
      gotMore ||= more && all.includes('THE PERSON ADDS TO THE JOB');
      log(`   the worker is asked: Basket ${count}, the second part ${more ? 'is' : 'is not'} there`);
      if (count === '0') return Promise.race([tea, sleep(25_000)]).then(() => add(all, 'Tea') ?? 'x "No tea on this screen."');
      return more ? `= "${ANSWER}" "Basket: 1"` : 'x "The second spoken part never came."';
    },
  });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  let inPhone; // the methods of the phone's own runtime, with --here
  const keepPhoneLog = async () => {
    writeFileSync(path.join(out, 'phone-link.log'), await look('logcat -d -v time -s AutarkRelay PhonePc autark Autark', 15_000).catch((error) => error.message));
    writeFileSync(path.join(out, 'phone-runtime.log'), await look(`cd ${PRIVATE}/home/.autark/logs && cat $(ls runtime.*.log 2>/dev/null | sort -r) runtime.log`, 10_000));
  };
  const line = new PhoneSound();
  cleanup.push(() => line.close());

  await step('a paired phone that agents may use, and a hearing service on the PC', async () => {
    await pc.start();
    assert.ok((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length);
    await pc.call('accounts.add', { provider: 'anthropic', label: 'Stand-in for Moonwalk', baseUrl: `http://127.0.0.1:${model.port}/v1`, apiKey: 'stand-in' });
    await pc.call('accounts.add', { provider: 'compatible', label: 'Voice stand-in', apiKey: key, baseUrl: `http://127.0.0.1:${service.port}/v1` });
    await pc.call('settings.update', { routing: { allowPaidFallback: true } });
    await pc.call('models.list', { refresh: true });
    const hearing = await until(async () => (await pc.call('models.list')).find((one) => one.model === HEARING_MODEL && one.available), (one) => Boolean(one?.id), 'the hearing service in the list of models', 60_000);
    await pc.call('settings.update', { routing: { stt: hearing.id } });
    await until(() => pc.call('remote.state'), (s) => Boolean(s?.self?.myId && s.self.companyId), 'the disposable company');
    await phone.install(apk, model.port);
    await adb('install', '-r', path.join(path.dirname(apk), 'probe', 'shop.apk'));
    await adb('push', reader, '/data/local/tmp/windows.jar');
    await phone.pair(pc);
    const row = await until(async () => (await pc.devices()).find((d) => d.kind === 'phone'), (d) => Boolean(d?.id), 'the paired phone');
    await phone.openSettings();
    assert.ok(phone.withPage);
    await phone.letAgents(true, true);
    await phone.screenUse(true);
    await until(() => pc.devices(), (list) => list.some?.((d) => d.self && d.caps?.appPhones?.includes(row.id)), 'the phone-use route', 90_000);
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
    await phone.home();
    await phone.launch();
    await phone.battery();
    if (!HERE) await line.open(path.join(kit, 'sound.jar'));
  }, true);

  if (HERE) await step('the phone runs its own runtime, with an account and its own screen', async () => {
    await phone.tell('relay', { relay: `ws://127.0.0.1:${relay.port}` });
    await phone.tell('on', { code: (await pc.call('remote.invite', { role: 'own', name: (await phone.state()).name })).code });
    await phone.isOn(600_000);
    await until(() => pc.phonePc(), (d) => d?.status === 'online', "the phone's own runtime online in the company", 120_000);
    inPhone = await phone.rpc(0);
    // moonwalk.* is the person's there, never a script's: so this reads what the runtime's own choice of a model rests on (ask-seats.ts)
    const USABLE = ['ok', 'unknown', 'cooling']; // the app's own rule (plan-roles.ts accountUsable): a key not checked yet is tried
    const ready = await until(async () => ({
      accounts: (await inPhone('accounts.list')).map((one) => [one.provider, one.label, one.state, one.enabled, one.checkedAt ? 'checked' : 'not checked', one.checkMessage ?? '']),
      worker: (await inPhone('models.list')).filter((one) => one.provider === 'anthropic' && /^claude-sonnet-5-6/.test(one.model)).map((one) => [one.id, one.available]),
      paid: (await inPhone('settings.get')).routing?.allowPaidFallback,
    }), (said) => said?.paid === true && said.accounts.some(([provider, , state]) => provider === 'anthropic' && USABLE.includes(state)) && said.worker.some(([, available]) => available !== false),
    'an account that can work in the phone', 180_000).catch(async (error) => { await keepPhoneLog().catch(() => undefined); throw error; });
    await until(() => inPhone('devices.list'), (list) => list.some?.((d) => d.self && d.caps?.appPhones?.length === 1), "the phone's screen at its own runtime", 120_000)
      .catch(async (error) => { await keepPhoneLog().catch(() => undefined); throw error; });
    fact(`The phone's own runtime is on, has a usable account and holds the phone's screen. Its accounts: ${JSON.stringify(ready.accounts)}`);
    await phone.home();
    await line.open(path.join(kit, 'sound.jar'));
  }, true);

  await step('the moon is tapped with an empty field, and the rest is spoken', async () => {
    const front = () => look(FRONT, 10_000), inShop = (text) => text.includes(SHOP);
    const pill = () => phone.tell('moon-line', {}, () => true, 6000);
    const says = (text) => (s) => typeof s === 'string' && s.includes(text);
    // with --here: what the phone's own runtime told the app about its jobs, read in the app
    const jobs = async () => HERE ? JSON.parse(await phone.tell('moon-jobs')).here : (await pc.call('moonwalk.state')).jobs;
    const onPc = async () => (await pc.call('moonwalk.state')).jobs;
    const phoneLog = async () => (await look(`cd ${PRIVATE}/home/.autark/logs && cat $(ls runtime.*.log 2>/dev/null | sort -r) runtime.log`, 10_000)).split('\n').filter((one) => /moonwalk/i.test(one));
    const presses = async () => ((await look('logcat -d -v brief -s PROBE:I')).match(/shop .+/g) ?? []).map((one) => one.trim()).filter((one) => !['shop create', 'shop touch'].includes(one));
    await shell(`settings put system show_touches 1; am start -W -n ${SHOP}/com.autark.probe.Shop`);
    await until(front, inShop, 'the shop in front');
    await node(basket(0), 'the empty basket');
    const dot = await node(byName('Autark to-do'), 'the floating dot');
    const movie = '/sdcard/moon-session.mp4';
    const film = adb('shell', 'screenrecord', '--bit-rate', '4000000', '--time-limit', '180', movie);
    film.catch(() => undefined);
    const shown = new Set();
    let watching = true, watched, seenJob;
    try {
      await sleep(1000);
      await phone.press(dot);
      await phone.press(await node(byName('Start Moonwalk on this phone'), 'the moon in the open to-do panel'));
      await until(pill, says(LISTENING), 'the bubble to listen', 15_000);
      assert.equal((await jobs()).length, 0, 'no job before a word');
      await phone.picture('session-listening');
      fact(`Tapped the moon with an empty field: the bubble says "${LISTENING}", and no job runs.`);

      watched = Promise.all([
        (async () => { while (watching) { for (const n of await windows().catch(() => [])) if (n.package === APP && n.text) shown.add(n.text); await sleep(100); } })(),
        (async () => { while (watching && !seenJob) { const job = (await jobs().catch(() => []))[0]; if (job) seenJob = { id: job.id, at: Date.now() }; await sleep(150); } })(),
      ]);
      const talks = line.say(joined(room(400), sound.first, room(900), sound.more)).then(() => Date.now());
      const picture = sleep(3500).then(() => phone.picture('session-speaking'));
      const silentAt = await talks;
      await line.say(room(1500)); // the pause that ends the last part
      await picture;
      // The job keeps the words it began with; what is said into it goes to its worker. So: read here, and proven by the answer below.
      await node((n) => n.package === APP && plain(n.text).includes(plain(WHOLE)), 'both parts in the bubble');
      await sleep(1500);
      watching = false; await watched;
      const job = (await jobs())[0];
      assert.ok(seenJob, 'nobody saw the job begin');
      assert.ok(seenJob.at < silentAt, `the job began ${seenJob.at - silentAt} ms after the last word`);
      assert.equal((await jobs()).length, 1, 'one job, not two');
      assert.equal(job.id, seenJob.id, 'the words went into the job that ran already');
      assert.ok(plain(job.job).includes(plain(TEXTS.first)) && !job.end, `the job as the PC has it: ${JSON.stringify(job).slice(0, 400)}`);
      fact(`The job began ${((silentAt - seenJob.at) / 1000).toFixed(1)} s before the voice was done, and there is one job for both parts.`);
      const parts = [TEXTS.first, WHOLE].map(plain);
      const live = [...shown].map(plain).filter((text) => text.split(' ').length > 1 && !parts.includes(text) && parts[1].startsWith(text));
      fact(`Half-spoken words read in the bubble: ${live.map((text) => `"${text}"`).join(', ') || 'none'}; ${service.seen.length} hearings.`);
      assert.ok(live.length, `no half-spoken words in the bubble; it showed ${JSON.stringify([...shown]).slice(0, 900)}`);
      await phone.picture('session-working');

      freeTea();
      await until(pill, says(ANSWER), 'the answer in the bubble', 40_000);
      await node(basket(1), 'Basket: 1 in the shop');
      assert.ok(gotMore, 'the worker never got the second part');
      assert.deepEqual((await jobs()).map((one) => [one.id, one.end?.kind]), [[seenJob.id, 'answer']], 'the job that ran already gave the answer');
      const after = await pill();
      assert.ok(!/microphone is off|Not listening/.test(after), `it no longer listens: ${after}`);
      assert.ok(inShop(await front()), 'the shop is still in front');
      assert.deepEqual(await presses(), ['shop add Tea']);
      await phone.picture('session-answer');
      fact(`The second part reached the worker of the running job ("THE PERSON ADDS TO THE JOB"), and that same job gave the answer.`);
      if (HERE) {
        assert.deepEqual(await onPc(), [], 'the PC has no Moonwalk job');
        const steps = (await phoneLog()).filter((one) => one.includes('moonwalk step'));
        assert.ok(steps.length, "the phone's own runtime logged no step of the job");
        fact(`The job ran in the phone's own runtime: ${steps.length} steps in its log, and the PC's list of Moonwalk jobs is empty.`);
      }
      fact(`The answer stands in the bubble over the shop: "${ANSWER}" The shop recorded exactly one "add Tea".`);

      await line.say(joined(room(400), sound.next, room(1500)));
      const second = await until(async () => (await jobs()).find((one) => !one.end), (one) => Boolean(one?.id), 'the next words as the next job', 20_000);
      assert.notEqual(second.id, job.id);
      assert.ok(plain(second.job).includes(plain(TEXTS.next)), `the next job is "${second.job}"`);
      await until(() => askedNext, (n) => n >= 1, 'the worker to be asked for the next job', 25_000);
      await phone.picture('session-next');
      await phone.press(await node(byName('End'), 'End in the bubble'));
      const stopped = await until(async () => (await jobs()).find((one) => one.id === second.id) ?? { end: { kind: 'gone from the list' } }, (one) => Boolean(one?.end), 'the stopped job', 10_000);
      await until(pill, (s) => s === 'hidden', 'the bubble to close', 10_000);
      freeCoffee();
      await sleep(3000);
      assert.deepEqual(await presses(), ['shop add Tea'], 'nothing was pressed after the stop');
      if (HERE) assert.deepEqual(await onPc(), [], 'the next job did not go to the PC either');
      await phone.picture('session-ended');
      fact(`The same open session took the next words as the next job; one tap on End stopped it (${stopped.end.kind}) and closed the bubble, and nothing more was pressed.`);
    } catch (error) {
      await phone.picture('session-failed').catch(() => undefined);
      const visible = await windows().catch(() => []);
      fact(`At failure: ${visible.filter((n) => [APP, SHOP].includes(n.package)).map((n) => n['content-desc'] || n.text).filter(Boolean).join(' | ').slice(0, 1200)}`);
      fact(`At failure: ${JSON.stringify({ asked, askedNext, heard: service.seen, jobs: await jobs().catch(() => undefined) }).slice(0, 2500)}`);
      if (HERE) fact(`At failure: ${JSON.stringify({ onPc: await onPc().catch(() => undefined), phoneLog: (await phoneLog().catch(() => [])).slice(-12) }).slice(0, 3000)}`);
      throw error;
    } finally {
      watching = false; freeTea(); freeCoffee();
      if (HERE) await keepPhoneLog().catch((error) => log(`no log of the phone's runtime: ${error.message}`));
      await watched?.catch(() => undefined);
      await look('pkill -INT -x screenrecord', 10_000).catch(() => undefined);
      await film.catch(() => undefined);
      await adb('pull', movie, path.join(out, 'moon-session.mp4')).catch((error) => log(`no film: ${error.message}`));
    }
  });
}

await run(main, HERE ? 32 : 18);
