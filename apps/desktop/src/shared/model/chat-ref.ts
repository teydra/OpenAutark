// A chat's number (user.device.count) can be given to another chat; its reference cannot. New chats get one at creation.
// For older chats every device derives it from the number and the moment the chat began. So devices that update
// at different times agree, and a phone knows it for the chats it stored before there were references.
// Hex, because a moved number is rewritten in every text that holds it (runtime/numbers/restamp.ts).
// Owns: how a legacy reference is made and which old line it covers. Never: which chat keeps it (runtime/chat/conversation-repo.ts).

import { hex, utf8 } from '../bytes.ts';

/** Migration 159 writes the same one in SQL. */
export const chatRefOf = (id: string, createdAt: number): string => `${createdAt}_${hex(utf8(id))}`;

/**
 * Whether a line stored without a reference belongs to the chat `ref` at number `id`: only while that chat still stands at
 * the number it began with, and only a line that is no older than the chat. What the chat there before left behind is older.
 */
export function coversLine(ref: string, id: string, createdAt: number): boolean {
  const began = Number.parseInt(ref, 10);
  return createdAt >= began && ref === chatRefOf(id, began);
}