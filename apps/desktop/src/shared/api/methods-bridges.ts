// RPC contract part: chat bridges (a chat mirrored to Telegram) and the Telegram owner link.
// Handlers: runtime/rpc/handlers/bridges.ts.
// Merged into Methods by module augmentation (split from methods.ts by area, 23.10.).
// Owns: these method shapes. Never: behaviour.

import type { Bridge } from '../model/bridges.ts';

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- chat bridges (added by R4 contracts)
    'bridges.list': { params: { conversationId?: string } | void; result: Bridge[] };
    'bridges.disconnect': { params: { id: string }; result: { ok: true } };

    // ----------------------------------------------------------------- Telegram owner link (added by C9; owner only)
  }
}

export {};
