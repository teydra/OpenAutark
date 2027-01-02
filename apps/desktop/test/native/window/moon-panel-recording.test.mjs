// Moonwalk's panel on a real screen: recordings leave it out, show it with moonwalk.showInRecordings on, and it is out of the
// picture at the moment the app says that it stepped aside. The real moonWindow in the real Electron over a green window; the
// pictures are taken the way the PC helper takes them (CopyFromScreen), by a PowerShell that already runs and so looks at once.
// Runs in build.yml's Windows job: node --test test/native/window/moon-panel-recording.test.mjs
// Owns: these assertions only. Never: a job, the microphone or the shortcut.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');

/** For each line "x y width height" the share of green points in that part of the screen. */
const LOOK = `
Add-Type -AssemblyName System.Drawing
Add-Type -Namespace Own -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(System.IntPtr context);'
[void][Own.Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4))
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $x, $y, $w, $h = $line.Split(' ') | ForEach-Object { [int]$_ }
  $map = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($map)
  $g.CopyFromScreen($x, $y, 0, 0, $map.Size)
  $green = 0; $all = 0
  for ($i = 4; $i -lt $w; $i += 8) { for ($j = 4; $j -lt $h; $j += 8) { $p = $map.GetPixel($i, $j); $all++; if ($p.G -gt 150 -and $p.R -lt 60 -and $p.B -lt 60) { $green++ } } }
  $g.Dispose(); $map.Dispose()
  [Console]::Out.WriteLine(($green / $all).ToString([Globalization.CultureInfo]::InvariantCulture))
}
`;

const APP = `
import { app, BrowserWindow, protocol, screen, session } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { moonWindow } from ${JSON.stringify(path.join(root, 'src', 'main', 'moon-window.ts'))};
protocol.registerSchemesAsPrivileged([{ scheme: 'wf-file', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const shell = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', process.env.LOOK], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = readline.createInterface({ input: shell.stdout })[Symbol.asyncIterator]();
  await lines.next();
  const green = new BrowserWindow({ show: false, frame: false, backgroundColor: '#00c000' });
  await green.loadURL('data:text/html,<body style="background:rgb(0,192,0)">');
  green.maximize(); green.show();
  let settings;
  let panel;
  class Panel extends BrowserWindow { constructor(options) { super(options); panel = this; } }
  const moon = moonWindow({ BrowserWindow: Panel, screen, session, globalShortcut: { register: () => true, unregister() {} } }, {
    follow: () => () => {}, hear: async () => ({ words: '' }), show() {}, choose() {}, log: line => console.error(line),
    settings: () => settings, rpc: { call: async () => ({ at: 0, jobs: [] }) },
  });
  const look = async () => {
    const { x, y, width, height } = screen.dipToScreenRect(null, panel.getBounds());
    shell.stdin.write([x, y, width, height].join(' ') + '\\n');
    return Number((await lines.next()).value);
  };
  const opened = async () => { moon.open({ focus: false, listen: false }); await wait(3000); };
  const result = {};
  await opened();
  result.usual = await look();
  panel.destroy();
  settings = { showInRecordings: true };
  await opened();
  result.shown = await look();
  result.aside = [];
  for (let n = 0; n < 10; n++) {
    await moon.aside(true);
    result.aside.push(await look());
    await moon.aside(false);
    await wait(300);
  }
  result.again = await look();
  fs.writeFileSync(process.env.RESULT, JSON.stringify(result));
  shell.stdin.end();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
`;

test('recordings show the panel only with the setting on, and never while Moonwalk takes its own picture', { skip: process.platform !== 'win32', timeout: 120_000 }, async t => {
  assert.ok(existsSync(electron), 'the Electron binary is installed (node node_modules/electron/install.js)');
  const { build } = await import('esbuild');
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-panel-'));
  let app;
  t.after(async () => {
    if (app && app.exitCode === null) { const gone = new Promise(resolve => app.once('exit', resolve)); app.kill(); await gone; }
    rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  const at = name => path.join(base, name);
  writeFileSync(at('look.ps1'), LOOK);
  await build({ stdin: { contents: APP, resolveDir: root, loader: 'ts' }, outfile: at('app.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], logLevel: 'warning' });
  const { ELECTRON_RUN_AS_NODE: _node, ...rest } = process.env;
  app = spawn(electron, [`--user-data-dir=${at('app')}`, at('app.cjs')], { env: { ...rest, LOOK: at('look.ps1'), RESULT: at('result.json') }, stdio: ['ignore', 'inherit', 'inherit'] });
  assert.equal(await new Promise(resolve => app.once('exit', resolve)), 0, 'the app under test ended by itself');
  const { usual, shown, aside, again } = JSON.parse(readFileSync(at('result.json'), 'utf8'));
  t.diagnostic(JSON.stringify({ usual, shown, aside, again }));
  assert.ok(usual > 0.95, 'as usual a recording sees what is behind the panel');
  assert.ok(shown < 0.5, 'with the setting on it sees the panel');
  assert.ok(aside.every(share => share > 0.95), 'no picture of Moonwalk holds it');
  assert.ok(again < 0.5, 'and it is back in the recording');
});
