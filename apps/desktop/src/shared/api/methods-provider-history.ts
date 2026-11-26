// RPC contract part (wave 2; B-044: the Claude Code account rows of Settings › Models): the person's deletion of
// what a provider keeps of renewed native sessions, through the provider's own CLI. Handlers:
// runtime/rpc/handlers/provider-history.ts (privacy/native-history.ts). Merged into Methods by module
// augmentation. Owns: these method shapes. Never: behaviour.

declare module '../api/methods.ts' {
  interface Methods {
    /** Owner, confirm: true: deletes every Claude Code session history of one of this app's accounts (claude purge --all); its sessions start fresh. */
    'privacy.purgeProviderHistory': {
      params: { accountId: string; confirm: true };
      result: { accountId: string; label: string; purged: boolean; renewed: number; message?: string };
    };
  }
}

export {};
