// Settings › Models › Spending (28.12.2026): what agents bought – a sum that unfolds into what, who, when, for which task and
// whether it comes again (spend.list, this PC's journal; the engine gives it to a CEO only) –
// and the company's limit on a task's AI cost (settings ai.taskSpendUsd; tasks/ownership.ts pauses the task there).
// On an employee's PC the group is not there.
// Owns: these rows. Never: books, changes or limits a purchase.

import { useState } from 'preact/hooks';
import type { SpendList, SpendRecord } from '../../shared/model/security.ts';
import { useMemberPc } from '../lib/devices.ts';
import { locale, money } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can, canEditOwnerSettings } from '../lib/session.ts';
import { agentName, settings, updateSettings } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { act, Group, Note, Row, Select, useAsync } from './controls.tsx';

const LIMITS = [0, 1, 2, 5, 10, 20, 50, 100, 200, 500];

/** A purchase to the cent (lib/format money rounds to whole units, right for a limit). */
function price(amount: number, currency: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
}

function day(at: number): string {
  const date = new Date(at);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year });
}

function Purchase({ entry }: { entry: SpendRecord }) {
  const facts = [
    agentName(entry.agentId),
    day(entry.at),
    entry.repeats && (entry.renews ? `repeats, renews ${/^\d{4}-\d\d-\d\d$/.test(entry.renews) ? day(Date.parse(`${entry.renews}T12:00`)) : entry.renews}` : 'repeats'),
    entry.receipt && `receipt ${entry.receipt}`,
  ].filter(Boolean).join(' · ');
  const hint = entry.taskId ? <>{facts} · <a href={`#/tasks/${entry.taskId}`}>{entry.taskTitle ?? `task ${entry.taskId}`}</a></> : facts;
  return <Row label={entry.what || 'Purchase'} hint={hint}><span class="spend-amount">{price(entry.amount, entry.currency)}</span></Row>;
}

function Spent({ list }: { list: SpendList }) {
  const [open, setOpen] = useState(false);
  const any = list.entries.length > 0;
  return (
    <>
      <Row label="Spent by agents" hint={any ? 'Purchases recorded on this PC' : 'No purchases recorded on this PC'}
        onOpen={any ? () => setOpen(!open) : undefined}>
        {any ? <span class="spend-amount">{list.totals.map((sum) => price(sum.amount, sum.currency)).join(' + ')}<Icon name={open ? 'caret-down' : 'caret-right'} size={14} /></span> : undefined}
      </Row>
      {open && list.entries.map((entry) => <Purchase key={entry.id} entry={entry} />)}
      {open && list.older > 0 && <Row label={<Note>{`${list.older} older not listed; the sum counts them`}</Note>} />}
    </>
  );
}

function LimitRow() {
  const limit = settings.value?.ai?.taskSpendUsd ?? 0;
  const values = LIMITS.includes(limit) ? LIMITS : [...LIMITS, limit].sort((a, b) => a - b);
  return (
    <Row label="Limit per task" hint="At this AI cost an agent’s task pauses and asks you. Checked after each turn, so it can go over.">
      <Select label="Limit per task" value={String(limit)} disabled={!canEditOwnerSettings()}
        options={values.map((value) => ({ value: String(value), label: value ? money(value, 'USD') : 'No limit' }))}
        onChange={(value) => act(() => updateSettings({ ai: { taskSpendUsd: Number(value) } }), 'Could not save')} />
    </Row>
  );
}

export function SpendGroup() {
  const member = useMemberPc();
  const listed = can('spend.list') && !member;
  const spent = useAsync(async () => (listed ? rpc.call('spend.list') : null), [listed]);
  const limit = Boolean(settings.value) && can('settings.update') && !member;
  if (!listed && !limit) return null;
  return (
    <Group title="Spending" id="settings-spending">
      {spent.data && <Spent list={spent.data} />}
      {spent.error && <Row label="Spent by agents"><Note tone="error">{spent.error}</Note></Row>}
      {limit && <LimitRow />}
    </Group>
  );
}
