// Another program's windows for tests that capture this PC's screen: a small Electron app of its own with one-coloured
// boards at the right edge of the screen – "Blue board" in plain view, "Green board" fully behind "Red cover".
// On Linux without a window manager (xvfb-run) no window counts as open until it says so itself: xprop writes that.

import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';

export const COLOURS = { blue: [16, 48, 224], green: [16, 176, 48], red: [208, 32, 32], yellow: [224, 208, 16] };
const css = (colour) => `rgb(${COLOURS[colour].join(',')})`;

/** Opens them. `blue` and `screen` are in screen pixels; `named`: windows can be found by their title here. */
export async function openBoards(t, executablePath, dir) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({ name: 'boards', main: 'main.cjs' }));
  await writeFile(path.join(dir, 'main.cjs'), "require('electron').app.on('window-all-closed', () => {});\n");
  const app = await electron.launch({ executablePath, args: [dir, `--user-data-dir=${path.join(dir, 'data')}`], cwd: dir, timeout: 60_000 });
  t.after(() => app.close().catch(() => undefined));
  const opened = await app.evaluate(async ({ BrowserWindow, app: own, screen }, pages) => {
    await own.whenReady();
    const { width, height } = screen.getPrimaryDisplay().bounds;
    const x = width - 340;
    const boards = [['Blue board', pages.blue, { x, y: 40, width: 300, height: 200 }], ['Green board', pages.green, { x, y: 320, width: 300, height: 200 }], ['Red cover', pages.red, { x: x - 10, y: 310, width: 320, height: 220 }]];
    const ids = [];
    for (const [title, page, bounds] of boards) {
      const window = new BrowserWindow({ ...bounds, title, frame: false, thickFrame: false, hasShadow: false, resizable: false, alwaysOnTop: true, show: false });
      await window.loadURL(`data:text/html,${encodeURIComponent(`<title>${title}</title><body style="background:${page}"></body>`)}`);
      window.showInactive();
      window.setBounds(bounds);
      ids.push(Number(window.getMediaSourceId().split(':')[1]));
    }
    return { ids, screen: { width, height }, blue: boards[0][2], red: boards[2][2] };
  }, { blue: css('blue'), green: css('green'), red: css('red') });
  let named = true;
  if (process.platform === 'linux') {
    try { for (const id of opened.ids) execFileSync('xprop', ['-id', String(id), '-f', 'WM_STATE', '32c', '-set', 'WM_STATE', '1']); } catch { named = false; }
  }
  return {
    ...opened, named,
    /** Something in a board moves (a square, 20 times a second) until called with false. */
    move: (title, on) => app.evaluate(({ BrowserWindow }, [name, yes]) => BrowserWindow.getAllWindows().find((one) => one.getTitle() === name).webContents.executeJavaScript(yes
      ? `{ const dot = document.body.appendChild(Object.assign(document.createElement('i'), { id: 'move' })); dot.style.cssText = 'position:fixed;left:100px;top:60px;width:40px;height:40px;display:block'; let n = 0; window.moving = setInterval(() => { dot.style.background = ++n % 2 ? '#fff' : '#000'; }, 50); }`
      : `clearInterval(window.moving); document.getElementById('move')?.remove();`), [title, on]),
    /** Paints the covered board anew. */
    paintCovered: (colour) => app.evaluate(({ BrowserWindow }, page) => BrowserWindow.getAllWindows().find((one) => one.getTitle() === 'Green board').webContents.executeJavaScript(`document.body.style.background = ${JSON.stringify(page)}`), css(colour)),
  };
}
