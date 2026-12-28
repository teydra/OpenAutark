// Which account a passkey sign-in in a website tab uses when the site names none ("Sign in with a passkey"): Electron
// refuses such a request unless the app answers 'select-webauthn-account'. One account is taken as it is; with several
// the person picks in a box. On Windows the system's own passkey window has asked already, and the event never comes.
// Owns: that answer, given once per request. Never: when a site may ask at all (preload/site-passkeys.ts), or the box's window.

import type { Session, WebAuthnAccount } from 'electron';
import type { BoxSpec } from './box-in-window.ts';

/** What the person reads for an account; a security key may keep its names to itself. */
function accountName({ name, displayName }: WebAuthnAccount, index: number): string {
  const main = name || displayName || `Account ${index + 1}`;
  return displayName && displayName !== main ? `${main} (${displayName})` : main;
}

/** One button per account, one under the other, and Cancel below them. */
export function accountBox(site: string, accounts: readonly WebAuthnAccount[]): BoxSpec {
  return {
    message: `Sign in to ${site}`,
    detail: 'There is more than one passkey for this site. Which account do you want to use?',
    buttons: [...accounts.map(accountName), 'Cancel'],
    defaultId: -1, // a security key touched once more types a code and Enter: that must pick nobody
    cancelId: accounts.length, stacked: true,
  };
}

/** `ask` shows a box and gives the index of the button clicked (box-window.ts askInBox). */
export function answerPasskeyAccounts(session: Session, ask: (box: BoxSpec) => Promise<number>): void {
  session.on('select-webauthn-account', (_event, { relyingPartyId, accounts }, callback) => {
    if (accounts.length < 2) { callback(accounts[0]?.credentialId); return; }
    // No account (Cancel, or a box that could not show) refuses the request; without any answer the site would wait.
    void ask(accountBox(relyingPartyId, accounts)).then((index) => accounts[index]?.credentialId, () => undefined).then((id) => callback(id));
  });
}
