// The shared clipboard's switch (30.12.2026), one per PC (RPC myId.clipboard; runtime/clipboard/ does the work).
// Owns: the row, shown only where a PC has one. Never: a list of what was copied.

import { useEffect, useState } from 'preact/hooks';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Row, Toggle, useBusy } from './controls.tsx';

const LABEL = 'Shared clipboard';

export function ClipboardHere() {
  const [busy, run] = useBusy();
  const [on, setOn] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (can('myId.clipboard')) void rpc.call('myId.clipboard', {}).then((now) => setOn(now.on), () => undefined);
  }, []);
  if (on === undefined) return null;
  const flip = async (value: boolean) => {
    const now = await run(() => rpc.call('myId.clipboard', { on: value }));
    if (now) setOn(now.on);
  };
  return (
    <Row label={LABEL} hint="Text you copy can be pasted on your other devices while they are connected. Passwords marked as secret stay here.">
      <Toggle checked={on} label={LABEL} disabled={busy} onChange={(value) => void flip(value)} />
    </Row>
  );
}
