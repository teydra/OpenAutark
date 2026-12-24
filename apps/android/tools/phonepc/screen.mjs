// The proof that agents get a screen of their own on a phone without a PC (docs/PHONE_RUNTIME.md, stage 8): the company lives on the phone
// alone, its person has switched on Full access there, and an agent opens an app, reads, taps and types in it on a second screen, while
// the person writes in an app of theirs, and while the phone lies locked and dark. Then the same with Autark's own app (own-app.mjs).
// What it goes through: the company as own.mjs makes it (own-phone.mjs), adbd without root, the person's PIN, finger and Full access
// (person.mjs), adb fetched by the first app an agent opens, the agent's work twice, and who else on the phone could reach that adb.
// A turn counts only when each of its steps gave what it should and the app itself wrote down the taps and the words, on another display than
// the person's; what the person would notice is read from their own app: its focus, its touches, the word they go on writing.
// The model is a stand-in; the runtime, its tools, adb and the second screen are the real ones.
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model or meeting server, or a PC.
// Run: node screen.mjs --out <empty folder> --apk <apk>, with probe/build.sh's apps in the folder "probe" beside the APK

import { existsSync } from 'node:fs';
import path from 'node:path';
import { arg, proof, until } from './company.mjs';
import { APP, look, shell } from './emulator-page.mjs';
import { PRIVATE } from './emulator-phone.mjs';
import { ownHold, ownParts, ownPlan, SECOND } from './own-app.mjs';
import { need, OnAndroid, seconds } from './own-phone.mjs';
import { AGENTS, asAnotherApp, Person } from './person.mjs';
import { clip, sleep, standIn } from './stand-in.mjs';

const out = arg('out') && path.resolve(arg('out'));
const apk = arg('apk') && path.resolve(arg('apk'));
const apps = apk && path.join(path.dirname(apk), 'probe');
if (!out || !apk || !['person.apk', 'agent.apk', 'read.jar'].every((name) => existsSync(path.join(apps, name)))) {
  console.error('usage: node screen.mjs --out <folder> --apk <apk>, and beside the APK the folder "probe" from probe/build.sh');
  process.exit(2);
}
const { log, fact, step, cleanup, run } = proof(out);

// ---- the agent's work -------------------------------------------------------------------------------------------------------

const typed = (tag) => `written-by-the-agent-${tag}`;
/** The middle of the line that `what` fits in the list of what is on the screen: `class "text" (description) #id (actions) @x,y`. */
const at = (tree, what) => { const [, x, y] = /@(\d+),(\d+)/.exec(String(tree).split(/\\n|\n/).find((line) => what.test(line)) ?? '') ?? []; return { x: Number(x), y: Number(y) }; };
const counted = (tree) => Number(/Count (\d+)/.exec(String(tree))?.[1]);

/** `open-…`: the app is opened, and where it came is the answer. Else the whole work: read, tap twice, type, read again; the places to
 *  tap are taken from what was read. */
const plan = ({ tag, device }, _tools, results) => {
  const call = (name, args, gives = /./) => ({ tool: /tools.?.?call$/, args: { name, args: { ...args, device } }, gives });
  const act = (args, gives) => call('phone.act', args, gives);
  const own = ownPlan({ tag, results, call, act });
  if (own) return own;
  if (tag.startsWith('open')) return [call('phone.open', { package: AGENTS }, /\\?"screen\\?":/)];
  const first = results[1], button = at(first, /Count \d/), field = at(first, /field hint|EditText/);
  return [
    call('phone.open', { package: AGENTS }, SECOND),
    call('phone.ui_tree', {}, /Count \d/),
    act({ action: 'tap', ...button }), act({ action: 'tap', ...button }),
    act({ action: 'tap', ...field }), act({ action: 'type', value: typed(tag) }),
    call('phone.ui_tree', {}, new RegExp(`(?=[\\s\\S]*Count ${counted(first) + 2}\\b)(?=[\\s\\S]*${typed(tag)})`)),
  ];
};

// ---- the way ----------------------------------------------------------------------------------------------------------------

