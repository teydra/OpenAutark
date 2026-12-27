// Two CEOs: read a stored "human" as the owner of their 1:1, or in a group by the device they wrote on.
// Message ids (chat/message-repo.ts) are not device stamps. Only meta.device says where the line came from.
// Owns: one snapshot per render or tool answer. Never: guesses an unknown owner, or changes the stored row.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { Conversation, Member, Message } from '../../shared/model/chat.ts';
import { firstCeoSeated, ownChats, type OwnChats } from '../chat/own-pair.ts';
import type { RuntimeServices } from '../contracts.ts';
import { writingDevice } from './user-device.ts';
import type { UserEntry } from '../numbers/types.ts';

type Context = { services: RuntimeServices };
export type Author = Pick<Message, 'authorId' | 'authorKind'> & Partial<Pick<Message, 'conversationId' | 'createdAt' | 'meta'>>;
interface Snapshot {
  own: OwnChats;
  rooms: Map<string, { titleCeo: UserEntry | undefined; group: boolean }>;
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

/** Whose name to show for human in a title. In groups a seat names neither the owner nor the writer. */
export function titleCeo(ctx: Context, chat: Conversation, members: readonly Member[]): UserEntry | undefined {
  const view = snapshot(ctx);
  if (!view) return undefined;
  const ref = view.own.of(chat, members) ?? (members.length > 2 && firstCeoSeated(view.own, chat, members) ? HUMAN_ID : undefined);
  return view.own.ceos.find((user) => user.ref === ref);
}

/** Without a line, the name in the title. In a group only the writing device can identify a line's author. */
export function chatCeo(ctx: Context, id: string, line?: Author): UserEntry | undefined {
  const view = snapshot(ctx);
  if (!view) return undefined;
  const { own, rooms } = view;
  let room = rooms.get(id);
  if (!room) {
    const chat = ctx.services.chats.get(id);
    const members = chat ? ctx.services.chats.members(id).filter((member) => !member.leftAt && member.kind !== 'external') : [];
    room = { titleCeo: chat && titleCeo(ctx, chat, members), group: members.length > 2 };
    rooms.set(id, room);
  }
  if (!room.group || !line) return room.titleCeo;
  const key = line.meta?.device;
  if (!key || typeof key !== 'string' || line.createdAt === undefined) return undefined;
  const device = writingDevice(ctx, key);
  const ref = device === undefined ? undefined : own.ceoOn(device, line.createdAt);
  return own.ceos.find((user) => user.ref === ref);
}

export function lineCeo(ctx: Context, line: Author): UserEntry | undefined {
  if (line.authorKind !== 'human' || !line.conversationId || line.meta?.imported) return undefined;
  if (line.authorId === HUMAN_ID) return chatCeo(ctx, line.conversationId, line);
  return snapshot(ctx)?.own.ceos.find((user) => user.ref === line.authorId);
}
