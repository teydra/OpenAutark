// The meeting a new company starts with: made once, when its setup is done (onboarding/service.ts; for a company that lives
// only on a phone at its first start, remote/own-company.ts), with everyone in the
// company invited (chat/everyone.ts) and no agent. From then on it is a meeting like any other – renamed, changed, archived,
// deleted for good; its name and its id carry no rule. The id is fixed only so that PCs set up apart, and apps up to
// 0.3.76-beta.2, which make this row at every start, meet in one meeting instead of two (devices/sync/deleted-chats.ts).
// Owns: making it. Never: makes it again, or on a PC that joins a company.

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';

export const COMPANY_ROOM_ID = 'ch_default_company_room';

/** It is here, or was and is deleted. */
export function hadCompanyRoom(s: Pick<RuntimeServices, 'db' | 'chats'>): boolean {
  return Boolean(s.chats.get(COMPANY_ROOM_ID) || s.db.get("SELECT 1 FROM feed WHERE kind = 'conversations' AND id = ?", [COMPANY_ROOM_ID]));
}

/** At the end of a company's first setup; nothing when it had one. */
export function createCompanyRoom(s: Pick<RuntimeServices, 'db' | 'chats'>): void {
  if (hadCompanyRoom(s)) return;
  s.chats.create({ id: COMPANY_ROOM_ID, title: 'Company room', agentIds: [], createdBy: SYSTEM_ID, settings: { room: true, everyone: true } });
}
