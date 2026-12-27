// The proof that a device asking to join rings on the phone (apps/desktop/src/runtime/devices/join-notices.ts, apps/android AppNotices):
// a throwaway company with two PCs of one person (company.mjs), that person's phone in an emulator, and further runtimes that ask with
// their code. Whoever accepts one types the code the asking runtime shows. The phone listens to one of the two PCs. A request waits at the
// other one or at this one, by whom the asking runtime finds.
// Behind the home screen: Android shows the request's own notification, and it goes when a PC answers. With the app in front: no
// notification, the page says it itself – in Settings › Devices as a row, elsewhere as a toast in the status line.
// Owns: the order of the steps and what must hold after each. Never: a real company, account or phone; prints a request's code or number,
// or keeps a picture or the page's text while one is open.
// Run: node asks.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>

import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { sleep } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk) { console.error('usage: node asks.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

const RINGS = 45_000; // from the PC's row to the phone's notification, and from the answer until it is gone; by itself it stays 5 minutes
/** Waits for a yes; what a failure prints is "false", never a row with its code. */
const yes = (read, what, ms) => until(async () => Boolean(await read()), (is) => is === true, what, ms);
const seconds = (since) => ((Date.now() - since) / 1000).toFixed(1);

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  // `finds`: the address a runtime answers at, then those it looks at – so an asking one finds exactly the PC it is meant to
  const start = async (name, finds) => {
    const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out, name, finds });
    cleanup.push(() => pc.stop(true));
    await pc.start();
    return pc;
  };
  const self = async (pc) => (await pc.call('remote.state')).self;
  const rows = async (pc) => (await pc.call('remote.state')).incoming ?? [];
  /** The person's answer on `pc`: an Accept carries the code `asker` shows for its own request, a decline needs none. */
  const decide = async (pc, id, asker, accept) => {
    const shows = async () => (await asker.call('remote.state')).outgoing?.code;
    if (accept) await yes(shows, 'the asking PC to show its code');
    return pc.call('remote.decide', { id, accept, ...(accept ? { code: await shows() } : {}) });
  };

  const first = await start('pc', '127.0.0.2');
  await first.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: 'Tile House', name: 'Robin' } });
  await yes(async () => (await self(first)).myId, 'the company to have its IDs');
  const mine = (await self(first)).myId;

  const second = await start('second', '127.0.0.3,127.0.0.2');
  await second.call('remote.connect', { code: mine });
  await yes(async () => (await rows(first)).length === 1, 'the second PC to ask at the first');
  await decide(first, (await rows(first))[0].id, second, true);
  const linked = async (one, other) => { const { deviceId } = await self(other); return (await one.devices()).some((device) => device.id === deviceId && device.status === 'online'); };
  await yes(async () => await linked(first, second) && await linked(second, first) && (await self(second)).myId === mine, 'both PCs to be linked as one person’s', 120_000);
  fact('two PCs of one person, linked');

  await phone.install(apk);
  await phone.pair(first, 'its page is read');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');
  await phone.openSettings();
  /** Whether the phone's app listens to that PC now (DeviceCaps.appPhones). */
  const heardBy = async (pc) => Boolean((await pc.devices()).find((device) => device.self)?.caps?.appPhones?.length);
  await yes(async () => await heardBy(first) || await heardBy(second), 'the phone’s app to listen to one of the PCs', 90_000);
  const [here, there] = await heardBy(first) ? [first, second] : [second, first];
  fact(`the phone listens to the ${here === first ? 'first' : 'second'} PC`);
  const address = (pc) => (pc === first ? '127.0.0.2' : '127.0.0.3');

  /** `asker` asks at `holder`; `work` gets the notification's tag once the phone's PC shows the request. Whatever comes of it, no request stays open. */
  const asks = async (asker, holder, work) => {
    await yes(async () => await heardBy(here) && await linked(here, there), 'the phone’s app and both PCs to be linked as before');
    const old = (await rows(here)).map((row) => row.id);
    await asker.call('remote.connect', { code: mine });
    const fresh = async (pc) => (await rows(pc)).find((row) => !old.includes(row.id));
    await yes(() => fresh(here), 'the request on the PC the phone listens to');
    const { id, via } = await fresh(here), shown = Date.now();
    try {
      if (Boolean(via) !== (holder !== here)) throw new Error(`the request waits at the ${via ? 'other PC' : 'phone’s own PC'}, not where this scene needs it`);
      await work(`task:${id}`, shown, (pc, accept) => decide(pc, id, asker, accept));
    } finally {
      if ((await rows(holder)).some((row) => row.id === id)) await holder.call('remote.decide', { id, accept: false }).catch((error) => log(`still open: ${error.message}`));
      await yes(async () => !(await rows(here)).some((row) => row.id === id), 'the request to leave the PC the phone listens to').catch((error) => log(error.message));
    }
  };
  /** Behind the home screen: the notification comes, and goes with the answer given on `at`. */
  const behind = (asker, holder, at, accept, where) => async () => {
    await phone.home();
    const before = await phone.notices();
    await asks(asker, holder, async (tag, shown, answer) => {
      await yes(() => phone.notified(tag), 'the request’s notification on the phone', RINGS).catch(async (error) => {
        fact(`${where}: not under the request’s tag; notices the app gave Android meanwhile, under any tag: ${await phone.notices() - before}`);
        throw error;
      });
      fact(`${where}, app behind the home screen: the notification is there ${seconds(shown)} s after the PC showed the request`);
      await sleep(3000); // a second one for the same request would be here by now
      const { given, alerts } = await phone.rang(tag);
      fact(`${where}: the phone listens to ${[await heardBy(here), await heardBy(there)].filter(Boolean).length} of the two PCs; the notification was given to Android ${given} time(s), and Android called for attention ${alerts} time(s); notices under any tag: ${await phone.notices() - before}`);
      await answer(at, accept);
      const answered = Date.now();
      await yes(async () => !await phone.notified(tag), 'the notification to go after the answer', RINGS);
      await phone.home(true); // opening the app would have taken it away too
      fact(`${where}: ${accept ? 'accepted' : 'declined'} on the ${at === holder ? 'PC that holds it' : 'other PC'}, the notification is gone ${seconds(answered)} s later`);
    });
  };
  /** Where the page speaks of a request now: `toast` in the status line (ui/shell/StatusLine.tsx), `row` anywhere else on it. */
  const spoken = async () => JSON.parse(await phone.page.eval(`(() => {
    const times = (el) => (el?.innerText ?? '').split('asks to join').length - 1;
    const toast = times(document.querySelector('.status-host'));
    return JSON.stringify({ row: times(document.body) > toast, toast: toast > 0 });
  })()`));
  const named = (said) => ['row', 'toast'].filter((one) => said[one]).join(' and ') || 'nothing';
  /** In front, at that place of the page: the page says it there as `as`, Android shows nothing. */
  const front = (asker, holder, route, as) => async () => {
    await phone.openSettings();
    await phone.page.go(route);
    await sleep(2000);
    if (named(await spoken()) !== 'nothing') throw new Error('the page speaks of a request before there is one');
    await asks(asker, holder, async (tag, shown, answer) => {
      await yes(async () => (await spoken())[as], `the request on the page as a ${as}`, RINGS);
      const after = seconds(shown), seen = { row: false, toast: false };
      let now = seen;
      for (let looks = 0; looks < 5; looks += 1) {
        if (await phone.notified(tag)) throw new Error('Android shows a notification although the app is in front');
        now = await spoken();
        seen.row ||= now.row; seen.toast ||= now.toast;
        await sleep(2000);
      }
      await answer(holder, false);
      await yes(async () => named(await spoken()) === 'nothing', 'the page to stop speaking of the request after the answer', RINGS);
      fact(`app in front, ${route}: ${as} after ${after} s, in 10 s seen as ${named(seen)}, before the answer ${named(now)}, no notification; after the answer nothing is left`);
    });
  };
  const far = await start('asks-there', `127.0.0.4,${address(there)}`);
  await step('the request waits at the other PC', behind(far, there, there, false, 'phone at the PC that only shows the request'));
  await step('the app in front, at the devices', front(far, there, '#/settings/devices', 'row'));
  await step('the app in front, elsewhere', front(far, there, '#/tasks', 'toast'));
  await far.stop();
  const near = await start('asks-here', `127.0.0.5,${address(here)}`);
  await step('the request waits at the phone’s own PC', behind(near, here, there, true, 'phone at the PC that holds the request'));
}

await run(main, 25);
