// Owns: the persistent wipe intent and fail-closed eligibility for offline reads.
// Shared by the refusal handler and the local store. The wipe intent belongs to the origin, not to one token.
export const ACCOUNT_KEY = 'wf.account';
export const WIPE_KEY = 'wf.wipePending';

export function offlineStorageReady(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const account = storage?.getItem(ACCOUNT_KEY);
    return !!account && (account === 'owner' || /^person:.+$/.test(account)) && storage?.getItem(WIPE_KEY) === null && storage?.getItem('wf.revoked') === null;
  } catch { return false; }
}

/** Before replacing credentials, make the old origin's data ineligible for offline restoration. */
export function storePairedToken(storage: Storage, token: string): void {
  if (storage.getItem('wf.token') !== token) storage.setItem(WIPE_KEY, 'account');
  storage.setItem('wf.token', token);
}
