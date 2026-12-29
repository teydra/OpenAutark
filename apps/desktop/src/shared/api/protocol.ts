// Wire protocol between clients (desktop UI, PWA, linked PCs, CLI) and
// the runtime. JSON messages over a MessagePort (desktop) or WebSocket (everything else).
// Owns: envelope shapes and topic names. Never: transport details (see runtime/rpc, ui/lib/rpc).

import type { WorkforceErrorData } from '../errors.ts';

export const PROTOCOL_VERSION = 1;

/** How many topics one events.subscribe / unsubscribe call of a page names: the smallest limit a PC applies to a page
 *  (runtime/rpc/actor.ts, a person's app). A page that holds more sends them in slices (ui/lib/rpc.ts). */
export const TOPICS_PER_CALL = 40;

/**
 * identity-sync P2 (30.11.2026): the link protocol a device names in its handshake's hello and welcome (`p`;
 * the link core's shared/link/handshake.ts – the runtime's and the iPhone web app's –, Android's and iOS's PeerChannel) – 2 since the
 * identity-sync rebuild (the release after 0.3.23); a side that sends none is 1. The floor: runtime/devices/floor.ts.
 * 3 since identity-sync P8: a phone link carries the one frame set (shared/link/frames.ts) – PCs at 2 still link with
 * PCs at 3 (the floor stays 2), a phone and a PC below 3 tell each other to update. 4 since 23.1.110 (11.12.2026): a
 * synced change carries its logical time (`l`, runtime/devices/sync/apply.ts newer); PCs below 4 link only for their update (floor.ts).
 * 5 since 18.12.2026: `sync.lists` carries who decided whose a device is and who is a CEO (`assigned`), `feed.pull` whose
 * the two devices are (`who`); the floor is 5 with it. 6 since 29.12.2026: a PC finds the others over public relays; one below 6
 * still links, through our meeting server, and has to update before that server is switched off (floor.ts needsServer).
 */
export const LINK_PROTOCOL = 6;

/**
 * Fest round 22.11.2026: a page's socket hears a frame from the PC at least every 15 s (its beat, runtime/http/keepalive.ts),
 * so an open socket that heard nothing this long lost its way without an end (ui/lib/rpc.ts).
 */
export const SILENT_MS = 60_000;

/** How long a page's socket gets to open (ui/lib/rpc.ts; a phone app's link socket waits as long for its channel, pwa/phone-link.ts). */
export const OPEN_LIMIT_MS = 5_000;

export interface RpcRequest {
  id: number;
  method: string;
  params?: unknown;
  /** Set by the phone's app itself, never by its page: the page was on another display than the phone's own when it called (ClientScope side). */
  aside?: true;
  /**
   * Set by the phone's app, never by its page. 'agent': a press may belong to a current or recent agent step.
   * 'sent': a program sent a press; the PC checks its own recent phone activity (runtime/phone/adb-touch.ts).
   */
  tap?: 'agent' | 'sent';
  /** Set by the window for a call that a page of <data>/pages makes: the runtime serves it over the page's own connection (rpc/page-client.ts). */
  page?: true;
}

export interface RpcResponse {
  id: number;
  result?: unknown;
  error?: WorkforceErrorData;
}

/** Server → client push. */
export interface RpcEvent {
  event: string; // see EventMap keys
  data: unknown;
  /** It goes to the pages open in this window (RpcRequest page), not to the window itself. */
  page?: true;
}

export function isRequest(frame: unknown): frame is RpcRequest {
  return typeof frame === 'object' && frame !== null && 'method' in frame && 'id' in frame;
}
export function isResponse(frame: unknown): frame is RpcResponse {
  return typeof frame === 'object' && frame !== null && 'id' in frame && !('method' in frame);
}
export function isEvent(frame: unknown): frame is RpcEvent {
  return typeof frame === 'object' && frame !== null && 'event' in frame;
}

/**
 * Subscription topics. A client only receives events for topics it subscribed to and is
 * allowed to see (PWA/phone devices are scoped; linked PCs get peer scopes).
 *   'chats'          conversation list changes, previews, unread, working indicators
 *   'chat:<id>'      messages + streaming deltas of one conversation
 *   'tasks'          task changes (board, For-you list, chat task panels)
 *   'org'            agents, activity, spaces
 *   'providers'      accounts, usage/quotas, model catalog
 *   'system'         settings, devices, updates, pwa, theme, feedback, notifications
 *   'runs:<agentId>' run + run item stream for the agent insight view
 *   'browser:<agentId>' live view of the agent's browser (MP8, owner; joined by browser.subscribe)
 */
