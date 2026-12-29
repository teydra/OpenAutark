// A device asking to join, as Settings › Devices shows it (identity-sync §3.4, P5 30.11.2026): every device that may
// accept shows the request (a Company ID: every device of the company; a My ID: only that person's devices), the first
// answer wins and the others drop the row (remote.updated). Everything is in the row at once: who asks, what Accept does
// ("Adds Pixel 8 as Anna’s device", "waits on Tower" when another device holds it), the field for the code the new device
// shows (typed or pasted, 4 or 8 digits), Accept – on once the code is whole, Enter presses it – and Decline.
// CEO 17.12.2026: this side only accepts or declines. The joining device picks whom it joins as – one of the company's
// people or a new person (connect-rows.tsx JoinAs); a My ID join is that person's device. A request that waits on an older
// device is accepted there: here it has no field.
// A device that asks with four digits (request.typed) stands here as "Somebody wants to join" until they were typed
// (connect-typed.tsx); then, as after a QR code, only Accept is left.
// Owns: the request row. Never: accepts without the person's click, picks the person, says which code is right, or shows keys.

import { useRef, useState } from 'preact/hooks';
import { codeDigits, olderHolderText, type RemoteIncoming } from '../../shared/model/remote.ts';
import { companyList } from './settings-lists.ts';
import { platform } from '../lib/platform.ts';
import { people } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { myIdHere } from '../shell/my-id/door.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { Row, useBusy, useSubmit } from './controls.tsx';
import { DigitsRow, WhoJoins } from './connect-typed.tsx';
import { WHO_JOINS } from './join-text.ts';
import { listTime } from '../lib/format.ts';
import { acceptDeviceLine, existingPersonHint, incomingWords, ownPhoneHint, replaceable, replaceText, typedDigits, waitsForNameLine, wholeCode, wrongCodeLine } from './connect-text.ts';

export function IncomingRow(props: { request: RemoteIncoming }) {
  return props.request.typed === 'digits' ? <DigitsRow request={props.request} /> : <AcceptRow request={props.request} />;
}

