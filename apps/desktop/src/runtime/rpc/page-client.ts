// The connection of the pages open in a window (<data>/pages, 25.12.2026). They have no transport of their own: the window
// passes their calls on over its connection and marks them (protocol.ts RpcRequest `page`), and rpc/server.ts serves the
// marked ones as a client beside the window's, with its own scope, topics, running calls and limit. What it hears goes out
// marked as well, so the window hands it to its pages and does not take it for its own (ui/lib/rpc.ts).
// The mark only ever takes something away: it is served on the person's own owner session alone, and refused on any other –
// a paired phone or browser, a linked PC, an agent, the launch token.
// Owns: what a page's calls run as (PAGE_SCOPE), who may pass them on, whose eyes read what it shows, and the marked way out.
// Never: what that scope may call and hear (security/page-calls.ts) or the fan-out of events (rpc/server.ts).
import type { ClientScope } from '../../shared/api/protocol.ts';
import { isEvent } from '../../shared/api/protocol.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import { isPersonScope } from '../security/rpc-guard.ts';
import type { RpcConnection } from './connection.ts';

/** A page is an owner session that names nobody: never the person, never an agent, and a guest wherever a trusted caller is asked for. */
export const PAGE_SCOPE: ClientScope = Object.freeze({ kind: 'owner', guest: true, page: true });

/** The answer to a page's call that came over any other session than the person's own window. */
export const NO_PAGES_HERE: WorkforceErrorData = { code: 'forbidden', message: "Pages call only from Autark's window on this PC." };

/** Whether this session may pass on its pages' calls. */
export const hostsPages = (scope: ClientScope): boolean => scope.kind === 'owner' && isPersonScope(scope);

/** Whether what this session is told is read by the person of this device: their own session, and a page, which stands in their
 *  window. It decides only what is left out (another CEO's own chats) and gives a page no right of the person. */
export const showsPerson = (scope: ClientScope): boolean => isPersonScope(scope) || (scope.kind === 'owner' && scope.page === true);

/** The way out for the pages of one window: its connection, with every event marked. It ends with the window's (`close`), whose transport also hears the frames. */
export function pageConnection(window: RpcConnection, close: () => void): RpcConnection {
  return {
    send: (frame) => window.send(isEvent(frame) ? { ...frame, page: true } : frame),
    close,
    onMessage: () => {},
    onClose: () => {},
  };
}