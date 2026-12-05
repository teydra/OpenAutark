// A2A outbound, the wire: JSON-RPC 2.0 over HTTP POST to the card's endpoint, plain answers and SSE streams.
// Headers: A2A-Version 1.0 (a missing header means 0.3 to a server), the entry's headers (secrets filled in by
// connections.ts), Content-Type. A tenant of the card's interface goes into every params object (spec 8.3.2).
// Errors: HTTP 401/403 → McpAuthRequired; a JSON-RPC error → McpProtocolError (code, message cleaned and clipped);
// anything else that breaks after the request left → McpTransportError(sent: true) – the caller reports "unknown effect".
// Streams: SSE `data:` events, each a JSON-RPC response whose result is one of task | message | statusUpdate |
// artifactUpdate; the stream ends by itself, at a deadline, after an idle time without bytes or at a size limit over all events.
// Owns: requests and their error mapping. Never: reads what a result means (view.ts), logs a header or a body.

import { randomUUID } from 'node:crypto';
import { SseParser } from '../client/sse.ts';
import { cleanServerText } from '../tools-schema.ts';
import { McpAuthRequired, McpProtocolError, McpTransportError } from '../types.ts';
import { readText, send, type NetPolicy, type NetResponse, type Resolver } from './net.ts';

export const A2A_VERSION = '1.0';
/** A plain answer may not be larger. */
export const ANSWER_MAX_BYTES = 4 * 1024 * 1024;
/** All events of one stream together may not be larger (the deadline alone would let a fast agent fill the memory). */
export const STREAM_MAX_BYTES = 16 * 1024 * 1024;
/** No bytes from a stream for this long ends it. */
export const STREAM_IDLE_MS = 45_000;

export interface WireOptions {
  endpoint: string;
  tenant?: string;
  headers?: () => Promise<Record<string, string>>;
  policy: NetPolicy;
  resolver?: Resolver;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stream that ran out of time ('deadline') or went quiet ('idle'): the request was sent, the end is unknown. */
export class A2aStreamTimeout extends McpTransportError {
  readonly why: 'deadline' | 'idle';
  constructor(why: 'deadline' | 'idle') {
    super(why === 'deadline' ? 'The agent did not finish in time.' : 'The agent stopped sending events.', true);
    this.name = 'A2aStreamTimeout';
    this.why = why;
  }
}

/** Error data reason (e.g. TASK_NOT_FOUND) of a JSON-RPC error, if it names one. */
function reasonOf(error: Record<string, unknown>): string {
  const data = Array.isArray(error.data) ? error.data : [];
  for (const item of data) if (isRecord(item) && typeof item.reason === 'string') return cleanServerText(item.reason, 60);
  return '';
}

function protocolError(error: unknown): McpProtocolError {
  const record = isRecord(error) ? error : {};
  const code = typeof record.code === 'number' && Number.isFinite(record.code) ? record.code : -32603;
  const reason = reasonOf(record);
  const message = cleanServerText(record.message, 300);
  return new McpProtocolError(code, [message, reason && !message.toUpperCase().includes(reason) ? `[${reason}]` : ''].filter(Boolean).join(' '));
}

export class A2aWire {
  private readonly o: WireOptions;
  constructor(options: WireOptions) { this.o = options; }

