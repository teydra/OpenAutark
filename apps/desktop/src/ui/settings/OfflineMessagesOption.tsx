// Owns: General's Android-only offline reading switch and the storage/access disclosure.
// Never: changes the company's policy or any draft or notification setting.
import { offlineAllowed, offlineNeedsNewerPC, offlineOptIn, setOfflineOptIn } from '../pwa/offline-messages.ts';
import { rpc } from '../lib/rpc.ts';
import { Row, Toggle } from './controls.tsx';

const LABEL = 'Keep recent messages for offline reading';
export const OFFLINE_MESSAGES_NOTICE = 'Keep recent messages for offline reading: up to 10 recently opened chats with 20 messages each, encrypted on this phone. Without a connection the phone cannot know that your access was removed or a message was changed or deleted. It can show the copy for up to 24 hours after the last contact with your PC and deletes it at the next start after that. Notifications and unsent text are not affected by this switch.';

export function OfflineMessagesOption() {
  const state = offlineOptIn.value;
  if (state && offlineNeedsNewerPC()) return <Row label={LABEL} hint="Offline copy needs an updated PC" disabled />;
  if (!state || !offlineAllowed()) return null;
  const disabled = !state.on && (!state.secure || rpc.status.value !== 'open');
  const help = !state.secure ? ' Set a screen lock to use this option.' : disabled ? ' Connect to your PC to switch this on.' : '';
  return <Row label={LABEL} hint={OFFLINE_MESSAGES_NOTICE + help} disabled={disabled}>
    <Toggle label={LABEL} checked={state.on} disabled={disabled} onChange={setOfflineOptIn} />
  </Row>;
}
