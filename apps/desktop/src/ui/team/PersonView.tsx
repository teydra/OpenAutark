// A person's page: the shared profile and, for whoever may manage people, what they may do – each change saved where it
// stands. Removing a device or a person asks once. Someone this device does not know gets the page too, with the name
// and IDs it has (task 1.1.9).
// Your own entry also has "Add a device" (opens the small window of settings/AddPanel.tsx).
// Owns: the person route and these settings. Never: invites a new person, creates a chat.
import { useEffect, useState } from 'preact/hooks';
import type { Person, PersonRole, PersonScopes } from '../../shared/model/people.ts';
import { CEO_SCOPES } from '../../shared/model/people.ts';
import { Button, Icon, Select, Spinner } from '../lib/ui.tsx';
import { personLabel } from '../lib/chat-naming.ts';
import { AddPanel } from '../settings/AddPanel.tsx';
import { myIdHere } from '../shell/my-id/door.ts';
import { ADD_DEVICE_ROW } from '../settings/connect-text.ts';
import { Header, backCell } from '../lib/header.tsx';
import { confirm } from '../lib/dialog.tsx';
import { agentName, agents, isMobile, loaded, settings } from '../lib/store.ts';
import { people, peopleMap, upsertPerson } from '../lib/people.ts';
import { back } from '../lib/router.ts';
import { blockedNote, can, HTTPS_NOTE, isOwner } from '../lib/session.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { withSelf } from '../lib/self-identity.ts';
import { relative } from '../lib/format.ts';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { managerOptions, ROLE_OPTIONS, roleHint } from './people-model.ts';
import { removable, removeLabel, removePerson } from './menus.ts';
import { ensureSpaces, spaces } from './org-state.ts';
import { Profile } from './Profile.tsx';

export function PersonView({ personId }: { personId: string }) {
  useEffect(() => { ensureSpaces(); }, []);
  const person = peopleMap.value.get(personId);
  // Task 1.1.9 (20.12.2026): someone this device does not know – who left the company, or is outside it – still gets a
  // page with the name and IDs it has; only an unloaded window waits.
  const waiting = !person && !loaded.value;
  const manage = person && can('people.save') && !person.fromEmployer && !person.owner;
  return (
    <div class="team-view person-view">
      <Header zone="main" class="person-header" lead={isMobile.value ? backCell(back) : undefined} title={personLabel(personId)} cells={phoneFeedbackCells()} />
      <div class="agent-scroll">
        <div class="agent-column">
          {waiting ? <Spinner />
            : <Profile key={personId} member={{ kind: 'person', id: personId }}>
              {manage && <PersonSettings person={person} />}
              {person && !person.fromEmployer && !person.owner && blockedNote('people.save') === HTTPS_NOTE && <p class="profile-why">{HTTPS_NOTE}.</p>}
              {person?.owner && can('remote.state') && <AddDevice />}
            </Profile>}
        </div>
      </div>
    </div>
  );
}

/** On your own entry: "+" opens the small window with My ID and its QR for another device of yours (settings/AddPanel.tsx).
 *  Gone where My ID stands in the profile menu, which has its own "Add a device". */
function AddDevice() {
  const [open, setOpen] = useState(false);
  if (myIdHere()) return null;
  return (
    <div class="profile-divider">
      <div class="profile-row profile-field">
        <span>{ADD_DEVICE_ROW}</span>
        <Button variant="ghost" aria-label="Add a device" onClick={() => setOpen(true)}><Icon name="plus" size={16} /> Add a device</Button>
      </div>
      {open && <AddPanel kind="device" onClose={() => setOpen(false)} />}
    </div>
  );
}

const act = async (work: () => Promise<unknown>, failed: string) => {
  try { await work(); } catch (error) { toastError(error, failed); }
};

function PersonSettings({ person }: { person: Person }) {
  const revoked = person.status === 'revoked';
  const ceo = person.role === 'ceo';
  const scopes = ceo ? CEO_SCOPES : person.scopes;
  const save = (patch: { managerId?: string | null; role?: PersonRole; scopes?: PersonScopes }) =>
    act(async () => upsertPerson(await rpc.call('people.save', { id: person.id, ...patch })), 'Could not save');
  // "Works with your agents" is every space or none; "private" keeps them to the shared ones (owner 18.11.2026).
  const withAgents = scopes.spaces === 'all' || scopes.spaces.length > 0;
  const privateIds = spaces.value.filter((space) => space.kind === 'private').map((space) => space.id);
  const sharedIds = spaces.value.filter((space) => space.kind !== 'private').map((space) => space.id);
  const withPrivate = scopes.spaces === 'all' || privateIds.some((id) => scopes.spaces.includes(id));
  const checks: Array<{ label: string; checked: boolean; off?: boolean; set: (on: boolean) => PersonScopes }> = [
    { label: 'Works with your agents', checked: withAgents, set: (on) => ({ ...scopes, spaces: on ? 'all' : [] }) },
    { label: 'Also your private agents', checked: withAgents && withPrivate, off: !withAgents || !privateIds.length, set: (on) => ({ ...scopes, spaces: on ? 'all' : sharedIds }) },
    { label: 'Starts chats and groups', checked: scopes.startChats, set: (on) => ({ ...scopes, startChats: on }) },
    { label: 'Gives tasks to agents', checked: scopes.assignAgents, set: (on) => ({ ...scopes, assignAgents: on }) },
  ];

  const removeDevice = async (deviceId: string, name: string) => {
    if (!(await confirm({ title: `Remove ${name}?`, body: 'This device loses access at once.', confirmLabel: 'Remove', danger: true }))) return;
    await act(async () => upsertPerson(await rpc.call('people.removeDevice', { id: person.id, deviceId })), 'Could not remove the device');
  };

  return (
    <>
      <div class="profile-row profile-divider profile-field">
        <span>Reports to</span>
        <Select class="set-select" label="Reports to" value={person.managerId ?? ''} options={managerOptions(person.id, withSelf(people.value, settings.value?.profile), agents.value)}
          onChange={(managerId) => { void save({ managerId: managerId || null }); }} />
      </div>
      {isOwner() && <div class="profile-row profile-field" title={roleHint(ceo ? 'ceo' : 'member')}>
        <span>Role</span>
        <Select class="set-select" label="Role" value={ceo ? 'ceo' : 'member'} options={ROLE_OPTIONS}
          onChange={(role) => { void save(role === 'ceo' ? { role, managerId: null } : { role }); }} />
      </div>}
      {!revoked && <div class="profile-divider">
        {checks.map((check) => <label key={check.label} class="check-row">
          <input type="checkbox" checked={check.checked} disabled={ceo || check.off} onChange={(event) => { void save({ scopes: check.set(event.currentTarget.checked) }); }} />
          <span>{check.label}</span>
        </label>)}
      </div>}
      {!!person.devices?.length && <div class="profile-divider">
        {person.devices.map((device) => <div key={device.id} class="profile-row profile-field">
          <span>{device.name} <small>{device.lastSeenAt ? `Seen ${relative(device.lastSeenAt)}` : `Joined ${relative(device.createdAt)}`}</small></span>
          <Button variant="ghost" onClick={() => { void removeDevice(device.id, device.name); }}>Remove</Button>
        </div>)}
      </div>}
      {removable(person) && <div class="profile-divider">
        <Button variant="ghost" onClick={() => { void removePerson(person); }}>{removeLabel(person)}</Button>
      </div>}
    </>
  );
}
