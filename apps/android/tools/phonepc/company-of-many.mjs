// One company of a PC that has several, for my-id.mjs: the desktop's own runtime, told by its host where the PC keeps its companies,
// as the app's window tells it (host-electron.ts). The headless runtime of the archive (cli.ts) knows only its own folder, so it
// offers a phone nothing. It starts like that one and prints the same first line; { open: <id> } asks whoever started it for another company.
// Owns: that host. Never: a rule of the companies, a real company, account or meeting server.

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createNodeHost } from '../../../desktop/src/runtime/host-node.ts';
import { createRuntime } from '../../../desktop/src/runtime/main.ts';

const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const [dataDir, resourcesDir, staticDir, first, dir] = ['data', 'resources', 'ui', 'first', 'companies'].map((name) => arg(name) && path.resolve(arg(name)));
const relay = arg('relay');
if (!dataDir || !resourcesDir || !staticDir || !first || !dir || !/^ws:\/\/127\.0\.0\.1:\d+$/.test(relay ?? '')) {
  console.error('usage: node company-of-many.mjs --data <dir> --resources <dir> --ui <dir> --first <dir> --companies <dir> --relay <ws://127.0.0.1:…>');
  process.exit(2);
}

const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
// The source's own version: a phone's page gives a PC below OLDEST_PC, or one without a readable version, nothing (ui/lib/pc-floor.ts).
const { version } = JSON.parse(readFileSync(new URL('../../../desktop/package.json', import.meta.url), 'utf8'));
const plain = createNodeHost({ dataDir, resourcesDir, version });
const host = {
  ...plain,
  app: { ...plain.app, companies: { first, dir } },
  openCompany: async ({ id }) => { say({ open: id }); return { ok: true, id }; },
};
const personToken = randomBytes(32).toString('hex');
const runtime = await createRuntime({
  host, dataDir, resourcesDir, staticDir, version, port: Number(arg('port') ?? 0), consoleLog: true,
  launchToken: randomBytes(32).toString('hex'), personToken, workspaceDir: path.join(dataDir, 'workspace'), relay,
  // My ID asks the server it was built with, whatever its company was given (person/start.ts): here that is this machine's, and so is its network.
  myId: { relay: { url: relay }, near: { bind: '127.0.0.1', targets: () => ['127.0.0.1'] }, ...(process.argv.includes('--my-id') && { on: true }) },
  fakeEngine: process.argv.includes('--fake'), peer: arg('peer'),
});
// Whoever started it with a channel is the PC's own window (entry-electron.ts): only there a person joins My ID.
if (process.send) {
  runtime.attach({
    send: (frame) => { if (process.connected) process.send(frame, () => undefined); }, close: () => undefined,
    onMessage: (listener) => { process.on('message', listener); }, onClose: (listener) => { process.on('disconnect', listener); },
  }, { kind: 'owner', desktop: true, person: true });
}
say({ port: runtime.port, token: personToken });
const stop = () => { void runtime.shutdown('signal').finally(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
