// The own network's My ID peer socket. ws keeps its maxPayload for life. During setup use Node's readable mode: read(n)
// feeds exactly those bytes to ws's data listener, including any bytes already behind the HTTP upgrade. Read a frame head,
// then only its allowed body. After proof return the stream to ws, with the first list still on it.
// Owns: the small opening on both sides. Never: reads a message itself or changes the sockets for a company or for joining.

import type { Duplex } from 'node:stream';
import type { WebSocket } from 'ws';
import { wrapWs } from '../devices/channel.ts';
import { PersonSetup, SETUP_MESSAGE, SETUP_TOTAL, type PersonWire } from '../devices/person-setup.ts';

/** With a socket: this device answered. Otherwise it is dialing and gets the socket at upgrade. */
export function personSocket(ws: WebSocket, socket?: Duplex, release?: () => void): PersonWire {
  const ordinary = wrapWs(ws);
  let ended = false;
  const wire: PersonWire = {
    ...ordinary,
    send(data) { ordinary.send(data); setup.sent(); },
    close(code, reason) { ended = true; setup.end(); ordinary.close(code, reason); },
    onMessage(listener) { ordinary.onMessage((data, text) => { if (!ended) listener(data, text); }); },
    proved() { release?.(); setup.proved(); },
  };
  const setup = new PersonSetup(wire, !socket);
  const watch = (stream: Duplex) => readSetup(stream, setup, () => { ended = true; stream.destroy(); });
  if (socket) watch(socket);
  else ws.once('upgrade', (answer) => watch(answer.socket));
  return wire;
}

function readSetup(stream: Duplex, setup: PersonSetup, stop: () => void): void {
  let left = SETUP_TOTAL;
  let message = 0;
  let head: Buffer | null = null;
  let body = 0;
  let waiting = false;

  function read(): void {
    if (waiting || stream.destroyed) return;
    if (setup.done) {
      stream.off('readable', read);
      stream.resume();
      return;
    }
    while (!stream.destroyed) {
      const pause = setup.waiting;
      if (pause) {
        waiting = true;
        void pause.then(() => { waiting = false; read(); });
        return;
      }
      if (body) {
        const part = stream.read(body) as Buffer | null;
        if (!part) return;
        if (part.length !== body) return stop();
        body = 0;
        continue;
      }
      head ??= stream.read(2) as Buffer | null;
      if (!head) return;
      if (head.length !== 2) return stop();
      let length = head[1] & 127;
      if (length === 127) return stop(); // a 64-bit length starts above 65535
      if (length === 126) {
        const extra = stream.read(2) as Buffer | null;
        if (!extra) return;
        if (extra.length !== 2) return stop();
        length = extra.readUInt16BE();
        left -= 2;
      }
      // A control frame in the middle of a fragmented message does not end it.
      if (!(head[0] & 8)) {
        message += length;
        if (message > SETUP_MESSAGE) return stop();
        if (head[0] & 128) message = 0;
      }
      body = length + (head[1] & 128 ? 4 : 0); // the mask, if any
      left -= 2 + body;
      if (left < 0) return stop();
      head = null;
    }
  }

  stream.pause();
  stream.on('readable', read);
}
