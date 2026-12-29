// The proof of "Start without a PC" (docs/PHONE_RUNTIME.md, stage 2): a phone alone, with no PC anywhere, holds a company, and an
// agent in it does a real job there.
//   --apk <apk>   the app in a running emulator (own-phone.mjs), used by touch: its own start screen, then the first questions on
//                 the page. The stand-in for the model is entered there as a person enters a server of their own: Local server, vLLM,
//                 its address, Add
//   --process     the runtime alone, started the way the app starts it (--attended --own --key-in --peer self, the key and the phone
//                 over stdin): the company without Android, for a quick look on any Linux; there the first questions go over its door,
//                 all but the terms, which only a person accepts
// What it goes through: the size is asked before anything is fetched, the phone's Linux, the first questions, the Manager works
// (shell: a file, a git commit, read back), the app ended and opened again, the page's own process ended again and again at one place
// (the app leaves that place and never opens it in a circle), the app's process ended by Android and nobody opening it,
// a to-do that comes due while the phone sleeps and no agent works, the same as the first with no network at all, what must not be there (a key file, or a key or the company's keys in a log), and with
// --apk the end of it: Delete and Cancel change nothing, Delete and yes leave nothing of the company on the phone.
// A turn counts only when each of its steps gave what it should and its own file and commit lie on the phone.
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model or meeting server; never prints a
// key, a token or the company's keys – it compares them here and says where one stands.
// Run: node own.mjs --out <empty folder> (--apk <apk> [--minutes <until that to-do is due, 3>] | --process --runtime <folder with app/>)

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { OwnHome } from './own-home.mjs';
import { need, OnAndroid, seconds, WORDS, wrote } from './own-phone.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const appRoot = arg('runtime') && path.resolve(arg('runtime'));
const out = arg('out') && path.resolve(arg('out'));
const apk = arg('apk') && path.resolve(arg('apk'));
if (!out || Boolean(apk) === process.argv.includes('--process') || (!apk && !appRoot)) {
  console.error('usage: node own.mjs --out <folder> (--apk <apk> | --process --runtime <folder>)');
  process.exit(2);
}
const MINUTES = Number(arg('minutes') ?? 3); // how long the phone sleeps before its work is due
const { log, fact, step, cleanup, run } = proof(out);

// ---- the runtime without Android --------------------------------------------------------------------------------------------

/** What the app does with the runtime, done by this script (own-home.mjs). */
class OnProcess {
  constructor() {
    // port 9 of this machine: a meeting server where nothing answers
    this.runs = new OwnHome({ appRoot, home: path.join(out, 'phone'), relay: 'ws://127.0.0.1:9', says: (names) => log(`   the runtime says: ${names}`) });
    this.home = this.runs.home; this.data = this.runs.data; this.dir = path.join(this.home, 'autark-proof');
  }
  async begin(part, model) {
    await part('the runtime starts as the app starts it, with no company and no PC', () => this.open(), true);
    await part('the first questions, over the runtime’s door', async () => {
      // The terms stay unaccepted here: that is the person's own step, and this runtime rightly takes it from no script. --apk taps the card.
      need((await useStandIn((...asked) => this.call(...asked), `http://127.0.0.1:${model.port}/v1`)).length, 'the stand-in is no usable model');
      this.chat = (await this.call('onboarding.start')).conversationId;
    }, true);
  }
  open() { return this.runs.open(); }
  end() { return this.runs.end(); }
  async call(...asked) { return this.runs.call(...asked); }
  say(text) { return this.call('messages.send', { conversationId: this.chat, body: text }); }
  readFile(name) { const file = path.join(this.dir, name); return existsSync(file) ? readFileSync(file, 'utf8') : undefined; }
  files() { return readdirSync(this.home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)); }
  async logs() {
    // the runtime's door is described in runtime.json, for programs on this machine: its code belongs there
    const files = this.files().filter((file) => file.startsWith(this.data) && !/\.db(?:-wal|-shm)?$|runtime\.json$/.test(file));
    return [['what the runtime printed', this.runs.printed(), true], ...files.map((file) => [path.relative(this.home, file), readFileSync(file, 'latin1'), /\.log(?:\.|$)/.test(file)])];
  }
  async secrets() { return this.runs.secrets(); }
  async keyFiles() { return this.files().filter((file) => path.basename(file) === 'runtime.key').join(', '); }
  async close() { writeFileSync(path.join(out, 'phone.log'), this.runs.printed()); this.runs.kill(); }
}

