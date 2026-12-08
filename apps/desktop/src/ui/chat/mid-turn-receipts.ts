// Owns: a view of the runtime's run journal. Reloads on the same events that update its evidence.
import { useEffect, useState } from 'preact/hooks';
import type { MidTurnState } from '../../shared/model/mid-turn.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';

type Receipts = Record<string, MidTurnState>;
const NONE: Receipts = {};

export function useMidTurnReceipts(conversationId: string, ids: string[]): Receipts {
  const [view, setView] = useState<{ chat: string; receipts: Receipts }>();
  const key = ids.join(',');
  const enabled = can('messages.midTurn');
  useEffect(() => {
    if (!ids.length || !enabled) return;
    let alive = true, epoch = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      const current = ++epoch;
      const pages: Array<Promise<Receipts>> = [];
      for (let at = 0; at < ids.length; at += 200) {
        pages.push(rpc.call('messages.midTurn', { conversationId, ids: ids.slice(at, at + 200) }));
      }
      void Promise.all(pages).then((next) => {
        if (alive && current === epoch) setView({ chat: conversationId, receipts: Object.assign({}, ...next) });
      }).catch(() => undefined);
    };
    const again = () => { if (!timer) timer = setTimeout(() => { timer = undefined; load(); }, 120); };
    const offItem = rpc.on('run.item', (item) => {
      if ((item.name === 'mid-turn arrival' && item.data.conversationId === conversationId) || item.data.steered) again();
    });
    const offRun = rpc.on('run.upserted', (run) => { if (run.status !== 'running') again(); });
    const offOpen = rpc.onOpen(load);
    load();
    return () => { alive = false; if (timer) clearTimeout(timer); offRun(); offItem(); offOpen(); };
  }, [conversationId, enabled, key]); // key stands for ids
  return enabled && view?.chat === conversationId ? view.receipts : NONE;
}
