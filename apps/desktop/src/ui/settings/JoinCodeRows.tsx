// Settings › Devices › Join code (2.1.87, 21.12.2026): a person's own way to make a join code for a PC with nobody at it,
// such as a cloud VM – devices.invite is the agents' way, and in Secure mode it sends the person here. Make shows the code
// once, as the command that installs Autark there and joins with it; below, the codes made on this device with their state
// (open until, used, expired, revoked, wrong tries) and Revoke. A CEO's code makes the member "Cloud PC", a member's one
// more device of their own (remote/invites.ts).
// Owns: these rows. Never: shows a code again once this page is left, or a code in the list.

import { useState } from 'preact/hooks';
import { joinCommand, type InviteView } from '../../shared/model/remote.ts';
import { listTime } from '../lib/format.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { inviteHint, JOIN_MADE_HINT, joinCodeHint } from './connect-text.ts';
import { ActionButton, Command, Row, useAsync, useInline } from './controls.tsx';

function InviteRow(props: { invite: InviteView; onRevoked: () => Promise<void> }) {
  const { invite } = props;
  const inline = useInline();
  const revoke = () => void inline.run(async () => {
    await rpc.call('remote.revokeInvite', { id: invite.id });
    await props.onRevoked();
  });
  const open = invite.status === 'open' && invite.expiresAt > Date.now();
  return (
    <Row label={invite.name} hint={inviteHint(invite, listTime)} inline={inline}>
      {open && can('remote.revokeInvite') && <ActionButton label="Revoke" variant="ghost" busy={inline.busy} onClick={revoke} />}
    </Row>
  );
}

export function JoinCodeRows(props: { ceo: boolean }) {
  const inline = useInline();
  const list = useAsync<InviteView[]>(() => (can('remote.invites') ? rpc.call('remote.invites') : Promise.resolve([])), []);
  const [made, setMade] = useState<{ code: string; id: string } | null>(null);
  const make = () => void inline.run(async () => {
    const result = await rpc.call('remote.invite', props.ceo ? {} : { role: 'own' });
    setMade({ code: result.code, id: result.invite.id });
    await list.reload();
  });
  // the command shows while its code is open; once used, revoked or expired only its row stays
  const listed = made ? list.data?.find((invite) => invite.id === made.id) : undefined;
  const shown = made && (!listed || (listed.status === 'open' && listed.expiresAt > Date.now())) ? made : null;
  return (<>
    <Row label="Join code" hint={joinCodeHint(props.ceo)} inline={inline}>
      <ActionButton label={shown ? 'Make another' : 'Make code'} busy={inline.busy} onClick={make} />
    </Row>
    {shown && (
      <Row label="Run on the cloud PC" hint={JOIN_MADE_HINT} stack>
        <Command text={joinCommand(shown.code)} />
        <Command text={shown.code} copyLabel="Copy code" />
      </Row>
    )}
    {(list.data ?? []).map((invite) => <InviteRow key={invite.id} invite={invite} onRevoked={list.reload} />)}
    {list.error && <Row label="Join codes" hint={list.error} />}
  </>);
}