async function main() {
  const model = await standIn({ plan, log, hold: (tag, done) => ownHold(tag, done) ?? (done ? sleep(1500) : undefined) }); // a model thinks between its steps, and an app draws meanwhile
  cleanup.push(() => model.close());
  const own = new OnAndroid({ apk, out, log, fact }), { phone } = own;
  cleanup.push(() => own.close());
  const person = new Person({ phone, fact, apps });
  const part = (title, work, must) => step(title, async () => { try { await work(); } catch (error) { await own.failed(title); throw error; } }, must);
  let manager, screen, ports;

  /** A message to the Manager, over the runtime's door: the person's hands and screen stay out of it. What each step of its one turn gave. */
  const turn = async (tag) => {
    const messages = () => own.call('messages.list', { conversationId: own.chat, limit: 50 });
    const before = new Set((await messages()).map((message) => message.id));
    await own.call('messages.send', { conversationId: own.chat, body: `Work in an app on this phone. CHAT=${own.chat} WORKDIR=${own.dir} TAG=${tag} DEVICE=${screen}` });
    const answer = (list) => Array.isArray(list) && list.findLast((message) => message.authorId === manager && message.state === 'final' && !before.has(message.id) && /^(?:DONE|FAILED|STOPPED)/.test(message.body ?? ''));
    const said = answer(await until(messages, answer, `the Manager’s answer about ${tag}`, 300_000, 1000)).body;
    need(/^DONE after/.test(said), `no finished turn: ${clip(said, 500)}`);
    const turns = model.seen.turns.filter((one) => one.about === tag);
    need(turns.length === 1 && turns[0].ended && !turns[0].wrong.length, `${tag}: ${turns.length} turns, wrong steps ${turns.map((one) => one.wrong.join('+') || 'none').join()}`);
    return turns[0].results;
  };
  /** The agent's app has it all, and none of it happened on the person's display. */
  const arrived = (lines, tag, more = () => true) => {
    const displays = new Set(lines.map((line) => /^display=(\d+)/.exec(line)?.[1]));
    need(displays.size === 1 && !displays.has('0'), `the agent's app was on display ${[...displays].join(' and ') || 'none'}`);
    const clicks = lines.filter((line) => line.includes(' click count='));
    need(clicks.length === 2 && clicks.every(more), `two taps should have come: ${clicks.join('; ') || 'none did'}`);
    const words = lines.findLast((line) => line.includes(' text=')) ?? ''; // the second turn's tap may land inside what the first one wrote
    need(words.includes(typed(tag)), `its field holds ${clip(words, 200) || 'nothing'}`);
    return [...displays][0];
  };

  await own.begin(part, model);

  await part('adb without root, as on a phone one buys', async () => {
    await phone.unroot(); own.rpc = undefined;
    manager = (await own.call('agents.list')).find((agent) => agent.template === 'manager').id;
    ports = await phone.listens();
    const devices = (await own.call('devices.list')).filter((device) => device.status !== 'revoked');
    need(devices.filter((device) => device.kind === 'pc').length === 1, 'the company has another PC than this phone');
    fact(`the company's devices: ${devices.map((device) => `${device.name} (${device.kind})`).join('; ')}; adb's shell on the phone is the user shell`);
  }, true);

  await part('the person’s PIN, finger and apps', () => person.getsReady(), true);

  await part('agents may use the phone’s screen', async () => {
    await person.letsAgentsUseIt();
    const devices = await until(() => own.call('devices.list'), (list) => list.some?.((device) => device.self && device.caps?.appPhones?.includes(device.caps.onPhone)), 'the app’s phone use to reach the phone’s own runtime', 60_000);
    screen = devices.find((device) => device.id === devices.find((one) => one.self).caps.onPhone).n;
    fact(`the phone is device ${screen} for the agents that run on it`);
  }, true);

  await part('Full access, as the app leads to it', async () => {
    const took = await person.givesFullAccess();
    await phone.picture('full-access');
    phone.page?.close(); phone.page = undefined; own.rpc = undefined; await phone.ways(); // the pairing may have started adbd anew
    fact(`Full access switched on by touch, the finger, Wireless debugging and the pairing among it (${took} s); its helper runs as the user shell, and Wireless debugging is off again`);
  }, true);

  await part('the first app an agent opens brings adb onto the phone', async () => {
    const began = Date.now(), before = await phone.received(), meanwhile = new Set();
    for (let go = 1; ; go += 1) {
      await person.goesHome(); await person.listens();
      const home = await person.front(), [got] = await turn(`open-${go}`);
      if (SECOND.test(got)) {
        need(await person.front() === home, `the person's screen shows ${await person.front()} now`);
        break;
      }
      meanwhile.add(clip(/why[\\":\s]+([^"\\]+)/.exec(got)?.[1] ?? got, 300));
      need(seconds(began) < 600, `no second screen after ${seconds(began)} s: ${[...meanwhile].join(' | ')}`);
      await sleep(15_000);
    }
    need(await look(`ls ${PRIVATE}/root/usr/bin/adb 2>/dev/null`), 'adb is not in the phone’s Linux');
    await phone.picture('second-screen-behind-home');
    fact(`the agent's app is on a screen of its own ${seconds(began)} s after the first try, ${(((await phone.received()).app - before.app) / 1e6).toFixed(1)} MB received; the person's screen still shows their home. Until then the agent heard: ${[...meanwhile].join(' | ') || 'nothing, adb was there in time'}`);
  }, true);

  await part('it works there while the person writes', async () => {
    await person.beginsToWrite('before');
    const front = await person.front(), began = Date.now();
    await person.listens();
    await turn('beside');
    const took = seconds(began), display = arrived(await person.heard('agent'), 'beside');
    await phone.picture('person-beside');
    const noticed = await person.heard('person');
    need(!noticed.length, `the person's app noticed it: ${clip(noticed.join('; '), 400)}`);
    need(await person.front() === front, `the person's screen shows ${await person.front()}, not ${front}`);
    need(await person.keyboard(), 'the person’s keyboard is gone');
    await person.writes('after'); await person.wrote('beforeafter');
    need((await person.heard('agent')).findLast((line) => line.includes(' text=')).endsWith(typed('beside')), 'what the person wrote came into the agent’s app');
    await phone.picture('person-goes-on');
    fact(`on display ${display} the agent read, tapped twice and typed (${took} s). The person's app got no touch and kept the focus, their keyboard stayed open, and what they wrote next went on in their own field`);
  });

  await part('the same while the phone is locked and dark', async () => {
    await person.putsAway(); await person.listens();
    const began = Date.now();
    const noticed = await person.away(() => turn('locked'));
    const display = arrived(await person.heard('agent'), 'locked', (line) => line.endsWith('deviceLocked=true'));
    need(!noticed.length, `the phone did not stay as it lay: ${noticed.join(', ')}`);
    fact(`locked and dark, the same work on display ${display} (${seconds(began)} s): the lock stayed shut and the screen dark`);
    await person.takesUp();
    await phone.picture('taken-up');
  });

  await part('nobody else on the phone reaches that adb', async () => {
    const folder = (await look(`find /data/data/${APP} -type s -path '*/.adb/*' 2>/dev/null`)).split('\n').find((file) => file.endsWith('/server'))?.replace(/\/server$/, '');
    need(folder, 'adb’s server has no socket in its folder');
    const mode = await shell(`stat -c %a ${folder}`), others = await asAnotherApp(`ls ${folder} ; echo there`);
    need(mode === '700', `the folder of adb's sockets has mode ${mode}`);
    need(/denied/i.test(others), `another app sees that folder: ${clip(others, 200)}`);
    const now = await phone.listens(), more = now.split(', ').filter((port) => !ports.split(', ').includes(port));
    need(!more.length, `the app listens on more than before adb came: ${more.join(', ')}`);
    const programs = await look(`ps -A -o USER,ARGS | grep -E '[a]db( |$)' | grep "^$(stat -c %U /data/data/${APP})"`);
    fact(`adb listens in a folder of the app's own (mode 700, another app gets "${clip(others.split('\n')[0], 160)}"), on no port (${now}); its programs: ${clip(programs.replace(/\s+/g, ' '), 300) || 'none seen'}`);
  });

  await ownParts({ part, own, person, turn, model, fact, out });
}

await run(main, 60);
