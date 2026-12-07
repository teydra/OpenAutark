// Window check of redesign PR 5 (not a unit test): the chat with a working agent as in dev/redesign/mocks/b-chat.html –
// a PDF from the agent as a file card ("Öffnen", "Drucken", "PDF · 18 KB · 1 Seite"), a line sent while the agent works
// ("Wird gleich berücksichtigt"), one that its next turn read ("Berücksichtigt"), the working bar with its "Stopp" and
// the composer with "Datei" and "Sprechen" – in German, light and dark, text size 1.0 and 1.4, desktop 1440×900 and
// phone 390×844 (there also the chat text at 24 px: long German words wrap at a syllable). A click on the card opens the
// PDF's preview in the chat's area. Starts the real desktop app with the demo engine in an isolated profile.
// Run: npm run build && node test/ui/chat-redesign-tour.mjs <out dir> <pdf file> [app root – another build to compare]

import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { _electron as electron } from 'playwright-core';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.resolve(process.argv[2] ?? path.join(here, 'test-results', 'chat-redesign'));
const pdf = path.resolve(process.argv[3] ?? '');
const root = path.resolve(process.argv[4] ?? here);
const load = (file) => import(pathToFileURL(path.join(root, file)).href);
const { testNetworkEnv } = await load('scripts/test-network-env.mjs');
const { connect } = await load('test/e2e/lib/runtime-client.mjs');
const { runtimeInfo } = await load('test/ui/lib/runtime-info.mjs');

