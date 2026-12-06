// The Android debug bridge only forwards a tag on explicitly traced sync calls.
// Console is a second diagnostic path: these stages can be seen even if the reply MessagePort is broken.
// Owns: tagged PWA handler/port diagnostics only. Never logs a frame or payload.
import type { CallFrame } from '../../shared/link/frames.ts';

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

/** The opt-in wrapper; an untagged call goes to the ordinary handler without a diagnostic closure or clock read. */
export function tracePhoneHandler(call: CallFrame, write: (frame: unknown) => void, handler?: (params: unknown) => Promise<unknown>): boolean {
  const tag = phoneSyncTag(call);
  if (!tag) return false;
  const answer = (frame: object) => {
    try { write({ ...frame, phoneSyncTrace: tag }); }
    catch { phoneSyncStage(tag, 'pwa-reply-skip'); }
  };
  const fail = (code: string, message: string) => answer({ id: call.id, error: { code, message } });
  if (!handler) {
    phoneSyncStage(tag, 'pwa-no-handler');
    fail('not_found', `Unknown method ${call.method}.`);
  } else {
    phoneSyncStage(tag, 'pwa-handler-start');
    handler(call.params).then((result) => {
      phoneSyncStage(tag, 'pwa-handler-end');
      answer({ id: call.id, result: result ?? null });
    }, (error: unknown) => {
      phoneSyncStage(tag, 'pwa-handler-end');
      fail('conflict', String((error as Error)?.message ?? error).slice(0, 300));
    });
  }
  return true;
}
