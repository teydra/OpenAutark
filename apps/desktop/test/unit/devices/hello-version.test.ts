// The `hello` to the meeting server says the app's version (`app`, the version number alone), so that the server can count
// which versions still use it: from the PC's own connection (relay-client.ts, which the courier and My ID use too), the
// wake helper (sleeper.ts) and the meeting window and guest page (guest-endpoint.ts), against the real server code of
// today, alone and behind the address both kinds of app share. A run from source has no version and connects without.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket, { WebSocketServer } from 'ws';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { Sleeper } from '../../../src/runtime/devices/sleeper.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { parseWakeFile } from '../../../src/runtime/devices/wake-sign.ts';
import { wakeFileFor, wakeKey } from '../../../src/runtime/devices/wake.ts';
import { helloApp } from '../../../src/shared/model/relay.ts';
import { endpoint, identity } from '../../../src/ui/meeting/guest-endpoint.ts';
import { startRelay, until } from '../rendezvous/rig.ts';
import { silentLog } from './fakes.ts';
import { linkedPair } from './mesh-nodes.ts';

const built = globalThis as { __APP_VERSION__?: string };

/** As scripts/build.mjs puts it into every bundle; gone again after the test. */
function builtAs(t: TestContext, version: string | undefined): void {
  built.__APP_VERSION__ = version;
  t.after(() => { delete built.__APP_VERSION__; });
}

/** The server both kinds of app reach at one address (both.ts): the direct-only hello is handed on there. */
async function startBoth(): Promise<{ url: string; close(): Promise<void> }> {
  const file = path.resolve(import.meta.dirname, '../../../../../services/remote-relay/src/both.ts');
  const both = await (await import(pathToFileURL(file).href)).createBoth({ port: 0, host: '127.0.0.1', WebSocketServer });
  return { url: `ws://127.0.0.1:${both.port}`, close: () => both.close() };
}

const SERVERS = [['the direct-only server', () => startRelay()], ['the shared address', startBoth]] as const;

test('only a version number in the form the server counts is said', () => {
  for (const version of ['0.3.80', '0.3.80-beta.1', '10.100.1000-beta.100']) assert.deepEqual(helloApp(version), { app: version });
  for (const other of [undefined, '', 'dev', '?', '0.3', '0.3.80-rc.1', '0.3.80-beta.1+local', ' 0.3.80', '0.3.80\n']) assert.deepEqual(helloApp(other), {}, String(other));
});

for (const [name, start] of SERVERS) for (const version of ['0.3.80-beta.1', undefined]) {
  test(`PC, wake helper and meeting page register at ${name} ${version ? 'and say their version' : 'without a version when run from source'}`, { timeout: 45_000 }, async (t) => {
    builtAs(t, version);
    const { a, b } = await linkedPair();
    const server = await start();
    const hellos = new Map<string, Record<string, unknown>>();
    const noted = (who: string, data: unknown): void => {
      const frame = JSON.parse(String(data)) as Record<string, unknown>;
      if (frame.t === 'hello') hellos.set(who, frame);
    };
    const socket = (who: string) => (url: string): WebSocket => {
      const ws = new WebSocket(url);
      const send = ws.send.bind(ws);
      ws.send = ((data: string) => { noted(who, data); send(data); }) as WebSocket['send'];
      return ws;
    };
    const Real = globalThis.WebSocket;
    globalThis.WebSocket = class extends Real {
      override send(data: Parameters<InstanceType<typeof Real>['send']>[0]): void { noted('meeting page', data); super.send(data); }
    };
    t.after(() => { globalThis.WebSocket = Real; });

    const pc = new RelayClient({
      identity: b.identity, socket: socket('PC'), log: silentLog, stun: () => [],
      events: { changed() {}, presence() {}, incoming(peer) { peer.close(); }, pair: async () => ({ ok: false }) },
    });
    const file = wakeFileFor({ relay: server.url, stun: [], key: wakeKey(a.db), devices: new DevicesRepo(a.db).list() });
    let helperReady = false;
    const helper = new Sleeper({ file: parseWakeFile(JSON.stringify(file))!, socket: socket('wake helper'), exit() {}, ready: () => { helperReady = true; }, rests: () => false, startApp() {} });
    let pageReady = false;
    const page = endpoint(server.url, await identity(), { ready: () => { pageReady = true; }, down() {} });
    t.after(async () => { pc.stop(); helper.end(); page.close(); await server.close(); });
    helper.start();
    pc.configure(server.url);
    await until(() => helperReady && pageReady && pc.state().status === 'connected', Boolean, 'all three are registered');

    for (const who of ['PC', 'wake helper', 'meeting page']) {
      const hello = hellos.get(who)!;
      assert.ok(hello, who);
      assert.equal(hello.app, version, who);
      assert.equal('app' in hello, version !== undefined, who);
    }
  });
}
