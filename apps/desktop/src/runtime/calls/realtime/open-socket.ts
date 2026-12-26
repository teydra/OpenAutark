// The one socket lifecycle of a realtime session (OpenAI Realtime, Gemini Live): exactly one of ready, refused, closed,
// errored, timed out or cancelled settles the open – once; timer and cancel listener go with it and both directions
// go silent on close. The adapter keeps its protocol: the ready message, refusal texts, what is sent on open.
// Owns: this lifecycle and the safe connect-error text. Never: speaks a provider's protocol, retries, logs the key.

import { ModelRefused, type EngineSocket, type VoiceEngineEvents, type VoiceEngineSession } from './engine.ts';

export const KEY_REFUSED = 'The realtime model refused the API key.';

export interface SocketSession extends VoiceEngineSession {
  handle(message: Record<string, unknown>): void;
}

interface Wire {
  send(message: Record<string, unknown>): void;
  close(): void;
  events: VoiceEngineEvents;
}

/** Adapters speak the provider protocol; only openSocketSession touches the socket. */
export class SocketAdapter {
  protected readonly send: Wire['send'];
  protected readonly events: VoiceEngineEvents;
  readonly close: Wire['close'];

  constructor(wire: Wire) {
    this.send = wire.send;
    this.events = wire.events;
    this.close = wire.close;
  }
}

export interface SocketOpen<S extends SocketSession> {
  connect(): EngineSocket; // not called when already cancelled
  make(socket: Wire): S;
  events: VoiceEngineEvents;
  signal?: AbortSignal;
  timeoutMs?: number;
  onOpen?(session: S): void; // the socket is open (Gemini sends its setup)
  /** A message before ready: `true` = ready (the adapter configured the session first), an error = refused with its safe sentence. */
  early(message: Record<string, unknown>, session: S): true | Error | undefined;
  closedEarly(code: number, reason: string): Error; // the provider closed before ready; its `reason` only tells a refused key, it is never shown
}

export function openSocketSession<S extends SocketSession>(open: SocketOpen<S>): Promise<S> {
  const { signal } = open;
  if (signal?.aborted) return Promise.reject(new Error('The realtime session was cancelled.'));
  const socket = open.connect();
  return new Promise((resolve, reject) => {
    let state: 'opening' | 'ready' | 'ended' = 'opening';
    let reached = false; // the socket opened: silence from now on is the model's
    const end = (next: 'ready' | 'ended') => { state = next; clearTimeout(timer); signal?.removeEventListener('abort', cancelled); };
    const finish = (reason?: string | Error, remote = false) => {
      if (state === 'ended') return;
      const ready = state === 'ready';
      end('ended'); // socket.close can synchronously call us back
      if (!remote) {
        try { socket.close(ready ? 1000 : undefined); } catch { /* already closed */ }
      }
      if (ready) open.events.closed(reason instanceof Error ? reason.message : reason);
      else reject(reason instanceof Error ? reason : new Error(reason));
    };
    const session = open.make({
      events: open.events,
      close: () => finish(),
      send(message) {
        if (state === 'ended') return;
        try { socket.send(JSON.stringify(message)); } catch { finish('The realtime connection closed.'); }
      },
    });
    const cancelled = () => finish('The realtime session was cancelled.');
    const timer = setTimeout(() => finish(reached ? new ModelRefused(NO_ANSWER) : NO_ANSWER), open.timeoutMs ?? 15_000);
    timer.unref?.();
    signal?.addEventListener('abort', cancelled, { once: true });
    socket.on('open', () => { reached = true; if (state === 'opening') open.onOpen?.(session); });
    socket.on('message', (data) => {
      if (state === 'ended') return;
      let message: Record<string, unknown>;
      try { message = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8')) as Record<string, unknown>; } catch { return; }
      if (state === 'ready') { session.handle(message); return; }
      const step = open.early(message, session);
      if (step instanceof Error) finish(step);
      else if (step && state === 'opening') { end('ready'); resolve(session); }
    });
    socket.on('error', (error: Error) => { if (state === 'ready') open.events.error('The realtime connection failed.'); else finish(connectError(error)); });
    socket.on('close', (code: number, why: unknown) => {
      const lost = code === 1006 || state === 'ready'; // 1006: the line broke, nobody said why
      finish(lost ? code === 1000 ? undefined : 'The realtime connection closed.' : open.closedEarly(code, String(why ?? '')), true);
    });
  });
}

const NO_ANSWER = 'The realtime model did not answer.';

/** A failed connect as a safe sentence (the HTTP status of the upgrade, never the provider's body). 403 is also how a key without this one model is told. */
function connectError(error: Error): Error {
  const status = /Unexpected server response: (\d+)/.exec(error.message)?.[1];
  if (status === '401') return new Error(KEY_REFUSED);
  if (status === '403') return new ModelRefused(KEY_REFUSED);
  if (status === '404') return new ModelRefused('This realtime model is not available for the account.');
  if (status === '429') return new ModelRefused('The realtime model is rate limited right now.');
  return new (status ? ModelRefused : Error)('The realtime model could not be reached.');
}
