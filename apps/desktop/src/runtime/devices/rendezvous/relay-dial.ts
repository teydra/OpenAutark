// The socket to the meeting server (relay-client.ts opens its connection with it): through the environment's HTTP CONNECT
// proxy, else direct. Direct, a name server that does not answer (a VPN's, for one) must not make this PC look off: when the
// lookup fails or hangs, the socket goes to the addresses the server last answered on (relay-address.ts; the wake helper uses
// the same file). TLS checks the host's name as always, so an address that is someone else's by now is refused; a plain
// ws:// has no such check and takes the lookup only.
// Owns: the socket's options, and keeping the address once the server said 'ready'. Never: loosens the certificate check.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import type { Logger } from '../../contracts.ts';
import { proxied } from '../../http/env-proxy.ts';
import { writeWholeSync } from '../files/writer.ts';
import { RELAY_ADDRESS_FILE, RelayAddresses, type RelayAddressDeps } from '../relay-address.ts';

/** Where the addresses are kept; `lookup` and `now` are for tests. */
export type RelayAddressFile = Omit<RelayAddressDeps, 'log'>;

/** relay-address.json in the company's data folder. */
export function relayAddressFile(data: string): RelayAddressFile {
  const file = path.join(data, RELAY_ADDRESS_FILE);
  return {
    read: () => { try { return readFileSync(file, 'utf8'); } catch { return ''; } },
    write: (text) => { try { writeWholeSync(file, text); } catch { /* the next connection tries again */ } },
  };
}

export class RelayDial {
  private readonly log: Logger;
  private readonly addresses?: RelayAddresses;
  /** The newest socket, when it goes by the lookup and the kept addresses. */
  private direct?: { ws: WebSocket; url: string };

  constructor(log: Logger, file?: RelayAddressFile) {
    this.log = log;
    if (file) this.addresses = new RelayAddresses({ ...file, log: (line) => log.info(line) });
  }

  open(url: string): WebSocket {
    const proxy = proxied(url, (line, fields) => this.log.warn(line, fields)); // 2.1.87: HTTPS_PROXY, NO_PROXY – a cloud VM's only way out
    const lookup = proxy.agent || !/^wss:/i.test(url) ? undefined : this.addresses?.lookup;
    const ws = new WebSocket(url, { maxPayload: 70 * 1024, handshakeTimeout: 10_000, perMessageDeflate: false, followRedirects: false, ...(lookup ? { lookup } : {}), ...proxy });
    this.direct = lookup ? { ws, url } : undefined;
    return ws;
  }

  /** The server said 'ready' on `ws`: the address it answered on is worth keeping. */
  worked(ws: WebSocket): void {
    if (this.direct?.ws !== ws) return;
    this.addresses?.worked(this.direct.url, (ws as unknown as { _socket?: { remoteAddress?: string } })._socket?.remoteAddress);
  }
}
