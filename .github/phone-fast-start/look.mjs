// Throwaway: what stands on the phone's page some seconds after a start, for a reader of the log.
//   node look.mjs <apps/desktop> <out folder>
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [dir, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const kit = await import(pathToFileURL(path.resolve(dir, 'test/ui/lib/phone-page.mjs')).href);
const web = await kit.serveInterface();
const profile = mkdtempSync(path.join(tmpdir(), 'look-'));
const from = Date.now();
await kit.fillStore(web.origin, profile, { chats: 12, lines: 1_200, tasks: 60, agents: 5 });
console.log(`filled in ${Date.now() - from} ms`);
const speak = () => {
  window.spoken = [];
  for (const kind of ['error', 'warn', 'log']) { const real = console[kind]; console[kind] = (...args) => { window.spoken.push(`${kind}: ${args.map((a) => a?.stack ?? String(a)).join(' ')}`.slice(0, 600)); real.apply(console, args); }; }
  addEventListener('unhandledrejection', (event) => window.spoken.push(`rejected: ${event.reason?.stack ?? event.reason}`.slice(0, 600)));
};
for (const [name, options] of [['1-first-list', { chat: 0, at: 'list' }], ['2-list', { chat: 0, at: 'list' }], ['3-list-held', { chat: 0, at: 'list', hold: true }], ['4-link', { chat: 0, at: 'link' }], ['5-none', { chat: 'none', at: 'link' }]]) {
  const phone = await kit.startPhone(web.origin, profile, { ...options, also: speak });
  await phone.page.waitForTimeout(7_000);
  const seen = await phone.page.evaluate(() => ({
    hash: location.hash, ready: document.readyState, text: document.body?.innerText.slice(0, 700), classes: [...document.querySelectorAll('#app *')].slice(0, 25).map((each) => `${each.tagName.toLowerCase()}.${each.getAttribute('class') ?? ''}`),
    rows: [...document.querySelectorAll('.chat-row')].slice(0, 3).map((row) => row.outerHTML.slice(0, 500)), lines: document.querySelectorAll('[data-message-id]').length, scroller: !!document.querySelector('.message-scroller'),
    spoken: window.spoken, marks: { ...window.phoneMarks, reads: window.phoneMarks?.reads.slice(0, 15), long: undefined },
  }));
  const keys = await phone.page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('workforce-pwa', 1);
    req.onerror = () => resolve('no store');
    req.onsuccess = () => { const ask = req.result.transaction('kv').objectStore('kv').getAllKeys(); ask.onsuccess = () => { req.result.close(); const kinds = {}; for (const key of ask.result) { const kind = String(key).split('/')[0]; kinds[kind] = (kinds[kind] ?? 0) + 1; } resolve(kinds); }; };
  }));
  console.log(`\n===== ${name}\n${JSON.stringify({ errors: phone.errors, ...seen, keys }, null, 1)}`);
  await phone.page.screenshot({ path: path.join(out, `look-${name}.png`) }).catch((error) => console.log(String(error)));
  await phone.context.close();
}
await web.close();
