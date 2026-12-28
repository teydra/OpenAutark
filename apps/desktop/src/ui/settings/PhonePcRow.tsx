// Settings › Devices › "Run agents on this phone" (22.12.2026, docs/PHONE_RUNTIME.md stage 1; the website's Android apps only):
// beneath the phone's own switch for agents (PhoneAgentsGroup.tsx), or under "This phone" where the app has no such switch (Lite, an
// older app). Off until the person turns it on. Turning it on says what is downloaded and asks; the yes makes a one-time join code
// for one more device of this person (role 'own', as InviteRows' for a member) and hands it to the app. That tap is the
// person's own step: no second device accepts, and nobody types anything. "…" has Licences – readable while it is off – and Remove.
// A company that lives on this phone itself (started without a PC) has no switch here: off, these Settings would be gone with it; and
// the app asks before it deletes it.
// Owns: this row, making the code, taking a removed PC off the list. Never: shows, keeps or logs the code; words (lib/phone-pc.ts).

import { openContextMenu } from '../lib/context-menu.tsx';
import { deviceList } from '../lib/devices.ts';
import { livesHere, phonePcDevice, phonePcGoodbye, phonePcHint, phonePcQuestion, removedElsewhere, removePhonePc, showPhonePcLicences, startPhonePc, stopPhonePc, usePhonePc, type PhonePcState } from '../lib/phone-pc.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Row, Toggle, useInline } from './controls.tsx';
import { PhoneProgramRows } from './PhoneProgramRows.tsx';

const TITLE = 'Run agents on this phone';

/** Turning it on or trying again: a new code unless the phone's PC is in the company already – one that was cut off is gone. */
async function start(state: PhonePcState): Promise<void> {
  const code = state.joined ? undefined : (await rpc.call('remote.invite', { role: 'own', name: state.name })).code;
  if (!startPhonePc(code)) throw new Error('The app did not answer. Close Autark and open it again.');
}

/** `allowed`: the switch above it. While that is off this row is only here to remove what is on the phone. */
export function PhonePcRow(props: { allowed: boolean }) {
  const state = usePhonePc();
  const inline = useInline();
  const listed = deviceList.use();
  if (!state || (!props.allowed && !state.installed && !state.joined && state.phase !== 'removing')) return null;
  const own = livesHere(state);
  const allowed = props.allowed || own; // it does not hang on the switch above
  const known = can('devices.list') && deviceList.loaded.value && rpc.status.value === 'open' ? listed : undefined;
  const gone = !own && removedElsewhere(state, known);
  const entry = phonePcDevice(state, known ?? []);
  const revokes = can('devices.revoke');
  const joins = state.joined || can('remote.invite');
  const usable = allowed && state.available && state.here && !gone && joins && state.phase !== 'removing';

  const flip = (on: boolean) => {
    if (!on) { stopPhonePc(); return; }
    if (state.joined) { void inline.run(() => start(state)); return; }
    inline.ask({ ...phonePcQuestion(state), yes: 'Turn on', calm: true, run: () => start(state) });
  };
  const remove = () => inline.ask({
    // running, it says goodbye to the company itself; otherwise this page takes it off the list, where it may
    ...phonePcGoodbye(state.phase === 'on' ? undefined : rpc.status.value !== 'open' && state.joined ? 'away' : entry && !revokes ? 'ceo' : undefined), yes: 'Remove',
    run: async () => {
      // the phone's side goes whether or not the company can be told now: its keys are what must not stay
      if (entry && state.phase !== 'on' && revokes) await rpc.call('devices.revoke', { id: entry.id }).catch(() => undefined);
      removePhonePc();
    },
  });
  const sections = (): MenuSection[] => [{ items: [
    { label: 'Licences', onSelect: () => { showPhonePcLicences(); } },
    ...(state.here && (state.installed || state.joined) && state.phase !== 'removing' ? [own ? { label: 'Delete this company…', danger: true, onSelect: () => { removePhonePc(); } } : { label: 'Remove', danger: true, onSelect: remove }] : []),
  ] }];
  const hint = !allowed && !gone && state.phase !== 'removing' ? 'Off with the switch above. Its files stay on this phone.' : !joins && state.available && state.here ? 'Update Autark on your PC to use this.' : phonePcHint(state, gone);
  return (<>
    <Row label={TITLE} hint={hint} inline={inline} menu={sections}>
      {usable && state.phase === 'failed' && state.why !== 'processor' && (
        <button type="button" class="button ghost small" disabled={inline.busy} onClick={() => void inline.run(() => start(state))}>Try again</button>
      )}
      {gone && state.phase !== 'removing' && <button type="button" class="button ghost small danger" onClick={remove}>Remove</button>}
      {usable && !own && <Toggle label={TITLE} checked={state.on} disabled={inline.busy} onChange={flip} />}
      <button type="button" class="button ghost small device-more" aria-label={`More for ${TITLE}`} aria-haspopup="menu" title="More"
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, sections(), event.currentTarget); }}>…</button>
    </Row>
    {allowed && !gone && <PhoneProgramRows state={state} />}
  </>);
}
