// How a person's device joins – the one way (F13, owner 15.11.2026: "zusammenführen mit dem normalen System"): this PC's
// connect code as QR and digits (phone.pairLink – their phone scans it in the Autark app, Autark on their PC types it
// under Connect with an ID), then each request that arrives here as the Settings › Devices row with the person already set
// (connect-rows.tsx IncomingRow) – Accept makes it their device (for a person whose access was removed: Invite again).
// CodeRow serves Team › Add person (PersonNew.tsx) too; PersonJoin is
// "Invite a device" / "Invite again" on a person's page: a card at its top (no modal, 17.11.2026), Escape or × closes it
// and focus returns where it was. 20.11.2026: it replaced the person-scoped invite card with its own QR and 6-digit
// code (a second way); one who never joined leaves with the person menu's Remove (menus.ts, F14).
// Owns: the connect code row and that card. Never: accepts a device without the owner's click.

import { useEffect, useRef } from 'preact/hooks';
import type { Person } from '../../shared/model/people.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { Icon } from '../lib/ui.tsx';
import { Group, Row, useAsync } from '../settings/controls.tsx';
import { IncomingRow, useConnectState } from '../settings/connect-rows.tsx';
import { groupDigits } from '../settings/connect-text.ts';
import { ADD_PERSON_CODE_HINT, requestSlotHint } from './people-model.ts';

/** This PC's connect code: the QR their phone scans and the digits their PC types (the same ID). */
export function CodeRow() {
  const code = useAsync(() => (can('phone.pairLink') ? rpc.call('phone.pairLink') : Promise.resolve(undefined)), []);
  const digits = code.data ? groupDigits(code.data.remoteId) : '';
  const hint = code.error ?? (digits ? `${digits} · ${ADD_PERSON_CODE_HINT}` : ADD_PERSON_CODE_HINT);
  return (
    <Row class="remote-phone-row" label="Connect code" hint={<span title={hint}>{hint}</span>}>
      <div class={`remote-qr${code.data || code.error ? '' : ' loading'}`} aria-busy={code.loading || undefined}>
        {code.data && <img class="remote-qr-code" src={code.data.qrDataUrl} alt="QR code for their phone" width={96} height={96} />}
      </div>
    </Row>
  );
}

export function PersonJoin(props: { person: Person; onClose: () => void }) {
  const { person } = props;
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    card.current?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, [person.id]);
  const { remote } = useConnectState();
  const requests = (remote.data?.incoming ?? []).filter((request) => request.role !== 'ceo');
  return (
    <section ref={card} class="person-join-card" aria-label={`Invite ${person.name}`} tabIndex={-1}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); props.onClose(); } }}>
      <Group title={`${person.name}'s phone or PC`} id="person-join"
        actions={<button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={18} /></button>}>
        <CodeRow />
        {requests.map((request) => (
          <IncomingRow key={request.id} request={request} people={[person]} personId={person.id} onDecided={(yes) => { if (yes) props.onClose(); }} />
        ))}
        {!requests.length && <Row label="Their request" hint={requestSlotHint({ named: true, waiting: 0 })} reserve />}
      </Group>
    </section>
  );
}
