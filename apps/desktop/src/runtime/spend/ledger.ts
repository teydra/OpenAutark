// Spend journal: the `spend` table (model cost in USD, plus anything else an agent books), shown by spend.list.
// Owns: every read and write of `spend` for people, formatMoney. Never: blocks a call, converts currencies or stores anything but
// amounts and references.

import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { SpendEntry, SpendList, SpendRecord } from '../../shared/model/security.ts';
import type { RuntimeServices, SpendLedger } from '../contracts.ts';

const KINDS: ReadonlySet<string> = new Set(['tokens', 'purchase', 'subscription', 'ads', 'other']);

export type SpendInput = Parameters<SpendLedger['record']>[0];

/** "20 EUR", "12.50 USD" – short, locale-free money text. */
export function formatMoney(value: number, currency: string): string {
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)} ${currency}`;
}

/** How many purchases spend.list hands out; the sums count all of them. */
const LISTED = 200;

interface Row { id: string; agent_id: string; amount: number; currency: string; kind: string; ref: string | null; created_at: number; task_id: string | null }

/** The reference line spend.note writes (tools/builtin/spend.ts spendRef) taken apart again. */
function purchase(row: Row): SpendRecord {
  const parts = (row.ref ?? '').split(' · ');
  const tail = (label: string) => parts.find((part) => part.startsWith(label))?.slice(label.length);
  const receipt = tail('receipt: ');
  const renews = tail('renews: ');
  const what = parts.filter((part) => !part.startsWith('receipt: ') && !part.startsWith('renews: ')).join(' · ');
  return {
    id: row.id, agentId: row.agent_id, amount: row.amount, currency: row.currency, what, at: row.created_at,
    ...(receipt ? { receipt } : {}), ...(renews ? { renews } : {}),
    ...(renews || row.kind === 'subscription' ? { repeats: true as const } : {}),
  };
}

export class Spend implements SpendLedger {
  private readonly services: () => RuntimeServices;

  constructor(deps: { services: () => RuntimeServices }) {
    this.services = deps.services;
  }

  /** Validates and books one entry; zero amounts are ignored. */
  record(input: SpendInput): SpendEntry | undefined {
    const s = this.services();
    if (!input || typeof input.agentId !== 'string' || !input.agentId) throw new WorkforceError('bad_request', 'A spend entry needs an agent.');
    if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount < 0 || input.amount > 1e9) {
      throw new WorkforceError('bad_request', 'A spend entry needs a non-negative amount.');
    }
    if (typeof input.currency !== 'string' || !/^[A-Za-z]{3}$/.test(input.currency)) throw new WorkforceError('bad_request', 'A spend entry needs an ISO currency code.');
    if (!KINDS.has(input.kind)) throw new WorkforceError('bad_request', 'Unknown spend kind.');
    if (input.amount === 0) return undefined;
    const now = s.clock.now();
    const entry: SpendEntry = { id: newId('spd', now), agentId: input.agentId, amount: input.amount, currency: input.currency.toUpperCase(), kind: input.kind, createdAt: now };
    if (typeof input.ref === 'string' && input.ref) entry.ref = input.ref.slice(0, 300);
    s.db.run('INSERT INTO spend (id, agent_id, amount, currency, kind, ref, created_at, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      entry.id, entry.agentId, entry.amount, entry.currency, entry.kind, entry.ref ?? null, entry.createdAt, input.taskId ?? null,
    ]);
    return entry;
  }

  list(): SpendList {
    const s = this.services();
    const rows = s.db.all<Row>("SELECT * FROM spend WHERE kind <> 'tokens' ORDER BY created_at DESC, id DESC LIMIT ?", [LISTED]);
    const sums = s.db.all<{ currency: string; amount: number; n: number }>("SELECT currency, SUM(amount) AS amount, COUNT(*) AS n FROM spend WHERE kind <> 'tokens' GROUP BY currency ORDER BY amount DESC");
    const entries = rows.map((row) => {
      const entry = purchase(row);
      if (!row.task_id) return entry;
      const title = s.tasks?.get(row.task_id)?.title;
      return { ...entry, taskId: row.task_id, ...(title ? { taskTitle: title } : {}) };
    });
    return { entries, totals: sums.map(({ currency, amount }) => ({ currency, amount })), older: sums.reduce((all, sum) => all + sum.n, 0) - entries.length };
  }
}
