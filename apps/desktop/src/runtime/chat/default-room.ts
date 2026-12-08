// Owns: the default company room – its fixed id, its creation and what keeps it (never deleted or archived, always a room,
// also when a synced row says otherwise); not room membership or call transport.
// A stable id makes independently started PCs converge on the same company room. It is created with the person and no
// agent: a call there is a call of people until an agent joins (calls/live/hub.ts opens it all the same).
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import type { ChatServiceImpl } from './service.ts';

export const DEFAULT_ROOM_ID = 'ch_default_company_room';

/** Whether `id` is the default company room (the fixed id decides, never a flag a row carries). */
export const isDefaultRoom = (id: string): boolean => id === DEFAULT_ROOM_ID;

/** A chat's settings as they must read: the default room is always a room; no other chat is the default room. */
export function roomSettings(id: string, settings: ConversationSettings): ConversationSettings {
  if (isDefaultRoom(id)) return { ...settings, room: true, defaultRoom: true };
  if (!settings.defaultRoom) return settings;
  const { defaultRoom: _not, ...rest } = settings;
  return rest;
}

/** A synced conversations row (devices/sync/tables.ts) as it may be written here: the default room stays itself. */
export function syncedRoomRow<T extends Record<string, unknown>>(row: T): T {
  const id = String(row.id);
  const raw = row.settings;
  let settings: ConversationSettings = {};
  try { settings = (typeof raw === 'string' ? JSON.parse(raw) : raw ?? {}) as ConversationSettings; } catch { settings = {}; }
  if (!isDefaultRoom(id) && !settings.defaultRoom) return row;
  const kept = roomSettings(id, settings);
  return { ...row, settings: typeof raw === 'string' || raw === undefined ? JSON.stringify(kept) : kept, ...(isDefaultRoom(id) ? { archived_at: null } : {}) };
}

export function ensureDefaultRoom(chats: ChatServiceImpl): void {
  const room = chats.get(DEFAULT_ROOM_ID);
  if (!room) {
    chats.create({ id: DEFAULT_ROOM_ID, title: 'Company room', agentIds: [], createdBy: SYSTEM_ID, settings: { room: true, defaultRoom: true } });
    return;
  }
  if (!room.settings.room || !room.settings.defaultRoom) chats.update(DEFAULT_ROOM_ID, { settings: {} }, SYSTEM_ID);
  if (room.archivedAt !== undefined) chats.unarchive(DEFAULT_ROOM_ID);
}
