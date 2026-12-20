// A leftover member of an older chat: an outside contact ('ext:…' id) from before the Telegram bridge and external agents
// were removed. Its lines still read as a person's; nothing connects new ones.
// Owns: the label of such a member. Never: behaviour.

/** The label an 'ext:' id ends with ('ext:tg:42:Ana (Telegram)' → "Ana (Telegram)"); undefined for other ids or none. */
export function externalName(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  return memberId.split(':').pop()?.trim() || undefined;
}

/** An 'ext:' id's parts: 'ext:<channel>:<id>:<label>', or 'ext:<channel>:<label>' whose id is its label. */
export function externalIds(memberId: string): { channel: string; id: string } | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const [, channel = '', ...rest] = memberId.split(':');
  return { channel, id: (rest.length > 1 ? rest.slice(0, -1) : rest).join(':') };
}

/** How tools and the prompt name an 'ext:' member: "<label> (external contact)"; undefined for other ids. */
export function externalMemberLabel(memberId: string): string | undefined {
  if (!memberId.startsWith('ext:')) return undefined;
  const label = externalName(memberId);
  return label ? `${label} (external contact)` : 'External contact';
}