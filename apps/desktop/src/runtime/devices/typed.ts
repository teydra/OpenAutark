// Pairing as this app has it (29.12.2026): a typed number, a QR code or a join code, over the public relays and in the home network
// at once. My ID (person/) and the companies (remote/) both come here; there is one of these for each runtime, beside its Finder.
//   const shown = await pairing.listen({ root: { number, whose: 'person' }, ...desk });   // the device that lets others in
//   const asking = await pairing.ask({ want, to: { number, digits }, ...asker });          // the device that wants in
//   asking.at('192.168.1.4:50123');                                                        // found in the home network
//   if (path === PAIR_PATH) pairing.upgrade(request, socket, head);                        // a listener of this PC got /pair
// Owns: which root and secret belong to what was typed or scanned, and the /pair sockets: who may open one, how many, how long.
// Never: a step of the ceremony (shared/link/typed), what is stored, who may press, a screen.

import { randomInt } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { WorkforceError } from '../../shared/errors.ts';
import { utf8, type Bytes } from '../../shared/bytes.ts';
import { FRESH, type Fresh } from '../../shared/link/crypto.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { codeRoot, numberRoot, qrRoot, type Meeting } from '../../shared/link/find/roots.ts';
import { Asker, type AskerEnd, type AskerSpec } from '../../shared/link/typed/asker.ts';
import { Desk, type DeskSpec } from '../../shared/link/typed/desk.ts';
import { Home, MAX_FRAME } from '../../shared/link/typed/home.ts';
import { overRelays, Paths, type PathsSpec } from '../../shared/link/typed/paths.ts';
import { codeParts, digitsSecret, type Sought } from '../../shared/link/typed/proof.ts';
import { CODE_FOR, DIGITS, REQUEST_FOR, type Tools } from '../../shared/link/typed/rules.ts';
import type { Verify } from '../../shared/person/keys.ts';
import { wrapWs } from './channel.ts';
import { lanSource } from './discovery.ts';
import type { Finding } from './finding.ts';
import { verifyEd25519 } from './keys.ts';

export const PAIR_PATH = '/pair';
/** Sockets that came in, all together and from one address. Whoever has one has proved nothing yet. */
const MOST_IN = 32;
const MOST_FROM_ONE = 4;
/** No socket stands longer than the request it is for. */
const STANDS_FOR = REQUEST_FOR + 60_000;
/** Addresses one request tries, and how often one that leads nowhere is tried again. */
const MOST_AT = 8;
const DIAL_EVERY = 10_000;
const DIAL_FOR = 5_000;

/** What a device listens under. `code`: the last 43 characters of a join code. */
export type Root = { number: string; whose: 'person' | 'company' } | { qr: Bytes } | { code: string };
/** What was typed or scanned. */
export type To = { number: string; digits: string } | { qr: Bytes; fingerprint: Bytes } | { code: string };

export interface PairingDeps {
  /** Absent: only the home network. */
  finding?: Finding;
  timers: Timers;
  now(): number;
  fresh?: Fresh;
}
export interface Listening { readonly desk: Desk; close(): void }
export interface Asking { readonly q: string; readonly rk: string; readonly end: Promise<AskerEnd>; at(place: string): void; stop(): void }

/** Digits nobody can foresee, for one request. */
export const newDigits = (): string => String(randomInt(10 ** DIGITS)).padStart(DIGITS, '0');

const verify: Verify = (key, text, sig) => verifyEd25519(key, utf8(text), sig);
const placeOf = (root: Root): string => ('number' in root ? root.number : 'qr' in root ? 'qr' : 'code');
const meetingOf = (root: Root): Promise<Meeting> => ('number' in root ? numberRoot(root.number, root.whose) : 'qr' in root ? qrRoot(root.qr) : codeRoot(root.code));

function known(to: To): { secret: Bytes; sought: Sought } {
  if ('number' in to) return { secret: digitsSecret(to.digits), sought: { number: to.number } };
  if ('qr' in to) return { secret: to.qr, sought: { fingerprint: to.fingerprint } };
  const parts = codeParts(to.code);
  if (!parts) throw new WorkforceError('bad_request', 'This is no whole join code.');
  return { secret: parts.secret, sought: { bind: parts.bind } };
}

export class Pairing {
  readonly #deps: PairingDeps;
  readonly #tools: Tools;
  readonly #home: Home;
  readonly #open = new Set<Paths>();
  readonly #sockets = new Set<WebSocket>();
  readonly #from = new Map<string, number>();
  readonly #server = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME, perMessageDeflate: false, clientTracking: false });
  readonly #off: (() => void) | undefined;
  #in = 0;
  #stopped = false;

  constructor(deps: PairingDeps) {
    this.#deps = deps;
    this.#tools = { timers: deps.timers, verify, fresh: deps.fresh ?? FRESH };
    this.#home = new Home(deps.timers, () => deps.now());
    this.#off = deps.finding?.onChange(() => { for (const paths of this.#open) paths.again(); });
  }

