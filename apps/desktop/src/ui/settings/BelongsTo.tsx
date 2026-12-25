// "Belongs to…" of a device row (DevicesGroup.tsx, 18.12.2026): the device – and others of the same person – goes to another
// person of the company, and back (devices.give / giveBack; the runtime checks and does all of it or nothing).
// This device stays a CEO's, so a member who gets it becomes one; and once it leaves the company's first person their name is
// no longer the one in the profile here, so the form asks for it. An invited person can get one too: they join with it.
// Owns: this form. Never: decides what is allowed (runtime/company/give.ts).

import { useState } from 'preact/hooks';
import type { Device } from '../../shared/model/devices.ts';
import { deviceList } from '../lib/devices.ts';
import { listTime } from '../lib/format.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { BELONGS_TO, giveBackText, giveText } from './connect-text.ts';
import { ActionButton, FormFoot, InlineForm, Row, Select, Toggle, useAsync, useSubmit } from './controls.tsx';

/** The company's first person is user 1 of the devices list; everyone else is found by their name, which is theirs alone. */
const ownerOf = (device: Device) => people.value.find((person) => (person.id === 'human' ? device.user === 1 : device.user !== 1 && person.name === device.userName));

/** Phones often share a name, so the number the row shows stands with it. */
const alsoLabel = (device: Device) => `Also ${device.name}${device.n === undefined ? '' : ` (device ${device.n})`}`;

function GiveForm(props: { device: Device; onClose: () => void }) {
  const { device } = props;
  const form = useSubmit();
  const [to, setTo] = useState('');
  const [also, setAlso] = useState<string[]>([]);
  const [asCeo, setAsCeo] = useState(false);
  const [name, setName] = useState('');
  const given = useAsync(() => rpc.call('devices.given', { id: device.id }), [device.id]);
  const owner = ownerOf(device);
  const others = deviceList.use().filter((entry) => entry.id !== device.id && entry.user === device.user && entry.status !== 'revoked' && entry.kind !== 'browser');
  const refused = given.data?.refused ?? {}; // whom it cannot go to from this PC, and where it can
  const choices = people.value.filter((person) => person.status !== 'revoked' && !person.fromEmployer && person.id !== owner?.id && !refused[person.id]);
  const target = choices.find((person) => person.id === to);
  const chosen = [device, ...others.filter((entry) => also.includes(entry.id))];
  const here = chosen.some((entry) => entry.self);
  const member = target !== undefined && target.id !== 'human' && target.role !== 'ceo';
  const ceo = member && (here || asCeo);
  const asksName = here && owner?.id === 'human';
  const left = device.userName ?? owner?.name ?? '';
  const none = chosen.length > others.length; // the person who is left keeps a device
  const ready = target !== undefined && !none && (!asksName || name.trim() !== '');
  const back = given.data?.back;
  const plans = 'Plans not shared with the new owner will be removed from the PC, even if you signed in there.';
  const give = () => ready && void form.submit(async () => {
    await rpc.call('devices.give', { devices: chosen.map((entry) => entry.id), to: target.id, ...(ceo ? { ceo } : {}), ...(asksName ? { name: name.trim() } : {}) });
    props.onClose();
  });
  const giveBack = () => void form.submit(async () => { await rpc.call('devices.giveBack', { id: device.id }); props.onClose(); });
  const note = none ? `${left || 'This person'} needs a device that stays theirs`
    : target ? giveText({ devices: chosen.map((entry) => entry.name), to: target.name, ceo, joins: target.status === 'invited', ...(asksName && name.trim() ? { name: name.trim() } : {}) }) : undefined;
  return (
    <>
      {back && (
        <Row label="Give back" hint={`${giveBackText(back, left, listTime)} ${plans}`}>
          <ActionButton label="Give back" busy={form.busy} onClick={giveBack} />
        </Row>
      )}
      <Row label="Person" hint={Object.values(refused).join(' ') || undefined}>
        <Select label="Person" value={to} onChange={setTo} options={[{ value: '', label: 'Choose a person' }, ...choices.map((person) => ({ value: person.id, label: person.status === 'invited' ? `${person.name} (invited)` : person.name }))]} />
      </Row>
      {others.map((entry) => (
        <Row key={entry.id} label={alsoLabel(entry)}>
          <Toggle label={alsoLabel(entry)} checked={also.includes(entry.id)} onChange={(on) => setAlso(on ? [...also, entry.id] : also.filter((id) => id !== entry.id))} />
        </Row>
      ))}
      {member && (
        <Row label="CEO" hint={here ? 'This device stays a CEO\'s' : undefined}>
          <Toggle label="CEO" checked={ceo} disabled={here} onChange={setAsCeo} />
        </Row>
      )}
      {asksName && (
        <Row label="Name of the person who is left" hint={`Shown as ${left} until now`}>
          <input class="set-input" aria-label="Name of the person who is left" maxLength={80} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        </Row>
      )}
      <FormFoot form={form} label="Give" note={note && ready && chosen.some((entry) => entry.kind === 'pc') ? `${note} ${plans}` : note} warn={none} disabled={!ready} onSubmit={give} onCancel={props.onClose} />
    </>
  );
}

export function BelongsTo(props: { device: Device; open: boolean; onClose: () => void }) {
  return (
    <InlineForm open={props.open} onClose={props.onClose} title={`${props.device.name} ${BELONGS_TO.toLowerCase()}`}>
      <GiveForm device={props.device} onClose={props.onClose} />
    </InlineForm>
  );
}
