// 24.12.2026: Android hides the list of networks from the Linux this runtime runs in on a phone (os.networkInterfaces answers {}
// there, remote/attended.ts), so the runtime knew none of its own addresses and noticed no network change. The app around it reads
// the list and sends it as a `nets` line: at its start, at every change, and as the answer when the runtime asks ({"nets":true}).
// Owns: checking those lines like any outside input, the last list, who hears a change, and asking for a fresh one.
// Never: decides what a change does (net-change.ts) or which network a port may open on; says anything on a PC (`phoneNets()` is undefined).

import { SocketAddress, isIP } from 'node:net';

export type PhoneNetKind = 'wifi' | 'ethernet' | 'cellular' | 'vpn' | 'hotspot' | 'other';
/** One network of the phone. `addresses` carry their prefix: "192.168.1.23/24". */
export interface PhoneNet { name: string; kind: PhoneNetKind; addresses: string[]; gateway?: string }

export interface PhoneNets {
  /** The app's last list; undefined: none came yet. */
  list(): PhoneNet[] | undefined;
  /** Asks the app for the list of this moment; after `limitMs` (1 s) without an answer the last one counts. */
  fresh(limitMs?: number): Promise<PhoneNet[] | undefined>;
  /** Hears every list that differs from the one before, also a change that redials nothing; returns the stop. */
  onChange(listener: (nets: PhoneNet[]) => void): () => void;
  /** Hears every line with a list, also one equal to the last, after `onChange`; `moved`: the app says the phone changed network. Returns the stop. */
  onLine(listener: (moved: boolean) => void): () => void;
}
/** The end the app's lines arrive at (remote/attended.ts); `moved`: the same line said `reconnect`. */
export interface PhoneNetsInbox extends PhoneNets { take(value: unknown, moved?: boolean): void }

const FRESH_MS = 1000;
const MOST = 64; // networks, and addresses of one: a phone has a handful
const KINDS: ReadonlySet<string> = new Set<PhoneNetKind>(['wifi', 'ethernet', 'cellular', 'vpn', 'hotspot', 'other']);

/** An address as this runtime's own sockets name it: Java may write 2001:db8:0:0:0:0:0:20 for 2001:db8::20, and a live link would look gone. */
const named = (address: string) => (isIP(address) === 6 ? new SocketAddress({ address, family: 'ipv6' }).address : address);

/** "192.168.1.23/24" → its address and prefix; undefined when it is none. */
export function addressOf(text: string): { address: string; prefix: number; family: 4 | 6 } | undefined {
  const [, address = '', bits = ''] = /^([0-9a-f.:]{2,45})\/(\d{1,3})$/i.exec(text) ?? [];
  const family = isIP(address), prefix = Number(bits);
  return family && prefix <= (family === 4 ? 32 : 128) ? { address: named(address), prefix, family: family as 4 | 6 } : undefined;
}

/** One entry of the app's list; undefined when it is malformed. A kind this version does not know is `other`, which opens nothing. */
function netOf(value: unknown): PhoneNet | undefined {
  const { name, kind, addresses, gateway } = (value ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || !/^[\w.:-]{1,32}$/.test(name) || typeof kind !== 'string') return undefined;
  if (!Array.isArray(addresses) || addresses.length > MOST) return undefined;
  const own = addresses.map((one) => (typeof one === 'string' ? addressOf(one) : undefined));
  if (!own.every((one) => one !== undefined)) return undefined;
  const way = typeof gateway === 'string' ? addressOf(`${gateway}/0`)?.address : undefined;
  return {
    name, kind: KINDS.has(kind) ? kind as PhoneNetKind : 'other', addresses: [...new Set(own.map((one) => `${one.address}/${one.prefix}`))].sort(),
    ...(way ? { gateway: way } : {}),
  };
}

/** The list of this phone; `ask` writes the line that asks the app for it. */
export function createPhoneNets(ask: () => void): PhoneNetsInbox {
  let last: PhoneNet[] | undefined, print: string | undefined;
  const listeners = new Set<(nets: PhoneNet[]) => void>(), lines = new Set<(moved: boolean) => void>(), waiting = new Set<() => void>();
  const tell = <T>(all: Set<(value: T) => void>, value: T) => {
    for (const listener of [...all]) { try { listener(value); } catch { /* a listener logs its own failures */ } }
  };
  return {
    list: () => last,
    fresh: (limitMs = FRESH_MS) => new Promise((resolve) => {
      const asked = waiting.size > 0; // one question is out already: its answer is for both
      const done = () => { clearTimeout(timer); waiting.delete(done); resolve(last); };
      const timer = setTimeout(done, limitMs);
      waiting.add(done);
      try { if (!asked) ask(); } catch { done(); }
    }),
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onLine: (listener) => { lines.add(listener); return () => { lines.delete(listener); }; },
    take: (value, moved = false) => {
      if (!Array.isArray(value)) return;
      const nets = value.slice(0, MOST).map(netOf).filter((net) => net !== undefined).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const now = JSON.stringify(nets), changed = now !== print;
      last = nets; print = now;
      if (changed) tell(listeners, nets);
      tell(lines, moved);
      for (const done of [...waiting]) done();
    },
  };
}

let ours: PhoneNets | undefined;
/** The networks of the phone this runtime runs inside; undefined on a PC, where os.networkInterfaces() tells them. */
export const phoneNets = (): PhoneNets | undefined => ours;
/** Said once by the runtime's start inside a phone's app (cli.ts); tests take it back with undefined. */
export function usePhoneNets(nets: PhoneNets | undefined): void { ours = nets; }
