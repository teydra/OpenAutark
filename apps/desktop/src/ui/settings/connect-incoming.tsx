// A device asking to join, as Settings › Devices shows it (identity-sync §3.4, P5 30.11.2026): every device that may
// accept shows the request (a Company ID: every device of the company; a My ID: only that person's devices),
// the first answer wins and the others drop the row (remote.updated). The row: its name, its kind, "as Anna's device" or
// "as a device of the company", "waits on Tower" when another device holds it (Accept here answers there), and the
// 4-digit code big – accept only when the new device shows the same. Decline answers at once (remote.decide accept false).
// Accept (CEO 17.12.2026): this side only accepts or declines. The joining device picks whom it joins as – one of the
// company's people or a new person (connect-rows.tsx JoinAs); a My ID join is that person's device. One line says what
// Accept does ("Adds Pixel 8 as Anna’s device") and the Accept button. The device keeps the name it gave (request.name).
// Owns: the request row and its Accept. Never: accepts without the person's click, picks the person, or shows keys.

import { useState } from 'preact/hooks';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { companyList } from './settings-lists.ts';
import { platform } from '../lib/platform.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { Row, useBusy } from './controls.tsx';
import { listTime } from '../lib/format.ts';
import { acceptDeviceLine, existingPersonHint, incomingWords, OWN_PHONE_HINT, replaceable, replaceText, waitsForNameLine } from './connect-text.ts';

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

/** What Accept does – the person is the one the joining device picked (a Company ID) or whose My ID it typed. */
function AcceptForm(props: { request: RemoteIncoming; onClose: () => void }) {
  const { request } = props;
  const company = request.kind === 'company';
  const [busy, run] = useBusy();
  // A Company ID join: the name the joining device picked; one that names nobody waits for it (2.1.83), unless its key is someone's here.
  const named = (request.proposedName ?? '').trim();
  const as = named || request.name.trim();
  // The device holding the request says who that is (request.user); one before 0.3.67 (no request.as) does not – it takes whoever has the name, a nameless device's own name too
  const called = (request.user?.name ?? (request.as === undefined ? as : '')).trim().toLowerCase();
  const known = company && called ? people.value.find((entry) => entry.name.trim().toLowerCase() === called) : undefined;
  const person = company ? request.user ?? known : undefined;
  // main 9b75c069: a phone that pairs again offers to end the older rows of the same phone (same name, same person, not in use)
  const [replace, setReplace] = useState(true);
  const shown = request.deviceKind !== 'phone' ? [] : !company ? request.replaces ?? [] : known ? replaceable(request.replaces, known.id === 'human' ? '' : known.id) : [];
  if (company && !named && !request.user && request.as !== undefined) return (
    <div class="remote-accept" aria-label={`Accept ${request.name}`}>
      <div class="muted">{waitsForNameLine(request.name)}</div>
      <div class="remote-accept-actions"><Button type="button" variant="secondary" class="small" autoFocus onClick={props.onClose}>Back</Button></div>
    </div>
  );
  const accept = async (who: { folders?: string[] }) => {
    if (busy) return;
    const ends = replace && shown.length > 0;
    const done = await run(() => rpc.call('remote.decide', { id: request.id, accept: true, ...who, ...(request.as !== undefined ? { as: request.as } : {}), ...(ends ? { replace: true } : {}) }), 'Could not accept');
    if (done) props.onClose();
  };
  return (
    <div class="remote-accept" aria-label={`Accept ${request.name}`}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); props.onClose(); } }}>
      <div class="field-label">{company ? acceptDeviceLine({ name: request.name, user: person ? { name: person.name } : undefined }, as) : acceptDeviceLine(request)}</div>
      {company && !person && request.deviceKind !== 'pc' && <div class="muted">{OWN_PHONE_HINT}</div>}
      {person && <div class="muted">{existingPersonHint(person.name)}</div>}
      {shown.length > 0 && (
        <label class="remote-replace" title="Removes the older rows from the company; such a phone joins again with a code">
          <input type="checkbox" checked={replace} disabled={busy} onChange={(event) => setReplace((event.currentTarget as HTMLInputElement).checked)} /> {replaceText(shown, listTime)}
        </label>
      )}
      <div class="remote-accept-actions">
        <Button type="button" variant="secondary" class="small" onClick={props.onClose}>Back</Button>
        {!company && request.account && !request.via && request.deviceKind === 'phone' && platform === 'desktop'
          ? <ProfileAccept busy={busy} accept={accept} />
          : <Button type="button" variant="primary" class="small" busy={busy} autoFocus onClick={() => void accept({})}>Accept</Button>}
      </div>
    </div>
  );
}

function ProfileAccept({ busy, accept }: { busy: boolean; accept: (who: { folders?: string[] }) => Promise<void> }) {
  const entries = companyList.use();
  const profile = entries.find((entry) => entry.current)?.profile;
  const others = entries.filter((entry) => !entry.current && profile && entry.profile?.id === profile.id);
  const opens = others.some((entry) => !entry.running);
  if (!companyList.loaded.value && !companyList.error.value) return <span><Spinner inline label="" /> Checking this profile</span>;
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
