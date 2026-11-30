// The iPhone web app's frames (identity-sync P8, 30.11.2026; shared/link/frames.ts): the page and its shell share the one
// encrypted channel to a device of the company – no HTTP, no stream, no /ws Hello with a token. The shell's own calls
// (phone.pcs, phone.forget, phone.ui, phone.uiPiece) take negative ids, the page's (lib/rpc.ts over socket()) positive ones;
// the device answers each on the id it got. The link listens on every channel of the connection – the tunnel (A) and the
// WebRTC way (B) – so an answer that comes on the other one after a way changed still arrives; frames go out on the
// channel that carries (connection.ts). The page's socket opens once a channel is up (at most OPEN_LIMIT_MS) and closes
// when no channel is left; then lib/rpc.ts reconnects as with any socket. A call from the device (the sync's window,
// ui/pwa/units.ts) goes to the page; with no page socket open it is answered 'unavailable'.
// Owns: the ids of the shell's calls, the page's socket and where an incoming frame goes. Never: dials (connection.ts),
// stores anything, or adds a token.

import { WorkforceError } from '../../shared/errors.ts';
import { OPEN_LIMIT_MS } from '../../shared/api/protocol.ts';
import { isCall, isReply, type SecureChannel } from '../../shared/link/index.ts';
import type { HostedSocket } from '../pwa/hosted.ts';

/** What the link needs of the connection. */
export interface LinkHost {
  /** The channel that carries now (B while the direct way does, else A), or undefined. */
  readonly channel: SecureChannel | undefined;
  /** The carrying channel once one is up within `ms` (undefined when none came). Starts a try at once. */
  awaitChannel(ms: number): Promise<SecureChannel | undefined>;
}

const CALL_MS = 20_000;

export class HostedLink {
  private readonly host: LinkHost;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private readonly sockets = new Set<FrameSocket>();
  private next = 0;

  constructor(host: LinkHost) { this.host = host; }

  /** A channel of the connection came up (A or B): its frames go where they belong. */
  attach(channel: SecureChannel): void {
    channel.onMessage((message) => this.receive(channel, message));
  }

  /** No channel is left: the page's sockets close (it reconnects), the shell's calls end. */
  lost(): void {
    for (const socket of [...this.sockets]) socket.ended(1006, 'The company’s devices are not reachable right now.');
    for (const [id, entry] of this.waiting) { clearTimeout(entry.timer); this.waiting.delete(id); entry.reject(new Error('The connection to the company ended.')); }
  }

  /** One call of the shell itself over the carrying channel (`wait`: how long for a channel first). */
  async call(method: string, params?: unknown, options: { wait?: number; timeoutMs?: number } = {}): Promise<unknown> {
    const channel = this.host.channel ?? await this.host.awaitChannel(options.wait ?? 0);
    if (!channel || channel.closed) throw new Error('No device of the company is reachable right now.');
    const id = --this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('The device did not answer in time.')); }, options.timeoutMs ?? CALL_MS);
      this.waiting.set(id, { resolve, reject, timer });
      try { void channel.send(params === undefined ? { id, method } : { id, method, params }); } catch (error) { clearTimeout(timer); this.waiting.delete(id); reject(error as Error); }
    });
  }

  /** The page's RPC socket (lib/rpc.ts) on this link. */
  socket(): HostedSocket {
    const socket = new FrameSocket(this.host, (gone) => this.sockets.delete(gone));
    this.sockets.add(socket);
    return socket;
  }

  private receive(channel: SecureChannel, message: unknown): void {
    if (isReply(message) && message.id < 0) {
      const entry = this.waiting.get(message.id);
      if (!entry) return;
      this.waiting.delete(message.id);
      clearTimeout(entry.timer);
      if ('error' in message && message.error) entry.reject(new WorkforceError(message.error.code, message.error.message, { details: message.error.details }));
      else entry.resolve((message as { result: unknown }).result);
      return;
    }
    const open = [...this.sockets].find((socket) => socket.readyState === 1);
    if (open) { open.deliver(message); return; }
    if (isCall(message)) { try { void channel.send({ id: message.id, error: { code: 'unavailable', message: 'The page on this phone is not open.' } }); } catch { /* closed */ } }
  }
}

/** A WebSocket-like over the link's frames, for lib/rpc.ts: `frames` – no Hello, no token; objects in, objects out. */
class FrameSocket implements HostedSocket {
  readonly frames = true as const;
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;
  private readonly host: LinkHost;
  private readonly gone: (socket: FrameSocket) => void;

  constructor(host: LinkHost, gone: (socket: FrameSocket) => void) {
    this.host = host;
    this.gone = gone;
    void host.awaitChannel(OPEN_LIMIT_MS).then((channel) => {
      if (this.readyState !== 0) return;
      if (!channel || channel.closed) { this.ended(1006, 'The company’s devices are not reachable right now.'); return; }
      this.readyState = 1;
      this.onopen?.({});
    });
  }

  send(data: string | object): void {
    if (this.readyState !== 1) throw new Error('The socket is not open.');
    const frame = typeof data === 'string' ? JSON.parse(data) as Record<string, unknown> : data as Record<string, unknown>;
    const channel = this.host.channel;
    if (!channel || channel.closed) { this.ended(1006, ''); return; }
    try { void channel.send(frame); } catch (error) {
      // B-087: too large for the link – the call hears it as its error; the socket and every other call stay
      const id = (frame as { id?: unknown }).id;
      if (typeof id === 'number') queueMicrotask(() => this.deliver({ id, error: { code: 'bad_request', message: (error as Error).message } }));
    }
  }

  close(code = 1000, reason = ''): void { this.ended(code, reason); }

  deliver(message: unknown): void { if (this.readyState === 1) this.onmessage?.({ data: message }); }

  ended(code: number, reason: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.gone(this);
    this.onclose?.({ code, reason });
  }
}
