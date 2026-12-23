// Which codecs the app's own Chromium offers, and how long its offers get:
//   npx electron test/e2e/meeting-quality/electron-offers.mjs <file>
import { writeFileSync } from 'node:fs';
import { app, BrowserWindow } from 'electron';
import { offers } from './watch.mjs';

async function ask() {
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const can = await window.webContents.executeJavaScript(`(${offers})()`);
  writeFileSync(process.argv.at(-1), JSON.stringify(can, null, 1));
  console.log('Electron', process.versions.electron, can.browser, JSON.stringify(can.offer));
}
// Not awaited up here: Electron is ready only once this file has run to its end.
app.whenReady().then(ask).then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
