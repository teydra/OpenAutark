// The background commands of Codex threads, and how a thread leaves the app-server. Codex keeps a command the model sent to the
// background (exec_command with a yield) running past its turn, an interrupt and an unsubscribe – until the app-server ends
// (live tests L3, C4). So a thread nobody resumes (a released split, a helper thread) first cleans its background terminals
// (`thread/backgroundTerminals/clean`, experimental API), then leaves; refusals are ignored. A stopped turn that still runs
// (interrupt.ts) can start another command: the thread is cleaned at once and again when that turn is over.
// Owns: ending those commands and dropping a thread with them. Never: starts an app-server or ends a command of a thread in use.

import { heldThreads, holdThread, stoppedTurn } from './interrupt.ts';
import type { RpcClient } from './rpc.ts';

type Rpc = Pick<RpcClient, 'request'>;

const RPC_MS = 5_000;

/** Ends the thread's background commands; false when Codex refused. */
const clean = (rpc: Rpc, threadId: string): Promise<boolean> => rpc.request('thread/backgroundTerminals/clean', { threadId }, RPC_MS).then(() => true, () => false);

/** A thread nobody resumes leaves the server: its commands end now, itself only after its stopped turn (an unsubscribed one tells no end). */
export function dropThread(rpc: Rpc, threadId: string): Promise<void> {
  const turn = stoppedTurn(rpc, threadId);
  const now = clean(rpc, threadId);
  return holdThread(rpc, threadId, (async () => {
    await now;
    if (turn) { await turn; await clean(rpc, threadId); }
    await rpc.request('thread/unsubscribe', { threadId }).catch(() => undefined);
  })());
}

/** "Stop all work": the commands of the `loaded` threads and of those still held after a Stop; how many threads Codex cleaned. */
export async function cleanThreads(rpc: Rpc, loaded: Iterable<string>): Promise<number> {
  const cleaned = await Promise.all([...new Set([...loaded, ...heldThreads(rpc)])].map((threadId) => {
    void stoppedTurn(rpc, threadId)?.then(() => clean(rpc, threadId));
    return clean(rpc, threadId);
  }));
  return cleaned.filter(Boolean).length;
}
