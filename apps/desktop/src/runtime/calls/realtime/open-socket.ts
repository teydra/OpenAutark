// The one open lifecycle of a realtime session (OpenAI Realtime, Gemini Live): exactly one of ready, refused, closed,
// errored, timed out or cancelled settles the open – once; timer and cancel listener go with it and a socket that never
// became a session is closed. The adapter keeps its protocol: the ready message, refusal texts, what is sent on open.
// Owns: this lifecycle and the safe connect-error text. Never: speaks a provider's protocol, retries, logs the key.

import type { EngineSocket, VoiceEngineEvents, VoiceEngineSession } from './engine.ts';

export interface SocketSession extends VoiceEngineSession {
  handle(message: Record<string, unknown>): void;
  closedBy(reason?: string): void;
}

export interface SocketOpen<S extends SocketSession> {
  connect(): EngineSocket; // not called when already cancelled
  make(socket: EngineSocket): S;
  events: VoiceEngineEvents;
  signal?: AbortSignal;
  timeoutMs?: number;
  onOpen?(session: S): void; // the socket is open (Gemini sends its setup)
  /** A message before ready: `true` = ready (the adapter configured the session first), a string = refused with it. */
  early(message: Record<string, unknown>, session: S): true | string | undefined;
  closedEarly(code: number): string; // the safe sentence for a close before ready
}

export function openSocketSession<S extends SocketSession>(open: SocketOpen<S>): Promise<S> {
  const { signal } = open;
  if (signal?.aborted) return Promise.reject(new Error('The realtime session was cancelled.'));
  const socket = open.connect();
  const session = open.make(socket);
  return new Promise((resolve, reject) => {
    let state: 'opening' | 'ready' | 'ended' = 'opening';
    const end = (next: 'ready' | 'ended') => { state = next; clearTimeout(timer); signal?.removeEventListener('abort', cancelled); };
    const fail = (message: string) => {
      if (state !== 'opening') return;
      end('ended');
      try { socket.close(); } catch { /* already closed */ }
      reject(new Error(message));
    };
    const cancelled = () => fail('The realtime session was cancelled.');
    const timer = setTimeout(() => fail('The realtime model did not answer.'), open.timeoutMs ?? 15_000);
    timer.unref?.();
    signal?.addEventListener('abort', cancelled, { once: true });
    socket.on('open', () => { if (state === 'opening') open.onOpen?.(session); });
    socket.on('message', (data) => {
      if (state === 'ended') return;
      let message: Record<string, unknown>;
      try { message = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8')) as Record<string, unknown>; } catch { return; }
      if (state === 'ready') { session.handle(message); return; }
      const step = open.early(message, session);
      if (typeof step === 'string') fail(step);
      else if (step) { end('ready'); resolve(session); }
    });
    socket.on('error', (error: Error) => { if (state === 'ready') open.events.error('The realtime connection failed.'); else fail(connectError(error)); });
    socket.on('close', (code: number) => { if (state === 'ready') session.closedBy(code === 1000 ? undefined : 'The realtime connection closed.'); else fail(open.closedEarly(code)); });
  });
}

/** A failed connect as a safe sentence (the HTTP status of the upgrade, never the provider's body). */
function connectError(error: Error): string {
  const status = /Unexpected server response: (\d+)/.exec(error.message)?.[1];
  if (status === '401' || status === '403') return 'The realtime model refused the API key.';
  if (status === '404') return 'This realtime model is not available for the account.';
  if (status === '429') return 'The realtime model is rate limited right now.';
  return 'The realtime model could not be reached.';
}
