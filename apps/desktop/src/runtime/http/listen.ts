// Port selection for the runtime HTTP server on 127.0.0.1: the port that was chosen last time the default was busy (kept
// in kv, so a second company on this PC keeps its own port across restarts), the configured port, then an ephemeral port.
// 15.11.2026 (two companies on one PC): 127.0.0.1:P is an exact address only one socket can have, so whoever binds it
// first owns the port and the other one gets EADDRINUSE and takes another port. No probe beforehand (a probe reserves
// nothing; two companies starting together raced past it).
// Owns: listen-with-fallback and that one remembered value.
// Never: listens anywhere but this computer's loopback, or retries beyond a few bounded attempts.

import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

/** Default port of the runtime HTTP server. */
export const DEFAULT_PORT = 47811;
/** The one address it listens on: this computer (a phone's streams arrive from its own entrance here, devices/rendezvous/phone.ts). */
export const LISTEN_HOST = '127.0.0.1';

const KV_NS = 'http';
const KV_KEY = 'fallbackPort';

/** Listens once; rejects with the listen error (EADDRINUSE …). */
export function listenOn(server: Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve((server.address() as AddressInfo).port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/** Port busy or reserved (Windows reports excluded port ranges as EACCES). */
export function isBusy(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'EADDRINUSE' || code === 'EACCES';
}

export function rememberedPort(services: RuntimeServices): number | undefined {
  try {
    const value = new KvRepo(services.db).get<number>(KV_NS, KV_KEY);
    return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536 ? value : undefined;
  } catch {
    return undefined; // no database (tests, early start): nothing remembered
  }
}

export function rememberPort(services: RuntimeServices, port: number): void {
  try {
    new KvRepo(services.db).set(KV_NS, KV_KEY, port, services.clock.now());
  } catch { /* best effort */ }
}

/**
 * Listens on `host` with the remembered fallback (when the default port is configured), the configured port, then an
 * ephemeral port. Every attempt uses a fresh server from `create` (a failed server is discarded). A configured port of 0
 * means "ephemeral" (tests) and is never remembered.
 */
export async function listenWithFallback(create: () => Server, host: string, configured: number, services: RuntimeServices): Promise<{ server: Server; port: number }> {
  const remembered = configured > 0 ? rememberedPort(services) : undefined;
  // The remembered port first only for the default: a company that once found it taken keeps its own port.
  const candidates = remembered && remembered !== configured
    ? (configured === DEFAULT_PORT ? [remembered, configured] : [configured, remembered])
    : [configured];
  if (configured !== 0) candidates.push(0);
  let lastError: unknown;
  for (const port of candidates) {
    const server = create();
    try {
      const chosen = await listenOn(server, host, port);
      if (configured > 0 && chosen !== configured && chosen !== remembered) rememberPort(services, chosen);
      return { server, port: chosen };
    } catch (error) {
      server.close();
      if (!isBusy(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}
