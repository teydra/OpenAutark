// Settings › Models › a plan's Details: "Keep in reserve" – the share of its week that stays for the person
// (shared/model/plan-reserve.ts). A typed number or − / +; several quick steps are saved as one.
// Owns: the field and its words. Never: decides who may use the plan.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Account } from '../../shared/model/providers.ts';
import { RESERVE_MAX } from '../../shared/model/plan-reserve.ts';
import { PxField } from './controls.tsx';
import { reserveHint } from './providers.ts';

const SAVE_AFTER_MS = 500;

export function PlanReserve(props: { account: Account; onSave: (percent: number) => void }) {
  const { account } = props;
  const saved = account.reservePercent ?? 0;
  const [value, setValue] = useState(saved);
  const onSave = useRef(props.onSave);
  onSave.current = props.onSave;
  const wait = useRef<{ timer: ReturnType<typeof setTimeout>; next: number } | undefined>(undefined);
  const flush = () => {
    const due = wait.current;
    if (!due) return;
    clearTimeout(due.timer);
    wait.current = undefined;
    onSave.current(due.next);
  };
  useEffect(() => { if (!wait.current) setValue(saved); }, [saved]);
  useEffect(() => flush, []); // Details closed before the wait was over
  const commit = (raw: number) => {
    const next = Number.isFinite(raw) ? Math.min(RESERVE_MAX, Math.max(0, Math.round(raw))) : value;
    if (next === value) return next;
    setValue(next);
    if (wait.current) clearTimeout(wait.current.timer);
    wait.current = { timer: setTimeout(flush, SAVE_AFTER_MS), next };
    return next;
  };
  return (
    <div class="account-extra account-reserve">
      <div class="account-share"><span>Keep in reserve</span><PxField label="Keep in reserve" unit="%" value={value} min={0} max={RESERVE_MAX} onCommit={commit} /></div>
      <div class="account-extra-hint">{reserveHint(account, value)}</div>
    </div>
  );
}
