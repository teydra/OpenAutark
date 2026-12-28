// The first run's "Connect to an existing company" card (opened from the choice card, ChoiceCard.tsx in FirstRun.tsx, or
// at once for a company started from the company menu's "+" – the code typed there goes out by itself): "Enter a code"
// (settings/connect-rows.tsx JoinCode, identity-sync §3.4): the Company ID joins this device as a device of a new or
// existing person, a person's My ID as one of their devices; while the request runs the card shows it there –
// the code to type on the device that lets it in –, what it joins, Cancel – no name is typed here (CEO
// 16.12.2026). Owner 21.11.2026: no ID of its own here – a company still being set up has none yet, nor does it take
// requests. Once the device joined the runtime ends the first run (onboarding step 'done'); this card closes with it. Back
// returns to the choice card.
// Owns: this card. Never: copies data from another device or says it will, or ends the first run itself.

import { useEffect } from 'preact/hooks';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { JoinCode, useConnectState } from '../settings/connect-rows.tsx';
import { HOME_CODE_HINT } from '../settings/connect-text.ts';
import { inHome } from './home.ts';
import { Card } from './parts.tsx';

/** `onClose`: back to the choice card (Back), or once the first run ended (the device joined). */
export function ConnectCard(props: { onClose: () => void }) {
  const { remote } = useConnectState();
  const home = inHome();
  const done = settings.value?.onboarding.step === 'done';
  useEffect(() => { if (done) props.onClose(); }, [done]);
  return (
    <Card id="first-run-connect" title="Connect to an existing company" actions={<Button variant="secondary" onClick={props.onClose}>Back</Button>}>
      <div class="first-run-rows">
        {can('remote.connect') && <JoinCode outgoing={remote.data?.outgoing} code={remote.data?.enter} hint={home ? HOME_CODE_HINT : undefined} home={home} starting={remote.data?.starting} />}
      </div>
    </Card>
  );
}
