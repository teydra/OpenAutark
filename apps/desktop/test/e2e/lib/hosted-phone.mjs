// Test helper (identity-sync P5/P8; the file name is apps/ios/Tools/link-pc.mjs's import): a real meeting server (services/remote-relay) on a free local port and a headless
// runtime pointed at it – used by apps/ios/Tools/link-pc.mjs.
// Owns: these fixtures. Never: assertions, the user's data, or the real meeting server.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RELAY_MAIN = path.join(root, '..', '..', 'services', 'remote-relay', 'src', 'main.ts');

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

/** Points the runtime at the meeting server and waits until it is connected there. */
export async function useMeeting(owner, meetingUrl) {
  await owner.call('settings.update', { devices: { relay: meetingUrl } });
  await until(async () => (await owner.call('remote.relay')).status === 'connected', 'the device at the meeting server');
}
