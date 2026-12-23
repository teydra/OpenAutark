// The sockets of the meeting relay on a company PC: one port, UDP and TCP, on the addresses that are handed out and on no
// other. Packets go to the TURN server (turn.ts) with who sent them; what it answers goes back to that same client.
//
// Whoever finds the port can cost this PC little: a UDP packet leaves nothing behind, a TCP line that has not logged in
// after ten seconds is closed, so is one that sends anything but TURN, and there are only so many of them (the oldest makes
// room, so that a flood does not shut out the people of the meeting). A line that does not take its packets loses them:
// late sound is worth nothing, and the memory stays small.
// Owns: binding, framing a TCP stream into packets, lines and their end. Never: who may log in or reach whom, or a send to
// an address that is no client's.

import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { createServer, type Server, type Socket } from 'node:net';
import type { Client } from './allocations.ts';
import { senderOf } from './limits.ts';
import { MAGIC } from './stun.ts';
import type { Relay } from './turn.ts';

/** Longer than anything a browser sends through a relay. */
const MAX_FRAME = 4096;
const LOGIN_MS = 10_000;
const SWEEP_MS = 2_000;
const MAX_LINES = 1024;
const MAX_WAITING = 256;
const MAX_WAITING_PER_SENDER = 64;
const LINE_QUEUE = 256 * 1024;
const UDP_QUEUE = 4 * 1024 * 1024;
const UDP_BUFFER = 2 * 1024 * 1024;
const PORTS_TRIED = 8;

export interface Listening { port: number; addresses: string[]; lines(): number; stop(): void }

const plain = (address: string): string => address.replace(/^::ffff:(?=\d+\.)/i, '');

class UdpClient implements Client {
  readonly tcp = false;
  readonly key: string;
  readonly address: string;
  readonly port: number;
  private readonly socket: UdpSocket;
  constructor(socket: UdpSocket, at: string, address: string, port: number) {
    this.socket = socket;
    this.address = address;
    this.port = port;
    this.key = `u${at}|${address}|${port}`;
  }
  send(data: Buffer): void {
    if (this.socket.getSendQueueSize() > UDP_QUEUE) return;
    try { this.socket.send(data, this.port, this.address, () => undefined); } catch { /* closed meanwhile */ }
  }
}

class Line implements Client {
  readonly tcp = true;
  readonly key: string;
  readonly address: string;
  readonly port: number;
  readonly sender: string;
  /** When it was last seen logged in, or when it came. */
  since: number;
  readonly socket: Socket;
  private rest: Buffer = Buffer.alloc(0);
  constructor(socket: Socket, number: number, now: number) {
    this.socket = socket;
    this.address = plain(socket.remoteAddress ?? '');
    this.port = socket.remotePort ?? 0;
    this.sender = senderOf(this.address);
    this.key = `t${number}`;
    this.since = now;
  }
  send(data: Buffer): void { if (!this.socket.destroyed && this.socket.writableLength < LINE_QUEUE) this.socket.write(data); }

  /** Whole packets to `take`; false when this is no TURN line (or `take` said so). */
  read(chunk: Buffer, take: (packet: Buffer) => boolean): boolean {
    const data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    let at = 0;
    while (data.length - at >= 4) {
      const first = data[at] >> 6;
      const length = data.readUInt16BE(at + 2);
      const size = first === 0 ? 20 + length : first === 1 ? 4 + ((length + 3) & ~3) : 0;
      if (!size || size > MAX_FRAME || (first === 0 && data.length - at >= 8 && data.readUInt32BE(at + 4) !== MAGIC)) return false;
      if (data.length - at < size) break;
      if (!take(data.subarray(at, at + size))) return false;
      at += size;
    }
    this.rest = Buffer.from(data.subarray(at)); // a copy: the chunk it came in is let go
    return true;
  }
}

