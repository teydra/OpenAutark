// Node's own chance and network, held still while a generator runs the PC's code (My ID, 24.12.2026): the app has no door for
// that and needs none. What is random or given by the system comes from the caller, and everything is as before afterwards.
// Owns: these stand-ins. Never: imported by src/; used by two generators at once in one process.

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';

/** A UDP socket that sends nowhere: what it would send is told, and `hears` gives it a message. */
export class StillSocket extends EventEmitter {
  readonly sent: Array<{ bytes: Buffer; port: number; address: string }> = [];
  bind(_port: number, _address: string | undefined, ready: () => void): this { queueMicrotask(ready); return this; }
  setBroadcast(): void { /* nowhere to send to */ }
  unref(): this { return this; }
  send(bytes: Buffer, port: number, address: string): void { this.sent.push({ bytes: Buffer.from(bytes), port, address }); }
  close(): void { this.removeAllListeners(); }
  hears(bytes: Buffer, remote: { address: string; port: number }): void { this.emit('message', bytes, remote); }
}

/** A web server that listens nowhere and says it has `port`. */
class StillServer extends EventEmitter {
  maxConnections = 0;
  headersTimeout = 0;
  readonly #port: number;
  constructor(port: number) { super(); this.#port = port; }
  listen(_where: object, ready: () => void): this { queueMicrotask(ready); return this; }
  address(): { address: string; family: string; port: number } { return { address: '0.0.0.0', family: 'IPv4', port: this.#port }; }
  unref(): this { return this; }
  close(): this { return this; }
}

/** A dial that never comes to anything. */
class StillRequest extends EventEmitter {
  end(): this { return this; }
  destroy(): this { return this; }
}

export interface Chance {
  /** What randomBytes of node:crypto gives, call by call. */
  bytes?: (size: number) => Buffer;
  /** What getRandomValues of WebCrypto gives, call by call. */
  values?: (size: number) => Uint8Array;
  /** The seeds of the Ed25519 pairs node:crypto makes, in their order. */
  keys?: Uint8Array[];
  /** The port the next web server of node:http listens on. */
  port?: number;
  /** Gets every UDP socket the code makes. */
  socket?: (made: StillSocket) => void;
  /** Gets the address of every WebSocket the code opens; none of them leaves this process. */
  dialled?: (url: string) => void;
  /** The seeds of the X25519 pairs WebCrypto makes, in their order; or a new one for each call. */
  boxes?: Uint8Array[] | (() => Uint8Array);
}

const X25519_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** Runs `work` with this chance instead of the real one. */
export async function withChance<T>(chance: Chance, work: () => Promise<T>): Promise<T> {
  const real = { randomBytes: crypto.randomBytes, generateKeyPairSync: crypto.generateKeyPairSync, createSocket: dgram.createSocket, createServer: http.createServer, request: http.request };
  const subtle = Object.getPrototypeOf(globalThis.crypto.subtle) as { generateKey: (...given: unknown[]) => Promise<unknown> };
  const generateKey = subtle.generateKey;
  const web = Object.getPrototypeOf(globalThis.crypto) as { getRandomValues: <T extends Uint8Array>(into: T) => T };
  const getRandomValues = web.getRandomValues;
  const list = typeof chance.boxes === 'function' ? [] : [...chance.boxes ?? []];
  const next = typeof chance.boxes === 'function' ? chance.boxes : () => list.shift();
  const keys = [...chance.keys ?? []];
  const { bytes, values, port, socket, dialled } = chance;
  if (bytes) Object.assign(crypto, { randomBytes: (size: number) => bytes(size) });
  if (values) web.getRandomValues = (into) => { into.set(values(into.length)); return into; };
  if (chance.keys) Object.assign(crypto, { generateKeyPairSync: (kind: string) => {
    const seed = kind === 'ed25519' ? keys.shift() : undefined;
    if (!seed) throw new Error('more Ed25519 pairs than the case fixes');
    const privateKey = crypto.createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, seed]), format: 'der', type: 'pkcs8' });
    return { privateKey, publicKey: crypto.createPublicKey(privateKey) };
  } });
  if (socket) Object.assign(dgram, { createSocket: () => { const made = new StillSocket(); socket(made); return made; } });
  if (port !== undefined) Object.assign(http, { createServer: () => new StillServer(port) });
  if (dialled) Object.assign(http, { request: (to: { host: string; port: number | string; path: string }) => { dialled(`ws://${to.host}:${to.port}${to.path}`); return new StillRequest(); } });
  if (chance.boxes) subtle.generateKey = async function generate(this: unknown, ...given: unknown[]) {
    const [how] = given as [{ name?: string }];
    if (how?.name !== 'X25519') return generateKey.apply(this, given);
    const seed = next();
    if (!seed) throw new Error('more X25519 pairs than the case fixes');
    const pkcs8 = Buffer.concat([X25519_PKCS8, seed]);
    const pub = crypto.createPublicKey(crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' })).export({ format: 'der', type: 'spki' }).subarray(-32);
    const { subtle: made } = globalThis.crypto;
    return {
      privateKey: await made.importKey('pkcs8', pkcs8, { name: 'X25519' }, false, ['deriveBits']),
      publicKey: await made.importKey('raw', pub, { name: 'X25519' }, true, []),
    };
  };
  syncBuiltinESMExports();
  try { return await work(); } finally {
    Object.assign(crypto, { randomBytes: real.randomBytes, generateKeyPairSync: real.generateKeyPairSync });
    Object.assign(dgram, { createSocket: real.createSocket });
    Object.assign(http, { createServer: real.createServer, request: real.request });
    subtle.generateKey = generateKey;
    web.getRandomValues = getRandomValues;
    syncBuiltinESMExports();
  }
}
