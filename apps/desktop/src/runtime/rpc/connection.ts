// The transport-neutral connection the RPC server talks to. Transports (WebSocket in http/,
// the desktop MessagePort, in-process clients and tests) adapt to this shape.
// Owns: the RpcConnection interface, frame decoding (objects, JSON text or UTF-8 bytes – one
// frame per message; an in-memory pair for tests: test/unit/rpc/memory-connection.ts).
// Never: authentication (the transport decides the ClientScope before attaching) or dispatch.

/** Max JSON text accepted for one frame (transports enforce their own, smaller limits). */
const MAX_FRAME_CHARS = 64 * 1024 * 1024;

/** Frames arrive as objects (MessagePort) or JSON text (WebSocket: string or bytes); undefined when unreadable. */
export function parseFrame(data: unknown): unknown {
  let value = data;
  if (value instanceof ArrayBuffer) value = new Uint8Array(value);
  if (value instanceof Uint8Array) value = new TextDecoder().decode(value);
  if (typeof value === 'string') {
    if (value.length > MAX_FRAME_CHARS) return undefined;
    try { return JSON.parse(value); } catch { return undefined; }
  }
  return value;
}

/** The phone's link a call came in on (devices/phones/link.ts): read from the channel its handshake proved, never from the call. */
export interface CallVia {
  /** Its own socket, or a tunnel of the meeting server. */
  way?: 'direct' | 'relay';
  /** The phone's public key (base64url). */
  key: string;
}

export interface RpcConnection {
  /** Sends one frame (an object; string-based transports serialize it). Must not throw when closed. */
  send(frame: unknown): void;
  close(): void;
  /** `via`: only a phone's link says it. */
  onMessage(listener: (data: unknown, via?: CallVia) => void): void;
  onClose(listener: () => void): void;
  /** Android process marker on a phone's channels. Only for keeping calls on redial, never identity or access. */
  onCallRun?(listener: (run: string) => void): void;
}