function AcceptRow(props: { request: RemoteIncoming }) {
  const { request } = props;
  const company = request.kind === 'company';
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState('');
  const [who, setWho] = useState('');
  // Whoever lists the row keys it by request and try. A retry starts blank and never opts back into removal.
  const [replace, setReplace] = useState(request.left === undefined);
  const [declining, run] = useBusy();
  const form = useSubmit();
  // A Company ID join: the name the joining device picked; one that names nobody waits for it (2.1.83), unless its key is someone's here.
  const named = (request.proposedName ?? '').trim();
  const as = named || request.name.trim();
  // The device holding the request says who that is (request.user); one before 0.3.67 (no request.as) does not – it takes whoever has the name, a nameless device's own name too
  const called = (request.user?.name ?? (request.as === undefined ? as : '')).trim().toLowerCase();
  const known = company && called ? people.value.find((entry) => entry.name.trim().toLowerCase() === called) : undefined;
  const person = company ? request.user ?? known : undefined;
  const nameless = company && !named && !request.user && request.as !== undefined;
  const decides = can('remote.decide');
  const takes = decides && request.types === true && !nameless;
  const proven = decides && request.typed === 'accept'; // its digits were right, or it had the QR code
  const asks = proven && nameless;
  const opens = takes || (proven && !nameless);
  const shown = !opens || request.deviceKind !== 'phone' ? [] : !company ? request.replaces ?? [] : known ? replaceable(request.replaces, known.id === 'human' ? '' : known.id) : [];
  const words = incomingWords(request, company ? acceptDeviceLine({ name: request.name, user: person ? { name: person.name } : undefined }, as) : acceptDeviceLine(request));
  const whole = wholeCode(request, typed);
  const wrong = form.error || (takes && request.left ? wrongCodeLine(request.left) : '');
  const profile = takes && !company && request.account && !request.via && request.deviceKind === 'phone' && platform === 'desktop';
  const decline = () => void run(() => rpc.call('remote.decide', { id: request.id, accept: false }));
  const accept = (who: { folders?: string[]; name?: string }) => whole && void form.submit(async () => {
    const ends = replace && shown.length > 0;
    try {
      await rpc.call('remote.decide', { id: request.id, accept: true, code: codeDigits(typed), ...who, ...(request.as !== undefined ? { as: request.as } : {}), ...(ends ? { replace: true } : {}) });
    } catch (error) { setTyped(''); field.current?.focus(); throw error; }
  });
  const notes = [
    decides && !request.types && !proven ? olderHolderText(request.via?.name ?? 'the device it waits on') : '',
    nameless ? asks ? WHO_JOINS : waitsForNameLine(request.name) : '',
    opens && company && !person && request.deviceKind !== 'pc' ? ownPhoneHint(myIdHere()) : '',
    opens && person ? existingPersonHint(person.name) : '',
  ].filter(Boolean);
  return ( // a form, so Enter in the field presses its first submit button: Accept, or Link profile
    <form class="remote-request" data-typed={request.typed} aria-label={words.label} onSubmit={(event) => event.preventDefault()}>
      <Row label={<><span class="dot pairing" aria-hidden="true" /> {words.label}</>} reserve={2}
        hint={<span class={wrong ? 'remote-error' : undefined} role="status" title={wrong || words.hint}>{wrong || words.hint}</span>}>
        {asks && <WhoJoins value={who} onType={(name) => { setWho(name); form.clear(); }} />}
        {asks && <Button type="submit" variant="primary" class="small" busy={form.busy} disabled={!who.trim()} onClick={() => accept({ name: who.trim() })}>Accept</Button>}
        {takes && <input ref={field} class="set-input remote-typed-input" aria-label={`Code ${request.name} shows`} placeholder="Code it shows" value={typed} autoComplete="off" inputMode="numeric"
          onInput={(event) => { const input = event.currentTarget as HTMLInputElement; input.value = typedDigits(input.value); setTyped(input.value); form.clear(); }} />}
        {opens && !profile && <Button type="submit" variant="primary" class="small" busy={form.busy} disabled={!whole} onClick={() => accept({})}>Accept</Button>}
        {decides && <Button variant="ghost" class="small" disabled={declining || form.busy} onClick={decline}>Decline</Button>}
      </Row>
      {(notes.length > 0 || shown.length > 0 || profile) && (
        <div class="remote-accept">
          {notes.map((note) => <div key={note} class="muted">{note}</div>)}
          {shown.length > 0 && (
            <label class="remote-replace" title="Removes the older rows from the company; such a phone joins again with a code">
              <input type="checkbox" checked={replace} disabled={form.busy} onChange={(event) => setReplace((event.currentTarget as HTMLInputElement).checked)} /> {replaceText(shown, listTime)}
            </label>
          )}
          {profile && <ProfileAccept busy={form.busy} whole={whole} accept={accept} />}
        </div>
      )}
    </form>
  );
}

/** Accept for a phone that takes the whole profile: with its other companies, or this one alone. */
function ProfileAccept({ busy, whole, accept }: { busy: boolean; whole: boolean; accept: (who: { folders?: string[] }) => void }) {
  const entries = companyList.use();
  const profile = entries.find((entry) => entry.current)?.profile;
  const others = entries.filter((entry) => !entry.current && profile && entry.profile?.id === profile.id);
  const opens = others.some((entry) => !entry.running);
  if (!companyList.loaded.value && !companyList.error.value) return <span><Spinner inline label="" /> Checking this profile</span>;
  return <div class="remote-accounts">
    {others.length > 0 && <p>{opens ? 'Also open and link' : 'Also link'}: {others.map((entry) => entry.label).join(', ')}</p>}
    {others.length > 0 && <Button type="submit" variant="primary" busy={busy} disabled={!whole}
      onClick={() => accept({ folders: others.map((entry) => entry.folder) })}>
      Link profile
    </Button>}
    <Button type="submit" variant={others.length ? 'secondary' : 'primary'} busy={busy} disabled={!whole} onClick={() => accept({})}>
      {others.length ? 'This company only' : 'Accept'}
    </Button>
  </div>;
}