  /** This device can be asked under that root until `close`. */
  async listen({ root, ...spec }: Omit<DeskSpec, 'place' | 'began' | 'secret'> & { root: Root }): Promise<Listening> {
    const began = await meetingOf(root);
    const secret = 'number' in root ? undefined : known('qr' in root ? { qr: root.qr, fingerprint: root.qr } : root).secret;
    let desk!: Desk;
    const paths = this.#paths({ began, takes: 'ask', heard: (body, lane) => { if (body.t === 'ask') desk.hear(body, lane); } });
    desk = new Desk(this.#tools, paths, {
      ...spec, began, place: placeOf(root), ...(secret ? { secret } : {}),
      ...('code' in root && spec.lasts === undefined ? { lasts: CODE_FOR } : {}),
    });
    return { desk, close: () => { desk.stop(); this.#shut(paths); } };
  }

  /** This device asks to be let in. The home network is tried at the places `at` names, for as long as it asks. */
  async ask({ to, places = [], ...spec }: Omit<AskerSpec, 'place' | 'began' | 'secret' | 'sought'> & { to: To; places?: readonly string[] }): Promise<Asking> {
    const root: Root = 'number' in to ? { number: to.number, whose: spec.want === 'company' ? 'company' : 'person' } : to;
    const secrets = known(to);
    const began = await meetingOf(root);
    let asker!: Asker;
    const paths = this.#paths({ began, takes: 'take', heard: (body) => { if (body.t === 'take') asker.heard(body); } });
    const dialer = this.#dialer();
    asker = new Asker(this.#tools, paths, { ...spec, ...secrets, began, place: placeOf(root) });
    void asker.end.then(() => paths.end()).then(() => { dialer.stop(); this.#shut(paths); });
    for (const place of places) dialer.at(place);
    await asker.ready;
    return { q: asker.q, rk: asker.rk, end: asker.end, at: (place) => dialer.at(place), stop: () => asker.stop() };
  }

  /** Takes a socket that asks for /pair, or closes it. True: it is this one's now, and `ended` runs when it is gone. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer, ended: () => void = () => {}): boolean {
    const address = (request.socket.remoteAddress ?? '').replace(/^::ffff:/i, '');
    const from = this.#from.get(address) ?? 0;
    // A web page always says its origin; nobody from outside the own network belongs here.
    if (this.#stopped || request.headers.origin !== undefined || !lanSource({ address, port: request.socket.remotePort ?? 0 }) || this.#in >= MOST_IN || from >= MOST_FROM_ONE) { socket.destroy(); return false; }
    this.#in++;
    this.#from.set(address, from + 1);
    socket.once('close', () => {
      this.#in--;
      const left = (this.#from.get(address) ?? 1) - 1;
      if (left) this.#from.set(address, left); else this.#from.delete(address);
      ended();
    });
    this.#server.handleUpgrade(request, socket, head, (ws) => this.#stand(ws));
    return true;
  }

  stop(): void {
    this.#stopped = true;
    this.#off?.();
    for (const paths of [...this.#open]) this.#shut(paths);
    for (const ws of this.#sockets) ws.terminate();
  }

  // ----------------------------------------------------------------

  #paths(spec: PathsSpec): Paths {
    const { finding } = this.#deps;
    const paths = new Paths({ internet: finding ? overRelays((way) => finding.way(way)) : { path: () => undefined }, home: this.#home }, spec);
    this.#open.add(paths);
    return paths;
  }
  #shut(paths: Paths): void { this.#open.delete(paths); paths.close(); }

  #stand(ws: WebSocket): void {
    if (this.#stopped) { ws.terminate(); return; }
    const { timers } = this.#deps;
    const timer = timers.set(() => ws.terminate(), STANDS_FOR);
    this.#sockets.add(ws);
    ws.once('close', () => { timers.clear(timer); this.#sockets.delete(ws); });
    this.#home.join(wrapWs(ws));
  }

  #dialer(): { at(place: string): void; stop(): void } {
    const { timers } = this.#deps;
    const all = new Map<string, WebSocket | undefined>();
    let over = false;
    let timer: ReturnType<Timers['set']> | undefined;
    const dial = (place: string): void => {
      if (all.get(place)) return;
      const ws = new WebSocket(`ws://${place}${PAIR_PATH}`, { maxPayload: MAX_FRAME, handshakeTimeout: DIAL_FOR, perMessageDeflate: false, followRedirects: false });
      all.set(place, ws);
      ws.on('error', () => {}); // `close` follows
      ws.once('close', () => { if (all.get(place) === ws) all.set(place, undefined); });
      ws.once('open', () => this.#stand(ws));
    };
    const again = (): void => {
      timer = timers.set(() => { for (const place of all.keys()) dial(place); again(); }, DIAL_EVERY);
    };
    again();
    return {
      at: (place) => {
        const [address, port, more] = place.split(':');
        if (over || this.#stopped || all.has(place) || all.size >= MOST_AT || more !== undefined || !lanSource({ address: address!, port: Number(port) })) return;
        dial(place);
      },
      stop: () => {
        over = true;
        timers.clear(timer!);
        for (const ws of all.values()) if (ws?.readyState === WebSocket.CONNECTING) ws.terminate(); else ws?.close();
      },
    };
  }
}
