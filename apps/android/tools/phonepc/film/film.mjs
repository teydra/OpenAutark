// Films the app on an emulator: a throwaway company (meeting server, a PC with a stand-in model), a phone joined to it with the app's
// phone use on, then every scenario of scenarios/ that film.json names: films (films/), frames of each in one picture (sheets/),
// screenshots and summary.txt. .github/workflows/phone-film.yml runs it, README.md says how.
// Run: node film.mjs --runtime <folder with app/> --relay <services/remote-relay> --out <empty folder> --apk <apk> --reader <windows.jar>

import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { arg, meetingServer, Pc, proof, until } from '../company.mjs';
import { adb, APP, look, screenSize, shell } from '../emulator-page.mjs';
import { EmulatorPhone } from '../emulator-phone.mjs';
import { sleep, standIn, useStandIn } from '../stand-in.mjs';

const [appRoot, relayDir, out, apk, reader] = ['runtime', 'relay', 'out', 'apk', 'reader'].map((name) => arg(name) && path.resolve(arg(name)));
if (!appRoot || !relayDir || !out || !apk || !reader) { console.error('usage: node film.mjs --runtime <folder> --relay <folder> --out <folder> --apk <apk> --reader <windows.jar>'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(path.join(here, 'film.json'), 'utf8'));
const { log, fact, step, cleanup, run } = proof(out);
const exec = promisify(execFile);
for (const folder of ['films', 'sheets']) mkdirSync(path.join(out, folder), { recursive: true });

/** Android's three speeds of everything that moves; the app's own delayed closing follows them in this build (patch.sh). */
async function speed(scale) {
  for (const name of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) await shell(`settings put global ${name} ${scale}`);
  await sleep(1500);
}

/** What stands in every window now: nodes with their words and boxes, the bubble's overlay among them. */
async function windows() {
  const text = await shell('CLASSPATH=/data/local/tmp/windows.jar app_process /data/local/tmp Windows');
  const nodes = []; let window = null;
  for (const [, kind, attributes] of text.matchAll(/<(window|node) ([^>]*?) \/>/g)) {
    const one = Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
    const [left, top, right, bottom] = one.bounds.match(/-?\d+/g).map(Number);
    Object.assign(one, { left, top, right, bottom, x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) });
    if (kind === 'window') window = one; else nodes.push({ ...one, window });
  }
  return nodes;
}
const findNode = async (match, what, ms = 30_000) => (await until(async () => (await windows()).find(match) ?? null, (node) => Boolean(node?.bounds), what, ms, 700));

/** One film of the screen while `action` runs: it starts 1.2 s before and ends `after` ms behind it. */
async function film(name, action, after = 2000) {
  const file = path.join(out, 'films', `${name}.mp4`);
  await shell('rm -f /sdcard/film.mp4');
  const recorder = spawn('adb', ['shell', 'screenrecord', '--bit-rate', '12000000', '/sdcard/film.mp4'], { stdio: 'inherit' });
  const ended = new Promise((resolve) => recorder.once('exit', resolve));
  try { await sleep(1200); await action(); await sleep(after); }
  finally { await look('pkill -INT screenrecord'); await ended; await sleep(500); }
  await adb('pull', '/sdcard/film.mp4', file);
  return file;
}

/** The frames of a film in one picture, each with its number and time in seconds. `box`: a red frame at that place in every picture,
 *  to see whether something stays there. `crop`: [top, bottom] of the screen. Long films are thinned to at most 48 pictures. */
async function sheet(file, name, { box, crop } = {}) {
  const times = String((await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', file], { maxBuffer: 16 << 20 })).stdout).split('\n').map(parseFloat).filter(Number.isFinite);
  if (!times.length) { fact(`${name}: the film holds no frame`); return; }
  const every = Math.ceil(times.length / 48), shown = Math.ceil(times.length / every), columns = crop ? 6 : 8;
  const [width, height] = await screenSize();
  const top = crop ? Math.max(0, Math.floor(crop[0] / 2) * 2) : 0, bottom = crop ? Math.min(height, Math.ceil(crop[1] / 2) * 2) : height;
  const filters = [
    every > 1 ? `select='not(mod(n\\,${every}))'` : null,
    box ? `drawbox=x=${box.left - 3}:y=${box.top - 3}:w=${box.right - box.left + 6}:h=${box.bottom - box.top + 6}:color=red@0.9:t=2` : null,
    `crop=${width}:${bottom - top}:0:${top}`,
    "drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='%{pts} s':x=6:y=6:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.75",
    'scale=360:-2',
    `tile=${columns}x${Math.max(1, Math.ceil(shown / columns))}:padding=8:color=0x808080`,
  ].filter(Boolean).join(',');
  await exec('ffmpeg', ['-v', 'error', '-y', '-i', file, '-vf', filters, '-fps_mode', 'passthrough', '-frames:v', '1', path.join(out, 'sheets', `${name}.png`)]);
  log(`   ${name}: ${times.length} frames over ${(times.at(-1) - times[0]).toFixed(2)} s${every > 1 ? `, every ${every}. one in the picture` : ''}`);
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
  const phone = new EmulatorPhone({ apk, out, log, fact, until, relayPort: relay.port });
  cleanup.push(() => phone.close());
  await phone.install(apk, model.port);
  // Without this the battery question covers the page, though DevTools still reads every word below it.
  await shell(`dumpsys deviceidle whitelist +${APP}`);
  await phone.pair(pc, 'the app is filmed');
  if (!phone.withPage) throw new Error('this Android cannot draw Autark’s page');
  await adb('push', reader, '/data/local/tmp/windows.jar');
  await shell('svc power stayon true; settings put system screen_off_timeout 1800000; input keyevent WAKEUP; wm dismiss-keyguard');
  await phone.open();
  if (config.scenarios.includes('bubble')) await phone.screenUse(true);
  await shell('input keyevent HOME');
  await sleep(3000);

  const ctx = { phone, pc, config, out, log, fact, until, shell, look, adb, sleep, film, sheet, windows, findNode, speed, APP, size: await screenSize() };
  for (const name of config.scenarios) {
    await step(`scenario ${name}`, async () => {
      try { await (await import(pathToFileURL(path.join(here, 'scenarios', `${name}.mjs`)).href)).default(ctx); }
      catch (error) { await phone.picture(`failed-${name}`); log(`windows then: ${JSON.stringify((await windows().catch(() => [])).map((n) => `${n.package ?? ''} ${n['content-desc'] || n.text} ${n.bounds}`)).slice(0, 4000)}`); throw error; }
      finally { await speed(1); }
    });
  }
}

void run(main, 25);
