// The PC UI inside the iPhone web app (B-078 follow-up): the website's shell (ui/hosted/shell.ts, served at the
// website's appUrl, an origin of its own) loads this PC's own UI into its document and reaches the PC through the meeting server. What the UI does
// differently there goes through one explicit contract, window.autarkHosted v1: its RPC socket (a WebSocket-like on a
// tunnel stream – a service worker cannot carry WebSockets), the base every relative PC path lives under (the shell's
// service worker relays it to the PC), the frame URL of an ```app block, "Forget this phone" and (W, 19.11.2026) Wake.
// Owns: that contract's shape and the accessors the UI uses. Never: talks to the PC itself.

/** D6, said honestly wherever the iPhone app shows what it can do. */
export const IOS_PHONE_USE = 'On an iPhone, agents can’t use your other apps – iOS lets no app do that. Chats, tasks, notifications and the microphone work here.';

/** What lib/rpc.ts needs of a socket (the browser's WebSocket fits it too). */
export interface HostedSocket {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: string | ArrayBuffer }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface AutarkHosted {
  v: 1;
  /** The shell's directory, e.g. '/app/': the PC's '/x' is '<base>x' here. */
  base: string;
  /** A socket to the PC's own path (only '/ws' today). */
  socket(path: string): HostedSocket;
  /** The address of a PC path the service worker relays (a sandbox frame '/sandbox/app?…'). */
  frameUrl(path: string): string;
  /** Asks, then unsubscribes push, clears this phone's pairing, token and caches and shows the connect screen. */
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
