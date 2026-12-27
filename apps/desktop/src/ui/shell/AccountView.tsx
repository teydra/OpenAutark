// The account view: what the gear in the profile menu's bar (ProfileMenu.tsx) shows in the place of the companies, in the
// same menu, on the PC and the phone (Stanislaus 23.12.2026; before it a pencil opened a panel of its own). In the bar the
// own picture carries a pencil and the name is a field – both only with the right to change them; this is the only place
// for them (26.12.2026: no Profile page in Settings; settings/own-profile.tsx saves). Below: Back, Users on this device
// where the PC offers it, "Join another profile…" where the PC has one (this company takes its name, calendar and plan
// sign-ins), and my own devices as the open company knows them, with the same Remove as Settings › Devices (settings/DevicesGroup.tsx).
// On this device it takes the open company off it (Stanislaus 23.12.2026: everybody can remove their own device;
// ProfileMenu.tsx does it); the PC a phone's page talks to leaves the company.
// Once My ID is on, its own devices stand there instead, whatever the company (`devices`: my-id/devices.tsx).
// Escape and the phone's Back close an open "Remove …?" first; Escape puts a half-typed name back.
// Owns: this view and the two parts of the bar it changes. Never: a right or a way of saving or removing of its own.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { seenTime } from '../lib/format.ts';
import { Icon } from '../lib/icons.tsx';
import { people } from '../lib/people.ts';
import { platform } from '../lib/platform.ts';
import { Menu, useBackStep } from '../lib/popover.tsx';
import type { MenuItem } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { canEditOwnerSettings, session } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { deviceState } from '../settings/connect-text.ts';
import { Row, TextField, useInline } from '../settings/controls.tsx';
import type { Ask } from '../settings/controls.tsx';
import { devicePeople, type DeviceNode } from '../settings/device-people.ts';
import { canRemove, deviceIcon, useDevices } from '../settings/DevicesGroup.tsx';
import { pictureSteps, renameOwn } from '../settings/own-profile.tsx';
import { removeQuestion } from '../settings/remove-question.tsx';

/** The words of this menu name no kind of device: one wording for the PC and the phone (Stanislaus 23.12.2026). */
const THIS_DEVICE = 'This device';
const INSIDE_ITS_APP = 'Linux inside its app'; // a phone's own Linux, under the phone's row

/** The own picture in the bar: a press picks another one; while there is one to take away it asks which of the two. */
export function OwnPicture(props: { face: ComponentChildren }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const { shown, change, clear } = pictureSteps('avatarFileId');
  const steps: MenuItem[] = [
    ...(change ? [{ label: 'Change picture', icon: 'camera' as const, onSelect: change }] : []),
    ...(clear && shown ? [{ label: 'Remove picture', icon: 'trash' as const, onSelect: clear }] : []),
  ];
  if (!steps.length) return <span class="profile-picture">{props.face}</span>;
  const press = () => { if (clear && shown) setAsking(true); else change?.(); };
  return (
    <>
      <button ref={ref} type="button" class="profile-picture" aria-label="Change your picture" title="Change your picture" aria-haspopup={shown ? 'menu' : undefined} onClick={press}>
        {props.face}
        <span class="profile-picture-pencil"><Icon name="pencil-simple" size={12} /></span>
      </button>
      <Menu anchor={ref.current} open={asking} onClose={() => setAsking(false)} width={200} label="Your picture" sections={[{ items: steps }]} />
    </>
  );
}

/** The own name in the bar: a field for whoever may change it, else the name with the number of My ID (`line`) under it. */
export function OwnName(props: { name: string; line?: ComponentChildren }) {
  if (!canEditOwnerSettings()) return <><span class="profile-name">{props.name}</span>{props.line}</>;
  return <TextField label="Your name" wide value={settings.value?.profile.name ?? ''} maxLength={80} onCommit={renameOwn} />;
}

/** Remove on this very device: it puts its question to the row it is given, or takes its own way (the phone app asks itself). */
export type RemoveHere = (ask: (question: Ask) => void) => void;

function OwnDevice(props: { node: DeviceNode; removeHere?: RemoveHere; under?: boolean }) {
  const { device, here } = props.node;
  const inline = useInline();
  const removing: RemoveHere | undefined = here ? props.removeHere : canRemove(device) ? (ask) => ask(removeQuestion(device)) : undefined;
  const state = deviceState(device, seenTime, { here, open: rpc.status.value === 'open' });
  const remove = useRef<HTMLButtonElement>(null);
  const stepped = useRef(false); // the question went by Escape or Back: the focus returns to its Remove
  useBackStep(() => {
    if (!inline.asking || inline.busy) return false;
    stepped.current = true;
    inline.cancel();
    return true;
  });
  useEffect(() => {
    if (inline.asking || !stepped.current) return; // still asking: an Escape before the first paint runs this effect once more, late
    stepped.current = false;
    remove.current?.focus({ preventScroll: true });
  }, [inline.asking]);
  return (
    <>
      <Row class={`own-device${props.under ? ' under' : ''}${inline.asking ? ' asking' : ''}`} inline={inline}
        label={<><Icon name={deviceIcon(device)} size={18} class="device-icon" /><span class="own-device-name">{device.name}</span></>}
        hint={<span class="device-state"><span class={`dot ${state.dot}`} aria-hidden="true" /><span>{here ? THIS_DEVICE : [state.text, props.under ? INSIDE_ITS_APP : ''].filter(Boolean).join(' · ')}</span></span>}>
        {removing && <button ref={remove} type="button" class="button secondary small" aria-label={`Remove ${device.name}`} onClick={() => removing(inline.ask)}>Remove</button>}
      </Row>
      {props.node.inside.map((node) => <OwnDevice key={node.device.id} node={node} under />)}
    </>
  );
}

export function AccountView(props: { onBack: () => void; onUsers?: () => void; onJoin?: () => void; removeHere?: RemoveHere; request?: ComponentChildren; devices?: ComponentChildren }) {
  const devices = useDevices();
  const own = devicePeople(devices.data ?? [], { desktop: platform === 'desktop', session: session.value, people: people.value }).find((person) => person.you)?.devices ?? [];
  return (
    <>
      <button type="button" class="menu-item" onClick={props.onBack}><Icon name="arrow-left" size={18} /><span class="menu-label">Back</span></button>
      {props.onUsers && <button type="button" class="menu-item" onClick={props.onUsers}><Icon name="users" size={18} /><span class="menu-label">Users on this device</span></button>}
      {props.onJoin && <button type="button" class="menu-item" title="This company joins it: one name, calendar and plan sign-ins" onClick={props.onJoin}><Icon name="users" size={18} /><span class="menu-label">Join another profile…</span></button>}
      {props.request}
      {props.devices ?? (own.length > 0 && (
        <div role="group" aria-label="My devices">
          <div class="menu-title">My devices</div>
          {own.map((node) => <OwnDevice key={node.device.id} node={node} removeHere={props.removeHere} />)}
        </div>
      ))}
      {!props.devices && devices.error && <p class="own-devices-error" role="alert">{devices.error}</p>}
    </>
  );
}
