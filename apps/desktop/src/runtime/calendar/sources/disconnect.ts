// A revoked Google sign-in seen by either client (`source-disconnected`, DESIGN "Disconnect"): the cached entries of that
// connection, what reading it kept and its stored sign-in go; the connection stays and asks for a new sign-in. Remove
// deletes the connection itself (index.ts).
// Owns: this one deletion. Never: the provider's own events.

import type { SourceRows } from './apply.ts';
import type { SourcesRepo } from './repo.ts';
import type { TokenVault } from './vault.ts';

export async function dropSignIn(d: { repo: SourcesRepo; rows: SourceRows; vault: TokenVault }, sourceId: string): Promise<void> {
  const record = d.repo.get(sourceId);
  if (record?.kind !== 'google') return;
  d.rows.clear(record);
  d.repo.forgetReads(sourceId);
  if (record.secretId) await d.vault.delete(record.secretId);
}
