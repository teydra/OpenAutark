// The PC UI inside the iPhone web app (B-078 follow-up): the website's shell (ui/hosted/shell.ts, served at the
// website's appUrl, an origin of its own) loads a device's own UI into its document and reaches it through the meeting server. What the UI does
// differently there goes through one explicit contract, window.autarkHosted v1: its RPC socket – identity-sync P8: the
// link's frames (ui/hosted/link.ts: no Hello, no token, objects in and out), the base every relative UI path lives under
// (the shell's service worker serves the device's UI files it fetched over the link), the frame URL of an ```app block,
// "Forget this phone" and (W, 19.11.2026) Wake.
// Owns: that contract's shape and the accessors the UI uses. Never: talks to the PC itself.

/** D6, said honestly wherever the iPhone app shows what it can do. */
export const IOS_PHONE_USE = 'On an iPhone, agents can’t use your other apps – iOS lets no app do that. Chats, tasks, notifications and the microphone work here.';

/** What lib/rpc.ts needs of a socket (the browser's WebSocket fits it too). */
export interface HostedSocket {
  readonly readyState: number;
  /** identity-sync P8: a phone link's frames – no Hello and no token go out, frames come in as objects. */
  readonly frames?: true;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  send(data: string | object): void;
  close(code?: number, reason?: string): void;
}

export interface AutarkHosted {
  v: 1;
  /** The shell's directory, e.g. '/app/': the PC's '/x' is '<base>x' here. */
  base: string;
  /** The page's RPC socket on the link (identity-sync P8: frames; `path` is not read). */
  socket(path?: string): HostedSocket;
  /** The address of a PC path the service worker relays (a sandbox frame '/sandbox/app?…'). */
  frameUrl(path: string): string;
  /**
   * identity-sync P8: keeps an ```app frame's sandbox document (it came over the link) for the worker to serve with
   * `policy`; resolves with its URL. Absent in a shell from before P8.
   */
  frame?(key: string, html: string, policy: string): Promise<string>;
  /** Asks, then unsubscribes push, clears this phone's pairing and caches and shows the connect screen. */
  forget(): Promise<void>;
  /**
   * W (19.11.2026): wakes the PC whose wake helper key is `key` (Device.caps.wakeKey, named `name` in errors) through the
   * phone's own meeting-server link – also when none of my PCs is online. Absent in a shell from before that day.
   */
  wake?(key: string, name: string): Promise<void>;
  /**
   * Konrad #1425 (02.12.2026): while the meeting server's daily tunnel limit holds for this phone, when it is whole again
   * at the latest (ms, the next 00:00 UTC; a server restart can end it sooner); undefined otherwise. Absent in an older shell.
   */
  limit?(): number | undefined;
}

/** The hosted shell's daily-limit end (AutarkHosted.limit), or null outside it, in an older shell or while none holds. */
export function hostedLimit(now: number): number | null {
  const until = hostedShell()?.limit?.();
  return typeof until === 'number' && Number.isFinite(until) && until > now ? until : null;
}

declare global {
  interface Window { autarkHosted?: AutarkHosted }
}

/** The shell's contract when this UI runs inside the iPhone web app. */
export function hostedShell(): AutarkHosted | undefined {
  const value = (globalThis as { autarkHosted?: AutarkHosted }).autarkHosted;
  return value && value.v === 1 ? value : undefined;
}

/** A PC path as this page addresses it: under the shell's base when hosted, unchanged otherwise. */
export function hostedPath(path: string): string {
  const hosted = hostedShell();
  return hosted ? `${hosted.base}${path.replace(/^\//, '')}` : path;
}
