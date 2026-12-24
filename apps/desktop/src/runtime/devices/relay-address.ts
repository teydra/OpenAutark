// 12.1.8 (23.12.2026): the meeting server's last address that worked, for a PC whose name lookup fails. Seen on a notebook whose VPN's
// name server did not answer: every lookup of the meeting server failed after 7 to 12 s while its IP address answered in 0.2 s, so the
// PC could neither link nor be woken. After a connection that worked its addresses stay in <data>/relay-address.json; when a lookup
// fails, or has given nothing after 2 s, the connection goes to those – only for the host they were kept for. Just the lookup is
// replaced: the TLS name and the certificate check stay on the host name, so an address that is someone else's by now is refused.
// Such an address answers, so the connection does not go on to the ones behind it: each new attempt begins with the next (12.1.17).
// The native wake helper (resources/broker/WakeHelper.cs, RelayAddress) follows the same rule on the same file.
// Owns: the file's shape, the choice between the lookup's answer and the kept addresses. Never: opens a connection, touches TLS, or
// is used with a proxy from the environment (http/env-proxy.ts: the proxy looks the name up).

import dns from 'node:dns';
import net, { type LookupFunction } from 'node:net';

export const RELAY_ADDRESS_FILE = 'relay-address.json';
export interface RelayAddress { v: 1; host: string; addresses: string[]; at: number }

/** A lookup gets this long before the kept addresses are tried. */
export const LOOKUP_WAIT_MS = 2_000;
/** The same after an attempt at the kept addresses that did not connect: the server may have moved and the lookup only be slow. */
export const LOOKUP_PATIENT_MS = 8_000;
const MAX_ADDRESSES = 8;
/** A file that still says the right thing is written again after this long: `at` then tells when the addresses last worked. */
const FRESH_MS = 24 * 60 * 60_000;

const plain = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, '');
const isAddress = (value: unknown): value is string => typeof value === 'string' && !value.includes('%') && net.isIP(value) !== 0;

/** The host of a ws(s) address, without the brackets of an IPv6 one; '' when it is none. */
export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return ''; }
}

/** The addresses kept for `host`; none when the file is missing, broken or another host's. */
export function keptAddresses(text: string, host: string): string[] {
  let file: Partial<RelayAddress> | null;
  try { file = JSON.parse(text) as Partial<RelayAddress> | null; } catch { return []; }
  if (!file || file.v !== 1 || !host || file.host !== host || !Array.isArray(file.addresses)) return [];
  return file.addresses.filter(isAddress).slice(0, MAX_ADDRESSES);
}

/** The file is older than a day (or says no time). */
function dayOld(text: string, now: number): boolean {
  try { return !(now - Number((JSON.parse(text) as Partial<RelayAddress>).at) < FRESH_MS); } catch { return false; }
}

/** What the file should list now, the one that connected first; undefined when it says so already. `found`: the lookup's answer, if any. */
export function addressesToKeep(kept: string[], worked: string, found: string[]): string[] | undefined {
  if (!isAddress(worked)) return undefined;
  const list = [worked, ...found.filter((address) => isAddress(address) && address !== worked)].slice(0, MAX_ADDRESSES);
  const known = kept.includes(worked) && (!found.length || (kept.length === list.length && list.every((address) => kept.includes(address))));
  return known ? undefined : list;
}

export interface RelayAddressDeps {
  /** relay-address.json as text, '' when it cannot be read. */
  read(): string;
  /** Writes it whole (temp file, then rename); a failure is swallowed there. */
  write(text: string): void;
  log?(line: string): void;
  lookup?: LookupFunction;
  now?(): number;
}

/** One per meeting server connection that is kept up: `lookup` goes into the options of `ws`, `worked` is told each upgraded connection. */
export class RelayAddresses {
  private readonly deps: RelayAddressDeps;
  private found: string[] = [];
  /** The newest lookup: an older one's late answer (the server's address was changed meanwhile) says nothing about this connection. */
  private turn = 0;
  private patient = false;
  private told = false;
  /** Attempts at the kept addresses since a connection last worked. */
  private tries = 0;

  constructor(deps: RelayAddressDeps) { this.deps = deps; }

  readonly lookup: LookupFunction = (hostname, options, callback) => {
    const kept = keptAddresses(this.deps.read(), hostname.toLowerCase());
    const turn = ++this.turn;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.found = [];
    const useKept = () => {
      settled = true;
      if (!this.told) this.deps.log?.('the name lookup of the meeting server gave nothing: connecting to its last address');
      this.told = true;
      const first = this.tries++ % kept.length;
      const list = [...kept.slice(first), ...kept.slice(0, first)];
      if (options.all) callback(null, list.map((address) => ({ address, family: net.isIP(address) })));
      else callback(null, list[0]!, net.isIP(list[0]!));
    };
    if (kept.length) {
      timer = setTimeout(() => { if (turn !== this.turn) return; this.patient = !this.patient; useKept(); }, this.patient ? LOOKUP_PATIENT_MS : LOOKUP_WAIT_MS);
    }
    (this.deps.lookup ?? (dns.lookup as LookupFunction))(hostname, options, (error, address, family) => {
      if (settled) return; // too late: the connection is on its way to a kept address
      clearTimeout(timer);
      if (error && kept.length) { useKept(); return; }
      settled = true;
      if (!error && turn === this.turn) {
        this.told = false;
        this.found = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
      }
      callback(error, address, family);
    });
  };

  /** A connection to the meeting server at `url` was upgraded, `remote` is its address: kept when the file does not say so yet. */
  worked(url: string, remote: string | undefined): void {
    this.patient = false;
    this.tries = 0;
    const host = hostOf(url);
    if (!host || net.isIP(host) || !remote) return; // an address in the wake file needs no lookup
    const text = this.deps.read();
    const at = (this.deps.now ?? Date.now)();
    const kept = keptAddresses(text, host);
    const list = addressesToKeep(kept, plain(remote), this.found.map(plain)) ?? (dayOld(text, at) ? kept : undefined);
    if (list) this.deps.write(`${JSON.stringify({ v: 1, host, addresses: list, at } satisfies RelayAddress)}\n`);
  }
}
