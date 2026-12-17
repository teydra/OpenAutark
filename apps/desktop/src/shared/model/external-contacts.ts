// A leftover member of an older chat: an outside contact ('ext:…' id) from before the Telegram bridge and external agents
// were removed. Its lines still read as a person's; nothing connects new ones.
// Owns: the label of such a member. Never: behaviour.

/** How tools and the prompt name an 'ext:' member: "<label> (external contact)"; undefined for other ids. */
export function externalMemberLabel(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = memberId.split(':').pop()?.trim();
  return label ? `${label} (external contact)` : 'External contact';
}