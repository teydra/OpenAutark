// My ID peer lines start with short texts only. Each is followed by local work: answering a hello, checking the welcome
// or checking the final proof. Leave the next message on the carrier while that work runs, even when it came in the same read.
// Owns: the setup budget and when reading may continue. Never: decides that a key is proved (Links does).

import type { SocketLike } from './channel.ts';

export const SETUP_MESSAGE = 4 * 1024;
export const SETUP_TOTAL = 16 * 1024;

export interface PersonWire extends SocketLike {
  /** The handshake accepted this peer and the channel is listening. */
  proved?(): void;
}

export class PersonSetup {
  #hello: Buffer | undefined;
  #waiting: Promise<void> | undefined;
  #resume: (() => void) | undefined;
  #answered = false;
  #done = false;
  #ended = false;

  constructor(wire: SocketLike, mine: boolean) {
    wire.onClose(() => this.end());
    wire.onMessage((data, text) => {
      if (this.#done || this.#ended) return;
      if (!text || data.length > SETUP_MESSAGE) { wire.close(); return; }
      // The handshake passes over an identical hello that crossed the welcome.
      if (this.#hello?.equals(data)) { this.#readOn(); return; }
      if (!mine && !this.#hello) this.#hello = Buffer.from(data);
      this.wait();
    });
  }

  get done(): boolean { return this.#done; }
  get waiting(): Promise<void> | undefined { return this.#waiting; }

  /** A tunnel starts waiting before the sealed text opens; a local socket when the text arrives. */
  wait(): Promise<void> {
    return this.#waiting ??= new Promise<void>((resume) => { this.#resume = resume; });
  }

  /** The answer to the hello is on its way: read up to the peer's proof. */
  sent(): void {
    if (!this.#hello || this.#answered) return;
    this.#answered = true;
    this.#readOn();
  }

  proved(): void {
    if (this.#ended) return;
    this.#done = true;
    this.#hello = undefined;
    this.#readOn();
  }

  end(): void {
    this.#ended = true;
    this.#readOn();
  }

  #readOn(): void {
    this.#resume?.();
    this.#resume = undefined;
    this.#waiting = undefined;
  }
}
