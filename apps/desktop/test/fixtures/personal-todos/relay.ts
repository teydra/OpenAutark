// Run the repository's relay protocol entirely in memory. Only the WebSocket endpoints are
// replaced. No listener, DNS, HTTP upgrade or fallback to an external server.
import { EventEmitter } from 'node:events';
import type { MeetingDeps } from '../../../src/runtime/devices/rendezvous/service.ts';
import type { WsLike } from '../../../src/ui/hosted/relay.ts';

class Socket extends EventEmitter implements WsLike {
  peer!: Socket;
  binaryType = '';
  readyState = 1;
  bufferedAmount = 0;
  onopen = null;
  onerror = null;
  onclose: WsLike['onclose'] = null;
  onmessage: WsLike['onmessage'] = null;

  send(data: string | Uint8Array, sent?: () => void): void {
    if (this.readyState !== 1) throw new Error('Socket closed.');
    const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    queueMicrotask(() => {
      if (this.peer.readyState !== 1) return;
      this.peer.emit('message', bytes, typeof data !== 'string');
      this.peer.onmessage?.({ data: typeof data === 'string' ? data : Uint8Array.from(bytes).buffer });
      sent?.();
    });
  }

  close(code = 1000, reason = ''): void {
    if (this.readyState !== 1) return;
    this.readyState = this.peer.readyState = 3;
    for (const end of [this, this.peer]) {
      end.emit('close', code);
      end.onclose?.({ code, reason });
    }
  }

  terminate(): void { this.close(1006); }
  ping(): void { this.emit('pong'); }
}

export async function memoryRelay() {
  const url = 'wss://relay.invalid';
  let server: EventEmitter;
  class Server extends EventEmitter {
    constructor() { super(); server = this; }
    close(): void { this.removeAllListeners(); }
  }

  const file = new URL('../../../../../services/remote-relay/src/relay.ts', import.meta.url);
  const { createRelay } = await import(file.href);
  const relay = await createRelay({ noServer: true, WebSocketServer: Server });

  function socket(address: string): Socket {
    if (address !== url) throw new Error('Unexpected relay.');
    const client = new Socket();
    const peer = new Socket();
    client.peer = peer;
    peer.peer = client;
    server.emit('connection', peer, { socket: { remoteAddress: '127.0.0.1' } });
    return client;
  }

  return { url, socket, pcSocket: socket as unknown as MeetingDeps['socket'], close: () => relay.close() };
}
