// The line between this person's companies for updates. Every company runs its own app process, but there is one install
// and one download folder: the first company that gets this local socket owns the updates (a named pipe on Windows, an
// abstract socket on Linux; the OS frees it when the process ends), the others stay connected to it and take it over the
// moment it closes. Messages are one JSON object per line, both ways.
// Owns: who is the owner, the connections, whole lines in and out. Never: what a message means (update-share.ts), files,
// a path or address inside a message.

import { createHash } from 'node:crypto';
import net from 'node:net';
import type { BubbleLockScope } from '../bubble-owner.ts';
import { timersOf, type TimerHooks } from '../timers.ts';

/** After the owner went: listen is atomic, so several waiting companies may try at once. */
const SOON_MS = 150;
/** The socket is taken but nobody answers (its owner is just going, or it is another program). */
const RETRY_MS = 15_000;
/** The longest line taken; a longer one is no message of ours and ends that connection. */
const MAX_LINE = 64 * 1024;

export type LinkMessage = { t: string } & Record<string, unknown>;
export interface LinkPeer { send(message: LinkMessage): void }

export interface UpdateLinkOptions extends TimerHooks {
  address: string;
  /** This company owns the updates now. */
  onOwn(): void;
  /** Connected to the company that owns them. */
  onFollow(owner: LinkPeer): void;
  /** The owner is gone; this company tries to take over right after. */
  onLost(): void;
  /** A connected company went away (owner only). */
  onGone(peer: LinkPeer): void;
  onMessage(message: LinkMessage, from: LinkPeer): void;
  log(line: string): void;
}

export interface UpdateLink {
  /** The companies connected to this owner. */
  readonly peers: ReadonlySet<LinkPeer>;
  /** Lets go: the next company takes over, and this one stops trying. */
  dispose(): void;
}

/** The same address for every company of this person on this PC; null where no such socket exists (macOS: each company updates by itself). */
export function updateLinkAddress(scope: BubbleLockScope): string | null {
  if (scope.platform !== 'win32' && scope.platform !== 'linux') return null;
  const who = scope.platform === 'win32' ? scope.home.toLowerCase() : scope.home;
  const hash = createHash('sha256').update(`${scope.product}\n${scope.packaged ? 'app' : 'dev'}\n${who}`).digest('hex').slice(0, 20);
  return scope.platform === 'win32' ? `\\\\.\\pipe\\autark-updates-${hash}` : `\0autark-updates-${hash}`;
}

/** Whole lines out of a socket's chunks; anything that is no message of ours is dropped, an endless line ends the connection. */
function readLines(socket: net.Socket, take: (message: LinkMessage) => void): void {
  let rest = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    const lines = (rest + String(chunk)).split('\n');
    rest = lines.pop() ?? '';
    if (rest.length > MAX_LINE) { socket.destroy(); return; }
    for (const line of lines) {
      if (line.length > MAX_LINE) { socket.destroy(); return; }
      let message: unknown;
      try { message = JSON.parse(line); } catch { continue; }
      if (message && typeof message === 'object' && typeof (message as LinkMessage).t === 'string') take(message as LinkMessage);
    }
  });
}

const peerOf = (socket: net.Socket): LinkPeer => ({ send: (message) => { if (socket.writable) socket.write(`${JSON.stringify(message)}\n`); } });

/** Takes the ownership now or follows the company that has it, for as long as this process runs. */
export function openUpdateLink(options: UpdateLinkOptions): UpdateLink {
  const timers = timersOf(options);
  const peers = new Map<net.Socket, LinkPeer>();
  const connected = new Set<LinkPeer>();
  let disposed = false;
  let server: net.Server | undefined;
  let toOwner: net.Socket | undefined;
  let timer: ReturnType<typeof timers.set> | undefined;

  const later = (ms: number) => {
    if (disposed) return;
    if (timer !== undefined) timers.clear(timer);
    timer = timers.set(() => { timer = undefined; tryOwn(); }, ms);
  };

  function tryOwn(): void {
    if (disposed || server || toOwner) return;
    const candidate = net.createServer((socket) => {
      const peer = peerOf(socket);
      peers.set(socket, peer);
      connected.add(peer);
      socket.on('error', () => undefined);
      socket.on('close', () => { peers.delete(socket); connected.delete(peer); if (!disposed) options.onGone(peer); });
      readLines(socket, (message) => { if (!disposed) options.onMessage(message, peer); });
    });
    server = candidate;
    candidate.unref(); // after an install's leave the line stays open, but it keeps no process alive that is done
    candidate.on('error', (error: NodeJS.ErrnoException) => {
      if (server !== candidate) return;
      if (candidate.listening) { options.log(`updates: link trouble (${error.code ?? 'error'})`); return; }
      server = undefined;
      if (error.code === 'EADDRINUSE') follow();
      else { options.log(`updates: link not opened (${error.code ?? 'error'})`); later(RETRY_MS); }
    });
    candidate.listen(options.address, () => {
      if (disposed) { candidate.close(); return; }
      options.log('updates: this company checks, downloads and installs for this PC');
      options.onOwn();
    });
  }

  function follow(): void {
    let reached = false;
    let refused = false;
    const socket = net.connect(options.address);
    toOwner = socket;
    const owner = peerOf(socket);
    socket.on('connect', () => {
      reached = true;
      options.log('updates: another company has them, this one shows the same');
      options.onFollow(owner);
    });
    readLines(socket, (message) => { if (!disposed) options.onMessage(message, owner); });
    socket.on('error', (error: NodeJS.ErrnoException) => { refused = error.code === 'ECONNREFUSED' || error.code === 'ENOENT'; });
    socket.on('close', () => {
      toOwner = undefined;
      if (disposed) return;
      if (reached) options.onLost();
      later(reached ? SOON_MS : refused ? SOON_MS * 4 : RETRY_MS);
    });
  }

  tryOwn();
  return {
    peers: connected,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) timers.clear(timer);
      toOwner?.destroy();
      for (const socket of peers.keys()) socket.destroy();
      server?.close();
    },
  };
}