  private async request(method: string, params: Record<string, unknown>, extra: { stream: boolean; signal?: AbortSignal; timeoutMs?: number; deadline?: 'response' | 'headers' }): Promise<NetResponse> {
    const headers: Record<string, string> = {
      ...(await this.o.headers?.() ?? {}),
      'content-type': 'application/json', 'a2a-version': A2A_VERSION, accept: extra.stream ? 'text/event-stream' : 'application/json',
    };
    const body = JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params: this.o.tenant ? { ...params, tenant: this.o.tenant } : params });
    const response = await send({
      method: 'POST', url: this.o.endpoint, headers, body, ...(extra.signal ? { signal: extra.signal } : {}), ...(extra.timeoutMs ? { timeoutMs: extra.timeoutMs } : {}),
      ...(extra.deadline ? { deadline: extra.deadline } : {}), policy: this.o.policy, ...(this.o.resolver ? { resolver: this.o.resolver } : {}),
    });
    if (response.status === 401 || response.status === 403) { response.destroy(); throw new McpAuthRequired({ status: response.status }); }
    return response;
  }

  /** One request, one answer: the JSON-RPC result (an error answer rejects). `signal` ends the wait; `timeoutMs` bounds the whole answer, body included. */
  async call(method: string, params: Record<string, unknown>, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<unknown> {
    const response = await this.request(method, params, { stream: false, ...(options.signal ? { signal: options.signal } : {}), ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) });
    const text = await readText(response, ANSWER_MAX_BYTES);
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = undefined; }
    if (isRecord(parsed) && parsed.error !== undefined) throw protocolError(parsed.error);
    if (response.status < 200 || response.status >= 300) throw new McpTransportError(`The agent answered with HTTP ${response.status}.`, true);
    if (!isRecord(parsed) || !('result' in parsed)) throw new McpTransportError('The agent answered with something that is not a JSON-RPC result.', true);
    return parsed.result;
  }

  /**
   * A streaming request: yields each event's result in order. Ends when the server ends the stream; `deadlineMs` and the
   * idle limit end it with a McpTransportError(sent: true) unless `stopped()` says the caller asked for it (then it just ends).
   */
  async *stream(method: string, params: Record<string, unknown>, options: { signal?: AbortSignal; deadlineMs: number; idleMs?: number; maxBytes?: number }): AsyncGenerator<unknown, void, void> {
    const own = new AbortController();
    const link = () => own.abort(options.signal?.reason);
    if (options.signal?.aborted) link(); else options.signal?.addEventListener('abort', link, { once: true });
    const started = Date.now();
    let response: NetResponse;
    try {
      // The deadline is ONE limit: waiting for the headers counts against it, the rest of it is left for the stream.
      response = await this.request(method, params, { stream: true, signal: own.signal, timeoutMs: options.deadlineMs, deadline: 'headers' });
    } catch (error) { options.signal?.removeEventListener('abort', link); throw error; }
    let why: 'deadline' | 'idle' | undefined;
    const deadline = setTimeout(() => { why = 'deadline'; response.destroy(); }, Math.max(1, options.deadlineMs - (Date.now() - started)));
    let idle: ReturnType<typeof setTimeout> | undefined;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => { why = 'idle'; response.destroy(); }, options.idleMs ?? STREAM_IDLE_MS); };
    try {
      const type = (response.headers['content-type'] ?? '').toLowerCase();
      if (response.status < 200 || response.status >= 300 || !type.startsWith('text/event-stream')) {
        // Not a stream: a JSON answer (an error, or a server that ignores streaming) is read as one result.
        let text: string;
        try { text = await readText(response, ANSWER_MAX_BYTES); } catch (error) {
          if (why) throw new A2aStreamTimeout(why); // the deadline ended the read
          throw error;
        }
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { parsed = undefined; }
        if (isRecord(parsed) && parsed.error !== undefined) throw protocolError(parsed.error);
        if (isRecord(parsed) && 'result' in parsed && response.status >= 200 && response.status < 300) { yield parsed.result; return; }
        throw new McpTransportError(response.status >= 200 && response.status < 300 ? 'The agent did not answer with an event stream.' : `The agent answered with HTTP ${response.status}.`, true);
      }
      const parser = new SseParser();
      const decoder = new TextDecoder();
      arm();
      let size = 0;
      try {
        for await (const chunk of response.body) {
          arm();
          size += chunk.length;
          if (size > (options.maxBytes ?? STREAM_MAX_BYTES)) throw new McpTransportError('The agent sent more data than allowed.', true);
          for (const event of parser.push(decoder.decode(chunk, { stream: true }))) {
            const result = resultOf(event.data);
            if (result !== undefined) yield result;
          }
        }
        for (const event of parser.push(decoder.decode())) { const result = resultOf(event.data); if (result !== undefined) yield result; }
        for (const event of parser.end()) { const result = resultOf(event.data); if (result !== undefined) yield result; }
      } catch (error) {
        if (error instanceof McpProtocolError || error instanceof McpTransportError) throw error;
        if (why) throw new A2aStreamTimeout(why);
        if (options.signal?.aborted) throw Object.assign(new Error('The call was stopped.'), { name: 'AbortError' });
        throw new McpTransportError('The connection to the agent broke.', true);
      }
      if (why) throw new A2aStreamTimeout(why);
    } finally {
      clearTimeout(deadline);
      clearTimeout(idle);
      options.signal?.removeEventListener('abort', link);
      response.destroy();
    }
  }
}

/** The result of one SSE event's JSON-RPC response (an error event rejects; garbage is skipped). */
function resultOf(data: string): unknown {
  let parsed: unknown;
  try { parsed = JSON.parse(data); } catch { return undefined; }
  if (!isRecord(parsed)) return undefined;
  if (parsed.error !== undefined) throw protocolError(parsed.error);
  return 'result' in parsed ? parsed.result : undefined;
}
