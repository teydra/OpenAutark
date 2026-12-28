// The proof that the phone's page reaches its PC also when it did not hear the app's hello (NativePort.pageLoaded, PageHello). The app hands
// the page its port once a WebView calls the page finished, and Android's WebView says that at a change of the hash too, however little of
// the page is there: nobody listens yet, and the page stayed without its PC until somebody closed the app (28.12.2026, about one early
// start in eight). Luck decides there, so this one decides itself which hello the page hears, with a line that runs before the page's own.
// A throwaway company with one PC, a phone joined to it, and per step one load of the page.
// Owns: which hello counts, how often the app says it, that what is shared arrives once. Never: how the app opens cold (join.mjs, bubble.mjs).
// Run: node hello.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>

import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, quoted, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk) { console.error('usage: node hello.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

/** Longer than all hellos of the app together (PageHello: 45 s). */
const ALL = 55_000;
const has = (text) => (seen) => typeof seen === 'string' && seen.includes(text);

/** Runs in the page before its own code. `miss`: so many hellos never reach it. `slow`: it stands still so long once the first came.
 *  `early`: its hash changes before anything has loaded. window.hellos: when each hello came and what came through its port. */
const before = ({ miss = 0, slow = 0, early = false }) => `(() => {
  if (window !== top) return;
  const hellos = window.hellos = [];
  addEventListener('message', (event) => {
    if (event.data !== 'autark-port') return;
    const hello = { at: Math.round(performance.now()), told: [] };
    hellos.push(hello);
    if (hellos.length <= ${miss}) { event.stopImmediatePropagation(); return; }
    event.ports[0].addEventListener('message', ({ data }) => hello.told.push({ t: JSON.parse(data).t, at: Math.round(performance.now()) }));
    if (hellos.length === 1) for (const end = performance.now() + ${slow}; performance.now() < end;);
  }, true);
  ${early ? "location.hash = location.hash === '#/chats' ? '#/tasks' : '#/chats'; // a reload keeps the place, and the same one again is no change" : ''}
})()`;

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const model = await standIn({ plan: () => [], log });
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`);
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the PC to have its company');
  await pc.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  await phone.install(apk, model.port);
  await phone.pair(pc, 'its page is read');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');

  await phone.open(); // pairing ends with the app closed
  const page = phone.page, hellos = () => page.eval('window.hellos');
  const said = (all) => all.map(({ at, told }, no) => `${no + 1}. at ${(at / 1000).toFixed(1)} s, ${told.length} words through it`).join('; ');
  /** How many hellos came after the first one the page answered; the ones before it may have come too early (the note above). */
  const extra = (all) => {
    const heard = all.findIndex(({ told }) => told.length);
    if (heard < 0) throw new Error(`the page heard none of its hellos: ${said(all)}`);
    return all.length - 1 - heard;
  };
  const loaded = () => until(() => page.eval('window.hellos && document.readyState'), (state) => state === 'complete', 'the page to load anew', 60_000, 100);
  await page.ask('Page.enable');
  let line;
  /** The page stands still, as `slow` has it: it has answered nothing for two seconds. */
  const still = () => until(() => Promise.race([page.eval('1').catch(() => 1), sleep(2_000).then(() => 'still')]), (said) => said === 'still', 'the page to stand still', 60_000, 100);
  /** The page loaded anew with `how` before its own code, until it is `there`. */
  const load = async (how, there = loaded) => {
    if (line) await page.ask('Page.removeScriptToEvaluateOnNewDocument', { identifier: line });
    ({ identifier: line } = await page.ask('Page.addScriptToEvaluateOnNewDocument', { source: before(how) }));
    await page.eval('void (delete window.hellos, setTimeout(() => location.reload(), 50))');
    await there();
  };
  let letters = 0;
  /** A chat the PC makes now stands in the page's list of chats: the page has its PC. */
  const reached = async (ms = ALL) => {
    const title = `Letter ${++letters}`;
    const chat = await pc.call('chats.create', { title, agentIds: [manager.id] });
    await page.eval("location.hash = '#/chats'");
    await until(() => page.text(), has(title), `the PC’s chat "${title}" on the page`, ms);
    return chat;
  };
  const share = (text) => shell(`am start -W -n ${APP}/com.teydralab.autark.android.MainActivity -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT ${quoted(text)}`);
  /** The shared text waits on the page, and the chat it is given to holds it once. */
  const arrives = async (chat, text) => {
    await until(() => page.text(), has('Pick a chat for the text'), 'the page to ask for a chat for what was shared', ALL);
    await page.eval(`location.hash = ${JSON.stringify(`#/chat/${chat.id}`)}`);
    const field = await until(() => page.eval("[...document.querySelectorAll('.composer-area textarea')].map((one) => one.value).join('')"), has(text), 'the shared text in that chat', 30_000);
    const told = (await hellos()).flatMap((hello) => hello.told).filter(({ t }) => t === 'share').length;
    if (told !== 1 || field.trim() !== text) throw new Error(`"${text}" went to the page ${told} times and the chat holds "${field}"`);
  };

  await step('a page that hears the first hello gets no other', async () => {
    await load({}); await reached(); await sleep(ALL);
    const all = await hellos();
    fact(`heard at once: ${said(all)}`);
    if (extra(all)) throw new Error(`${extra(all)} more hellos for a page that had answered`);
  });
  await step('a page whose hash changes before it has loaded reaches its PC', async () => {
    // WebView decides whether it calls that page finished too early, so it gets a few loads to do so.
    for (let time = 1, met = false; time <= 5 && !met; time++) {
      await load({ early: true });
      await reached().catch(async (error) => { await phone.picture('early'); throw new Error(`${error.message}; hellos: ${said(await hellos())}`); });
      const all = await hellos();
      met = !all[0].told.length;
      fact(`hash changed before the page was there, load ${time}: ${said(all)}${met ? '' : ' (the first hello was heard: not the case this step is for)'}`);
    }
  });
  await step('a page that misses three hellos takes the fourth, and what was shared meanwhile arrives once', async () => {
    await load({ miss: 3 });
    await until(hellos, (all) => all?.length > 0, 'the first hello');
    await share('Bread and two lemons');
    const chat = await reached().catch(async (error) => { await phone.picture('missed'); throw new Error(`${error.message}; hellos: ${said(await hellos())}`); });
    await arrives(chat, 'Bread and two lemons');
    await phone.picture('shared');
    fact(`three missed: ${said(await hellos())}; the shared text stands in its chat once`);
  });
  await step('a page too slow to answer the first hello gets a second port in its place, and what was shared meanwhile arrives once', async () => {
    await load({ slow: 10_000 }, still);
    await share('A stamp for the letter');
    await loaded();
    const chat = await reached();
    await arrives(chat, 'A stamp for the letter');
    const all = await hellos();
    fact(`slow to answer: ${said(all)}; the shared text stands in its chat once`);
    if (all.length < 2) throw new Error('one hello only; this step needs a page that gets a second');
  });
  await step('no second hello while the PC is off, and the PC is there again once it is on', async () => {
    await pc.stop(); await load({}); await sleep(ALL);
    const all = await hellos();
    fact(`the PC off for ${ALL / 1000} s: ${said(all)}`);
    await pc.start(); await reached(120_000);
    if (extra(all) || (await hellos()).length !== all.length) throw new Error('the app says hello again for a PC that is off');
  });
  if (page.errors.length) fact(`errors of the page: ${[...new Set(page.errors)].join(' / ')}`);
}

await run(main, 25);
