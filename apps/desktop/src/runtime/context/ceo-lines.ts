// Two CEOs: read a stored "human" as the owner of their 1:1, or in a group by the device they wrote on.
// Message ids (chat/message-repo.ts) are not device stamps. Only meta.device says where the line came from.
// Owns: one snapshot per render or tool answer. Never: guesses an unknown owner, or changes the stored row.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, Member, Message } from '../../shared/model/chat.ts';
import { ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { writingDevice } from './user-device.ts';
import type { UserEntry } from '../numbers/types.ts';

type Context = { services: RuntimeServices };
export type Author = Pick<Message, 'authorId' | 'authorKind'> & Partial<Pick<Message, 'conversationId' | 'createdAt' | 'meta'>>;
interface Snapshot {
  own: OwnChats;
  rooms: Map<string, { owner: UserEntry | undefined; group: boolean }>;
}
const snapshots = new WeakMap<Context, Snapshot | null>();

function snapshot(ctx: Context): Snapshot | null {
  const found = snapshots.get(ctx);
  if (found !== undefined) return found;
  let next: Snapshot | null = null;
  try {
    const own = ownChats(ctx.services);
    if (own?.several) next = { own, rooms: new Map() };
  } catch { /* numbers not wired */ }
  snapshots.set(ctx, next);
  return next;
}

/** The title of a pair follows its owner too. Chat tools already have the chat and its members in hand. */
export function chatOwner(ctx: Context, chat: Conversation, members: readonly Member[]): UserEntry | undefined {
  const view = snapshot(ctx);
  if (!view) return undefined;
  const ref = view.own.of(chat, members);
  return view.own.ceos.find((user) => user.ref === ref);
}

/** Without a line, the CEO who names the 1:1. In a group only the writer of an actual line can be named. */
export function chatCeo(ctx: Context, id: string, line?: Author): UserEntry | undefined {
  const view = snapshot(ctx);
  if (!view) return undefined;
  const { own, rooms } = view;
  let room = rooms.get(id);
  if (!room) {
    const chat = ctx.services.chats.get(id);
    const members = chat ? ctx.services.chats.members(id).filter((member) => !member.leftAt && member.kind !== 'external') : [];
    room = { owner: chat && chatOwner(ctx, chat, members), group: members.length > 2 };
    rooms.set(id, room);
  }
  const key = line?.meta?.device;
  if (!room.group || !key || typeof key !== 'string' || line?.createdAt === undefined) return room.owner;
  const device = writingDevice(ctx, key);
  const ref = device === undefined ? undefined : own.ceoOn(device, line.createdAt);
  return own.ceos.find((user) => user.ref === ref);
}

export function lineCeo(ctx: Context, line: Author): UserEntry | undefined {
  if (line.authorKind !== 'human' || !line.conversationId || line.meta?.imported) return undefined;
  if (line.authorId === HUMAN_ID) return chatCeo(ctx, line.conversationId, line);
  return snapshot(ctx)?.own.ceos.find((user) => user.ref === line.authorId);
}
