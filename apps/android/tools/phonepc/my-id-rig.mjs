// What the proofs of My ID on the phone share (my-id.mjs, first-start.mjs): the meeting server the app has to be built for, files that name no
// number afterwards, and a PC's company that belongs to a person and has a chat to know it by.
// Owns: these helpers. Never: the order of a proof, or what must hold.

import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { until, withoutCodes } from './company.mjs';

/** The meeting server of this build, by the port the app was built with; low enough that nothing else gets it by chance. */
export const PORT = 23417, LOCAL = `ws://127.0.0.1:${PORT}`;
const LIVE = 'telecoding-relay';

/** A file of the desktop's source or of its tests. */
export const desktop = (file) => import(new URL(`../../../desktop/${file}`, import.meta.url).href);

/** Waits for a yes; what a failure prints is "false", never what was read. */
export const yes = (read, what, ms) => until(async () => Boolean(await read()), (is) => is === true, what, ms);

/** My ID in the profile menu: the small QR code beside the name, or the number under it where the code is off. Both say the number in their
 *  label. A company's own "Device code" stands in the same place and is none. */
export const MY_ID = '.my-id-show, .my-id-small-code[aria-label^="My ID "]';
/** Its digits as the page has them now; '' while there are none. */
export const numberOn = async (page) => (await page(`document.querySelector(${JSON.stringify(MY_ID)})?.getAttribute('aria-label') ?? ''`)).replace(/\D/g, '');

/** Whether the app was built for this machine's meeting server and its code knows no other; the page beside it asks none itself. */
export async function ownServer(apk) {
  const found = { [LIVE]: false, [LOCAL]: false };
  await new Promise((resolve, reject) => {
    const child = spawn('unzip', ['-p', apk, 'classes*.dex'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let rest = '';
    child.on('error', reject);
    child.on('close', (code) => (code ? reject(new Error(`unzip ended with ${code}`)) : resolve()));
    child.stdout.on('data', (chunk) => { const text = rest + chunk.toString('latin1'); for (const word of Object.keys(found)) found[word] ||= text.includes(word); rest = text.slice(-64); });
  });
  if (found[LIVE] || !found[LOCAL]) throw new Error('this app was not built for the meeting server of this machine, so it is not started');
}

/** What the run keeps in `out` names no number: every file of it once more, when all have ended. */
export function hush(out, numbers) {
  for (const name of readdirSync(out).filter((one) => /\.(log|txt)$/.test(one))) {
    let text = withoutCodes(readFileSync(path.join(out, name), 'utf8')).replace(/(?<!\d)\d{3}[\s\u00a0\u202f]\d{3}[\s\u00a0\u202f]\d{3}(?!\d)/g, '··· ··· ···');
    for (const number of numbers) text = text.replaceAll(number, '·········');
    writeFileSync(path.join(out, name), text);
  }
}

/** A person's folder on a PC, as the app of the PC writes it when they are added there: their companies are those that name it. */
export function personOn(folder, id) {
  const profile = path.join(folder, '.profiles', 'local', id);
  mkdirSync(profile, { recursive: true });
  writeFileSync(path.join(profile, 'profile.json'), JSON.stringify({ version: 1, id, name: 'Robin' }));
  return (pc) => writeFileSync(path.join(pc.data, '.local-profile.json'), JSON.stringify({ id, storeId: id }));
}

/** The company's first screen is Tasks. Read its Chats page, independently of aiming a touch at a tab label.
 *  Open and Done can replace the whole WebView; a cold-start proof also watches for a flash of the user picker. */
export async function seeChat(phone, title, what, watch) {
  await until(async () => {
    if (watch) await watch(); // cold start: observe the page immediately after phone.open()
    else await phone.attach();
    const page = phone.page;
    const seen = await page.eval(`(() => {
      const chats = location.hash.split('?')[0] === '#/chats';
      const rows = [...document.querySelectorAll('.chat-row .row-title')].filter((el) => el.getClientRects().length);
      return {
        ready: document.readyState === 'complete',
        tabBar: !!document.querySelector('.tab-bar'),
        chats,
        list: !!document.querySelector('.chat-list'),
        rows: rows.length,
        found: rows.map((el) => el.innerText.trim()).some((name) => name === ${JSON.stringify(title)} || name.endsWith(${JSON.stringify(` · ${title}`)})), // a named chat with one agent: "Manager · <title>"
      };
    })()`);
    if (seen.ready && seen.tabBar && !seen.chats) await page.go('#/chats');
    return seen; // a timeout says which screen and how many rows, not their contents
  }, (seen) => seen.chats && seen.list && seen.found, what, 90_000);
}

/** A started company gets its name and a chat to know it by; gives whether that chat is still there. */
export async function furnished(pc, name, title) {
  await pc.call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { company: name, name: 'Robin' } });
  const manager = (await pc.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = (await pc.call('chats.create', { title, agentIds: [manager.id] })).id;
  return async () => (await pc.call('chats.list')).some((one) => one.id === chat);
}
