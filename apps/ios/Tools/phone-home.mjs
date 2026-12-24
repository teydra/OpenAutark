// The company of e2e-pc.mjs when it lives only on an Android phone (AUTARK_E2E_HOME=phone): the real runtime started the way that phone's
// app starts it (apps/android/tools/phonepc/own-home.mjs), and the app's own link into it: 127.0.0.1, /peer/phone, the phone's key. Every
// call goes over that link, as the phone's page makes it: a person's scope, so it may accept another device (remote.decide).
// Owns: the start, that link, and the phone gone and back with the same key. Never: a real company, account or phone; never prints a key.

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { OwnHome } from '../../android/tools/phonepc/own-home.mjs';
import { connectSecure, wrapWs } from '../../desktop/src/runtime/devices/channel.ts';
import { fromB64url, signEd25519 } from '../../desktop/src/runtime/devices/keys.ts';
import { isCall, isReply } from '../../desktop/src/shared/link/index.ts';
import { TERMS_VERSION } from '../../desktop/src/shared/model/terms.ts';

const WebSocket = createRequire(new URL('../../desktop/package.json', import.meta.url))('ws');

/** The app's end of its own link: calls and their answers. It serves nothing: what the runtime asks of the phone gets "not found". */
async function appLink(home) {
  const { fingerprint } = (await home.call('remote.state')).self;
  const ws = new WebSocket(`ws://127.0.0.1:${await home.peerPort()}/peer/phone`);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  const channel = await connectSecure(wrapWs(ws), { deviceId: home.phoneId, publicKey: fromB64url(home.identity.pub), sign: (data) => signEd25519(home.privateKey, data) }, fingerprint);
  const waiting = new Map();
  let next = 1, closed;
  channel.onMessage((message) => {
    if (isCall(message)) { void channel.send({ id: message.id, error: { code: 'not_found', message: `Unknown method ${message.method}.` } }); return; }
    if (!isReply(message)) return; // beats and live frames
    const entry = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) entry?.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
    else entry?.resolve(message.result);
  });
  channel.onClose((code) => { closed = new Error(`the app's own link is closed (${code})`); for (const entry of waiting.values()) entry.reject(closed); waiting.clear(); });
  return {
    call: (method, params) => new Promise((resolve, reject) => {
      if (closed) { reject(closed); return; }
      const id = next++;
      waiting.set(id, { resolve, reject });
      void channel.send(params === undefined ? { id, method } : { id, method, params });
    }),
    close: () => ws.close(),
  };
}

/** Like startRuntime of apps/desktop/test/e2e/lib/runtime-client.mjs, for a phone: `phoneId` is the Android phone itself, `away` and
 *  `back` end and start its runtime, `secrets` is what must stand in no log, over all its starts. */
export async function startPhoneHome({ appRoot, relay, name }) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'autark-phone-home-'));
  const removeFolder = () => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  let home;
  const secrets = new Set();
  let link;
  const back = async () => { await home.open(); for (const one of home.secrets()) secrets.add(one); link = await appLink(home); };
  const away = async () => { link.close(); await home.end(); };
  try {
    home = new OwnHome({ appRoot, home: folder, relay, name, args: ['--fake'] });
    await back();
    // The test person already set up this throwaway company on Android. Onboarding alone leaves the terms card in place of
    // the chat on every phone (2.1.118). Answer once through the Android app's link, as in phonepc/company.mjs, never on restart.
    const terms = await link.call('terms.accept', { version: TERMS_VERSION });
    if (!terms.accepted || terms.version !== TERMS_VERSION) throw new Error('the test phone did not keep its terms answer');
    await link.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  } catch (error) {
    try { home?.kill(); } finally { removeFolder(); }
    throw error;
  }
  return {
    dataDir: home.data, port: home.port, token: home.token, phoneId: home.phoneId, away, back,
    client: { call: (method, params) => link.call(method, params) },
    secrets: () => [...secrets],
    async stop() {
      await away().catch(() => home.kill());
      removeFolder();
    },
  };
}
