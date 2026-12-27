// The connection of the pages and dashboards open in a window or on a phone (<data>/pages, <data>/plugins; 25.12.2026). They
// have no transport of their own: the app passes their calls on over its connection and marks them (protocol.ts RpcRequest
// `page`), and rpc/server.ts serves the marked ones as a client beside the app's, with its own scope, topics, running calls
// and limit. What it hears goes out marked as well, so the app hands it to its pages and does not take it for its own
// (ui/lib/rpc.ts).
// The mark only ever takes something away: it is served on the person's own window and on their phone or browser over a
// secure transport – both may make every call of the list themselves – and refused on any other session: plain LAN http,
// a colleague's device, a linked PC, an agent, the launch token.
// Owns: what a page's calls run as (PAGE_SCOPE), who may pass them on, whose eyes read what a session shows, and the marked
// way out. Never: what that scope may call and hear (security/page-calls.ts) or the fan-out of events (rpc/server.ts).
import type { ClientScope } from '../../shared/api/protocol.ts';
import { isEvent } from '../../shared/api/protocol.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import { isPersonScope } from '../security/rpc-guard.ts';
import type { RpcConnection } from './connection.ts';
import { secureScope } from './table.ts';

/** A page is an owner session that names nobody: never the person, never an agent, and a guest wherever a trusted caller is asked for. */
export const PAGE_SCOPE: ClientScope = Object.freeze({ kind: 'owner', guest: true, page: true });

/** The answer to a page's call that came over any other session. */
export const NO_PAGES_HERE: WorkforceErrorData = {
  code: 'forbidden', message: "Pages and dashboards call only from the person's own Autark: the app on this PC, or their phone over a secure connection.",
};

/** Whether this session may pass on its pages' calls. */
export const hostsPages = (scope: ClientScope): boolean => isPersonScope(scope) && secureScope(scope);

/** Whether what this session is told counts as shown to the person of this device: their own session, a page, which stands in
 *  their window, on their phone or in their browser, and a plugin's own code, which works for the person of the PC it runs on.
 *  It decides only what is left out (another CEO's own chats) and gives neither of the two a right of the person. */
export const showsPerson = (scope: ClientScope): boolean => isPersonScope(scope) || isOwnCode(scope);

/** A page or a plugin's own code: shown what the person sees, except their private phone calls. */
export const isOwnCode = (scope: ClientScope): boolean => scope.kind === 'owner' && (scope.page === true || scope.plugin !== undefined);

/** The way out for the pages of one window: its connection, with every event marked. It ends with the window's (`close`), whose transport also hears the frames. */
export function pageConnection(window: RpcConnection, close: () => void): RpcConnection {
  return {
    send: (frame) => window.send(isEvent(frame) ? { ...frame, page: true } : frame),
    close,
    onMessage: () => {},
    onClose: () => {},
  };
}
