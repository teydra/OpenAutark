// What this connection may do: the `session.info` answer (owner, device or person, whether the transport is secure, the
// exact methods the server allows and those it would allow over a secure transport only), loaded by
// store.loadAll() first on every (re)connect – before the snapshots, which ask only for what
// `can()` allows. Views gate their controls with `can(method)` instead of guessing from the
// platform; controls a device may not use are hidden, or shown read-only with one calm note.
// Until the first answer the desktop window counts as the owner and a phone/browser as allowed nothing, so the
// desktop view never changes and a phone never shows a control that would be refused. Sicher-Runde 19.11.2026 (D2): a
// failed `session.info` (the socket opened, then died – a flaky tunnel) keeps the last answer – only an answer replaces
// it – so the phone's tabs and controls stay; the offline copy (pwa/device-copy.ts) brings it back after a restart.
// Einfach-Runde 2 (30.11.2026): which control needs HTTPS comes from the answer's `insecure` list – no copy of the server's
// rule lives here.
// Owns: the session signal, can()/secure and the gating notes.
// Never: grants anything (the runtime checks every call) or reaches the transport itself –
// `loadSession` gets the call injected.

import { batch, computed, signal } from '@preact/signals';
import type { MethodName, SessionInfo } from '../../shared/api/methods.ts';
import { platform } from './platform.ts';
import { RpcError } from './rpc-error.ts';

/** The last `session.info` answer (kept over a failed one); null before the first. */
export const session = signal<SessionInfo | null>(null);

// A cached session can keep controls visible offline, but cannot negotiate new wire parameters.
// What this link answered: it holds until the link closes or answers anew, also while a pull-down asks again.
export const negotiated = signal<SessionInfo | null>(null);
let connection = 0;
/** A pull-down replaces session.info, not the link. Compare alongside sessionConfirmed() and the original author. */
export function sessionConnection(): number { return connection; }
/** The link ended or a new one opened. A cached identity still owns its local fields; it says nothing about a new socket's permissions. */
export function sessionDisconnected(): void {
  connection++;
  negotiated.value = null;
}
export const resetSessionLink = sessionDisconnected;
/** Cached data can draw the offline page, never authorize an upload on a fresh connection. */
export function sessionConfirmed(): boolean { return negotiated.peek() !== null && negotiated.peek() === session.peek(); }

export function supportsVoicedWindow(): boolean {
  return negotiated.peek() === session.peek() && negotiated.peek()?.voicedWindow === true;
}

/** This PC stores files of any size its disk has room for. Without a connection its last answer counts: what is picked now waits for that PC. */
export function takesAnySize(): boolean { return (negotiated.peek() ?? session.peek())?.anySizeUpload === true; }
/** Whether an upload may name its size on this link: an older PC refuses the unknown key. */
export function takesUploadSize(): boolean { return negotiated.peek()?.anySizeUpload === true; }

const allowed = computed(() => new Set<string>(session.value?.allowedMethods ?? []));
const needsHttps = computed(() => new Set<string>(session.value?.insecure ?? []));

/** Before the first answer: the desktop window is the owner, a phone/browser may do nothing yet. */
const assumeOwner = platform === 'desktop';

function isSessionInfo(value: unknown): value is SessionInfo {
  const info = value as Partial<SessionInfo> | null;
  return typeof info === 'object' && info !== null && (info.kind === 'owner' || info.kind === 'device' || info.kind === 'person') // person: F-52
    && Array.isArray(info.allowedMethods);
}

/**
 * Asks the runtime who this connection is. An answer that is not a session – an error answer too – sets the conservative
 * default (null); a call the connection lost ('unavailable') keeps the last answer and rejects (store.loadAll then records
 * the error and keeps its data).
 * Asked again on the same link (a pull-down), `negotiated` stays until the answer: the runtime fixes a link's identity when it
 * opens, and the answer may wait behind an upload that needs to know whose link this is. An ask that failed ends it.
 */
export async function loadSession(call: (method: 'session.info') => Promise<SessionInfo>, accept?: (answer: SessionInfo | null) => boolean): Promise<SessionInfo | null> {
  const link = connection;
  const before = negotiated.peek();
  let info: unknown;
  try {
    info = await call('session.info');
  } catch (error) {
    if (!(error instanceof RpcError) || error.code === 'unavailable') {
      if (link === connection && negotiated.peek() === before) negotiated.value = null; // never a newer link's or ask's answer
      throw error;
    }
    info = null;
  }
  const answer = isSessionInfo(info) ? info : null;
  if (accept && !accept(answer)) return null; // superseded desktop answer, including a refusal
  if (link !== connection) throw new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' });
  batch(() => { session.value = answer; negotiated.value = answer; });
  return session.value;
}

/** True when this connection may call `method` (reactive inside components). */
export function can(method: MethodName): boolean {
  const info = session.value;
  if (!info) return assumeOwner;
  return info.kind === 'owner' || allowed.value.has(method);
}

/** The owner (desktop window, local CLI) – not a paired phone or browser. */
export function isOwner(): boolean {
  const info = session.value;
  return info ? info.kind === 'owner' : assumeOwner;
}

/** Profile and day belong to the owner, also from their securely paired phone. Not a colleague session. */
export function canEditOwnerSettings(): boolean {
  return isOwner() || (session.value?.kind === 'device' && secure.value && can('settings.update'));
}

/** Profile changes and both browser upload paths must be available; never grants file access. */
export function canUploadOwnerPhoto(): boolean {
  return canEditOwnerSettings() && can('files.upload') && can('files.uploadChunk');
}

/** Loopback, the local HTTPS proxy or the tailnet (always true for the owner). */
export const secure = computed(() => {
  const info = session.value;
  return info ? info.kind === 'owner' || info.secure : assumeOwner;
});

// ------------------------------------------------------------------ notes for unavailable controls

/** Shown instead of a sensitive control on plain LAN http. */
export const HTTPS_NOTE = 'Open the HTTPS address to do this';
/** Shown next to a disabled control this session may not use: every device of the owner may (point 20), so it is a person's. */
export const OWNER_NOTE = 'Only the owner can change this';

/** Why a control calling `method` is unavailable here (a note), or undefined when it may be used. */
export function blockedNote(method: MethodName): string | undefined {
  if (can(method)) return undefined;
  return needsHttps.value.has(method) ? HTTPS_NOTE : OWNER_NOTE;
}

/** The note for a setting a phone changes only over a secure transport (profile, day, security): HTTPS there, else the owner's; a colleague reads whose setting it is. */
export function settingsLockNote(): string {
  if (session.value?.kind === 'person') return 'Set by the owner of the organisation';
  return session.value?.kind === 'device' && !session.value.secure ? HTTPS_NOTE : OWNER_NOTE;
}