export type Topic = 'chats' | 'tasks' | 'org' | 'providers' | 'system' | `chat:${string}` | `runs:${string}`
  | `browser:${string}`;

/** Who is calling. Decided by the transport during the handshake, never by the client. */
export type ClientScope =
  /**
   * Desktop window / local CLI with the launch token: full access. `main` and `desktop` mark the two trusted
   * Electron port types (entry-electron); a bearer token does not mark either port.
   * B-085: `agentId` – an agent's own `wf` (Hello `agent`, checked by http/ws.ts): its chat lines are that agent's.
   * Sicher-Runde 19.11.2026 (FX1): `person` marks the person themselves – the desktop window's and main's own ports
   * (entry-electron) and the person token, which lives only in memory (headless CLI: its stdout; never a file). The
   * launch token of `<data>/runtime.json` – what `wf` and any shell on this PC can read – is owner scope without
   * `person`: it names nobody, and the person's own methods refuse it (security/rpc-guard.ts).
   * `guest` – an agent that is not proven to be this company's own in its own turn (a linked PC's, another company's),
   * calling through settings.change: never a local agent where one is required (rpc-guard.ts requireTrustAgreementActor);
   * `agentName` is its name for the person's question, since this company's list does not hold it.
   * 25.12.2026: `page` – a page of <data>/pages, over its own connection beside the window's (rpc/page-client.ts). It names
   * nobody and is a guest too, so it has what is open to every owner session and what the security switches leave open.
   * 25.12.2026: `plugin` – the own code of the plugin with this id, over its process's pipe (runtime/plugins/host/process.ts). It
   * names nobody and is a guest too: never the person, never a trusted caller (rpc-guard.ts).
   */
  | { kind: 'owner'; main?: true; desktop?: true; person?: true; agentId?: string; guest?: true; agentName?: string; page?: true; plugin?: string }
  /**
   * PWA / phone of the owner: every paired device is the owner's, all the same (Einfach-Runde 2: no narrower tokens).
   * `secure` is set by the transport: true for loopback (incl. the local `tailscale serve` https proxy) and tailnet peers
   * that reached this PC's tailnet address; absent or false on plain LAN http.
   * `aside` (23.12.2026) – this one call came from the app on another display than the phone's own, for example an agent's
   * second screen (docs/PHONE_SECOND_SCREEN.md): all the device may do, but no click for paid use (security/person-click.ts), and a chat shown there is not read by the person (rpc/handlers/chats.ts).
   * `agentTap` (26.12.2026) – on the phone's own screen a person-only confirmation may need a retry during or just after an
   * agent step (security/person-click.ts). Reading a chat on that screen still marks it as read.
   */
  | { kind: 'device'; deviceId: string; secure?: boolean; aside?: true; agentTap?: true }
  | { kind: 'peer'; deviceId: string } // linked PC runtime
  | { kind: 'agent'; agentId: string; runId: string } // MCP lease of a running agent
  /**
   * F-52: a person of the organisation (not the owner) on one of their devices; `secure` as for devices (runtime/people).
   * F13: `role` – the person's role (shared/model/people.ts PersonRole) when the token was checked ('ceo' opens the CEO's
   * methods; absent = 'member'). identity-sync P8: a phone's link carries no token – its scope comes from its row (runtime/devices/phones);
   * `tokenId` then is absent and the device row's life decides (people/service.ts isLive).
   */
  | { kind: 'person'; personId: string; deviceId: string; tokenId?: string; secure?: boolean; role?: 'member' | 'ceo'; aside?: true; agentTap?: true };

/** First frame on a WebSocket connection. */
export interface Hello {
  protocol: number;
  token: string; // launch token, device token or peer session token
  client: 'desktop' | 'pwa' | 'peer' | 'cli';
  deviceName?: string;
  /** B-085: the agent an owner-token client runs for (its AGENT_ENV); http/ws.ts takes it only for a live agent. */
  agent?: string;
  /** Sicher-Runde 19.11.2026: that agent's proof (its AGENT_PROOF_ENV, runtime/security/agent-proof.ts); without it no agent. */
  proof?: string;
}

/** B-085: the env variable that names the agent whose process it is (engines/wf-shim.ts sets it, wf-cli/discover.ts reads it). */
export const AGENT_ENV = 'AUTARK_AGENT';
/** Sicher-Runde 19.11.2026: the env variable beside AGENT_ENV with the runtime's proof for that agent. */
export const AGENT_PROOF_ENV = 'AUTARK_AGENT_PROOF';
