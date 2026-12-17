// A device asking to join, as Settings › Devices shows it (identity-sync §3.4, P5 30.11.2026): every device that may
// accept shows the request (a Company ID: every device of the company; a My ID: that person's devices and every CEO's),
// the first answer wins and the others drop the row (remote.updated). The row: its name, its kind, "as Anna's device" or
// "as a device of the company", "waits on Tower" when another device holds it (Accept here answers there), and the
// 4-digit code big – accept only when the new device shows the same. Decline answers at once (remote.decide accept false).
// Accept (CEO 16.12.2026, task 2.1.28): nobody types a name on either side. A Company ID join opens the accounts of the
// company as rows to click plus "New person" – one click accepts (remote.decide personId, or newPerson with the name the
// joining device sent, else its device name; title, role and manager are set later in Team). A My ID join has nothing to
// pick: one line saying what Accept does ("Adds Pixel 8 as Anna’s device") and the Accept button. The device keeps the
// name it gave (request.name).
// Owns: the request row and its one-click Accept. Never: accepts without the person's click, asks for a typed name, or shows keys.

import { useState } from 'preact/hooks';
import type { Person } from '../../shared/model/people.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { companyList } from './settings-lists.ts';
import { platform } from '../lib/platform.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { withSelf } from '../lib/self-identity.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { Button } from '../lib/ui.tsx';
import { act, Row, useBusy } from './controls.tsx';
import { listTime } from '../lib/format.ts';
import { acceptDeviceLine, incomingWords, replaceable, replaceText } from './connect-text.ts';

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
        {decides && !open && <Button variant="primary" class="small" disabled={busy} onClick={() => setOpen(true)}>Accept…</Button>}
        {decides && <Button variant="ghost" class="small" disabled={busy} onClick={decline}>Decline</Button>}
      </Row>
      {open && <AcceptForm request={request} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Whose device it is, by one click: an account of the company, a new person, or – for a My ID join – just Accept. */
function AcceptForm(props: { request: RemoteIncoming; onClose: () => void }) {
  const { request } = props;
  const company = request.kind === 'company';
  const [busy, setBusy] = useState(false);
  const name = request.name.trim();
  const everyone = company ? pickable() : [];
  // The new person's name comes from the joining device, never from a field here; its device name is the fallback.
  const fresh = { name: (request.proposedName ?? '').trim() || name, managerId: 'human' };
  // main 9b75c069: a phone that pairs again offers to end the older rows of the same phone (same name, same person, not in use)
  const [replace, setReplace] = useState(true);
  const older = (personId?: string) => (request.deviceKind !== 'phone' ? [] : company ? replaceable(request.replaces, personId ?? '') : request.replaces ?? []);
  const shown = request.deviceKind === 'phone' ? request.replaces ?? [] : [];
  const accept = async (who: { folders?: string[]; personId?: string; newPerson?: typeof fresh }) => {
    if (busy) return;
    setBusy(true);
    const ends = replace && older(who.personId).length > 0;
    const done = await act(() => rpc.call('remote.decide', { id: request.id, accept: true, name, ...who, ...(ends ? { replace: true } : {}) }), 'Could not accept');
    setBusy(false);
    if (done) props.onClose();
  };
  return (
    <div class="remote-accept" aria-label={`Accept ${request.name}`}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); props.onClose(); } }}>
      {company && (
        <div class="remote-accept-person">
          <div class="field-label">Whose device</div>
          <div class="remote-accounts">
            {everyone.map((entry) => (
              <button key={entry.id} type="button" class="button secondary remote-account" disabled={busy} onClick={() => void accept({ personId: entry.id })}>
                {entry.title ? `${entry.name} · ${entry.title}` : entry.name}
              </button>
            ))}
            <button type="button" class="button primary remote-account" disabled={busy} autoFocus onClick={() => void accept({ newPerson: fresh })}>
              New person{fresh.name ? ` · ${fresh.name}` : ''}
            </button>
          </div>
        </div>
      )}
      {!company && <div class="field-label">{acceptDeviceLine(request)}</div>}
      {shown.length > 0 && (
        <label class="remote-replace" title="Removes the older rows from the company; such a phone joins again with a code">
          <input type="checkbox" checked={replace} disabled={busy} onChange={(event) => setReplace((event.currentTarget as HTMLInputElement).checked)} /> {replaceText(shown, listTime)}
        </label>
      )}
      <div class="remote-accept-actions">
        <Button type="button" variant="secondary" class="small" onClick={props.onClose}>Back</Button>
        {!company && request.accountPhone && !request.via && platform === 'desktop'
          ? <ProfileAccept busy={busy} accept={accept} />
          : !company && <Button type="button" variant="primary" class="small" busy={busy} onClick={() => void accept({})}>Accept</Button>}
      </div>
    </div>
  );
}

function ProfileAccept({ busy, accept }: { busy: boolean; accept: (who: { folders?: string[] }) => Promise<void> }) {
  const entries = companyList.use();
  const profile = entries.find((entry) => entry.current)?.profile;
  const others = entries.filter((entry) => !entry.current && profile && entry.profile?.id === profile.id);
  const opens = others.some((entry) => !entry.running);
  if (!companyList.loaded.value && !companyList.error.value) return <span>Checking this profile…</span>;
  return <div class="remote-accounts">
    {others.length > 0 && <p>{opens ? 'Also open and link' : 'Also link'}: {others.map((entry) => entry.label).join(', ')}</p>}
    {others.length > 0 && <Button type="button" variant="primary" busy={busy}
      onClick={() => void accept({ folders: others.map((entry) => entry.folder) })}>
      Link profile
    </Button>}
    <Button type="button" variant={others.length ? 'secondary' : 'primary'} busy={busy} onClick={() => void accept({})}>
      {others.length ? 'This company only' : 'Accept'}
    </Button>
  </div>;
}
