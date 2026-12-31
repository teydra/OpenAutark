// The proof of "Agents may work on this phone" (apps/android AgentsHere): a throwaway company (company.mjs) whose agent looks at the
// phone's screen again and again, and a phone in an emulator whose switch is tapped on its page. Off refuses the look on the phone
// itself although the PC allows it, on lets it through, both survive the app's end; with the older app first, the choice a person had
// survives the update and nothing goes on that was off. Last, the same phone in the PC's own Wi-Fi without the meeting server: this
// machine needs the address 10.0.2.2 for it (phone-pc.yml), which is what the emulator calls the machine it runs on.
//   --apk <apk>              the app (build type phonepc)
//   --before <apk>           the same app from before it had the switch: the updates start from it
//   --runtime-before <folder> a runtime that does not know the switch: the older PC
//   --without <apk,apk>      builds that have no such switch (Play): their page shows none of it
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model or phone.
// Run: node switch.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk> [the others]

import os from 'node:os';
import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { controlByTaps } from './control-by-taps.mjs';
import { hearsNotices, staysStopped, stubbornPlan, typesAsAKeyboard } from './control-holds.mjs';
import { EmulatorPhone, TITLE } from './emulator-phone.mjs';
import { clip, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk, before, oldRuntime] = ['runtime', 'relay', 'out', 'apk', 'before', 'runtime-before'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk) { console.error('usage: node switch.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk> [--before <apk>] [--runtime-before <folder>] [--without <apk,apk>]'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };

const SEEN = /\d+ elements/; // what phone.ui_tree gives
const ON_THE_PHONE = /does not let agents work on this phone/; // AgentsRule.OFF, the phone's own words
const BY_THE_PC = /switches that on the phone itself/; // comm-only.ts
const ITS_ROWS = ['Agents on this phone', 'Agents may work on this phone'], RUNS = TITLE;
const ASKS = /notification "Let the AI use this phone"/; // app-driver.ts PHONE_USE_OFF, ask-use.ts ASKED_USE

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  const does = { look: 'phone.ui_tree', ask: 'phone.ask_use' }; // by the first word of a turn's tag
  const model = await standIn({ plan: ({ device, tag }, _tools, results) => stubbornPlan({ device, tag, results }) ?? [{ tool: /tools.?.?call$/, args: { name: does[(tag ?? 'look').split('-')[0]], args: { device } }, gives: /./ }], log });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
  await pc.call('devices.rename', { id: (await pc.devices()).find((device) => device.self).id, name: 'Office PC' });
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = (await pc.call('chats.create', { title: 'Manager', agentIds: [manager.id] })).id;

  let row; // the phone in the PC's list, as it was found last
  const known = new Set();
  const onThePc = async () => (await pc.devices()).find((device) => device.id === row.id);
  const pcSays = (off, ms = 60_000) => until(onThePc, (device) => device && Boolean(device.commOnly) === off, `the PC's list to say ${off ? '"Agents off"' : 'that agents may'}`, ms);
  const allowOnThePc = async (on) => { await pc.call('devices.commOnly', { id: row.id, on: !on }); await pcSays(!on); };
  const usable = () => until(() => pc.devices(), (list) => list.some?.((device) => device.self && device.caps?.appPhones?.includes(row.id)), 'the app’s phone use at the PC', 90_000);
  /** A phone with that app, paired; what it is in the PC's list. */
  const newPhone = async (which) => {
    await phone.install(which, model.port);
    await phone.pair(pc);
    row = await until(async () => (await pc.devices()).find((device) => device.kind === 'phone' && !known.has(device.id)), Boolean, 'the phone in the PC’s list');
    known.add(row.id);
  };
  /** Android's own two steps, done as the person who had phone use on. */
  const withPhoneUse = async () => { await phone.open(); await phone.screenUse(true); await usable(); };
  let looks = 0;
  /** One turn of the agent; `what` is the first word of its tag. */
  const agentsTurn = async (what) => {
    const tag = `${what}-${++looks}`;
    await pc.call('messages.send', { conversationId: chat, body: `${what === 'ask' ? 'Ask for the phone' : "Look at the phone's screen"}. CHAT=${chat} WORKDIR=- TAG=${tag} DEVICE=${row.n}` });
    return until(() => model.seen.turns.find((one) => one.about === tag), (one) => one?.ended, `the agent's turn ${tag}`, 180_000);
  };
  /** The agent looks at the phone's screen (or asks its person for it); what it read. */
  const look = async (when, expected, what = 'look') => {
    const turn = await agentsTurn(what);
    fact(`${when}: the agent's step gave: ${clip(turn.results[0].replace(/\s+/g, ' '), 330)}`);
    need(expected.test(turn.results[0]), `${when}: the step should have given ${expected}`);
  };
  /** The PC allows it, the phone does not. */
  const refusedByThePhone = async (when) => {
    await pcSays(true); await look(`${when}, the PC told`, BY_THE_PC);
    await allowOnThePc(true); need(await phone.serviceOn(), 'Android’s own switch is not on any more');
    await look(`${when}, the PC made to allow it, Android's Accessibility switch still on`, ON_THE_PHONE);
  };
  const stands = async (on, screen, when, asks = false) => {
    const state = await until(() => phone.agents(), (one) => one?.on === on && one.screen === screen && one.asks === asks, `${when}: the app to say on ${on}, screen ${screen}, asks ${asks}`, 30_000);
    fact(`${when}: the app says ${JSON.stringify({ on: state.on, asks: state.asks, screen: state.screen })}, its page: ${await phone.switches()}`);
  };
  /** Nobody decided and nothing is set up: the agent gets nothing but may ask, until the person says "Don't ask". */
  const asksUntilTold = async () => {
    await usable(); need(!(await onThePc()).commOnly, 'the PC says "Agents off" although nobody decided');
    need(!(await phone.asked()), 'the phone shows a request nobody made');
    await look('nobody decided', ASKS); await until(() => phone.asked(), Boolean, 'the request on the phone', 20_000);
    await phone.askedOnThePage('asked-by-an-agent');
    await look('nobody decided, the agent asks', ASKS, 'ask');
    need(await phone.asked(), 'the request is gone although nobody answered'); await phone.openSettings();
    await stands(false, 'off', 'asked, not answered', true);
    await phone.tap('button', 'Don’t ask');
    await stands(false, 'off', 'tapped "Don’t ask"');
    await until(() => phone.asked(), (there) => !there, 'the request to go', 20_000);
    await phone.picture('told-not-to-ask');
    await pcSays(true); await look('"Don’t ask", the PC told', BY_THE_PC);
    await allowOnThePc(true); await look('"Don’t ask", the PC made to allow it', ON_THE_PHONE);
    need(!(await phone.asked()), 'the phone asks again after "Don’t ask"');
    fact('after "Don’t ask" the agent is refused and the phone shows no request');
  };

  if (before) {
    await step('an update for somebody who had nothing on', async () => {
      await newPhone(before);
      await phone.install(apk); await phone.openSettings();
      need(phone.withPage, 'the emulator’s WebView is too old for Autark’s page');
      await stands(false, 'off', 'updated, nothing was on', true);
      need(!(await phone.serviceOn()), 'Android’s Accessibility switch went on');
      await phone.bothLooks('updated-nothing-on');
      await asksUntilTold();
      await phone.letAgents(true, true);
      await stands(true, 'off', 'tapped on, its notice about phone use left with Back');
      await phone.picture('on-nothing-below');
      await phone.uninstall();
    });
    await step('an update for somebody whose PC had "Agents off" for this phone', async () => {
      await newPhone(before); await withPhoneUse();
      await allowOnThePc(false);
      await phone.install(apk); await phone.openSettings();
      await stands(false, 'off', 'updated, "Agents off" was set on the PC');
      await refusedByThePhone('that off');
      await phone.uninstall();
    });
    await step('an update for somebody whose phone ran agents', async () => {
      const itsPc = (status) => until(() => pc.phonePc(), (device) => (device?.status === 'online') === (status === 'online'), `the phone's own PC ${status} in the list`, 120_000);
      await newPhone(before); await phone.open();
      await phone.tell('relay', { relay: `ws://127.0.0.1:${relay.port}` });
      await phone.tell('on', { code: (await pc.call('remote.invite', { role: 'own', name: (await phone.state()).name })).code });
      await phone.isOn(600_000); await itsPc('online');
      await phone.install(apk);
      await phone.backAlone(await phone.drawn(), 120_000); // Android says that the app is a new one, and that is enough
      fact('updated, and the phone’s own agents are back with nobody opening the app');
      await phone.openSettings(); await phone.battery();
      await stands(true, 'off', 'updated, agents ran on it, phone use was off');
      await phone.isOn(600_000); await itsPc('online'); await phone.picture('updated-ran-agents');
      await phone.letAgents(false); await phone.quiet(); await itsPc('offline');
      await phone.killed(); await phone.openSettings(); await phone.quiet();
      fact('off: the phone’s own agents end, and opening the app again brings none back');
      await phone.letAgents(true); await phone.isOn(); await itsPc('online');
      fact('on again: they are back without a question or a code');
      await phone.uninstall();
    });
  }

  await step(before ? 'an update for somebody who had phone use on' : 'the first time on', async () => {
    await newPhone(before ?? apk);
    if (before) {
      await withPhoneUse(); await look('the app before the switch', SEEN);
      await phone.install(apk); await phone.openSettings(); await usable();
    } else {
      await phone.openSettings(); need(phone.withPage, 'the emulator’s WebView is too old for Autark’s page');
      await stands(false, 'off', 'a new app', true); await phone.letAgents(true, true); await phone.letAgents(false);
      await controlByTaps(phone); await usable();
    }
    await stands(true, 'on', before ? 'updated, nothing tapped' : 'on');
    await until(() => pc.devices(), (list) => list.some?.((device) => device.self && device.caps?.switchPhones?.includes(row.id)), 'the PC to know that this phone has its own switch');
    await phone.bothLooks('on');
    await look('on', SEEN);
  }, true);

  await step('off', async () => {
    await phone.letAgents(false); await stands(false, 'off', 'tapped off');
    await phone.bothLooks('off');
    await refusedByThePhone('off');
  });
  await step('off, and the app ended and opened again', async () => {
    await phone.killed(); await phone.openSettings(); await usable();
    await stands(false, 'off', 'opened again');
    await refusedByThePhone('off after the app’s end');
  });
  await step('on again', async () => {
    await phone.letAgents(true); await stands(true, 'on', 'tapped on: what was on beneath it is back, no question');
    await pcSays(false); await look('on again', SEEN);
    await phone.killed(); await phone.openSettings(); await usable();
    await stands(true, 'on', 'opened again'); await look('on after the app’s end', SEEN);
  });
  await step('a field that takes its words only from a keyboard', () => typesAsAKeyboard({ phone, turn: agentsTurn, fact }));
  await step('a call among many large notifications', () => hearsNotices({ pc, until, fact }));
  await step('stopped in Android’s settings', async () => {
    await staysStopped({ phone, fact });
    const from = Date.now();
    await phone.openSettings(); await usable(); await stands(true, 'on', 'opened after the stop'); await look('opened after the stop', SEEN);
    fact(`opened again by its person, the agent could look ${Math.round((Date.now() - from) / 1000)} s later`);
  });
  // 25.12.2026: at home the phone and the PC lie in one Wi-Fi, and the app still waited for the meeting server before it tried the PC.
  await step('in the PC’s Wi-Fi, without the meeting server', async () => {
    need(Object.values(os.networkInterfaces()).flat().some((one) => one.address === '10.0.2.2'), 'this machine has no address in the emulator’s Wi-Fi (phone-pc.yml gives it one)');
    const holds = (list) => list.some((device) => device.self && device.caps?.appPhones?.includes(row.id));
    /** The app ends and is opened again; how long the PC was without it, in seconds. */
    const opened = async (when) => {
      const gone = until(() => pc.devices(), (list) => Array.isArray(list) && !holds(list), 'the PC to see the app’s end', 30_000, 100).then(() => Date.now());
      const [from] = await Promise.all([gone, phone.killed()]);
      const [back] = await Promise.all([usable().then(() => Date.now()), phone.openSettings()]);
      const took = Math.round((back - from) / 1000);
      fact(`${when}: the app ended and opened again, and the PC had it back after ${took} s`);
      await look(when, SEEN);
      return took;
    };
    try {
      phone.cable.cut(true);
      await look('the meeting server gone while the app is open', SEEN);
      const refused = await opened('a meeting server that refuses');
      relay.child.kill('SIGSTOP'); phone.cable.cut(false);
      const silent = await opened('a meeting server that takes the line and never answers');
      need(silent < refused + 8, `the app waited for the meeting server before it tried the PC: ${silent} s with a silent one, ${refused} s with one that refuses`); // its wait for an answer is 15 s
    } finally { relay.child.kill('SIGCONT'); phone.cable.cut(false); }
  });
  if (oldRuntime) await step('a PC with an older Autark', async () => {
    const turnInto = async (root) => { await pc.stop(); pc.appRoot = root; await pc.start(); await usable(); };
    await turnInto(oldRuntime);
    await look('an older PC, on', SEEN);
    await phone.letAgents(false);
    need(!(await onThePc()).commOnly, 'the older PC took the switch it cannot know');
    await look('an older PC that still believes it is allowed, off', ON_THE_PHONE);
    await turnInto(appRoot); await pcSays(true);
    fact('the PC updated: it hears of the off by itself');
    await phone.letAgents(true); await pcSays(false); await look('on, the PC updated', SEEN);
  });
  for (const other of (arg('without') ?? '').split(',').filter(Boolean)) await step(`${path.basename(other)}: no such switch`, async () => {
    await phone.uninstall(); await newPhone(path.resolve(other));
    await phone.openSettings('This phone');
    need(await phone.agents() === null, 'the app tells its page of the switch');
    const text = await phone.page.text(), found = ITS_ROWS.filter((words) => text.includes(words)), carries = await phone.state() !== null;
    need(!found.length, `the page shows ${found.join(', ')}`);
    need(text.includes(RUNS) === carries, `"${RUNS}" is ${carries ? 'missing' : 'on a page whose app cannot do it'}`);
    fact(`${path.basename(other)}: none of "${ITS_ROWS.join('", "')}" on its page, "${RUNS}" ${carries ? 'under "This phone"' : 'neither'}; its switches: ${await phone.switches() || 'none'}`);
    await phone.bothLooks(path.basename(other, '.apk'), 'This phone');
  });
}

await run(main, 50);
