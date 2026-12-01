// FCMX0UP4 V2 : Settings › Security's row for this PC's rule on the phones' offline copy of
// recent messages (security.phoneOfflineMessages; absent = No). Only the owner changes it – a session that may not
// change the company's settings sees the word (canEditOwnerSettings, as every row of the page); the runtime refuses the
// rest (rpc-map.ts: the section is the person's; devices may not change it). The person's own switch is on the phone
// (Settings › General there, pwa/offline-messages.ts).
// Owns: this row and its words. Never: keeps the value or decides what a phone keeps.

import { phoneOfflineOf, type PhoneOffline, type SecuritySettings } from '../../shared/model/security-settings.ts';
import { Note, Row } from './controls.tsx';
import { saveSecurity } from './security-switches.tsx';

export const PHONE_OFFLINE_LABEL = 'Recent messages on phones for offline reading';
export const PHONE_OFFLINE_HINT = 'Allowed: a person may switch it on in the Android app – up to 10 recently opened chats with 20 messages each, '
  + 'encrypted on the phone, shown for up to 24 hours after the last contact with this PC. Never: phones keep no messages.';
const CHOICES: ReadonlyArray<{ value: PhoneOffline; label: string }> = [{ value: 'yes', label: 'Allowed' }, { value: 'no', label: 'Never' }];

export function PhoneOfflineRow(props: { settings: SecuritySettings; editable: boolean }) {
  const value = phoneOfflineOf(props.settings);
  return (
    <Row label={PHONE_OFFLINE_LABEL} hint={PHONE_OFFLINE_HINT} reserve class="sec-switch">
      {!props.editable ? <Note>{CHOICES.find((choice) => choice.value === value)!.label}</Note> : (
        <div class="segmented" role="radiogroup" aria-label={PHONE_OFFLINE_LABEL}>
          {CHOICES.map((choice) => (
            <button key={choice.value} type="button" role="radio" aria-checked={choice.value === value} class={choice.value === value ? 'selected' : ''}
              onClick={() => { if (choice.value !== value) void saveSecurity(props.settings, { phoneOfflineMessages: choice.value }); }}>
              {choice.label}
            </button>
          ))}
        </div>
      )}
    </Row>
  );
}
