// Settings › General, in the Windows app's own window: "Broker not set up" with "Set up" while the desktop broker is
// missing (01.12.2026 – the way back after Later, a No or an expired Windows prompt; no start asks again by itself);
// "Broker update available" with "Update" while an older one still runs after an update (02.12.2026).
// Owns: that row and its subscription. Never: asks Windows itself – main shows its dialog first (main/broker-setup.ts).

import { useEffect, useState } from 'preact/hooks';
import type { BrokerStatus } from '../../shared/api/desktop.ts';
import { bridge } from '../lib/platform.ts';
import { brokerRowView } from './broker-view.ts';
import { act, ActionButton, Row } from './controls.tsx';

export function BrokerRow() {
  const broker = bridge?.broker;
  const [status, setStatus] = useState<BrokerStatus | undefined>(undefined);
  useEffect(() => {
    if (!broker) return;
    let open = true;
    let pushed = false;
    const off = broker.onState((next) => { pushed = true; setStatus(next); });
    // The first read also has main check a missing broker again; a newer push wins over its answer.
    void broker.state().then((first) => { if (open && !pushed) setStatus(first); }).catch(() => {});
    return () => { open = false; off(); };
  }, [broker]);
  const view = brokerRowView(status);
  if (!broker || !view) return null;
  return (
    <Row label={view.label} hint={view.hint}>
      {view.button && <ActionButton label={view.button} busy={view.busy} onClick={() => void act(async () => setStatus(await broker.setUp()), view.button === 'Update' ? 'Could not update the broker' : 'Could not set up the broker')} />}
    </Row>
  );
}
