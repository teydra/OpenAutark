// External agents as chat participants (C8): the plain-data rules shared by runtime and UI – the
// member id ('ext:api:<key>:<label>', the label being the last segment every renderer shows), how
// agents and tools name an 'ext:' member, which `/ws` addresses an external agent can use (from
// this PC always; from another machine over the tailnet or the
// https address – http/ws.ts and bridges/external-agents.ts enforce it) and the RPC shape of
// chats.connectExternal, merged into Methods by module augmentation because api/methods.ts is at
// its size limit (it can move there unchanged). Punkt 7 (Konrad 28.11.2026): the call switch per connector
// (chats.allowExternalCalls, chats.externalCallers) and the connector's calls.ring, merged the same way. B-050 K8 (e): a sender behind a connector
// ('ext:api:<key>:<sender hash>:<label>', five segments) is an outside contact, not an external agent.
// Owns: those shapes and rules. Never: behaviour (runtime/bridges/external-agents.ts connects,
// authenticates and revokes; ui/chat/details/Members.tsx shows them).

/** Member ids of external agents start so; Telegram contacts are 'ext:tg:…'. */
export const EXTERNAL_AGENT_PREFIX = 'ext:api:';

const segments = (memberId: string): number => memberId.split(':').length;

/** True for a member id of an external agent: 'ext:api:<key>:<label>' (exactly four segments – a sender behind a connector is not one). */
export function isExternalAgent(memberId: string | undefined): boolean {
  return typeof memberId === 'string' && memberId.startsWith(EXTERNAL_AGENT_PREFIX) && segments(memberId) === 4;
}

/** The label of an external agent's member id – its last segment. */
export function externalAgentName(memberId: string): string {
  return memberId.split(':').pop()?.trim() || 'External-agent';
}

/**
 * How agents, tools and the prompt name an 'ext:' member: "<label> (external agent)" for an
 * external agent, "<label> (external contact)" for a bridged contact; undefined for other ids.
 */
export function externalMemberLabel(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = memberId.split(':').pop()?.trim();
  if (isExternalAgent(memberId)) return `${label || 'External agent'} (external agent)`;
  return label ? `${label} (external contact)` : 'External contact';
}

const LOCAL_HOST = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|\[::1\])$/i;
const TAILNET_HOST = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;

/**
 * The `/ws` addresses an external agent can use, from the PC's reachable URLs (pwa.state): this
 * PC's own address always, the https address and tailnet addresses while `enabled` (always true
 * since B-078 D5, which removed the phone switch; an older PC can still report false), plain LAN
 * addresses never (the token travels in every Hello).
 */
export function externalSocketUrls(state: { enabled: boolean; urls: readonly string[] }): string[] {
  const out = new Set<string>();
  for (const url of state.urls) {
    const parsed = /^(https?):\/\/([^/?#\s]+)/i.exec(url);
    if (!parsed) continue;
    const https = parsed[1].toLowerCase() === 'https';
    const host = parsed[2];
    const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.replace(/:\d+$/, '');
    if (!LOCAL_HOST.test(hostname) && !(state.enabled && (https || TAILNET_HOST.test(hostname)))) continue;
    out.add(`${https ? 'wss' : 'ws'}://${host}/ws`);
  }
  return [...out];
}

/** chats.connectExternal: the new member and its token – handed out this once, stored only as a hash. */
export interface ExternalAgentToken {
  memberId: string;
  token: string;
}

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * C8 ('manage' on a secure transport): an external agent joins the chat as a member; its token is shown once.
     * B-050 K8 (e): `trusted` – this connector may post important messages (default: untrusted, normal or silent only).
     */
    'chats.connectExternal': { params: { conversationId: string; name: string; trusted?: boolean }; result: ExternalAgentToken };
    /**
     * Punkt 7 ('manage' on a secure transport; the person's own step in every mode, never an agent's wf): lets this external
     * agent ring the person from outside (calls.ring), or takes that back. Off until the person switches it on.
     */
    'chats.allowExternalCalls': { params: { conversationId: string; memberId: string; allow: boolean }; result: { memberId: string; allowed: boolean } };
    /** Punkt 7: the external agents of the chat the person allowed to ring them. */
    'chats.externalCallers': { params: { conversationId: string }; result: { allowed: string[] } };
    /**
     * Punkt 7, for a chat's connector (its token over POST /rpc or /ws): rings the person in its own chat in the voice of the
     * chat's agent – only after chats.allowExternalCalls; at most one call every 5 minutes, 3 an hour, 10 a day, none for an
     * hour after a decline (rate_limited with retryAfterMs). `why` (≤ 200 characters) shows with its name and is outside data
     * to agents. A call already ringing or running in the chat comes back as `already`.
     */
    'calls.ring': { params: { conversationId: string; why: string }; result: { ok: true; callId: string; until?: string; already?: 'ringing' | 'running' } };
  }
}
