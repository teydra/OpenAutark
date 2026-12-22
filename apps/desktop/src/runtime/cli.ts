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
// --attended (2.1.101, 22.12.2026): an app runs it and talks to it over stdin and stdout (remote/attended.ts, the Android app's
// own PC): the join code comes in there, the end of stdin stops it, and stdout says no token. With it --name <name> (what this
// PC is called until a person renames it) and --phone <device id> (the phone whose app this PC lives in).
// Owns: argument parsing, the node host and signal handling. Never: runs the runtime without a data dir.

import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { relayOverride } from '../shared/model/relay.ts';
import { makeCloudBundle } from './cloud/bundle.ts';
import { createNodeHost } from './host-node.ts';
import { createPowerWatch } from './host-node-power.ts';
import { createRuntime } from './main.ts';
import { LEFT } from './devices/away.ts';
import { defaultPcName } from './devices/identity.ts';
import { attend, awakeHolds, tolerateHiddenInterfaces, type AttendedSay } from './remote/attended.ts';
import { phonePrograms } from './remote/phone-programs.ts';
import { joinOnStart } from './remote/headless-join.ts';

declare const __APP_VERSION__: string | undefined;

type PeerMode = 'lan' | 'tailscale' | 'off';
const PEER_MODES: readonly string[] = ['lan', 'tailscale', 'off'];
const USAGE = 'usage: runtime-cli --data <dir> [--workspace <dir>] [--resources <dir>] [--ui <dir>] [--port <n>] [--peer lan|tailscale|off] [--relay <wss://…>|off] [--fake] [--log] [--join <code> | --attended [--name <name>] [--phone <device id>]]\n'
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
  const attended = process.argv.includes('--attended');
  const relay = relayOverride(arg('relay'), process.env.AUTARK_RELAY);
  if ((!dataDir && !bundleDir) || (process.argv.includes('--peer') && !PEER_MODES.includes(peer ?? '')) || (process.argv.includes('--join') && !join) || (attended && !!join)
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
  const say = (message: AttendedSay) => { process.stdout.write(`${JSON.stringify(message)}\n`); };
  if (attended) {
    tolerateHiddenInterfaces();
    console.log = console.info = console.debug = console.error; // stdout is the wire to the app: a library's debug line has no place in it
    process.stdout.on('error', () => undefined); // the app is gone; the end of stdin stops this runtime in order
  }
  const phone = attended ? arg('phone')?.trim() : undefined;
  const host = createNodeHost({
    dataDir: path.resolve(dataDir), resourcesDir, version, power, onNotify: (input) => console.error(`[notify] ${input.title}: ${input.body}`),
    ...(join || attended ? { start: 'join' as const } : {}), ...(attended ? { keepAwake: awakeHolds((awake) => say({ awake })) } : {}), ...(phone ? { noScreen: true as const } : {}),
  });
  const runtime = await createRuntime({
    host, dataDir: path.resolve(dataDir), resourcesDir, staticDir, launchToken: token, personToken, version,
    workspaceDir: workspace ? path.resolve(workspace) : undefined,
    fakeEngine: fake, port: arg('port') ? Number(arg('port')) : undefined,
    peer: peer as PeerMode | undefined, consoleLog: process.argv.includes('--log'),
    ...(relay !== undefined ? { relay } : {}),
  });
  if (!attended) process.stdout.write(`${JSON.stringify({ port: runtime.port, token: personToken })}\n`);
  const stop = () => { void runtime.shutdown('signal').finally(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const { remote } = runtime.network.extras;
  const joinWith = (code: string, line: (text: string) => void) => joinOnStart({
    remote, line, now: () => Date.now(), sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  }, code);
  // A failed join leaves the runtime running (its line says why): a new code needs a new start of it.
  if (join) await joinWith(join, (text) => console.error(text));
  if (!attended) return;
  const { mesh } = runtime.core;
  const self = mesh.self();
  const name = arg('name')?.trim().slice(0, 60);
  if (phone) mesh.updateSelf({ caps: { onPhone: phone } });
  if (name && self.name === defaultPcName()) mesh.rename(self.id, name); // a person's own name for it stays
  await remote.keyReady?.().catch(() => false); // a joined runtime's key, before its Company ID is read
  const company = remote.ids().companyId ?? null;
  // Awake only while agents work (day/keep-awake.ts): "awake all day on mains" is a PC's default, and the runtime cannot see
  // here that the phone runs on battery. Before the join, so a person's later choice stands.
  if (!company) runtime.services.settings.update({ preferences: { keepPcAwake: false } });
  say({ ready: true, port: runtime.port });
  say({ company });
  const log = (text: string) => console.error(text);
  const programs = phone ? phonePrograms({ accounts: runtime.services.accounts, bus: runtime.services.bus, say, log }) : undefined;
  void programs?.tell();
  await attend({
    lines: createInterface({ input: process.stdin }), say, join: joinWith, leave: () => mesh.bye(LEFT), reconnect: () => power.resume(), get: programs?.get, log,
  });
  await mesh.bye('quit').catch(() => undefined); // switched off: the other devices know why it is away
  stop();
}

main().catch((error) => {
  console.error('runtime failed to start:', error instanceof Error ? error.message : error);
  process.exit(1);
});
