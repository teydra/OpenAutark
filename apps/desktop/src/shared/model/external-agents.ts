// External agents as chat participants (C8): the plain-data rules shared by runtime and UI – the
// member id ('ext:api:<key>:<label>', the label being the last segment every renderer shows), how
// agents and tools name an 'ext:' member, the `/ws` address an external agent uses (this PC's loopback – the runtime
// answers only on this computer, http/server.ts) and the RPC shape of
// chats.connectExternal, merged into Methods by module augmentation because api/methods.ts is at
// its size limit (it can move there unchanged). B-050 K8 (e): a sender behind a connector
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

/** chats.connectExternal: the new member, its token – handed out this once, stored only as a hash – and the `/ws` address it uses. */
export interface ExternalAgentToken {
  memberId: string;
  token: string;
  /** This PC's `/ws` on its loopback (ws://127.0.0.1:<port>/ws): the runtime answers only on this computer. */
  url: string;
}

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * C8 ('manage' on a secure transport): an external agent joins the chat as a member; its token is shown once.
     * B-050 K8 (e): `trusted` – this connector may post important messages (default: untrusted, normal or silent only).
     */
    'chats.connectExternal': { params: { conversationId: string; name: string; trusted?: boolean }; result: ExternalAgentToken };
  }
}