const profile = path.join(out, 'profile');
await rm(profile, { recursive: true, force: true });
await mkdir(profile, { recursive: true });
const app = await electron.launch({
  executablePath: path.join(root, 'node_modules', 'electron', 'dist', 'electron'),
  args: [root], cwd: root, timeout: 60_000, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', LANG: 'de_DE.UTF-8' }),
});
const page = await app.firstWindow();
const problems = [];
page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
await page.waitForSelector('.shell', { timeout: 60_000 });
const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
const shot = async (name, wait = 700) => { await page.waitForTimeout(wait); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
const theme = async (scheme) => { await page.emulateMedia({ colorScheme: scheme }); await page.waitForTimeout(300); };
const textSize = async (ui, chat) => page.evaluate(([u, c]) => {
  const root = document.documentElement.style;
  if (u === 1) root.removeProperty('--ui-text'); else root.setProperty('--ui-text', String(u));
  if (c === 1) { root.removeProperty('--chat-zoom'); root.removeProperty('--text-size'); } else { root.setProperty('--chat-zoom', String(c)); root.setProperty('--text-size', String(c)); }
}, [ui, chat]);
await size(1440, 900);

const info = await runtimeInfo(profile);
const rpc = await connect(info.port, info.token, 'cli');
await rpc.call('settings.update', { profile: { language: 'de', name: 'Gabi Huber' } }).catch((error) => problems.push(`language: ${error.message}`));
const manager = (await rpc.call('agents.list')).find((agent) => agent.template === 'manager');
const anna = await rpc.call('agents.create', { name: 'Anna', role: 'Assistentin', managerId: manager.id });
const chat = await rpc.call('chats.create', { title: 'Flyer und Mehl-Bestellung', agentIds: [anna.id] });
await rpc.call('events.subscribe', { topics: ['chats', 'org', `chat:${chat.id}`] });
const stored = pdf ? await rpc.call('files.uploadPath', { path: pdf }) : null;

const send = (body) => rpc.call('messages.send', { conversationId: chat.id, body });
const clean = async (message, body) => { await rpc.call('messages.edit', { id: message.id, body }).catch((error) => problems.push(`edit: ${error.message}`)); };

await page.evaluate((id) => { location.hash = `#/chat/${id}`; }, chat.id);
await page.locator('.composer').waitFor({ timeout: 20_000 });

// 1. Anna works on the flyer; a second line goes in while she works; after a Stop her next turn reads it (→ "Berücksichtigt")
const bar = () => page.locator('.live-bar .stop-run').first().waitFor({ timeout: 30_000 });
const first = await send('Mach mir bitte einen Flyer für die Brot-Aktion am Samstag: jedes zweite Bauernbrot zum halben Preis. A5, zum Ausdrucken. [[hang:bash]]');
await bar();
await send('Und bitte unser Logo oben drauf.');
await page.waitForSelector('.send-state.pending', { timeout: 15_000 }).catch(() => problems.push('no "Wird gleich berücksichtigt" under the line sent while Anna works'));
await shot('01-pending-first');
await page.locator('.live-bar .stop-run').first().click(); // the working bar's own Stop – its behaviour is unchanged
await page.waitForSelector('.send-state.done', { timeout: 60_000 }).catch(() => problems.push('no "Berücksichtigt" once Anna read the line'));
await page.waitForSelector('.live-bar', { state: 'detached', timeout: 60_000 }).catch(() => undefined);

// 2. Anna sends the flyer (a file card) and works on the order; a line sent now waits
const flyer = await send(`[[tool:chat.send {"text":"Der Flyer ist fertig – mit Ihrem Logo oben, Aktion groß in der Mitte, Samstag 7 bis 12 Uhr unten. Beim Drucken **A5** und **„Tatsächliche Größe“** wählen.","files":["${stored?.id ?? ''}"],"force":true}]]`);
await page.waitForSelector('.file-card', { timeout: 30_000 }).catch(() => problems.push('no file card'));
await page.waitForSelector('.live-bar', { state: 'detached', timeout: 60_000 }).catch(() => undefined);
await rpc.call('messages.delete', { id: flyer.id }).catch((error) => problems.push(`delete: ${error.message}`));
const order = await send('Super. Bestell bitte bei der Mühle Berger 10 Sack Roggenmehl Type 960, Lieferung bis Freitag. [[hang:bash]]');
await bar();
await send('Ach ja, und frag nach dem Preis für Dinkelmehl. Das Samstagsangebot soll auch auf die Website.');
await page.waitForSelector('.send-state.pending', { timeout: 15_000 }).catch(() => problems.push('no pending state on the second line'));
// the demo engine's directives are read by now: the lines read as a person wrote them, its echo answers go
await clean(first, 'Mach mir bitte einen Flyer für die Brot-Aktion am Samstag: jedes zweite Bauernbrot zum halben Preis. A5, zum Ausdrucken.');
await clean(order, 'Super. Bestell bitte bei der Mühle Berger 10 Sack Roggenmehl Type 960, Lieferung bis Freitag.');
const lines = await rpc.call('messages.list', { conversationId: chat.id, limit: 100 }).catch(() => []);
for (const line of (Array.isArray(lines) ? lines : lines.messages ?? [])) {
  if (line.authorId === anna.id && /^Echo:/.test(line.body ?? '')) await rpc.call('messages.delete', { id: line.id }).catch((error) => problems.push(`delete echo: ${error.message}`));
}

// 3. The shots: light/dark × 1.0/1.4, desktop and phone
for (const [label, w, h] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
  await size(w, h);
  for (const scheme of ['light', 'dark']) {
    await theme(scheme);
    for (const [ui, zoom] of [[1, 1], [1.4, 1.4]]) {
      await textSize(ui, zoom);
      await page.evaluate(() => { const s = document.querySelector('.message-scroller'); if (s) s.scrollTop = s.scrollHeight; });
      await shot(`${label}-${scheme}-${String(ui).replace('.', '_')}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${label} ${scheme} ${ui}: page scrolls sideways by ${overflow}px`);
      const cut = await page.evaluate(() => [...document.querySelectorAll('.file-card-button, .composer-attach, .mic-pill, .live-bar-stop .stop-run, .send-state')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className));
      if (cut.length) problems.push(`${label} ${scheme} ${ui}: cut off: ${cut.join(', ')}`);
    }
  }
}
await theme('light');
// the phone at chat text 24 px (the largest setting): long German words wrap at a syllable
await textSize(1, 24 / 14);
await page.evaluate(() => { const s = document.querySelector('.message-scroller'); if (s) s.scrollTop = s.scrollHeight; });
await shot('phone-light-text24');
await textSize(1, 1);

// 4. A click on the card: the PDF's preview in the chat's area
await size(1440, 900);
await page.locator('.file-card-body').first().click().catch((error) => problems.push(`card click: ${error.message}`));
await page.waitForSelector('.pane-media-pdf, .pane-media', { timeout: 15_000 }).catch(() => problems.push('no preview after a click on the card'));
await shot('desktop-light-preview', 2500);

console.log(JSON.stringify({ out, problems }, null, 2));
rpc.close?.();
await app.close();
