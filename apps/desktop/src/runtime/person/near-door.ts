// Owns: places for local connections to My ID. A connection counts for its address from the start, even while the HTTP
// request is being read. An upgrade takes a place among the lines too. Never: reads a message or decides who is let in.

import { lanSource } from '../devices/discovery.ts';

export const MAX_OPEN = 32;
export const EACH_OPEN = 8;
/** Of the lines without proof, so many at most may be requests to join. */
const MAX_NEW = 8;

/** One form for one address, however the listener writes it. */
export const sourceOf = (address: string): string => address.replace(/^::ffff:/i, '');

interface Connection { once(event: 'close', free: () => void): unknown }
interface Place { address: string; line?: 'ask' | 'peer' }

export class NearDoor {
  readonly #held = new WeakMap<Connection, Place>();
  readonly #each = new Map<string, number>();
  #open = 0;
  #new = 0;

  /** False: close it before reading the request. */
  arrive(socket: Connection, from: { address: string; port: number }): boolean {
    if (!lanSource(from)) return false;
    const address = sourceOf(from.address);
    const count = this.#each.get(address) ?? 0;
    if (count >= EACH_OPEN) return false;
    this.#each.set(address, count + 1);
    this.#held.set(socket, { address });
    socket.once('close', () => this.free(socket));
    return true;
  }

  /** Its source address, or undefined if there is no place. Only a request with room for it can spend a knock. */
  upgrade(socket: Connection, takeAsk?: (address: string) => boolean): string | undefined {
    const place = this.#held.get(socket);
    if (!place || place.line || this.#open >= MAX_OPEN) return undefined;
    if (takeAsk && (this.#new >= MAX_NEW || !takeAsk(place.address))) return undefined;
    place.line = takeAsk ? 'ask' : 'peer';
    this.#open++;
    if (takeAsk) this.#new++;
    return place.address;
  }

  /** Proof and close give the places back only once, whichever comes first. */
  free(socket: Connection): void {
    const place = this.#held.get(socket);
    if (!place) return;
    this.#held.delete(socket);
    const count = this.#each.get(place.address)!;
    if (count === 1) this.#each.delete(place.address);
    else this.#each.set(place.address, count - 1);
    if (place.line) this.#open--;
    if (place.line === 'ask') this.#new--;
  }
}
