// F4 (meetings, PR 1): a minimal Chrome DevTools Protocol client for the Meet seat – send with a timeout, close, and an
// ALLOW-LIST of methods. Google Meet lets in a normally started Chrome that talks CDP in this narrow way and refused a
// Playwright-launched one 2 of 2 times; a session that only adds a start script, navigates, evaluates and sends input (plus `Page.enable`, which the pipe needs for the start script) works
// through a whole meeting. `Runtime.enable` and `Runtime.addBinding` are what automation frameworks send first and are
// refused here, so nobody adds them later without seeing a test fail.
// Owns: the allow-list, request ids, the timeout, the NUL-framed pipe transport. Never: spawns Chrome (seat-browser.ts) or knows Meet.

import type { Readable, Writable } from 'node:stream';
import { WorkforceError } from '../../../shared/errors.ts';

/** The transport under the client: whole JSON texts out, whole JSON texts in. */
export interface CdpTransport {
  send(text: string): void;
  onMessage(listener: (text: string) => void): void;
  onClose(listener: () => void): void;
  close(): void;
}

/** Exactly these methods may be sent (plus everything in the `Target` domain, which only attaches to the page). */
export const SEAT_CDP_METHODS: ReadonlySet<string> = new Set([
  // Page.enable: over the pipe, a session attached through `Target.attachToTarget` runs the start script on a navigation only once the Page domain is on (measured, f4-pr1)
  'Page.enable', 'Page.addScriptToEvaluateOnNewDocument', 'Page.navigate',
  'Runtime.evaluate',
  'Input.dispatchMouseEvent', 'Input.insertText', 'Input.dispatchKeyEvent',
  'Browser.grantPermissions', 'Browser.close',
]);
/** What an automation framework would send and Meet can notice; refused even if the list above grew. */
const REFUSED: ReadonlySet<string> = new Set(['Runtime.enable', 'Runtime.addBinding', 'Emulation.setAutomationOverride']);

export function seatMethodAllowed(method: string): boolean {
  return !REFUSED.has(method) && (SEAT_CDP_METHODS.has(method) || method.startsWith('Target.'));
}

export interface SeatCdpOptions { timeoutMs?: number }

export class SeatCdp {
  private nextId = 0;
  private closed = false;
  private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private readonly timeoutMs: number;
  private readonly transport: CdpTransport;

  constructor(transport: CdpTransport, options: SeatCdpOptions = {}) {
    this.transport = transport;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    transport.onMessage((text) => this.receive(text));
    transport.onClose(() => this.failAll('The seat browser closed.'));
  }

  /** One command, answered by its `result`, or rejected on a CDP error, a timeout or a closed browser. `sessionId` aims it at an attached page. */
  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (!seatMethodAllowed(method)) throw new WorkforceError('bad_request', `The seat does not send ${method}.`);
    if (this.closed) return Promise.reject(new WorkforceError('unavailable', 'The seat browser closed.'));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new WorkforceError('unavailable', `The seat browser did not answer ${method}.`)); }, this.timeoutMs);
      this.waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.transport.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close(): void {
    if (this.closed) return;
    this.failAll('The seat browser closed.');
    this.transport.close();
  }

  private receive(text: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try { message = JSON.parse(text); } catch { return; }
    if (typeof message.id !== 'number') return; // events are not subscribed to: nothing here needs them
    const wait = this.waiting.get(message.id);
    if (!wait) return;
    this.waiting.delete(message.id);
    clearTimeout(wait.timer);
    if (message.error) wait.reject(new WorkforceError('unavailable', message.error.message ?? 'The seat browser refused the command.'));
    else wait.resolve(message.result ?? {});
  }

  private failAll(why: string): void {
    this.closed = true;
    for (const wait of this.waiting.values()) { clearTimeout(wait.timer); wait.reject(new WorkforceError('unavailable', why)); }
    this.waiting.clear();
  }
}

/** Chrome's `--remote-debugging-pipe`: JSON texts each ended by a NUL byte, to the child's fd 3, from its fd 4. */
export function pipeTransport(toChrome: Writable, fromChrome: Readable): CdpTransport {
  let rest = '';
  const messages: Array<(text: string) => void> = [];
  const closers: Array<() => void> = [];
  fromChrome.setEncoding('utf8');
  fromChrome.on('data', (chunk: string) => {
    rest += chunk;
    for (let at = rest.indexOf('\0'); at >= 0; at = rest.indexOf('\0')) {
      const text = rest.slice(0, at);
      rest = rest.slice(at + 1);
      if (text) for (const listener of messages) listener(text);
    }
  });
  const ended = () => { for (const listener of closers.splice(0)) listener(); };
  fromChrome.on('close', ended);
  fromChrome.on('error', ended);
  toChrome.on('error', () => undefined); // a closed pipe is reported by fromChrome
  return {
    send: (text) => { toChrome.write(`${text}\0`); },
    onMessage: (listener) => { messages.push(listener); },
    onClose: (listener) => { closers.push(listener); },
    close: () => { try { toChrome.end(); } catch { /* already closed */ } },
  };
}
