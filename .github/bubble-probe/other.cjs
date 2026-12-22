// A second app for the probe: a window of its own, normal or full screen (then in its own Space).
const { app, BrowserWindow } = require('electron');
app.setPath('userData', require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'other-')));
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 500, height: 400, x: 60, y: 420, fullscreen: process.argv.includes('full'), title: 'other app', backgroundColor: '#204060' });
  win.loadURL('data:text/html,<h1 style="color:white">other app</h1>');
  win.on('enter-full-screen', () => console.log('OTHER entered full screen'));
  win.once('ready-to-show', () => { app.focus({ steal: true }); console.log('OTHER ready'); });
  process.on('SIGUSR2', () => { win.focus(); app.focus({ steal: true }); });
});
