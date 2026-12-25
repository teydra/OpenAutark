// Avatars: agent identity (never a provider logo) and the human (a chat's image: chat-face.tsx ChatFace, B-050 K9).
// Palette index 0..5 maps to the Codex-like palette in styles/tokens.css (--av-<n>-bg/fg).
// Agents with generated initials are drawn from `agentLooks` (shared/text/avatar-looks.ts):
// free colors by creation order and a second letter when initials collide.
// B-041 §8 – humans and AI at first sight: people are round, agents a rounded square (`agent`,
// also for image and emoji avatars, base.css 30 %); the working ring is one for every shape (base.css
// `.avatar.working`: a calm ring inside the avatar's own box, in its shape – never a moving arc, which
// read as a stray bracket round a square, and never past the box), the status dot stays the callers'. AgentAvatar
// decides by id: an agent, else a person ('human', 'per_…', on a person's device 'owner') is round, and a
// plugin is its icon on a quiet square, never initials (lib/plugin-author.ts).
// Owns: avatar rendering incl. the working ring and the shape. Never: decides who is "working" –
// callers pass real activity only; never alters image or emoji avatars.

import type { ComponentChildren } from 'preact';
import { computed } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { Avatar as AvatarModel } from '../../shared/model/org.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { externalName } from '../../shared/model/external-contacts.ts';
import { PluginIcon } from '../plugins/PluginIcon.tsx';
import { personLabel } from './chat-naming.ts';
import { pluginBy, pluginLabel } from './plugin-author.ts';
import { avatarInitials, distinctLooks } from '../../shared/text/avatar-looks.ts';
import { appCard } from './app-card.ts';
import { usePictureUrl } from './files.ts';
import { agents, knownAgentMap, settings } from './store.ts';
import { peopleMap } from './people.ts';
import { selfIdentity } from './self-identity.ts';

/** Distinct look (text + palette color) of every agent with an initials avatar, by agent id. */
export const agentLooks = computed(() => distinctLooks(agents.value));

/** Stable palette index from an id (used when an avatar has no explicit color). */
export function paletteIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return Math.abs(hash) % 6;
}

export interface AvatarProps {
  name: string;
  avatar?: AvatarModel;
  seed?: string;
  size?: number;
  working?: boolean;
  /** An AI agent: drawn as a rounded square (people and chats stay round). */
  agent?: boolean;
  onClick?: (event: MouseEvent) => void;
  title?: string;
  class?: string;
  /** Who it is is not known yet (the settings not loaded): an empty, neutral place instead of a stand-in's initials. */
  pending?: boolean;
  /** A small picture this device holds of the same one (lib/app-card.ts): drawn while the picture is not here or, with `pending`, not known yet. */
  standIn?: string;
  /** Drawn in place of picture and initials (a plugin's icon). */
  icon?: ComponentChildren;
}

/** How long a picture still loading keeps its place empty before the initials stand in (a picture that does not come). */
const PICTURE_WAIT_MS = 6000;

