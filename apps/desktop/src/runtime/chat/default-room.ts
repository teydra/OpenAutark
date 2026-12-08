// Owns: creation of the default room; not room membership or call transport.
// A stable id makes independently started PCs converge on the same company room.
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { ChatServiceImpl } from './service.ts';

export const DEFAULT_ROOM_ID = 'ch_default_company_room';

export function ensureDefaultRoom(chats: ChatServiceImpl): void {
  if (chats.get(DEFAULT_ROOM_ID)) return;
  chats.create({ id: DEFAULT_ROOM_ID, title: 'Company room', agentIds: [], createdBy: SYSTEM_ID,
    settings: { room: true, defaultRoom: true } });
}
