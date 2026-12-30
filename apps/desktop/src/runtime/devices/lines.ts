// The app's one set of lines to the public relays devices find each other over (29.12.2026): what shared/link/find needs from Node.
// Through the environment's HTTP CONNECT proxy like every other socket of the runtime, else direct.
// Owns: the sockets' options, the `Date` header of a relay, the list that ships. Never: which relay is used, what is sent.

import https from 'node:https';
import WebSocket from 'ws';
import { Finder } from '../../shared/link/find/finder.ts';
import type { World } from '../../shared/link/find/line.ts';
import relays from '../../shared/link/find/relays-v1.json' with { type: 'json' };
import type { Logger } from '../contracts.ts';
import { realTimers } from '../flow/timers.ts';
import { proxied } from '../http/env-proxy.ts';

const HANDSHAKE_MS = 10_000;
const DATE_MS = 5000;
const CLOSE_MS = 2000;
/** A stranger's event under one of our topics may be large: it is dropped by its length, and must not close the line. */
const MAX_PAYLOAD = 4 * 1024 * 1024;

/** The public relays a window test plays on this PC (test/e2e/lib/local-relays.mjs): their address, a relay's name comes behind
 * it. Outside a test profile the variable means nothing. */
export const testRelays = (): string | undefined => (process.env.WORKFORCE_TEST_DATA ? process.env.WORKFORCE_TEST_FIND || undefined : undefined);

/** `now`: another clock, for tests. */
export function nodeWorld(log: Pick<Logger, 'warn'>, now: () => number = Date.now): World {
  const by = (url: string) => proxied(url, (line, fields) => log.warn(line, fields));
  return {
    timers: realTimers,
    now,
    report: (error) => log.warn('a message from another device was not read', { error: String(error) }),
    dial(host, on) {
      const url = (testRelays() ?? 'wss://') + host;
      const ws = new WebSocket(url, { maxPayload: MAX_PAYLOAD, handshakeTimeout: HANDSHAKE_MS, perMessageDeflate: false, followRedirects: false, ...by(url) });
      ws.on('open', on.open);
      ws.on('message', (data: Buffer, binary) => { if (binary) on.other?.(data.length); else on.text(String(data)); });
      ws.on('ping', (data) => on.other?.(data.length));
      ws.on('pong', on.pong);
      ws.on('close', on.close);
      ws.on('error', () => { /* its close follows */ });
      return {
        send: (text) => { if (ws.readyState === WebSocket.OPEN) ws.send(text); },
        ping: () => { if (ws.readyState === WebSocket.OPEN) ws.ping(); },
        // Half open, a relay that goes on sending would have ws's own thirty seconds for it.
        close: () => { if (ws.readyState === WebSocket.OPEN) { ws.close(); setTimeout(() => ws.terminate(), CLOSE_MS).unref(); } else ws.terminate(); },
      };
    },
    date: (host) => new Promise((resolve) => {
      if (testRelays()) return resolve(Math.floor(now() / 1000));
      const url = `https://${host}/`;
      const request = https.get(url, { headers: { accept: 'application/nostr+json' }, signal: AbortSignal.timeout(DATE_MS), ...by(url) }, (response) => {
        const seconds = Math.floor(Date.parse(response.headers.date ?? '') / 1000);
        resolve(Number.isFinite(seconds) ? seconds : undefined);
        response.destroy();
      });
      request.on('error', () => resolve(undefined));
    }),
  };
}

/**
 * The app makes one, and all its ways to other devices share it. Nothing is dialed before the first way.
 * `own`: 32 bytes only this device can know, the same after a restart: `await identity.pairRoot(identity.publicKey)`.
 */
export const openFinder = (log: Pick<Logger, 'warn'>, own: Uint8Array<ArrayBuffer>): Finder => new Finder(nodeWorld(log), relays, own);