/** Whether `key` has been waited for `ms` (a new key starts again; none: never waited). */
function useWaited(key: string | null, ms: number): boolean {
  const [waited, setWaited] = useState<string | null>(null);
  useEffect(() => {
    if (!key) return undefined;
    const timer = setTimeout(() => setWaited(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return key !== null && waited === key;
}

export function Avatar(props: AvatarProps) {
  const size = props.size ?? 28;
  const avatar = props.avatar;
  // `seed` is the agent id for agent avatars (chat ids never match an agent).
  const look = props.seed && (!avatar || avatar.kind === 'initials') ? agentLooks.value.get(props.seed) : undefined;
  const color = look?.color ?? avatar?.color ?? paletteIndex(props.seed ?? props.name);
  const fileId = avatar?.kind === 'image' ? avatar.value : null;
  const loaded = usePictureUrl(fileId);
  const image = loaded ?? (fileId !== null || props.pending ? props.standIn ?? null : null);
  // Stanislaus 21.12.2026: no coloured initials flash before a picture – its place stays empty while it loads (or, with
  // `pending`, while the caller does not know yet who it is); initials only for a picture that does not come.
  const gaveUp = useWaited(image ? null : fileId, PICTURE_WAIT_MS);
  const unknownTooLong = useWaited(props.pending ? 'pending' : null, PICTURE_WAIT_MS); // review 907: settings that do not come leave no empty place forever
  const pending = !image && ((props.pending === true && !unknownTooLong) || (fileId !== null && !gaveUp));
  const content = props.icon ? props.icon
    : image ? <img src={image} alt="" />
    : pending ? null
    : avatar?.kind === 'emoji' ? <span class="avatar-emoji">{avatar.value}</span>
    : <span>{look?.text ?? (avatar?.kind === 'initials' && avatar.value ? avatar.value.slice(0, 2) : avatarInitials(props.name))}</span>;
  const style = { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.34))}px` };
  const className = `avatar${props.agent ? ' agent' : ''}${props.working ? ' working' : ''}${props.class ? ` ${props.class}` : ''}${pending ? ' pending' : ''}`;
  const label = props.title ?? (props.working ? `${props.name} is working` : props.name);
  if (props.onClick) {
    return (
      <button type="button" class={className} data-color={color} style={style} title={label} aria-label={label}
        onClick={(event) => { event.stopPropagation(); props.onClick!(event as unknown as MouseEvent); }}>
        {content}
      </button>
    );
  }
  return <span class={className} data-color={color} style={style} title={label} role="img" aria-label={label}>{content}</span>;
}

/** Avatar of an agent by id (falls back to initials for removed agents); people's ids draw them round. */
export function AgentAvatar(props: { agentId: string; size?: number; working?: boolean; onClick?: (event: MouseEvent) => void }) {
  if (props.agentId === 'human') return <HumanAvatar size={props.size} onClick={props.onClick} />; // the caller: the profile button's identity
  const agent = knownAgentMap.value.get(props.agentId); // an archived agent keeps its name and picture in its old chats
  const person = agent ? undefined : peopleMap.value.get(props.agentId); // F-52: a person of the organisation
  if (person) return <Avatar name={person.name} avatar={person.avatar.value ? person.avatar : undefined} seed={props.agentId} size={props.size} onClick={props.onClick} class="human" />;
  const plugin = agent ? undefined : pluginBy(props.agentId);
  if (plugin) {
    return <Avatar name={plugin.title} title={pluginLabel(props.agentId)} size={props.size} onClick={props.onClick} class="plugin"
      icon={<PluginIcon plugin={{ icon: plugin.icon }} size={Math.round((props.size ?? 28) * 0.62)} />} />;
  }
  // A person not loaded here, or an outside contact: round like a person, named for screen readers (task 1.1.9).
  if (!agent && (isHumanActor(props.agentId) || props.agentId.startsWith('ext:'))) {
    return <Avatar name={externalName(props.agentId) ?? '?'} title={personLabel(props.agentId)} seed={props.agentId} size={props.size} onClick={props.onClick} class="human" />;
  }
  return <Avatar name={agent?.name ?? '?'} avatar={agent?.avatar} seed={props.agentId} size={props.size} working={props.working} onClick={props.onClick} agent />;
}

/** The human's own bubble – the caller's identity (lib/self-identity.ts: profile photo, else initials). */
export function HumanAvatar(props: { size?: number; onClick?: (event: MouseEvent) => void }) {
  const self = selfIdentity(settings.value?.profile, peopleMap.value.get('human'));
  // Before the settings came, "You" in yellow would stand where the person's own picture belongs (Stanislaus 21.12.2026).
  // The phone app holds the own picture too: it stands in then, and for a picture that does not load (22.12.2026).
  const held = appCard.value;
  return <Avatar name={(!settings.value && held?.person) || self.name} avatar={self.avatar} size={props.size} onClick={props.onClick} class="human" pending={!settings.value} standIn={held?.avatar} />;
}

/** CEO 17.12.2026: the company's own logo (profile.logoFileId), a rounded square; its first letter while it has none. */
export function CompanyLogo(props: { size?: number }) {
  const profile = settings.value?.profile;
  const held = appCard.value;
  const name = profile?.company?.trim() || (!settings.value && held?.name) || 'Company';
  return <Avatar name={name} avatar={profile?.logoFileId ? { kind: 'image', value: profile.logoFileId } : undefined} size={props.size} agent class="company-logo" pending={!settings.value} standIn={held?.logo} />;
}

/** Agent members of a chat (active only). */
export function agentMembers(chat: ConversationSummary): string[] {
  return chat.members.filter((member) => member.kind === 'agent' && !member.leftAt).map((member) => member.memberId);
}
