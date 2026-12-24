// The new device's own connection to the server while it asks to join (My ID, joining). It speaks there with the key it joins with,
// because the device that lets it in checks that the asker and that key are one. It is never found by a number itself, and it takes
// no calls: until it is in, nobody has a reason to call it.
// Owns: this connection and the wait for it. Never: whom the run asks (run.ts), the number (number.ts).

import { fromB64url } from '../../../shared/bytes.ts';
import { DEFAULT_RELAY } from '../../../shared/link/relay-url.ts';
import type { Logger } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { RelayClient } from '../../devices/rendezvous/relay-client.ts';
import type { RelayClientDeps } from '../../devices/rendezvous/relay-shapes.ts';
import type { Found } from './request.ts';

export interface ServerLineDeps {
  key: string;
  /** With the private half of `key`; base64url. */
  sign(data: Uint8Array): string;
  log: Logger;
  timers: Timers;
  relay?: { url?: string; socket?: RelayClientDeps['socket']; random?: () => number };
}

export class ServerLine {
  readonly #client: RelayClient;
  readonly #timers: Timers;
  readonly #url: string;
  readonly #waiting = new Set<() => void>();
  #stopped = false;

  constructor({ key, sign, log, timers, relay = {} }: ServerLineDeps) {
    this.#timers = timers;
    this.#url = relay.url ?? DEFAULT_RELAY;
    this.#client = new RelayClient({
      identity: { publicKey: fromB64url(key), sign: (data) => fromB64url(sign(data)) },
      numbersOnly: true, log, timers, ...(relay.socket ? { socket: relay.socket } : {}), ...(relay.random ? { random: relay.random } : {}),
      events: {
        changed: () => { for (const look of [...this.#waiting]) look(); },
        presence: () => {},
        incoming: (tunnel) => tunnel.close(),
        pair: () => Promise.reject(new Error('no pairing here')),
      },
    });
  }

  /** False: no connection within `ms`. */
  ready(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const look = (): void => { if (this.#stopped || this.#client.state().status === 'connected') done(!this.#stopped); };
      const done = (is: boolean): void => { this.#timers.clear(timer); this.#waiting.delete(look); resolve(is); };
      const timer = this.#timers.set(() => done(false), ms);
      this.#waiting.add(look);
      this.#client.configure(this.#url);
      look();
    });
  }

  /** Undefined: the server knows nobody by it. It throws when the server refuses. */
  async find(number: string): Promise<Found | undefined> {
    const person = await this.#client.findPerson(number);
    return person && { person, ask: (fp, first) => this.#client.askPerson(fp, first) };
  }

  stop(): void {
    this.#stopped = true;
    for (const look of [...this.#waiting]) look();
    this.#client.stop();
  }
}
