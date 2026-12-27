// The proof of what starts a call on the phone (apps/android OwnIntent, PhoneRoutes, OpenedCall; the page's CallPill takeCallLink): a
// throwaway company (company.mjs) and a phone in an emulator. An address opens its chat and no more; the app's own ways – the bubble's
// Call with the page behind it and without one, a ring's Accept in the notice – start or answer the call. Opened again from Recents, the
// app starts no second one. Neither an early End nor Android starting the service again may leave a call running.
// Whether a call runs is what the PC says (calls.live, the call's row in the chat), never what the phone shows.
// Owns: the order of the steps and what must hold after each. Never: a real company, account, model or phone; how a call sounds (the
// emulator has no sound).
// Run: node calls.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>

import path from 'node:path';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, screenSize, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { clip, sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk) { console.error('usage: node calls.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);
const need = (ok, what) => { if (!ok) throw new Error(what); };

const COLD = 90_000; // give a new page this long to start the call; watch just as long after an early End
const STAYS = 26_000; // longer than the page waits for the app's word on a call (accepted-call.ts OPENED_WAIT_MS)
const ANSWER = '(?:text|content-desc)="[^"]{0,24}\\b(?:Answer|Accept)\\b[^"]{0,24}"'; // Android's own word in a call's notice (an icon can stand beside it), or the app's

async function main() {
  const relay = await meetingServer(relayDir);
  cleanup.push(() => relay.child.kill());
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  // One ring for each tag: a ring nobody answers wakes its agent again, about the same line.
  const rung = new Set();
  const model = await standIn({ log, plan: ({ tag }, _tools, results) => {
    if (!tag?.startsWith('ring') || (rung.has(tag) && !results.length)) return [];
    rung.add(tag);
    return [{ tool: /tools.?.?call$/, args: { name: 'call.ring', args: { to: 'human', why: 'A test of the ring' } }, gives: /ringing/ }];
  } });
  cleanup.push(() => model.close());
  const pc = new Pc({ relayUrl: `ws://127.0.0.1:${relay.port}`, appRoot, out });
  cleanup.push(() => pc.stop(true));
  await pc.start();
  need((await useStandIn(pc.call, `http://127.0.0.1:${model.port}/v1`)).length > 0, 'the stand-in is no usable model');
  await until(() => pc.call('remote.state'), (state) => Boolean(state?.self?.myId && state.self.companyId), 'the company to have its key and IDs');
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = (await pc.call('chats.create', { title: 'Manager', agentIds: [manager.id] })).id;

  /** The calls the PC knows now, ringing or running. */
  const live = async () => (await pc.call('calls.live')).calls;
  /** The calls that chat has had: each leaves its row there. */
  const rows = async () => (await pc.call('messages.list', { conversationId: chat, limit: 100 })).map((message) => message.meta?.call).filter(Boolean);
  const added = async (before) => (await rows()).filter((row) => !before.some((old) => old.id === row.id));
  // step keeps going after failures. Never credit a later scene with a call left running by an earlier one.
  const idle = async (when) => {
    const calls = await live();
    need(!calls.length, `${when}: a call is already live: ${clip(JSON.stringify(calls), 400)}`);
  };
  // A scene that fails keeps where the phone's page is and what it shows. An ended app took its page along, so the one there now is asked.
  // Android closes an app that gives no answer for 5 s, and the emulator's drawing sometimes stands still that long (three times on 24 and
  // 25.12.2026, in the app's system bar too). Where Android's own log says so, the scene runs once more and the summary tells it; twice is a failure.
  const scene = (title, work) => step(title, async () => {
    for (let again = false; ; again = true) {
      await idle(title);
      const before = await phone.frozen().catch(() => false); // no baseline: no retry
      try { await work(); if (again) fact(`${title}: the second run held`); return; } catch (error) {
        // Keep the stack before waiting for a replacement page: the log can roll over while the app starts again.
        // If Android was still writing the report, look once more after the failure pictures.
        let hang, report;
        const keepHang = async () => {
          const now = await phone.frozen().catch(() => undefined);
          if (!now || now.line === before?.line) return;
          hang = now;
          report = await phone.whereItStood(now).catch((gone) => gone.message);
          fact(`${title}: Android: ${clip(report, 500)}`);
        };
        await keepHang();
        await phone.attach().catch((gone) => log(`no page after the failure: ${gone.message}`));
        fact(`${title}: failed with the page at ${await place().catch((gone) => gone.message)}`);
        await phone.failed(title, report ?? 'no new hang yet').catch((gone) => log(`nothing kept: ${gone.message}`));
        if (!hang?.pid || !hang.file) await keepHang();
        if (again || before === false || !hang) throw error;
        fact(`${title}: runs once more, because Android closed the app as not responding (${clip(hang.line, 120)}); what failed: ${clip(error.message, 300)}`);
      }
      await afresh();
    }
  });
  /** As a scene finds the phone: no call, the app in front. A call the closed app had ends as lost 30 s after its process, a ring by itself. */
  const afresh = async () => {
    await shell('input keyevent HOME'); await sleep(1500); // Android would open the page again, and that one would take the call up again
    await phone.killed().catch((gone) => log(`no process to end: ${gone.message}`));
    await ended(90_000); await opened(); await usable();
  };
  const running = (what, ms) => until(async () => (await live()).find((call) => call.state === 'running'), (call) => Boolean(call?.callId), what, ms);
  // Hung up on the phone, as a person does: a call belongs to the device that holds it.
  const ended = (ms = 30_000) => until(live, (calls) => calls.length === 0, 'the call to end', ms);
  const END = `[...document.querySelectorAll('button')].find((button) => /^(Hang up|End call)$/.test(button.getAttribute('aria-label') ?? ''))`;
  /** The app in front with its page drawn, wherever that stands. */
  const opened = async () => { await phone.open(); await shown(); };
  const shown = () => until(() => phone.page.text(), (text) => typeof text === 'string' && text.trim().length > 20, 'Autark’s page to show something', 90_000);
  // async: after a kill there is no page, and that too has to reach the catch behind it instead of hiding what failed.
  const place = async () => phone.page.eval('location.hash');
  const inTheChat = (which = chat) => until(place, (hash) => typeof hash === 'string' && hash.startsWith(`#/chat/${which}`), 'the chat on the phone’s page', 90_000);
  const phones = async () => (await pc.devices()).find((device) => device.self).caps?.appPhones ?? [];
  const usable = () => until(phones, (ids) => ids.length > 0, 'the app’s phone use at the PC', 90_000);

  /** For a while no call at all: asked again and again, because one that ends at once would be gone in the end; its row stays. */
  const noCall = async (when, before) => {
    const end = Date.now() + STAYS;
    while (Date.now() < end) { const calls = await live(); need(!calls.length, `${when}: a call began: ${clip(JSON.stringify(calls), 400)}`); await sleep(700); }
    const after = await rows();
    need(after.length === before.length, `${when}: the chat has ${after.length} call rows, ${before.length} before`);
    fact(`${when}: the page is at ${await place()} and no call began within ${STAYS / 1000} s`);
  };
  /** The bubble's own Call; it knows the chat the page had open last. */
  const pressCall = async (when, action = 'bubble-call') => {
    await idle(when);
    const before = await rows();
    // Retry only an explicit “not pressed”. A missed answer is not permission to press twice.
    let pressed;
    const said = await until(() => { pressed = Date.now(); return phone.tell(action); },
      (text) => text !== 'no bubble' && text !== 'no chat', 'the bubble to know a chat and call it', 60_000, 2000);
    const [answer, delay] = typeof said === 'string' ? said.split(' pending ') : [];
    need(answer === `calls ${chat}`, `${when}: the bubble ${said?.error ?? said}, not ${chat}`);
    return { before, pressed, delay: Number(delay) };
  };
  const pressEnd = async (when) => {
    const end = await phone.tell('bubble-end'); need(end === 'ended', `${when}: the bubble's End: ${end}`);
  };
  const bubbleCalls = async (when) => {
    const { before } = await pressCall(when);
    const call = await running(`${when}: the bubble's call`, COLD);
    need(call.conversationId === chat, `${when}: the call runs in ${call.conversationId}`);
    const fresh = await added(before);
    need(fresh.length === 1 && fresh[0].id === call.callId, `${when}: live ${call.callId}, new rows: ${fresh.map((row) => row.id)}`);
    await phone.picture(when.replace(/[^a-z]+/gi, '-').toLowerCase());
    fact(`${when}: the bubble's Call started ${call.callId} in its chat`);
    return call.callId;
  };
  const bubbleRoundTrip = async (when) => {
    await bubbleCalls(when);
    await pressEnd(when);
    await ended();
  };
  let rings = 0;
  const ring = async () => {
    const tag = `ring-${++rings}`;
    await pc.call('messages.send', { conversationId: chat, body: `Call me. CHAT=${chat} WORKDIR=- TAG=${tag}` });
    return until(async () => (await live()).find((call) => call.state === 'ringing'), (call) => Boolean(call?.callId), `the ring ${tag}`, 120_000, 300);
  };

  await step('the app, paired, with its bubble', async () => {
    await phone.install(apk, model.port);
    await shell(`pm grant ${APP} android.permission.RECORD_AUDIO`);
    await phone.pair(pc);
    await phone.openSettings(); need(phone.withPage, 'the emulator’s WebView is too old for Autark’s page');
    await phone.letAgents(true, true); await phone.screenUse(true); await usable();
    await phone.page.go(`#/chat/${chat}`); await inTheChat();
    await phone.picture('chat');
  }, true);

  await scene('an address opens the chat, the app open', async () => {
    const before = await rows();
    await phone.page.go('#/chats'); await until(place, (hash) => hash === '#/chats', 'the list of chats');
    await phone.openAt(`#/chat/${chat}?call=1`); await inTheChat();
    await noCall('an address while the app is open', before); await phone.picture('address-app-open');
  });
  await scene('an address opens the chat, the app ended', async () => {
    const before = await rows();
    await phone.killed(); await phone.openAt(`#/chat/${chat}?call=1`); await inTheChat();
    await noCall('an address after the app’s end', before); await phone.picture('address-app-ended');
  });
  await scene('an address in the page itself', async () => {
    const before = await rows();
    await phone.page.go('#/chats'); await until(place, (hash) => hash === '#/chats', 'the list of chats');
    await phone.page.go(`#/chat/${chat}?call=1`); await inTheChat();
    await noCall('an address in the page', before);
  });

  await scene('the bubble’s Call, the page behind it', async () => {
    await usable();
    await phone.page.go(`#/chat/${chat}`); await inTheChat(); await sleep(2000);
    await shell('input keyevent HOME'); await sleep(2000);
    await bubbleRoundTrip('the page behind the bubble');
  });
  const coldBubble = async () => {
    // The preceding ring may have opened a different chat; leave this one for the bubble.
    await phone.openAt(`#/chat/${chat}`); await inTheChat(); await sleep(2000);
    await shell('input keyevent HOME'); await sleep(1500);
    await phone.killed(); await usable(); await sleep(3000);
  };
  await scene('the bubble’s Call, no page there', async () => {
    await coldBubble();
    await bubbleRoundTrip('no page behind the bubble');
  });

  await scene('the app opened again from Recents', async () => {
    await shell('input keyevent HOME'); await sleep(1500);
    for (const [, task] of (await shell('am stack list')).matchAll(new RegExp(`taskId=(\\d+): ${APP}/`, 'g'))) await shell(`am stack remove ${task}`);
    await phone.killed(); await usable(); await sleep(3000);
    await bubbleRoundTrip('a bubble call that opened the app');
    const before = await rows();
    await phone.killed(); await shell('input keyevent HOME'); await sleep(1500);
    await shell('input keyevent APP_SWITCH'); await sleep(2500); await phone.picture('recents');
    const [width, height] = await screenSize();
    await phone.press({ x: width / 2, y: height / 2 });
    await until(() => shell('dumpsys activity activities | grep -E "ResumedActivity" | head -1'), (front) => front.includes(APP), 'the app in front again', 20_000);
    await phone.attach(); await shown();
    await noCall('the app opened again from Recents', before); await phone.picture('from-recents');
  });

  await scene('a ring, accepted in its notice', async () => {
    await opened(); await shell('input keyevent HOME'); await sleep(1500);
    const call = await ring();
    await shell('cmd statusbar expand-notifications'); await sleep(800);
    const at = await until(async () => { const seen = await phone.onScreen(); return phone.middles(seen, ANSWER)[0] ?? phone.words(seen); }, (found) => found?.x > 0, 'the notice’s Accept', 25_000, 300);
    await phone.picture('ring-notice'); await phone.press(at);
    const answered = await running('the accepted call', 40_000);
    need(answered.callId === call.callId, `another call runs: ${answered.callId}, it rang ${call.callId}`);
    fact('a ring, accepted in its notice: that call runs');
    await until(() => phone.page.eval(`Boolean(${END})`), (there) => there === true, 'Hang up on the page', 30_000);
    await phone.picture('ring-accepted'); await phone.page.eval(`void ${END}.click()`); await ended();
  });
  await scene('a ring goes on when only its chat is opened', async () => {
    await opened(); await phone.page.go('#/chats');
    const call = await ring();
    await phone.openAt(`#/chat/${call.conversationId}?answer=${call.callId}&autoAudio=1`, { callAccept: call.callId });
    await inTheChat(call.conversationId); await phone.picture('ring-and-address');
    let looks = 0;
    for (let calls = await live(); calls.some((one) => one.callId === call.callId); calls = await live()) {
      need(calls.every((one) => one.state === 'ringing'), 'the address answered the ring'); looks += 1; await sleep(500);
    }
    need(looks > 5, `the ring was seen ${looks} times after the address`);
    const row = (await pc.call('messages.list', { conversationId: call.conversationId, limit: 100 })).map((message) => message.meta?.call).find((one) => one?.id === call.callId && one.ring);
    need(row?.ring && row.ring.answeredAt === undefined, `the ring's row says: ${clip(JSON.stringify(row ?? null), 400)}`);
    fact('a ring goes on when only its chat is opened: it rings to its end and nobody answered it');
  });

  await scene('Android ends the process during a bubble call', async () => {
    await coldBubble();
    const id = await bubbleCalls('the call before Android ends the app');
    await shell('input keyevent HOME'); await sleep(1500); // Android must not reopen the page that held the call
    const [device] = await usable();
    const drawn = await phone.drawn();
    const pid = await shell(`pidof ${APP}`);
    const stillRunning = async () => {
      const calls = await live();
      need(calls.length === 1 && calls[0].callId === id && calls[0].state === 'running', `${id} did not survive until redial`);
    };

    // The kill goes first: the direct link's end reaches the PC only while the phone still has a network. Android starts
    // the service again a second later or more; by then the way back is shut, until we have seen the old link gone.
    const cut = Date.now();
    phone.cable.cut(true);
    try {
      await phone.killed('sleep 0.5; svc wifi disable; svc data disable'); // a pinned PC is reachable directly, not just over the relay
      await until(phones, (ids) => Array.isArray(ids) && !ids.includes(device), 'the old phone link to go', 10_000);
      await stillRunning();
    } finally {
      phone.cable.cut(false);
      await shell('svc wifi enable; svc data enable');
    }
    await until(phones, (ids) => ids.includes?.(device), 'the same phone back within the call’s grace', cut + 25_000 - Date.now());
    const back = Date.now() - cut;
    need(back < 30_000, `the phone returned too late (${back} ms) to test redial`);
    await stillRunning();
    const next = await shell(`pidof ${APP}`);
    need(next !== pid, `the app still has process ${pid}`);
    await ended(cut + 45_000 - Date.now());
    const row = (await rows()).find((one) => one.id === id);
    need(row?.lost && row.endedAt >= cut + 28_000 && row.endedAt <= cut + 45_000, `${id}: expected a lost call after its 30 s grace`);
    need(await phone.drawn() === drawn, 'Android reopened the page instead of just the service');
    need((await phones()).includes(device), 'the service went away again');
    fact(`Android replaced process ${pid} with ${next}; phone ${device} was back after ${back} ms, but ${id} ended as lost after ${row.endedAt - cut} ms`);
  });

  await scene('End while the bubble’s call is opening the app', async () => {
    await coldBubble();
    const drawn = await phone.drawn();
    const { before, pressed, delay } = await pressCall('cold start', 'bubble-early');
    need(delay >= 950 && delay < 5000, 'not a pending End within 5 s: ' + delay + ' ms');
    // DotCall stops even a page that first reports its voice after End. Allow an in-flight start to close,
    // but look for a delayed call for as long as we would have waited for a successful cold start.
    const stop = Date.now() + COLD;
    do {
      const calls = await live();
      if (calls.length) {
        need(Date.now() - pressed <= 20_000, `call live after the start window: ${clip(JSON.stringify(calls), 400)}`);
        await ended(5000);
      }
      await sleep(500);
    } while (Date.now() < stop);
    await idle('after early End');
    const fresh = await added(before);
    need(fresh.length <= 1 && fresh.every((row) => row.endedAt && row.startedAt <= pressed + 20_000), `early End: extra, late or open rows: ${fresh.map((row) => row.id)}`);
    need((await phone.drawn()) > drawn, 'the cold call never opened the app');
    fact(`End handled before the page took the call, ${delay} ms after Call: ${fresh.length} new call rows, none left open or running over ${COLD / 1000} s`);
  });
}

await run(main, 45);
