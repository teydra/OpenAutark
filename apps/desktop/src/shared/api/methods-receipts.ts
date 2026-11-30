// RPC contract part: the delivery receipts of chat lines (identity-sync P6; handler runtime/rpc/handlers/receipts.ts,
// the reading runtime/devices/sync/receipts.ts) – a line is on a device when that device's version vector holds the
// stamp of its newest change. Merged into Methods by module augmentation.
// Owns: this method shape. Never: behaviour.

declare module '../api/methods.ts' {
  interface Methods {
    /**
     * Per line of `ids` (at most 200, lines of that chat): the other devices that hold it (their names) and the chat's
     * members whose device holds it (an agent where it runs, a person on any of their devices). A line this device does
     * not know as synced is left out.
     */
    'messages.receipts': { params: { conversationId: string; ids: string[] }; result: Record<string, { on: string[]; members: string[] }> };
  }
}

declare module './events.ts' {
  interface EventMap {
    /** identity-sync P6: a device's version vector grew on this device – the chat's ticks read their receipts again. Topic: system. */
    'sync.seen': Record<string, never>;
  }
}

export {};
