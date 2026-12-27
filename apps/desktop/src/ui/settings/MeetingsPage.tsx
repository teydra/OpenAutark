// Settings › Meetings (owner 18.12.2026: "wo ist bei Meetings, dass ich da meine Teams-ID und die ganzen Einstellungen …"):
// the person's own addresses on Teams, Zoom, Google Meet and any other platform (settings.meetings.addresses), what the
// agents can do with them today, and where the guest link is. A meeting's own settings, its own link there among them, are
// at the meeting (meeting/MeetingSettings.tsx).
// Owns: these rows. Never: joins a meeting or makes a guest link (meeting/MeetingGuests.tsx).

import { useState } from 'preact/hooks';
import { MEETING_ADDRESS_LIMITS, MEETING_PLATFORMS, meetingAddress, withMeetingAddress } from '../../shared/model/meeting-addresses.ts';
import { navigate } from '../lib/router.ts';
import { canEditOwnerSettings, settingsLockNote } from '../lib/session.ts';
import { settings, updateSettings } from '../lib/store.ts';
import { act, CLEAR, Group, Row, TextField } from './controls.tsx';
import { PhoneCalls } from './PhoneCalls.tsx';

const isFixed = (name: string) => MEETING_PLATFORMS.some((platform) => platform.toLowerCase() === name.toLowerCase());

export function MeetingsPage() {
  const value = settings.value;
  if (!value) return null;
  const locked = !canEditOwnerSettings();
  const list = value.meetings?.addresses ?? [];
  const save = (name: string, address: string) => {
    const next = withMeetingAddress(settings.peek()?.meetings?.addresses ?? [], name, address);
    return act(() => updateSettings({ meetings: { addresses: next.length ? next : CLEAR } }), 'Could not save');
  };
  const field = (name: string) => (
    <TextField label={`${name} address`} placeholder="Link or ID" wide maxLength={MEETING_ADDRESS_LIMITS.address} disabled={locked}
      value={meetingAddress(list, name)} onCommit={(address) => { void save(name, address); }} />
  );
  return (
    <>
      <Group title="Your meeting addresses" hint={locked ? settingsLockNote()
        : 'Your agents put these into invitations and can join by link as guests that speak and listen. The link of one meeting goes into that meeting\'s settings.'}>
        {MEETING_PLATFORMS.map((name) => <Row key={name} label={name}>{field(name)}</Row>)}
        {list.filter((entry) => !isFixed(entry.name)).map((entry) => (
          <Row key={entry.name} label={entry.name}>
            <div class="set-inline">
              {field(entry.name)}
              {!locked && <button type="button" class="button ghost small" aria-label={`Remove ${entry.name}`} onClick={() => { void save(entry.name, ''); }}>Remove</button>}
            </div>
          </Row>
        ))}
        {!locked && list.length < MEETING_ADDRESS_LIMITS.entries && <AddAddress taken={list.map((entry) => entry.name)} onAdd={save} />}
      </Group>
      <PhoneCalls />
      <Group title="People without the app">
        <Row label="Guest link" hint="Tap Invite on a meeting and send the link. Guests join in their browser, without an app or account, and see only that guest chat.">
          <button type="button" class="button secondary small" onClick={() => navigate({ view: 'calls' })}>Open Meetings</button>
        </Row>
      </Group>
    </>
  );
}

function AddAddress(props: { taken: readonly string[]; onAdd: (name: string, address: string) => Promise<unknown> }) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const wanted = name.trim();
  const taken = isFixed(wanted) || props.taken.some((one) => one.toLowerCase() === wanted.toLowerCase());
  const add = () => {
    if (!wanted || taken || !address.trim()) return;
    void props.onAdd(wanted, address);
    setName(''); setAddress('');
  };
  return (
    <Row label="Other platform" hint={wanted && taken ? `${wanted} is already in the list` : undefined}>
      <form class="set-inline wrap calendar-settings-form" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <input class="set-input" aria-label="Platform name" placeholder="Name" maxLength={MEETING_ADDRESS_LIMITS.name} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        <input class="set-input wide" aria-label="Platform address" placeholder="Link or ID" maxLength={MEETING_ADDRESS_LIMITS.address} value={address} onInput={(event) => setAddress(event.currentTarget.value)} />
        <button type="submit" class="button secondary small" disabled={!wanted || taken || !address.trim()}>Add</button>
      </form>
    </Row>
  );
}
