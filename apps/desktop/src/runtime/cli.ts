// Headless runtime (bundled to app/runtime-cli.mjs): worker PCs without the desktop app,
// development and end-to-end tests.
//   node app/runtime-cli.mjs --data <dir> [--workspace <dir>] [--resources <dir>] [--ui <dir>] [--port <n>] [--peer lan|tailscale|off] [--relay <url>|off] [--fake] [--log] [--join <code>]
// --workspace (or WORKFORCE_WORKSPACE): the agents' files; default ~/Workforce, but <data>/workspace with
// --fake, so tests and demos never write into the person's real workspace.
// --peer: where linked PCs may reach this PC (default settings.devices.peer, 'lan'); not saved.
// --join (or AUTARK_JOIN, 2.1.87): a join code from devices.invite – the first start joins that company with no Accept
// (remote/headless-join.ts); a start that is in a company already ignores it. AUTARK_JOIN leaves the environment at once,
// so no agent's shell inherits it; the code is never printed.
// --relay (or AUTARK_RELAY, 2.1.87): the meeting server of this start (wss://…, or off); default settings.devices.relay;
// not saved. SIGUSR2 (2.1.87): reconnect now – a cloud VM's SessionStart hook sends it on resume (host-node-power.ts).
//   node app/runtime-cli.mjs --cloud-bundle <dir> [--relay <url>|off] [--join <code>]   writes the folder a Claude Code
// cloud session starts from (cloud/bundle.ts) out of this app's files, prints {out, files, bytes} and ends.
// Prints one JSON line {port, token} on stdout when ready: `token` is the person token (FX1 19.11.2026 – whoever started
// this process is the person; it lives only in this process and on stdout, never in a file). <data>/runtime.json holds
// the launch token instead, which `wf` and any shell read: owner scope without the person's own methods.
// Owns: argument parsing, the node host and signal handling. Never: runs the runtime without a data dir.

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { relayOverride } from '../shared/model/relay.ts';
import { makeCloudBundle } from './cloud/bundle.ts';
import { createNodeHost } from './host-node.ts';
import { createPowerWatch } from './host-node-power.ts';
import { createRuntime } from './main.ts';
import { joinOnStart } from './remote/headless-join.ts';

declare const __APP_VERSION__: string | undefined;

type PeerMode = 'lan' | 'tailscale' | 'off';
const PEER_MODES: readonly string[] = ['lan', 'tailscale', 'off'];
const USAGE = 'usage: runtime-cli --data <dir> [--workspace <dir>] [--resources <dir>] [--ui <dir>] [--port <n>] [--peer lan|tailscale|off] [--relay <wss://…>|off] [--fake] [--log] [--join <code>]\n'
  + '       runtime-cli --cloud-bundle <dir> [--relay <wss://…>|off] [--join <code>]';

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

/** The join code of this start, taken out of the environment so nothing started from here sees it. */
function joinCode(): string | undefined {
  const fromEnv = process.env.AUTARK_JOIN;
  delete process.env.AUTARK_JOIN;
  const code = (arg('join') ?? fromEnv ?? '').trim();
  return code || undefined;
}

async function main(): Promise<void> {
  const dataDir = arg('data');
  const bundleDir = arg('cloud-bundle');
  const peer = arg('peer');
  const join = joinCode();
  const relay = relayOverride(arg('relay'), process.env.AUTARK_RELAY);
  if ((!dataDir && !bundleDir) || (process.argv.includes('--peer') && !PEER_MODES.includes(peer ?? '')) || (process.argv.includes('--join') && !join)
    || relay === null || (process.argv.includes('--relay') && !arg('relay'))) {
    console.error(USAGE);
    process.exit(2);
  }
  const here = path.dirname(fileURLToPath(import.meta.url)); // app/ when bundled
  const appRoot = path.resolve(here, '..');
  const resourcesDir = path.resolve(arg('resources') ?? path.join(appRoot, 'resources'));
  if (bundleDir) {
    const made = await makeCloudBundle({ out: bundleDir, source: appRoot, resources: resourcesDir, relay: relay === '' ? 'off' : relay, join });
    process.stdout.write(`${JSON.stringify({ out: made.out, files: made.files.length, bytes: made.bytes })}\n`);
    return;
  }
  if (!dataDir) return;
  const staticDir = path.resolve(arg('ui') ?? path.join(appRoot, 'app', 'ui'));
  const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
  const token = process.env.WORKFORCE_TOKEN || randomBytes(32).toString('hex');
  const personToken = randomBytes(32).toString('hex');
  const fake = process.argv.includes('--fake');
  const workspace = arg('workspace') ?? process.env.WORKFORCE_WORKSPACE ?? (fake ? path.join(dataDir, 'workspace') : undefined);
  const power = createPowerWatch();
  // Before anything that takes time: SIGUSR2's default action ends the process (the hook only sends it after runtime.json).
  if (process.platform !== 'win32') {
    process.on('SIGUSR2', () => { console.error('[power] SIGUSR2: reconnecting now'); power.resume(); });
  }
  const host = createNodeHost({ dataDir: path.resolve(dataDir), resourcesDir, version, power, onNotify: (input) => console.error(`[notify] ${input.title}: ${input.body}`), ...(join ? { start: 'join' as const } : {}) });
  const runtime = await createRuntime({
    host, dataDir: path.resolve(dataDir), resourcesDir, staticDir, launchToken: token, personToken, version,
    workspaceDir: workspace ? path.resolve(workspace) : undefined,
    fakeEngine: fake, port: arg('port') ? Number(arg('port')) : undefined,
    peer: peer as PeerMode | undefined, consoleLog: process.argv.includes('--log'),
    ...(relay !== undefined ? { relay } : {}),
  });
  process.stdout.write(`${JSON.stringify({ port: runtime.port, token: personToken })}\n`);
  const stop = () => { void runtime.shutdown('signal').finally(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (join) {
    // A failed join leaves the runtime running (its line says why): a new code needs a new start of it.
    await joinOnStart({
      remote: runtime.network.extras.remote, line: (text) => console.error(text), now: () => Date.now(),
      sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
    }, join);
  }
}

main().catch((error) => {
  console.error('runtime failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