/** Opens the port on every address of `addresses` that this PC has; the next free port when `port` is taken. Rejects when none opens. */
export async function listen(relay: Relay, input: { addresses: readonly string[]; port: number; tries?: number; log?: (line: string) => void }): Promise<Listening> {
  let last: unknown = new Error('no address');
  for (let port = input.port; port < input.port + (input.tries ?? PORTS_TRIED); port++) {
    const opened: Array<{ address: string; udp: UdpSocket; tcp: Server }> = [];
    let taken = false;
    for (const address of input.addresses) {
      try { opened.push({ address, ...await open(address, port) }); } catch (error) {
        last = error;
        if (codeOf(error) === 'EADDRINUSE' || codeOf(error) === 'EACCES') { taken = true; break; }
        input.log?.(`one address did not open: ${codeOf(error)}`);
      }
    }
    if (opened.length && !taken) return serve(relay, port, opened, input.log);
    for (const { udp, tcp } of opened) { udp.close(); tcp.close(); }
    if (!taken) break; // no address of this PC: another port changes nothing
  }
  throw last;
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? 'error';

async function open(address: string, port: number): Promise<{ udp: UdpSocket; tcp: Server }> {
  const six = address.includes(':');
  const udp = createSocket({ type: six ? 'udp6' : 'udp4', ipv6Only: six });
  await new Promise<void>((resolve, reject) => {
    udp.once('error', reject);
    udp.bind({ port, address, exclusive: true }, () => { udp.off('error', reject); resolve(); });
  }).catch((error: unknown) => { try { udp.close(); } catch { /* never opened */ } throw error; });
  const tcp = createServer({ noDelay: true, allowHalfOpen: false });
  try {
    await new Promise<void>((resolve, reject) => {
      tcp.once('error', reject);
      tcp.listen({ port, host: address, exclusive: true, ipv6Only: six, backlog: 256 }, () => { tcp.off('error', reject); resolve(); });
    });
  } catch (error) { udp.close(); throw error; }
  for (const size of ['setRecvBufferSize', 'setSendBufferSize'] as const) try { udp[size](UDP_BUFFER); } catch { /* the system's own size does */ }
  return { udp, tcp };
}

function serve(relay: Relay, port: number, opened: ReadonlyArray<{ address: string; udp: UdpSocket; tcp: Server }>, log: (line: string) => void = () => undefined): Listening {
  const lines = new Set<Line>();
  /** Those that have not logged in, the oldest first. */
  const waiting = new Set<Line>();
  let number = 0;
  const end = (line: Line) => {
    if (!lines.delete(line)) return;
    waiting.delete(line);
    relay.gone(line);
    line.socket.destroy();
  };
  const accept = (socket: Socket) => {
    const line = new Line(socket, ++number, Date.now());
    socket.on('error', () => end(line));
    let same = 0;
    for (const other of waiting) if (other.sender === line.sender) same++;
    if (!line.address || same >= MAX_WAITING_PER_SENDER || lines.size - waiting.size >= MAX_LINES) { socket.destroy(); return; }
    if (waiting.size >= MAX_WAITING) end(waiting.values().next().value!);
    lines.add(line);
    waiting.add(line);
    socket.on('close', () => end(line));
    socket.on('data', (chunk: Buffer) => {
      if (!lines.has(line)) return;
      if (!line.read(chunk, (packet) => relay.packet(line, packet))) { end(line); return; }
      if (waiting.has(line) && relay.knows(line)) waiting.delete(line);
    });
  };
  for (const { address, udp, tcp } of opened) {
    udp.on('message', (data, from) => { if (from.port) relay.packet(new UdpClient(udp, `${address}|${port}`, plain(from.address), from.port), data); });
    udp.on('error', (error) => log(`udp: ${codeOf(error)}`));
    tcp.on('connection', accept);
    tcp.on('error', (error) => log(`tcp: ${codeOf(error)}`));
  }
  const timer = setInterval(() => {
    relay.sweep();
    const now = Date.now();
    for (const line of [...lines]) {
      if (relay.knows(line)) line.since = now;
      else if (now - line.since >= LOGIN_MS) end(line);
      else waiting.add(line);
    }
  }, SWEEP_MS);
  return {
    port,
    addresses: opened.map(({ address }) => address),
    lines: () => lines.size,
    stop() {
      clearInterval(timer);
      for (const { udp, tcp } of opened) { try { udp.close(); } catch { /* closed */ } tcp.close(); }
      for (const line of [...lines]) end(line);
    },
  };
}
