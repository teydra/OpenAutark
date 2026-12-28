// The JSON-RPC client of `codex app-server --listen stdio://`: the one line client (engines/line-rpc.ts) on Codex's wire –
// no JSON-RPC 2.0 tag, lines up to CODEX_LINE_MAX (a generated image comes as one line), RpcError for every failure.
// B-080: a request with timeoutMs 0 has no timer – it waits for Codex's answer (the caller ends its own wait,
// helper-thread.ts orStopped); close() still rejects it.
// Owns: that wire, its error codes, and what a refusal says about its thread: threadGone, threadHeld (it cannot go now), threadClosing. Never: knows thread/turn semantics beyond that reading (server.ts / engine.ts do) or logs message bodies.

import type { ChildLike } from '../../system/supervisor.ts';
import { LineRpc } from '../line-rpc.ts';
import { CODEX_LINE_MAX } from '../shared.ts';
import { OWN_RECORDS, type TurnRequests } from './recording.ts';

export class RpcError extends Error {
  readonly rpcCode: number;
  readonly data: unknown;
  /** Codex answered, with a refusal; false: it did not answer. */
  readonly answered: boolean;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcError';
    this.rpcCode = code;
    this.data = data;
    this.answered = code !== RPC_TIMEOUT;
  }
}

export const RPC_TIMEOUT = -32000; // RpcClient's code for "codex did not answer" (a timeout, not a refusal)
export const RPC_NO_METHOD = -32601; // JSON-RPC "method not found"
const UNKNOWN_METHOD = /method not found|unknown (variant|method|request)|unsupported/i;

/** Wave 2: `thread/delete` refused because the thread itself is gone – not because this Codex lacks the method. */
export function threadGone(error: RpcError): boolean {
  if (error.rpcCode === RPC_TIMEOUT || error.rpcCode === RPC_NO_METHOD) return false;
  if (UNKNOWN_METHOD.test(error.message)) return false;
  return /\bthread\b[^\n]{0,80}\b(not found|does not exist|unknown|missing)\b|\b(no such|unknown) thread\b|\bno rollout found\b/i.test(error.message); // B-080: Codex's own answer for a deleted thread
}

/** 6.1.17: `thread/delete` refused because the thread is still needed: a fork reads its history, a thread is attached to it, a
 * writer has it open. Codex 0.180 gives these the same code (-32600) as a rollout it cannot read, so only their words tell them apart. */
export function threadHeld(error: RpcError): boolean {
  return /forked history still references it|while attached thread \S+ exists|already has an active writer/i.test(error.message);
}

/** `thread/resume` refused in the few ms in which Codex closes the thread (0.180: "thread … is closing; retry thread/resume after the thread is closed"). */
export function threadClosing(error: RpcError): boolean { return /\bthread\b[^\n]{0,80}\bis closing\b/i.test(error.message); }

export class RpcClient extends LineRpc {
  /** Where the context view's requests of this connection's turns come from (server.ts sets the process's recording). */
  recording: TurnRequests = OWN_RECORDS;

  constructor(child: ChildLike) {
    super(child, {
      jsonrpc2: false, lineMax: CODEX_LINE_MAX,
      closed: (reason) => new Error(reason ? `codex connection closed (${reason})` : 'codex connection closed'),
      timeout: (method) => new RpcError(RPC_TIMEOUT, `codex did not answer ${method}`),
      remote: (error) => new RpcError(
        typeof error.code === 'number' ? error.code : RPC_TIMEOUT, typeof error.message === 'string' ? error.message.slice(0, 300) : 'codex error', error.data,
      ),
      codeOf: (error) => (error instanceof RpcError ? error.rpcCode : undefined),
    });
  }
}
