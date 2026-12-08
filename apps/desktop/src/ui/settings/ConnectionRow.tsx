// A connection added with a key or a server address, as the first run's AI card lists it (ModelSetup `connections`):
// its name, its state or – when its check failed – the one line why (connection-check.ts), "Enter again" for a failed
// one and "Remove". A failed one goes at once; a working one asks first, like Settings' account row.
// Owns: this row. Never: the account's switches, limits and uses (Settings › Models, AccountRow.tsx).

import type { Account } from '../../shared/model/providers.ts';
import { confirm } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { removeText } from './account-actions.ts';
import { connectionProblem, formAgain, type FormStart } from './connection-check.ts';
import { ActionButton, Row, useBusy } from './controls.tsx';
import { stateLabel } from './providers.ts';

/** `onAgain`: the failed connection is gone; open the form with what it had. */
export function ConnectionRow(props: { account: Account; onAgain: (start: FormStart) => void }) {
  const { account } = props;
  const [busy, run] = useBusy();
  const problem = connectionProblem(account);
  const start = problem ? formAgain(account) : undefined;
  const drop = () => run(async () => { await rpc.call('accounts.remove', { id: account.id }); return true; });
  const remove = async () => {
    if (!problem && !(await confirm({ title: `Remove ${account.label}?`, body: removeText(account), confirmLabel: 'Remove', danger: true }))) return;
    await drop();
  };
  const again = async (form: FormStart) => {
    if (await drop()) props.onAgain(form); // a removal that failed said why; no second copy of the connection
  };
  return (
    <Row class="connection-row" label={account.label} hint={problem ? <span class="connection-problem">{problem}</span> : stateLabel(account)}>
      <span class="found-actions">
        {start && <ActionButton label="Enter again" disabled={busy} onClick={() => void again(start)} />}
        <ActionButton variant="ghost" label="Remove" busy={busy} onClick={() => void remove()} />
      </span>
    </Row>
  );
}
