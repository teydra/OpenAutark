// F4 (meetings, PR 2): what a port link needs of its connection – the five members of a `ws` WebSocket it uses – so a place INSIDE
// the runtime (the Meet seat) links into the Audio Port without a socket, and the contract stays the port's frames: JSON text for
// control and state, binary PCM16 24 kHz for audio. `memoryWire()` is the pair of ends: the port holds one, the place the other.
// Owns: the wire's shape and the in-memory pair. Never: a socket, a call or a frame's meaning (frames.ts, server.ts).

import type { AudioPortClientFrame, AudioPortServerFrame } from '../../../shared/model/call-live.ts';

/** What PortLink uses of its connection; a `ws` WebSocket has this shape. */
export interface PortWire {
  readonly readyState: number;
  send(data: string | Uint8Array, options?: { binary?: boolean }): void;
  close(code?: number): void;
  on(event: 'message', listener: (data: string | Uint8Array, binary: boolean) => void): unknown;
  on(event: 'close' | 'error', listener: () => void): unknown;
}

/** The place's end of a link: the port's frames in, a client's frames out. */
export interface PlaceEnd {
  /** A control frame to the port. */
  control(frame: AudioPortClientFrame): void;
  /** PCM16 24 kHz to the call. */
  audio(pcm: Uint8Array): void;
  /** Hang up the link. */
  close(): void;
  readonly open: boolean;
}

export interface PlaceHandlers {
  frame(frame: AudioPortServerFrame): void;
  /** PCM16 24 kHz out of the call, in the port's 960-byte frames. */
  audio(pcm: Uint8Array): void;
  closed(): void;
}

/** The port's end (`wire`) and the place's end, tied to each other. */
export function memoryWire(handlers: PlaceHandlers): { wire: PortWire; end: PlaceEnd } {
  const listeners = { message: [] as Array<(data: string | Uint8Array, binary: boolean) => void>, close: [] as Array<() => void>, error: [] as Array<() => void> };
  let state = 1;
  const shut = (): void => {
    if (state !== 1) return;
    state = 3;
    for (const listener of listeners.close) listener();
    handlers.closed();
  };
  const wire: PortWire = {
    get readyState() { return state; },
    send: (data, options) => {
      if (state !== 1) return;
      if (options?.binary) handlers.audio(typeof data === 'string' ? new TextEncoder().encode(data) : data);
      else { try { handlers.frame(JSON.parse(String(data)) as AudioPortServerFrame); } catch { /* not a frame */ } }
    },
    close: () => shut(),
    on: ((event: 'message' | 'close' | 'error', listener: never) => { (listeners[event] as unknown[]).push(listener); }) as PortWire['on'],
  };
  const end: PlaceEnd = {
    get open() { return state === 1; },
    control: (frame) => { if (state === 1) for (const listener of listeners.message) listener(JSON.stringify(frame), false); },
    audio: (pcm) => { if (state === 1) for (const listener of listeners.message) listener(pcm, true); },
    close: () => shut(),
  };
  return { wire, end };
}
