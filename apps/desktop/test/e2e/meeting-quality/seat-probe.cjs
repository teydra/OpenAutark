// Does a real Google Meet let the app's own hidden windows in, one per person? Electron's main script: MeetingWindows itself
// (src/main/meeting-window.ts, bundled by seat-probe-build.mjs) opens the link once per name and every change of what
// it sees is printed in the page's own words, with a picture of the window.
// Use: electron seat-probe.cjs <folder with the bundles> <folder for the pictures> <link> <name> [<name> …]
const { app, BrowserWindow, session } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');

const [built, out, link, ...names] = process.argv.slice(process.argv.findIndex((one) => one.endsWith('seat-probe.cjs')) + 1);
const PATIENCE = Number(process.env.PATIENCE_S ?? 420) * 1000;
const STAY = Number(process.env.STAY_S ?? 90) * 1000;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const started = Date.now();
const say = (...words) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)} s]`, ...words);

mkdirSync(out, { recursive: true });
app.setPath('userData', path.join(out, '..', 'seat-profile'));
app.on('window-all-closed', () => {});
const { MeetingWindows } = require(path.join(built, 'meeting-window.cjs'));

app.whenReady().then(async () => {
  const seats = new MeetingWindows({
    BrowserWindow, fromPartition: (name, options) => session.fromPartition(name, options), preload: path.join(built, 'meeting.cjs'),
    platform: process.platform, screens: () => [], getSources: async () => [], bridgeScript: () => readFileSync(path.join(built, 'bridge-page.js'), 'utf8'),
  });
  const page = (title) => BrowserWindow.getAllWindows().filter((one) => /meet\.google\.com|accounts\.google/.test(one.webContents.getURL()))[title];
  const picture = async (at, name) => {
    const window = page(at);
    if (!window) return;
    writeFileSync(path.join(out, `${name}.png`), (await window.webContents.capturePage(undefined, { stayHidden: true }).catch(() => null))?.toPNG() ?? '');
    return window.webContents.executeJavaScript('document.body?.innerText ?? ""').catch(() => '');
  };
  const one = async (name, at) => {
    const seat = `probe-${at}`;
    await seats.ask({ seat, do: 'open', link, name, camera: true });
    await seats.ask({ seat, do: 'people', me: seat, peers: [], ice: [], signals: [], names: [name] }).catch((error) => say(name, 'bridge:', error.message));
    let last = '';
    for (const until = Date.now() + PATIENCE; Date.now() < until; await wait(1_500)) {
      const seen = await seats.ask({ seat, do: 'look' }).catch((error) => ({ phase: 'error', words: error.message }));
      const now = `${seen.phase}${seen.words ? ` "${seen.words}"` : ''}`;
      if (now !== last) {
        say(name, now);
        const text = await picture(at, `${at}-${seen.phase}`);
        say(name, 'page text:', JSON.stringify(String(text).replace(/\s+/g, ' ').slice(0, 500)));
        last = now;
      }
      if (['refused', 'ended', 'signin', 'passcode', 'robot'].includes(seen.phase)) { await wait(5_000); await picture(at, `${at}-${seen.phase}-after`); break; }
      if (seen.phase === 'in') {
        for (const stay = Date.now() + STAY; Date.now() < stay; await wait(3_000)) await seats.ask({ seat, do: 'look' }).catch(() => undefined);
        say(name, 'page text after the stay:', JSON.stringify(String(await picture(at, `${at}-stay`)).replace(/\s+/g, ' ').slice(0, 500)));
        break;
      }
    }
    await seats.ask({ seat, do: 'close' }).catch(() => undefined);
    return last;
  };
  const ends = [];
  for (const [at, name] of names.entries()) { ends.push(one(name, at)); await wait(4_000); }
  say('END', JSON.stringify(await Promise.all(ends)));
}).catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => app.exit(process.exitCode ?? 0));
