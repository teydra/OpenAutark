// Test helper (identity-sync P5/P8): the iPhone web app as the website serves it, against a headless runtime through a
// local meeting server – how a phone joins now that the browser pairing and phone tokens are gone. The website is built
// for a local address and this meeting server (apps/website build.mjs with OFFLINE=1, SITE_URL, APP_URL, AUTARK_RELAY)
// into a temp copy and served by a small static server – localhost is a secure context; the app runs on an origin of its
// own (127.0.0.1, the site on localhost). joinWithCode walks the shell's steps (Continue in Safari, Enter a code, Join) and
// returns the 4-digit code the phone shows; acceptPhone answers the request on a device of the company.
// Owns: these fixtures. Never: assertions about the app, the user's data, or the real meeting server.

import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const website = path.join(root, '..', 'website');
const RELAY_MAIN = path.join(root, '..', '..', 'services', 'remote-relay', 'src', 'main.ts');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain', '.xml': 'application/xml' };

/** Re-reads `read` until it gives something truthy (every 200 ms, at most `timeoutMs`). */
export async function until(read, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The real meeting server (services/remote-relay) on 127.0.0.1, an ephemeral port read from its start line. */
export async function startMeeting() {
  const child = spawn(process.execPath, [RELAY_MAIN], { cwd: path.dirname(path.dirname(RELAY_MAIN)), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RELAY_PORT: '0', RELAY_HOST: '127.0.0.1' } });
  let out = '';
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the meeting server did not start\n${out}`)), 20_000);
    child.stdout.on('data', (chunk) => { out += chunk; const line = out.split('\n').find((entry) => entry.includes('meeting server listening')); if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); } });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the meeting server exited (${code})\n${out}`)); });
  });
  return { url: `ws://127.0.0.1:${port}`, stop: () => new Promise((resolve) => { if (child.exitCode !== null) resolve(); else { child.once('exit', resolve); child.kill('SIGTERM'); setTimeout(resolve, 5000).unref?.(); } }) };
}

/** A static server for `dir` on a free port (directories answer with their index.html). */
async function serve(dir) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir)) { res.statusCode = 403; res.end(); return; }
    try { if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html'); } catch { /* 404 below */ }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(body);
    } catch { res.statusCode = 404; res.end('not found'); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}

/**
 * The website with the iPhone web app, built for `meetingUrl` into a temp copy (dist/ of the real site stays as it is) and
 * served; cleaned up with the test. Returns the app's address and the build's folder.
 */
export async function serveApp(t, meetingUrl) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'autark-site-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const part of ['build.mjs', 'src', 'public', 'worker']) await cp(path.join(website, part), path.join(temp, part), { recursive: true });
  const site = await serve(path.join(temp, 'dist'));
  t.after(() => site.server.close());
  const appUrl = `http://127.0.0.1:${site.port}/app`; // an origin of its own; the site's /autark/app/ only forwards
  execFileSync(process.execPath, [path.join(temp, 'build.mjs')], { cwd: temp, stdio: 'pipe', env: { ...process.env, OFFLINE: '1', SITE_URL: `http://localhost:${site.port}/autark`, APP_URL: appUrl, AUTARK_RELAY: meetingUrl } });
  return { appUrl, dist: path.join(temp, 'dist'), sitePort: site.port };
}

/** Points the runtime at the meeting server and waits until it is connected there. */
export async function useMeeting(owner, meetingUrl) {
  await owner.call('settings.update', { devices: { relay: meetingUrl } });
  await until(async () => (await owner.call('remote.relay')).status === 'connected', 'the device at the meeting server');
}

/** The shell's way in on a fresh phone: the install steps (continued in Safari), Enter a code, Join; the 4-digit code shown. */
export async function joinWithCode(phone, appUrl, code) {
  await phone.goto(`${appUrl}/`);
  await phone.locator('.hs-title', { hasText: 'Add Autark to your Home Screen' }).waitFor({ timeout: 30_000 });
  await phone.locator('button', { hasText: 'Continue in Safari' }).click();
  await phone.locator('.hs-title', { hasText: 'Enter a code' }).waitFor();
  await phone.locator('.hs-input').fill(code);
  await phone.locator('button', { hasText: 'Join' }).first().click();
  return (await phone.locator('.hs-code').textContent({ timeout: 30_000 })).trim();
}

/**
 * Accepts the one request waiting on `owner`'s device once it shows `match` (the same 4 digits as the phone); `who`: for
 * a Company ID join, `{ personId }` of an existing person or `{ newPerson }`. Returns the request.
 */
export async function acceptPhone(owner, match, who = {}) {
  const request = await until(async () => (await owner.call('remote.state')).incoming[0], 'the request on the device');
  if (request.code !== match) throw new Error(`the device shows ${request.code}, the phone ${match}`);
  await owner.call('remote.decide', { id: request.id, accept: true, name: request.name, ...who });
  return request;
}
