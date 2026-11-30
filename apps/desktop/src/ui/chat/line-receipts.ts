// The delivery receipts of the chat's own lines (identity-sync P6, owner: "the vector is the receipt – no timeouts, no
// 'not sent'"): which devices hold each line and which members it reached, read from the device this window talks to
// (messages.receipts) – again when any device's vector grew there ('sync.seen', gathered for a moment) and when the lines
// change. A connection that may not ask (a person's own variant) reads none: the ticks fall back to this device alone.
// Owns: loading and refreshing the receipts. Never: decides a tick (receipts.ts) or draws one (Receipt.tsx).

import { useEffect, useState } from 'preact/hooks';
import '../../shared/api/methods-receipts.ts'; // messages.receipts and 'sync.seen' (module augmentation)
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';

export type LineReceipts = Record<string, { on: string[]; members: string[] }>;

/** How long vector changes gather before the receipts are read again. */
const GATHER_MS = 300;

export function useLineReceipts(conversationId: string, ids: readonly string[]): LineReceipts {
  const [receipts, setReceipts] = useState<LineReceipts>({});
  const key = ids.join(',');
  useEffect(() => {
    if (!ids.length || !can('messages.receipts')) { setReceipts({}); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => { rpc.call('messages.receipts', { conversationId, ids: [...ids] }).then((next) => { if (alive) setReceipts(next); }).catch(() => undefined); };
    load();
    const off = rpc.on('sync.seen', () => { if (timer) clearTimeout(timer); timer = setTimeout(load, GATHER_MS); });
    return () => { alive = false; if (timer) clearTimeout(timer); off(); };
  }, [conversationId, key]); // `key` stands for `ids`
  return receipts;
}
