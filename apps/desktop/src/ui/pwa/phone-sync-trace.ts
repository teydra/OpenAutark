// The Android debug bridge only forwards a tag on explicitly traced sync calls.
// Console is a second diagnostic path: these stages can be seen even if the reply MessagePort is broken.
type Stage = 'pwa-receive' | 'pwa-socket-closed' | 'pwa-handler-start' | 'pwa-handler-end'
  | 'pwa-no-handler' | 'pwa-reply-post' | 'pwa-reply-skip';

export function phoneSyncTag(frame: object): string | undefined {
  const tag = (frame as { phoneSyncTrace?: unknown } | null)?.phoneSyncTrace;
  return typeof tag === 'string' && tag.length === 32 && /^[0-9a-f]{32}$/.test(tag) ? tag : undefined;
}

export function phoneSyncStage(tag: string | undefined, stage: Stage): void {
  if (!tag) return;
  try { console.info(`phone-sync-pwa ${tag} ${stage} pwa-ms=${Math.round(performance.now())}`); }
  catch { /* a diagnostic is not part of delivery */ }
}
