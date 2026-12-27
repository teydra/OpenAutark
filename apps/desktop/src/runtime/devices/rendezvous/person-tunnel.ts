// A My ID peer tunnel. Count the chunks before the tunnel joins them. Only the handshake's text can come first;
// opening a sealed text is not the same as the device proving its key. The relay's queue waits for both in order.
// Owns: the small opening of these tunnels. Never: the seal, the connected channel or a company's tunnels.

import type { WebSocket } from 'ws';
import { HEADER, Tunnel } from '../../../shared/link/index.ts';
import { PersonSetup, SETUP_MESSAGE, SETUP_TOTAL } from '../person-setup.ts';

const TEXT = 1;
const MORE = 2;
const TAG = 16;

export class PersonTunnel extends Tunnel {
  readonly #setup: PersonSetup;
  #left = SETUP_TOTAL;
  #size = 0;

  constructor(mine: boolean, ...args: ConstructorParameters<typeof Tunnel>) {
    super(...args);
    this.#setup = new PersonSetup(this, mine);
  }

  override send(data: Uint8Array | string): void {
    super.send(data);
    this.#setup.sent();
  }

  proved(): void { this.#setup.proved(); }

  /** Like receive, but the next chunk waits while a complete setup text is in local hands. */
  part(ws: Pick<WebSocket, 'pause' | 'resume'>, frame: Uint8Array): Promise<void> | void {
    if (this.closed || frame.length < HEADER) return;
    if (this.#setup.done) return this.receive(frame);
    this.#left -= frame.length;
    this.#size += frame.length - HEADER;
    if (!(frame[4] & TEXT) || this.#left < 0 || this.#size > SETUP_MESSAGE + TAG) return this.close();
    if (frame[4] & MORE) return this.receive(frame);
    this.#size = 0;
    const wait = this.#setup.wait();
    ws.pause();
    this.receive(frame);
    return wait.finally(() => ws.resume());
  }
}
