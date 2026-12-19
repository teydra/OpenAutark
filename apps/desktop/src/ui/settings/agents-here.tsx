// The one per-device switch (owner 17.12.2026): "Agents may work on this device", on by default. Off, no agent runs
// anything here – no commands, screen, files or phone control – while the person still chats and adds things. It is
// this device's `commOnly` in the synced devices list (RPC devices.commOnly, the person's alone; runtime/devices/comm-only.ts
// enforces it). Self-contained: one row, placed wherever Settings shows this device.
// Owns: the row. Never: decides what the switch blocks.

import { useEffect, useState } from 'preact/hooks';
import { useDevices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Row, Toggle, useBusy } from './controls.tsx';
import { PLACE, pcThere, thePc } from './place.ts';

/** The switch by its name; away from the PC "this device" would be the phone (19.12.2026). */
export const AGENTS_HERE = `Agents may work on ${PLACE === 'pc' ? 'this device' : thePc}`;
export const AGENTS_HERE_HINT = `Off: no agent runs anything ${pcThere} – no commands, screen, files or phone control. You can still chat and add things.`;

export function AgentsHere() {
  const self = useDevices().find((device) => device.self);
  const [busy, run] = useBusy();
  const [shown, setShown] = useState<boolean | undefined>(undefined);
  useEffect(() => { setShown(undefined); }, [self?.commOnly]); // the synced list's word wins once it arrives
  if (!self) return null;
  const on = shown ?? self.commOnly !== true;
  const flip = async (value: boolean) => {
    if (await run(() => rpc.call('devices.commOnly', { id: self.id, on: !value })) !== undefined) setShown(value);
  };
  return (
    <Row label={AGENTS_HERE} hint={AGENTS_HERE_HINT}>
      <Toggle checked={on} label={AGENTS_HERE} disabled={busy || !can('devices.commOnly')} onChange={(value) => void flip(value)} />
    </Row>
  );
}
