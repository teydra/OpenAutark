// The proof that Android's WebView draws the plan bubble in the phone's top row (apps/desktop/src/ui/shell/PlanRings.tsx,
// styles/plan-rings.css) as the page means it. Every test in a desktop browser passed while the WebView (124 and 133) drew the list of
// plans as a black bar (28.12.2026): a mask on a scrolling list inside a round, clipped box. The page knows nothing of it, so this one
// reads the points of the picture the WebView draws. Not those of the screen: there the emulator's own graphics (swangle) leave parts of
// the page out that its picture holds and another renderer shows; the screen's picture lies beside it for the eye.
// A throwaway company whose PC holds three made-up plans, a phone joined to it; light and dark, each from a cold start.
// Owns: what must be seen of the row and the bubble. Never: a real plan or account; how the bubble behaves (apps/desktop/test/ui/plan-rings-window.test.mjs).
// Run: node bubble.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk>

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { arg, meetingServer, Pc, proof, until } from './company.mjs';
import { APP, shell } from './emulator-page.mjs';
import { EmulatorPhone } from './emulator-phone.mjs';
import { readPng, share } from './pixels.mjs';
import { sleep, standIn, useStandIn } from './stand-in.mjs';

const [appRoot, relayDir, out, apk] = ['runtime', 'relay', 'out', 'apk'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk) { console.error('usage: node bubble.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk>'); process.exit(2); }
const { log, fact, step, cleanup, run } = proof(out);

const HOUR = 3_600_000;
/** Name, provider, percent used of five hours and of the week. More than the bubble has room for, or its list has nothing to fade. None of Claude
 *  or Codex: the PC would fetch their programs meanwhile, find nobody signed in and take the plans out of the row. */
const PLANS = [['Studio', 'copilot', 66, 38], ['Workshop', 'grok-cli', 9, 5], ['Reserve', 'kimi-cli', 20, 70]];

