// Owns: the persistent wipe intent and fail-closed eligibility for offline reads.
// Shared by the refusal handler and the local store. The wipe intent belongs to the origin, not to one token.
export const ACCOUNT_KEY = 'wf.account';
export const WIPE_KEY = 'wf.wipePending';

/**
 * The account mark of a connection whose PC names no account (an older PC): this prefix and the fingerprint of the device
 * token (lib/rpc-token.ts connectionMark). A token belongs to one account, so another token counts as another account.
 * This mark never opens the storage: nothing is kept or restored, unsent lines wait in this page's memory only.
 */
export const UNNAMED_ACCOUNT = 'unnamed:';

function settled(storage: Pick<Storage, 'getItem'> | null, fits: (account: string) => boolean): boolean {
  try {
    const account = storage?.getItem(ACCOUNT_KEY);
    return !!account && fits(account) && storage?.getItem(WIPE_KEY) === null && storage?.getItem('wf.revoked') === null;
  } catch { return false; }
}

export function offlineStorageReady(storage: Pick<Storage, 'getItem'> | null): boolean {
  return settled(storage, (account) => account === 'owner' || /^person:.+$/.test(account));
}

/** The old data was wiped and the PC names no account: this page works from memory and keeps nothing on the device. */
export function memoryOnly(storage: Pick<Storage, 'getItem'> | null): boolean {
  return settled(storage, (account) => account.startsWith(UNNAMED_ACCOUNT));
}

/** Before replacing credentials, make the old origin's data ineligible for offline restoration. */
export function storePairedToken(storage: Storage, token: string): void {
  if (storage.getItem('wf.token') !== token) storage.setItem(WIPE_KEY, 'account');
  storage.setItem('wf.token', token);
}
