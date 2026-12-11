// "Switch to Trust AI" on a permission ask Secure mode alone holds (task 3.4.14, 10.12.2026: a first-day user was held
// and the switch was four clicks away). The same two steps as Settings › Security, with its own lock button: one click
// shows ModeRow's "Change the mode?" line and the button says "Yes, change it", then the same write (setSecurityMode –
// the person's own settings.update; the app refuses it to every agent). The runtime then ends the asks the switch
// opens. It stays one button through both words, so focus leaving it (or Escape) takes the question back. Nothing shows where Trust AI mode would ask too, where this session
// may not change the settings, or for a step another PC holds (its mode is its own).
// 24.4.92: on a German card the button, its confirm word and its question are German (TRUST_SWITCH_DE in
// shared/text/permission-words.ts, beside the answer buttons); Settings › Security stays English.
// Owns: this button. Never: decides whether Trust AI opens a step (security/service.ts), or has English words of its own
// for the mode or its confirm.

import { useEffect, useRef, useState } from 'preact/hooks';
import { setSecurityMode } from '../onboarding/security-mode.ts';
import { canEditOwnerSettings } from '../lib/session.ts';
import { act } from './controls.tsx';
import { leftBox, LockButton, useDoubleConfirm } from './security-fields.tsx';
import { confirmText, LOCK_WORD, modeTitle, offersTrust } from './security-model.ts';
import { useRequests } from './security-requests.tsx';
import { settings } from '../lib/store.ts';
import { permissionLang, trustSwitchWords } from '../../shared/text/permission-words.ts';

/** Settings' own words, which the English card keeps. */
const ENGLISH = { rest: `Switch to ${modeTitle('trust')}`, confirm: LOCK_WORD.confirm, ask: confirmText('secure', 'mode'), failed: 'Could not change the mode' };

export function TrustSwitch(props: { taskId: string }) {
  const [requests] = useRequests();
  const lock = useDoubleConfirm(true);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const confirming = lock.state === 'confirm';
  // the same language as the card's answer buttons (permissionLang of the profile language); English keeps Settings' own words
  const words = trustSwitchWords(permissionLang(settings.value?.profile?.language), ENGLISH);
  useEffect(() => { if (confirming) box.current?.querySelector('button')?.focus(); }, [confirming]);
  if (!canEditOwnerSettings() || !offersTrust(requests, props.taskId)) return null;
  const change = () => {
    setBusy(true);
    void act(() => setSecurityMode('trust'), words.failed).finally(() => { setBusy(false); lock.lock(); });
  };
  return (
    <div ref={box} class={`trust-switch${confirming ? ' sec-confirming' : ''}`}
      onFocusOut={(event) => { if (!busy && leftBox(event, box.current)) lock.lock(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') lock.lock(); }}>
      {confirming && <span class="trust-switch-ask" role="alert">{words.ask}</span>}
      <LockButton state={lock.state} rest={words.rest} confirm={words.confirm} busy={busy} onStep={confirming ? change : lock.step} onDone={lock.lock} />
    </div>
  );
}
