// The phone app's page in a real Chromium, without its PC: the built interface (app/ui) from a small server, the app's port
// stood in for, and a store filled as a phone holds it. A profile folder keeps the store, so a second start is a cold one.
// Owns: that stand-in and what it measures (ms since the page's start). Never: a runtime, a PC or a real phone.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const UI = path.resolve(import.meta.dirname, '../../../app/ui');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };

/** What a phone holds today: 40 chats, 7,000 lines (0.6 KB each), 530 tasks (5.5 KB each), every third with a room. */
export const TODAY = { chats: 40, lines: 7_000, tasks: 530, agents: 17 };
export const TENFOLD = { chats: 40, lines: 70_000, tasks: 5_300, agents: 17 };
export const chatId = (n) => `chat_${n}`;
export const lastLine = (n) => `msg_zz_${n}`;

export async function serveInterface() {
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (name === '/fill.html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>fill</title>'); return; }
    const file = path.join(UI, name === '/' ? 'index.html' : name);
    if (!file.startsWith(UI)) { res.writeHead(404); res.end(); return; }
    readFile(file).then((body) => { res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }); res.end(body); }, () => { res.writeHead(404); res.end(); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

export const openPhone = (profile) => chromium.launchPersistentContext(profile, {
  executablePath: process.env.AUTARK_TEST_CHROMIUM || undefined, serviceWorkers: 'block',
  userAgent: 'Mozilla/5.0 (Linux; Android 16) AutarkAndroid/0.3.76', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
});

/** Writes the rows as the phone takes them from a PC (pwa/units.ts Held), and the app's snapshot. */
export async function fillStore(origin, profile, size) {
  const context = await openPhone(profile);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/fill.html`);
    await page.evaluate(async (size) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('workforce-pwa', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      let rows = [];
      const flush = () => new Promise((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite');
        for (const [key, value] of rows) tx.objectStore('kv').put(value, key);
        rows = [];
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const put = async (key, value) => { rows.push([key, value]); if (rows.length >= 2_000) await flush(); };
      const now = Date.now();
      const unit = (kind, id, s, at) => put(`unit:${kind}/${id}`, { l: at, at, by: 'dev_a', s });
      const members = (agent, at) => [
        { member_id: 'human', kind: 'human', role: 'owner', read_id: null, joined_at: at, left_at: null },
        { member_id: agent, kind: 'agent', role: 'member', read_id: null, joined_at: at, left_at: null },
      ];
      const chat = (id, title, agent, settings) => unit('conversations', id, {
        id, title, title_named: 1, space_id: null, created_by: 'human', pinned: 0, settings: JSON.stringify(settings), created_at: now - 9e9, updated_at: now, archived_at: null, members: members(agent, now - 9e9),
      }, now);
      for (let n = 0; n < size.agents; n += 1) {
        await unit('agents', `ag_${n}`, { id: `ag_${n}`, name: `Agent ${n}`, role: 'Works on things', avatar: JSON.stringify({ kind: 'initials', value: 'AG', color: n % 8 }), mode: 'decide', skills: '[]', status: 'active', created_at: now - 9e9, updated_at: now }, now);
      }
      for (let n = 0; n < size.chats; n += 1) await chat(`chat_${n}`, `Chat number ${n}`, `ag_${n % size.agents}`, {});
      const words = 'The draft is ready and the numbers are checked, so the next step is the review with everyone who asked for it. ';
      const rooms = [];
      for (let n = 0; n < size.tasks; n += 1) {
        const id = `task_${String(n).padStart(8, '0')}`;
        const at = now - n * 3_600_000;
        await unit('tasks', id, {
          id, kind: 'todo', title: `Task number ${n}`, notes: words.repeat(14), status: n % 10 ? 'done' : 'open', assignee_kind: 'agent', assignee_id: `ag_${n % size.agents}`, created_by: 'human', priority: 1,
          ledger: JSON.stringify({ facts: Array.from({ length: 12 }, (_, i) => `${i} ${words.repeat(2)}`) }), sort: n, rev: 1, created_at: at, updated_at: at, conversation_id: `chat_${n % size.chats}`, completed_at: n % 10 ? at : null, depends_on: '[]', files: '[]',
        }, at);
        if (n % 3 === 0) { rooms.push(id); await chat(id, `Task number ${n}`, `ag_${n % size.agents}`, {}); }
      }
      // Half of the lines lie in the chats (the first one the longest), half in the tasks' rooms; ids sort by time.
      const step = Math.floor(90 * 24 * 3_600_000 / size.lines);
      for (let n = 0; n < size.lines; n += 1) {
        const at = now - 60_000 - (size.lines - n) * step;
        const room = n % 2 ? rooms[(n >> 1) % rooms.length] : `chat_${n % 6 ? (n >> 1) % size.chats : 0}`;
        const id = `msg_${at.toString(36)}_${n}`;
        await unit('messages', id, {
          id, conversation_id: room, author_id: n % 3 ? `ag_${n % size.agents}` : 'human', author_kind: n % 3 ? 'agent' : 'human', kind: 'text', body: `${n} ${words.repeat(3)}`, reply_to: null, run_id: null, task_id: null,
          attachments: '[]', mentions: '[]', priority: 'normal', state: 'complete', silent: 0, meta: '{}', created_at: at, edited_at: null,
        }, at);
      }
      for (let n = 0; n < size.chats; n += 1) {
        const id = `msg_zz_${n}`;
        const at = now - 30_000 - n * 1_000;
        await unit('messages', id, {
          id, conversation_id: `chat_${n}`, author_id: `ag_${n % size.agents}`, author_kind: 'agent', kind: 'text', body: `The newest line of chat ${n}`, reply_to: null, run_id: null, task_id: null,
          attachments: '[]', mentions: '[]', priority: 'normal', state: 'complete', silent: 0, meta: '{}', created_at: at, edited_at: null,
        }, at);
      }
      await put('units.pos', { epoch: 'e1', after: { e1: size.lines } });
      await put('offline', {
        v: 5, at: now, session: { kind: 'device', allowedMethods: ['messages.list'] }, settings: null, systemInfo: null, conversations: [], agents: [], tasks: [], accounts: [], usage: [], people: [],
        drafts: {}, secretDrafts: {}, draftFiles: {}, calendarWindow: null,
      });
      await flush();
      db.close();
    }, size);
  } finally { await context.close(); }
}

/** In the page, before its own code: the app's port (no PC in reach), the marks, and – with `hold` – reads of a whole range wait for `letGo()`. */
function inPage({ chat, line, tap, hold }) {
  if (location.pathname !== '/') return;
  const marks = window.phoneMarks = { reads: [], long: [] };
  const mark = (name) => { if (marks[name] === undefined) marks[name] = Math.round(performance.now()); };
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) marks.long.push([Math.round(entry.startTime), Math.round(entry.duration)]); }).observe({ type: 'longtask', buffered: true });
  const gate = hold ? new Promise((resolve) => { window.letGo = resolve; }) : null;
  for (const name of ['get', 'getAll', 'getAllKeys']) {
    const real = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function read(range, ...rest) {
      const req = real.call(this, range, ...rest);
      const from = performance.now();
      const what = `${name} ${typeof range === 'string' ? range : range?.lower ?? ''}`;
      req.addEventListener('success', () => marks.reads.push([what, Math.round(from), Math.round(performance.now())]));
      if (gate && name !== 'get') {
        // Only the lines and tasks are held: the small kinds (agents, people) come with the first paint.
        const lower = String(range?.lower ?? '');
        if (lower.startsWith('unit:messages/') || lower.startsWith('unit:tasks/') || lower.startsWith('unit:conversations/')) {
          Object.defineProperty(req, 'onsuccess', { set(fn) { req.addEventListener('success', (event) => { void gate.then(() => fn.call(req, event)); }); } });
        }
      }
      return req;
    };
  }
  let tapped = false;
  let spins = false;
  const look = () => {
    if (document.querySelector('.chat-list, .chat-view')) mark('frame');
    // In a two-member chat the page prefixes the title with the partner's name once it knows it.
    const row = [...document.querySelectorAll('.chat-row')].find((each) => each.querySelector('.row-title')?.textContent?.endsWith(`Chat number ${chat}`));
    if (row) {
      mark('list');
      if (tap && !tapped) { tapped = true; mark('tap'); queueMicrotask(() => row.querySelector('.chat-row-open').click()); }
    }
    if (document.querySelector('.chat-view .spinner')) { mark('spinnerFrom'); spins = true; } else if (spins) { spins = false; marks.spinnerTo = Math.round(performance.now()); }
    if (document.querySelector(`.message-scroller [data-message-id="${line}"]`)) { mark('line'); marks.shown ??= document.querySelectorAll('.message-scroller [data-message-id]').length; }
  };
  const watch = () => new MutationObserver(look).observe(document, { childList: true, subtree: true });
  if (document.documentElement) watch(); else addEventListener('DOMContentLoaded', watch, { once: true });
  addEventListener('load', () => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => undefined;
    window.postMessage('autark-port', location.origin, [port2]);
    for (const msg of [{ t: 'companies', list: [{ id: 'demo', name: 'Demo Workshop', current: true }] }, { t: 'status', connected: false }, { t: 'link.state', up: false }]) port1.postMessage(msg);
    window.phonePort = port1;
  });
}

/** Opens the app without its PC; `at` 'list' (then its row is tapped the moment it stands there) or 'link' (the chat is the address); `also`: a script of the test's own, before the page's code. */
export async function startPhone(origin, profile, { chat = 7, at = 'list', slow = 1, hold = false, also } = {}) {
  const context = await openPhone(profile);
  const page = context.pages()[0] ?? await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(inPage, { chat, line: lastLine(chat), tap: at === 'list', hold });
  if (also) await page.addInitScript(also);
  if (slow > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  await page.goto(`${origin}/${at === 'list' ? '#/chats' : `#/chat/${chatId(chat)}`}`, { waitUntil: 'commit' });
  return { context, page, errors, marks: () => page.evaluate(() => window.phoneMarks) };
}