// ---- the agent's work -------------------------------------------------------------------------------------------------------

/** Three commands in the phone's Linux, and what each must give: a file, a git commit (the newest stands first), the file read back. */
const plan = ({ dir, tag }) => [
  { args: { command: `mkdir -p ${dir} ; cd ${dir} ; echo ${wrote(tag)} > note-${tag}.txt` }, gives: /^exit 0\b/ },
  { args: { command: `git init -q . ; git add . ; git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m ${tag} ; git log --oneline`, cwd: dir }, gives: new RegExp(`^exit 0\\s+[0-9a-f]{7,} ${tag}(?:\\r?\\n|$)`) },
  { args: { command: `cat note-${tag}.txt`, cwd: dir }, gives: new RegExp(`^exit 0\\s+${wrote(tag)}(?![\\w-])`) },
].map((one) => ({ tool: /shell.?.?exec$/, ...one }));

/** Where one of these stands in a log, never what it is. */
function leaks(texts, secrets) {
  const shapes = [['a line with a key', /"key"\s*:\s*"[A-Za-z0-9+/]{43}="/], ['a line with the company’s keys', /"grant"\s*:\s*\{/]];
  const bare = ['something with a key’s shape', /(?<![\w+/=-])[A-Za-z0-9+/]{43}=(?![\w+/=])/];
  return texts.flatMap(([name, text, own]) => [
    ...(secrets.some((secret) => text.includes(secret)) ? [`${name}: a secret of this company`] : []),
    ...[...shapes, ...(own ? [bare] : [])].filter(([, shape]) => shape.test(text)).map(([what]) => `${name}: ${what}`),
  ]);
}

// ---- the way ----------------------------------------------------------------------------------------------------------------

async function main() {
  const model = await standIn({ plan, log });
  cleanup.push(() => model.close());
  const phone = apk ? new OnAndroid({ apk, out, log, fact }) : new OnProcess();
  cleanup.push(() => phone.close());
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { await phone.failed?.(title); throw error; } }, must);
  const messages = () => phone.call('messages.list', { conversationId: phone.chat, limit: 50 });
  let manager, company;
  // The person's own ID here, not the company's: that one exists once a meeting server confirmed it, and this phone has none.
  const myId = async () => (await until(() => phone.call('remote.state'), (state) => Boolean(state?.self?.myId), 'the company to have its key')).self.myId;

  /** A message to the Manager and its whole turn: one turn, every step right, the answer in the chat, the file and the commit on the
   *  phone's disk, where there was none before. The seconds it took. */
  const turn = async (tag) => {
    const note = `note-${tag}.txt`, began = Date.now();
    need(phone.readFile(note) === undefined, `${note} is on the phone before anybody wrote it`);
    const before = new Set((await messages()).map((message) => message.id));
    await phone.say(`Write a note, commit it with git and read it back. CHAT=${phone.chat} WORKDIR=${phone.dir} TAG=${tag}`);
    const answer = (list) => Array.isArray(list) && list.findLast((message) => message.authorId === manager.id && message.state === 'final' && !before.has(message.id) && /^(?:DONE|FAILED|STOPPED)/.test(message.body ?? ''));
    const said = answer(await until(messages, answer, `the Manager’s answer about ${tag}`, 240_000, 1000)).body;
    need(/^DONE after 3 tool calls/.test(said), `no finished turn: ${clip(said, 400)}`);
    const turns = model.seen.turns.filter((one) => one.about === tag);
    need(turns.length === 1 && turns[0].ended && !turns[0].wrong.length, `${tag}: ${turns.length} turns, ended ${turns.map((one) => one.ended).join()}, wrong steps ${turns.map((one) => one.wrong.join('+') || 'none').join()}`);
    need(phone.readFile(note)?.trim() === wrote(tag), `${note} on the phone holds ${clip(JSON.stringify(phone.readFile(note)) ?? 'nothing', 200)}`);
    need(new RegExp(`\\tcommit(?: \\(initial\\))?: ${tag}$`, 'm').test(phone.readFile('.git/logs/HEAD') ?? ''), `the commit ${tag} is not in the folder's git`);
    await phone.shows?.(tag);
    return seconds(began);
  };
  /** The company as it was: the same ID, and the chat with what was said in it. */
  const theSame = async (tag) => {
    need(await myId() === company, 'another company is open than before');
    need((await messages()).some((message) => message.authorId === manager.id && message.body?.includes(wrote(tag))), 'the chat does not hold what was said before');
  };

  await phone.begin(part, model);

  await part('the Manager works on the phone', async () => {
    manager = (await phone.call('agents.list')).find((agent) => agent.template === 'manager');
    company = await myId();
    need(manager && company, 'the company has no Manager or no key');
    const devices = (await phone.call('devices.list')).filter((device) => device.status !== 'revoked');
    fact(`the company's devices: ${devices.map((device) => `${device.name} (${device.kind}, ${device.status})`).join('; ')}`);
    need(devices.filter((device) => device.kind === 'pc').length === 1, 'the company has another PC than this phone');
    fact(`a message to the Manager, a file written, committed and read back in the phone's Linux (${await turn('first')} s); file and commit are on the phone's disk`);
  }, true);

  await part('ended and opened again', async () => {
    await phone.end();
    const began = Date.now();
    await phone.open();
    const took = seconds(began);
    await theSame('first');
    fact(`ended, then opened again: the same company and chat after ${took} s without a question; one more turn (${await turn('again')} s)`);
  });

  if (apk) await part('a page that stops again and again', async () => {
    const chat = `#/chat/${encodeURIComponent(phone.chat)}`, ends = [];
    const stops = async () => { const { ended, at } = await phone.pageStops(); ends.push(ended); return at; };
    await phone.page.go(chat);
    const behind = await phone.pageStopsBehind(); // counts for no place: the first stop in front is still a first one
    need(behind.rests || behind.apart > 60, `stopped twice within ${behind.apart} s behind the home screen, and the app opened it there once more`);
    need(behind.at === chat, `stopped twice behind the home screen, and back in the app the page stands at ${behind.at || 'the start page'}, not at the chat`);
    fact(`the page's process ended twice behind the home screen, ${behind.apart} s apart: ${behind.rests ? 'no page until the app was opened' : 'a new page at once'}, and then the chat again`);
    need(await stops() === chat, 'after its first stop the page does not stand at the chat again');
    let at = await stops();
    while (at === chat && ends.at(-1) - ends.at(-2) > 60_000 && ends.length < 5) at = await stops(); // a slow emulator: only stops within a minute belong together
    need(at !== chat, `stopped ${ends.length} times at the chat, and the app opened it there once more`);
    const left = at || 'the start page', apart = Math.round((ends.at(-1) - ends.at(-2)) / 1000), waits = [];
    for (let end = 0; end < 3; end += 1) { const began = Date.now(); need(await stops() !== chat, 'the start page stopped, and the app went back to the chat'); waits.push(seconds(began)); }
    fact(`the page's process ended at the chat: open there again; ended there once more ${apart} s later: ${left} instead; three more ends there: a new page each time, after ${waits.join(', ')} s; the Manager works on (${await turn('page')} s)`);
  });

  if (apk) await part('ended by Android, and nobody opens the app', async () => {
    const { gone, back } = await phone.endedByAndroid();
    await theSame('first');
    fact(`the app's process killed: its Linux gone after ${gone} s, the company open again after ${back} s with nobody opening the app; the Manager's whole turn meanwhile (${await turn('alone')} s)`);
    await phone.open();
  });

  if (apk) await part('work with a time, while the phone sleeps', async () => {
    const { phone: android } = phone, ahead = await android.clockAhead(), now = () => Date.now() + ahead; // the phone's clock, to a second
    const alarmFor = async (at) => { const text = await android.clockText(at); return until(() => android.alarm(), (alarm) => alarm.when === text, `Android's alarm at ${text}`, 20_000, 1000); };
    // The runtime gives the Manager timed work of its own (a photo and the logo, five minutes after the first answer), and the alarm holds the earliest: only this part's to-do may be due.
    const others = (await phone.call('tasks.list', { status: ['open', 'waiting'] })).filter((one) => one.at);
    for (const { id } of others) await phone.call('tasks.finish', { id, status: 'dropped' });
    if (others.length) fact(`dropped first, because it had a time too: ${others.map((one) => one.title).join('; ')}`);
    const minute = Math.ceil(now() / 1000) * 1000, later = minute + 3_600_000, at = minute + MINUTES * 60_000;
    const task = await phone.call('tasks.create', { title: 'Look through the morning list', at: later, to: manager.id });
    await alarmFor(later);
    await phone.call('tasks.update', { id: task.id, patch: { at } });
    const { why } = await alarmFor(at);
    const begun = () => model.seen.turns.filter((one) => one.about === `task ${task.id}`);
    need(!begun().length, 'the work began before its time');
    const { still, stood, said } = await android.asleep(async () => {
      await until(() => begun()[0]?.ended, Boolean, 'the work to begin on the sleeping phone, and its turn to end', at - now() + 120_000);
    });
    const late = (begun()[0].at + ahead - at) / 1000;
    need(begun().length === 1 && late > -2 && late < 60, `${begun().length} turns, the first ${late} s after its time`);
    const rang = [...said.matchAll(/^\s*(\d+\.\d+) .*work is due: (.*)$/gm)].map(([, when, what]) => ({ after: Number(when) - at / 1000, what })).filter(({ after }) => after > -2 && after < 60);
    need(rang.length === 1 && rang[0].what === 'the runtime hears it', `Android's alarm: ${JSON.stringify(rang)}; the app's lines: ${clip(said, 800)}`);
    const own = /the processor stood still for (\d+) of the \d+ s since it was set/.exec(said)?.[1];
    need(own, `the app does not say how long the processor stood still: ${clip(said, 800)}`);
    fact(`a to-do due in ${MINUTES} min, the phone off its charger, dark and in deep sleep (${still} to the end), no agent working: Android's alarm (exact by ${why}) moved with the to-do's time and went off ${rang[0].after.toFixed(1)} s after it, the agent's turn began ${late.toFixed(1)} s after it; the processor stood still for ${stood} s of that sleep, by the app's own word for ${own} s until the alarm`);
    await phone.open();
  });

  // Without any network there is no meeting server either; the emulator could not find the public one from the beginning.
  await part(apk ? 'opened with no network at all' : 'opened once more, the meeting server unreachable as before', async () => {
    await phone.end();
    await phone.network?.(false);
    try {
      const began = Date.now();
      await phone.open();
      const took = seconds(began);
      await theSame('first');
      const relay = (await phone.call('remote.relay')).status;
      need(relay !== 'connected', 'it reached a meeting server');
      fact(`${apk ? 'no network' : 'no meeting server'} (the runtime says "${relay}"): open after ${took} s, and a whole turn runs (${await turn('offline')} s)`);
    } finally { await phone.network?.(true); }
  });

  await part('no key where none belongs', async () => {
    const files = await phone.keyFiles();
    need(!files, `a key file lies in the data folder: ${files}`);
    const texts = await phone.logs(), found = leaks(texts, await phone.secrets());
    need(!found.length, `a secret in a log – ${found.join('; ')}`);
    fact(`no runtime.key; neither the runtime's key nor the company's keys in ${texts.length} places searched (${clip(texts.map(([name]) => name).join(', '), 500)})`);
  });

  if (!apk) { await part('it ends when the app closes its pipe', () => phone.end()); return; }

  await part('Delete, then Cancel: nothing changes', async () => {
    const before = await phone.owns();
    need(before, 'no company lives on this phone before it is asked');
    const asked = await phone.askedToDelete('Cancel');
    await sleep(3000);
    need(await phone.owns() === before, 'the company is not there any more after Cancel');
    await theSame('first');
    fact(`before it deletes it asks: ${clip(asked, 300)} After Cancel the company is there and the Manager works (${await turn('kept')} s)`);
  });

  await part('Delete, then yes: nothing of it stays', async () => {
    const { phone: android } = phone;
    await phone.call('tasks.create', { title: 'Look through the list of tomorrow', at: Date.now() + 86_400_000, to: manager.id });
    await until(() => android.alarm(), (alarm) => alarm.when, 'an alarm of Android\'s before the deletion', 20_000, 1000);
    const took = await phone.deleted(), { when } = await android.alarm();
    need(!when, `Android still holds an alarm for ${when}`);
    fact(`gone ${took} s after the yes: no file of its Linux, no key box, none of its keys in the app's files and no alarm; "${WORDS.start}" is offered again, also after the app was opened anew`);
  });
}

await run(main, 45);
