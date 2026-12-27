// The ticks of the person's own lines in an open chat (identity-sync P6): what the runtime says about them (sync.receipts, the
// version vectors behind the ticks) laid over what this device has kept (lib/kept-ticks.ts), the higher of the two. A line that
// was confirmed once therefore keeps its two ticks after a reload, without a connection and in a group that got a new member.
// Asked again when the shown lines change (an edited line is a new version), when a device of an addressed member confirmed a
// newer line ('sync.seen'), an agent had newer lines in a model call, here or on another PC ('sync.seen' too, bold ticks
// 2.1.34 and 26.1.15; also once when a link to another PC of a CEO comes up, for what was read meanwhile) and when the
// connection is back (a phone that was away missed those). A connection that may not ask (a
// person's own variant, or no session yet) asks nothing; what is kept still shows.
// Owns: loading and refreshing the receipts, keeping a tick that rose. Never: decides a tick (receipts.ts) or draws one
// (Receipt.tsx).

import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import '../../shared/api/methods-receipts.ts'; // sync.receipts and 'sync.seen' (module augmentation)
import type { Member, Message } from '../../shared/model/chat.ts';
import { keepTicks, keptTick, tickKey, ticksRead, type KeptTick } from '../lib/kept-ticks.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { receiptFor, type Receipt } from './receipts.ts';

/** By the version of the line that was asked about (tickKey): an answer to the text before an edit counts for no other. */
type LineReceipts = Record<string, { on: string[]; members: string[]; seen?: string[] }>;

/** A burst of new vectors (a transfer in several bundles) is one reload. */
const GATHER_MS = 300;
/** The person's newest lines a PC is asked about. */
const ASK_LINES = 60;

/** The tick of each of the person's lines among `lines`, by line id; a line without one (on its way, another author) is not in it. */
export function useLineTicks(
  conversationId: string,
  lines: readonly Message[],
  members: readonly Member[],
  agentHere: (agentId: string) => boolean,
): ReadonlyMap<string, Receipt> {
  const [receipts, setReceipts] = useState<LineReceipts>({});
  const own = lines.filter((line) => line.authorKind === 'human' && line.state === 'final');
  const asked = own.slice(-ASK_LINES);
  const key = asked.map(tickKey).join(',');
  const may = can('sync.receipts');
  useEffect(() => {
    if (!key || !may) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      rpc.call('sync.receipts', { conversationId, ids: asked.map((line) => line.id) })
        .then((next) => { if (alive) setReceipts(Object.fromEntries(asked.flatMap((line) => (next[line.id] ? [[tickKey(line), next[line.id]!]] : [])))); })
        .catch(() => undefined);
    };
    load();
    const off = rpc.on('sync.seen', () => { if (timer) clearTimeout(timer); timer = setTimeout(load, GATHER_MS); });
    const offOpen = rpc.onOpen(load); // a phone that was away missed the events meanwhile
    return () => { alive = false; if (timer) clearTimeout(timer); off(); offOpen(); };
  }, [conversationId, key, may]); // `key` stands for `asked`

  const known = ticksRead.value > 0;
  const ticks = new Map<string, Receipt>();
  const risen: Array<[string, KeptTick, number]> = [];
  for (const line of own) {
    const version = tickKey(line);
    const held = receipts[version];
    const fresh = receiptFor(line, members, (memberId) => Boolean(held?.members.includes(memberId)), agentHere, (memberId) => Boolean(held?.seen?.includes(memberId)));
    if (!fresh) continue;
    const kept = keptTick(conversationId, version);
    const tick = kept === 'seen' || fresh === 'sent' ? kept ?? fresh : fresh;
    if (tick !== 'sent') {
      ticks.set(line.id, tick);
      if (tick !== kept) risen.push([version, tick, line.createdAt]);
    } else if (known) ticks.set(line.id, tick); // before the kept ticks are read, one tick could be wrong: none yet
  }
  useLayoutEffect(() => { if (risen.length) keepTicks(conversationId, risen); });
  return ticks;
}
