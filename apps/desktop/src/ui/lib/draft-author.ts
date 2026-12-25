// The author of this page's drafts and recordings. One company per origin; paired devices share
// the owner's drafts. A cached author can keep working offline but cannot speak for a new connection.
// Owns: the local namespace and whether it is safe to send now. Never: opens a link or queues a call.

import { platform } from './platform.ts';
import { rpc } from './rpc.ts';
import { negotiated, session } from './session.ts';

/** Reactive. No identity yet: no persistent keys. */
export function localAuthor(): string {
  const here = session.value;
  if (here ? here.kind !== 'person' : platform === 'desktop') return 'owner';
  return here?.person?.id ? 'person:' + encodeURIComponent(here.person.id) : '';
}

/** Even on desktop a call made before the handshake may go out under another identity. */
export function authorConnected(): boolean {
  return rpc.status.peek() === 'open' && !!negotiated.peek() && negotiated.peek() === session.peek();
}

/** Check at the point of dispatch, after reading the bytes and again for every chunk. */
export function checkAuthor(author: string): void {
  if (!author || author !== localAuthor() || !authorConnected()) throw new Error('Reconnect to upload the recording.');
}
