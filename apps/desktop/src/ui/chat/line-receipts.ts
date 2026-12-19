// The delivery receipts of the chat's own lines (identity-sync P6, owner: "the vector is the receipt – no timeouts, no
// 'not sent'"): which devices hold each line and which members it reached, read from the device this window talks to
// (sync.receipts) – again when any device's vector grew there or an agent there had more of a chat in a model call
// ('sync.seen', gathered for a moment), when the lines change and when the connection is back (what moved meanwhile was
// announced to nobody here). `seen` is what makes the third tick on a phone: its
// own store holds no cursor of an agent. A connection that may not ask (a person's own variant) reads none: it always shows one tick ("Sent").
// Owns: loading and refreshing the receipts. Never: decides a tick (receipts.ts) or draws one (Receipt.tsx).

import { useEffect, useState } from 'preact/hooks';
import '../../shared/api/methods-receipts.ts'; // sync.receipts and 'sync.seen' (module augmentation)
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';

/** Per line: the devices that hold it, the members it reached and `seen`, the agents that had it in a model call (absent from a PC older than that field). */
export type LineReceipts = Record<string, { on: string[]; members: string[]; seen?: string[] }>;

/** How long vector changes gather before the receipts are read again. */
const GATHER_MS = 300;

export function useLineReceipts(conversationId: string, ids: readonly string[]): LineReceipts {
  const [receipts, setReceipts] = useState<LineReceipts>({});
  const key = ids.join(',');
  useEffect(() => {
    if (!ids.length || !can('sync.receipts')) { setReceipts({}); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => { rpc.call('sync.receipts', { conversationId, ids: [...ids] }).then((next) => { if (alive) setReceipts(next); }).catch(() => undefined); };
    load();
    const off = rpc.on('sync.seen', () => { if (timer) clearTimeout(timer); timer = setTimeout(load, GATHER_MS); });
    const offOpen = rpc.onOpen(load);
    return () => { alive = false; if (timer) clearTimeout(timer); off(); offOpen(); };
  }, [conversationId, key]); // `key` stands for `ids`
  return receipts;
}