/** The plans as a PC keeps them that has read them itself, put beside the stand-in's account while the PC is off. */
function writePlans(data) {
  const db = new DatabaseSync(path.join(data, 'workforce.db'), { timeout: 10_000 }), now = Date.now();
  const like = db.prepare('SELECT * FROM accounts LIMIT 1').get();
  for (const [at, [label, provider, short, week]] of PLANS.entries()) {
    const windows = [{ name: '5h', windowMinutes: 300, usedPercent: short, resetsAt: now + 2 * HOUR }, { name: 'weekly', windowMinutes: 10_080, usedPercent: week, resetsAt: now + 144 * HOUR }];
    const row = {
      ...like, id: randomUUID(), provider, label, auth: 'cli', home: path.join(out, 'nobody', label), base_url: null, secret_id: null, env_var: null, state: 'ok', plan: 'max', email: null,
      limits: JSON.stringify({ readAt: now, windows }), cooling_until: null, priority: 50 + at, enabled: 1, created_at: now, checked_at: now,
    };
    const names = Object.keys(row);
    db.prepare(`INSERT INTO accounts (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...names.map((name) => row[name]));
  }
  db.close();
}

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
  await pc.stop();
  writePlans(pc.data);
  await pc.start();
  const known = await pc.call('usage.list', { refresh: true });
  fact(`the PC has read its accounts: ${known.map(({ label, limits }) => `${label} ${limits?.windows?.length ?? 0} limits${limits?.stale ? ', stale' : ''}`).join('; ')}`);
  if (known.length !== PLANS.length) throw new Error(`the PC names ${known.length} plans, not ${PLANS.length}`);
  // The phone joins only now: whether it finds a PC again that has restarted is a matter of the link, not of the bubble.
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  await phone.install(apk, model.port);
  await phone.pair(pc, 'its page is read');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');

  /** A cold start on the tasks, with the plans' icon in the top row. */
  const anew = async () => {
    phone.page?.close(); phone.page = undefined;
    await shell(`am force-stop ${APP}`);
    await sleep(1500);
    await phone.open();
    await phone.page.go('#/tasks');
    try { await until(() => phone.page.spot('.plan-rings'), (at) => at?.hit, 'the plans’ icon in the top row', 90_000); } catch (error) {
      // No second try: a phone without the icon is a fault of its own. What both sides hold says whose.
      await phone.picture('no-icon');
      fact(`no icon: the page is at ${await phone.page.eval(`location.hash + ', its top row ' + (document.querySelector('.mobile-top')?.outerHTML ?? 'not there').slice(0, 1500)`)}`);
      fact(`no icon: the page says ${(await phone.page.text()).replace(/\s+/g, ' ').slice(0, 400)}`);
      fact(`no icon: the PC names ${JSON.stringify(await pc.call('usage.list')).slice(0, 1500)}`);
      throw error;
    }
    await sleep(2500);
  };

  /** What the WebView draws now, and what of the page must be on it: `read(selector)` gives each of its elements' boxes in the picture's
   *  points with its name and the colour the page gives it as background. The words of a text, not its whole line, are its box (`words`). */
  const drawnNow = async (name) => {
    await phone.picture(name);
    const png = Buffer.from((await phone.page.ask('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    writeFileSync(path.join(out, `page-${name}.png`), png);
    const picture = readPng(png);
    const read = async (selector, words = false) => JSON.parse(await phone.page.eval(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length).map((el) => {
      const range = document.createRange(); range.selectNodeContents(el);
      const box = (${words} ? range : el).getBoundingClientRect(), by = devicePixelRatio;
      return { name: (el.getAttribute('aria-label') || el.textContent).trim().slice(0, 24), left: box.left * by, top: box.top * by, right: box.right * by, bottom: box.bottom * by, colour: (getComputedStyle(el).backgroundColor.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number) };
    }))`));
    return { picture, read };
  };
  /** What part of a box is not its most frequent colour: nothing where nothing is drawn. */
  const ink = (picture, box) => {
    const seen = new Map();
    for (let y = Math.ceil(box.top); y < Math.min(picture.height, box.bottom); y += 1) for (let x = Math.ceil(box.left); x < Math.min(picture.width, box.right); x += 1) { const key = picture.at(x, y).join(); seen.set(key, (seen.get(key) ?? 0) + 1); }
    if (!seen.size) return 0; // a box beside the picture
    const [ground] = [...seen].sort((a, b) => b[1] - a[1])[0];
    return 1 - share(picture, box, ground.split(',').map(Number));
  };
  const percent = (part) => `${Math.round(part * 100)}%`;
  /** Every one of them has something on it, a line or a letter; the fault left whole boxes empty. */
  const drawn = (where, picture, boxes, least = 0.03) => {
    const parts = boxes.map((box) => ({ name: box.name, part: ink(picture, box) }));
    fact(`${where}: ${parts.map(({ name, part }) => `${name} ${percent(part)}`).join(', ')} drawn on`);
    const empty = parts.filter(({ part }) => part < least).map(({ name }) => name);
    if (!parts.length || empty.length) throw new Error(`${where}: ${empty.length ? `nothing in the picture where the page has ${empty.join(', ')}` : 'the page has none of it'}`);
  };
  const TITLE = '.mobile-top .frame-header-text';
  const CELLS = '.mobile-top .frame-header-cell button';

  const looks = (look) => async () => {
    await shell(`cmd uimode night ${look === 'dark' ? 'yes' : 'no'}`);
    await sleep(2500);
    await anew();
    const wrong = []; // every picture is taken and read, whatever the one before it showed
    const holds = async (work) => { try { await work(); } catch (error) { wrong.push(error.message); } };

    const closed = await drawnNow(`${look}-row`);
    await holds(async () => drawn(`${look}, the row`, closed.picture, [...await closed.read(TITLE, true), ...await closed.read(CELLS)]));

    await phone.touch(() => phone.page.spot('.plan-rings'), 'the plans’ icon');
    await until(() => phone.page.eval(`document.querySelector('.plan-bubble')?.getAnimations().every((one) => one.playState === 'finished') ?? false`), (is) => is === true, 'the bubble to be open', 15_000);
    await sleep(1000);
    const list = JSON.parse(await phone.page.eval(`(() => { const el = document.querySelector('.plan-bubble ul'); return JSON.stringify({ plans: el.children.length, wide: el.scrollWidth, room: el.clientWidth }); })()`));
    fact(`${look}, the list: ${list.plans} plans, ${list.wide} px in ${list.room} px of room`);
    const open = await drawnNow(`${look}-bubble`);
    if (list.plans !== PLANS.length || list.wide <= list.room) wrong.push(`${look}: the list is not longer than its room, so this proves nothing`);
    await holds(async () => {
      const [bubble] = await open.read('.plan-bubble'), [list] = await open.read('.plan-bubble ul');
      const ground = share(open.picture, { ...list, left: list.left + 24, top: list.top + 2, bottom: list.bottom - 2 }, bubble.colour);
      fact(`${look}, the bubble: ${percent(ground)} of the list is its own ground, ${bubble.colour.join(' ')}`);
      if (ground < 0.7) throw new Error(`${look}: only ${percent(ground)} of the bubble's list has the bubble's colour ${bubble.colour.join(' ')}`);
    });
    await holds(async () => {
      const [list] = await open.read('.plan-bubble ul'), whole = (box) => box.right <= list.right;
      drawn(`${look}, the plans in it`, open.picture, [...await open.read('.plan-row-name', true), ...await open.read('.plan-row-left b', true), ...await open.read('.plan-row .plan-ring')].filter(whole));
    });
    await holds(async () => drawn(`${look}, the title beside it`, open.picture, await open.read(TITLE, true)));

    await shell('input keyevent BACK');
    await until(() => phone.page.eval(`!document.querySelector('.plan-bubble')`), (gone) => gone === true, 'Back to close the bubble', 10_000);
    await sleep(1000);
    const after = await drawnNow(`${look}-row-again`);
    await holds(async () => drawn(`${look}, the row after Back`, after.picture, [...await after.read(TITLE, true), ...await after.read(CELLS)]));
    if (wrong.length) throw new Error(wrong.join('; '));
  };
  for (const look of ['light', 'dark']) await step(`the bubble, ${look}`, looks(look));
}

await run(main, 25);
