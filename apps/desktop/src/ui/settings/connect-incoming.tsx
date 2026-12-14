// A device asking to join, as Settings › Devices shows it (identity-sync §3.4, P5 30.11.2026): every device that may
// accept shows the request (a Company ID: every device of the company; a My ID: that person's devices and every CEO's),
// the first answer wins and the others drop the row (remote.updated). The row: its name, its kind, "as Anna's device" or
// "as a device of the company", "waits on Tower" when another device holds it (Accept stays there), and the
// 4-digit code big – accept only when the new device shows the same. Decline answers at once (remote.decide accept false);
// Accept opens a small form under the row: the device's name (prefilled with the one it gave) and, for a Company ID join,
// whose device it is – "A new person" with the person fields of Team › Add person (team/person-fields.tsx: name
// prefilled with the name the new device proposed and following its changes until someone types here, title, role, whom
// they report to; remote.decide newPerson) or "An existing person" picked from the people (remote.decide personId – the
// runtime turns it into their user number before anything travels). A person whose name is the proposed one is picked
// first, so the person made in Team › Add person gets their device instead of a second person of the same name.
// Owns: the request row and its Accept form. Never: accepts without the person's click, or shows keys.

import { useState } from 'preact/hooks';
import type { Person } from '../../shared/model/people.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { withSelf } from '../lib/self-identity.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Button, Select } from '../lib/ui.tsx';
import { newPersonOf } from '../team/people-model.ts';
import { NEW_PERSON_FORM, PersonFields, type PersonForm } from '../team/person-fields.tsx';
import { act, Row, Segmented, useBusy, type Option } from './controls.tsx';
import { listTime } from '../lib/format.ts';
import { incomingWords, replaceable, replaceText } from './connect-text.ts';

type Whose = 'new' | 'existing';
const WHOSE: Array<Option<Whose>> = [{ value: 'new', label: 'A new person' }, { value: 'existing', label: 'An existing person' }];

/** The people a device may be accepted as: the caller named as the profile button names them, no removed person, no employer's colleague. */
const pickable = (): Person[] => withSelf(people.value, settings.value?.profile).filter((person) => person.status !== 'revoked' && !person.fromEmployer);

export function IncomingRow(props: { request: RemoteIncoming }) {
  const { request } = props;
  const [open, setOpen] = useState(false);
  const [busy, run] = useBusy();
  const words = incomingWords(request);
  const decline = () => void run(() => rpc.call('remote.decide', { id: request.id, accept: false }));
  const decides = can('remote.decide');
  return (
    <div class="remote-request">
      <Row label={<><span class="dot pairing" aria-hidden="true" /> {words.label}</>} hint={words.hint} reserve={2}>
        <span class="remote-code-big" aria-label={`Code ${request.code.split('').join(' ')}`}>{request.code}</span>
        {decides && !request.via && !open && <Button variant="primary" class="small" disabled={busy} onClick={() => setOpen(true)}>Accept…</Button>}
        {decides && <Button variant="ghost" class="small" disabled={busy} onClick={decline}>Decline</Button>}
      </Row>
      {open && !request.via && <AcceptForm request={request} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The device's name and – for a Company ID join – whose it is (a new person, or one of the people); Accept sends both. */
function AcceptForm(props: { request: RemoteIncoming; onClose: () => void }) {
  const { request } = props;
  const company = request.kind === 'company';
  const [device, setDevice] = useState<string | null>(null); // null: nothing typed here – the device's own name shows
  const [person, setPerson] = useState<PersonForm>(NEW_PERSON_FORM);
  const [typed, setTyped] = useState<string | null>(null); // null: no name typed here – the proposed one shows, and follows its changes
  const [mode, setMode] = useState<Whose | null>(null); // null: an existing person of the proposed name if there is one, else a new one
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = (device ?? request.name).trim();
  const form: PersonForm = { ...person, name: typed ?? request.proposedName ?? '' };
  const change = (next: PersonForm) => {
    if (next.name !== form.name) setTyped(next.name);
    setPerson(next);
  };
  const everyone = company ? pickable() : [];
  const proposed = (request.proposedName ?? '').trim().toLowerCase();
  const match = proposed ? everyone.find((entry) => entry.name.trim().toLowerCase() === proposed) : undefined;
  const whose: Whose = everyone.length ? mode ?? (match ? 'existing' : 'new') : 'new';
  const personId = whose === 'existing' ? picked ?? match?.id ?? everyone[0]?.id : undefined;
  const fresh = company && whose === 'new' ? newPersonOf(form) : undefined;
  const ready = Boolean(name) && (!company || Boolean(fresh) || Boolean(personId));
  // main 9b75c069: a phone that pairs again offers to end the older rows of the same phone (same name, same person, not in use)
  const [replace, setReplace] = useState(true);
  const older = request.deviceKind !== 'phone' ? [] : company ? (personId ? replaceable(request.replaces, personId) : []) : request.replaces ?? [];
  const accept = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const who = fresh ? { newPerson: fresh } : personId ? { personId } : {};
    const done = await act(() => rpc.call('remote.decide', { id: request.id, accept: true, name, ...who, ...(replace && older.length ? { replace: true } : {}) }), 'Could not accept');
    setBusy(false);
    if (done) props.onClose();
  };
  const id = `accept-${request.id}`;
  return (
    <form class="remote-accept" aria-label={`Accept ${request.name}`} onSubmit={(event) => { event.preventDefault(); void accept(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); props.onClose(); } }}>
      <div class="agent-field">
        <label class="field-label" for={`${id}-device`}>Device name</label>
        <input id={`${id}-device`} class="input" type="text" value={device ?? request.name} maxLength={60} required autoFocus autoComplete="off"
          onInput={(event) => setDevice((event.currentTarget as HTMLInputElement).value)} />
      </div>
      {company && (
        <fieldset class="remote-accept-person">
          <legend class="field-label">Whose device</legend>
          {everyone.length > 0 && <Segmented label="Whose device" value={whose} options={WHOSE} onChange={setMode} />}
          {whose === 'new'
            ? <PersonFields id={`${id}-person`} value={form} onChange={change} />
            : (
              <div class="agent-field">
                <label class="field-label" for={`${id}-existing`}>Person</label>
                <Select id={`${id}-existing`} class="person-manager" label="Person" value={personId ?? ''} onChange={setPicked}
                  options={everyone.map((entry) => ({ value: entry.id, label: entry.title ? `${entry.name} · ${entry.title}` : entry.name }))} />
              </div>
            )}
        </fieldset>
      )}
      {older.length > 0 && (
        <label class="remote-replace" title="Removes the older rows from the company; such a phone joins again with a code">
          <input type="checkbox" checked={replace} disabled={busy} onChange={(event) => setReplace((event.currentTarget as HTMLInputElement).checked)} /> {replaceText(older, listTime)}
        </label>
      )}
      <div class="remote-accept-actions">
        <Button type="button" variant="secondary" class="small" onClick={props.onClose}>Back</Button>
        <Button type="submit" variant="primary" class="small" busy={busy} disabled={!ready}>Accept</Button>
      </div>
    </form>
  );
}
