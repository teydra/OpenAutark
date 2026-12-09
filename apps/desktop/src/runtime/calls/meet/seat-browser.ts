// F4 (meetings, PR 1): the seat's Chrome. A NORMALLY started Chrome/Edge (never Playwright, never `--enable-automation`,
// never headless) with its own temporary profile, a window that sits outside every display, and DevTools over a pipe
// (`--remote-debugging-pipe`: no open port). Google Meet let this kind of browser in and refused a Playwright-launched one.
// Owns: the start arguments, the profile folder `<data>/browser-profiles/seat-<callId>`, clearing leftovers, closing.
// Never: sends CDP beyond seat-cdp.ts's allow-list, or touches the person's own browser profile.

import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { WorkforceError } from '../../../shared/errors.ts';
import { spawnDesktopApp, type ChildProcess } from '../../../host/child-process.ts';
import { channelCandidates, defaultChannelEnv, detectChannel, type ChannelEnv } from '../../browser/channel.ts';
import { OFF_SCREEN, WINDOW_SIZE } from '../../browser/launch.ts';
import { pipeTransport, SeatCdp } from './seat-cdp.ts';

export interface SeatBrowserOptions {
  dataDir: string;
  callId: string;
  /** BCP 47 language of the person's profile (`de`, `en-US`): the browser's page language. */
  lang?: string;
  /** Extra environment for the browser (tests route its sound with PULSE_SINK / PULSE_SOURCE). */
  env?: NodeJS.ProcessEnv;
  channelEnv?: ChannelEnv;
  /** Tests replace the process start. */
  spawnBrowser?: (exe: string, args: string[], env: NodeJS.ProcessEnv) => SeatChild;
}

export type SeatChild = Pick<ChildProcess, 'pid' | 'kill' | 'on' | 'once'> & { stdio: ChildProcess['stdio'] };

export interface SeatBrowser {
  cdp: SeatCdp;
  /** The attached page: commands go to it. */
  sessionId: string;
  pid: number | undefined;
  profile: string;
  /** Closes the browser, ends its processes and deletes the profile folder. */
  close(): Promise<void>;
}

export function seatProfileDir(dataDir: string, callId: string): string {
  if (!/^[\w.:-]{1,128}$/.test(callId)) throw new WorkforceError('bad_request', 'Invalid call id for a seat profile.');
  return path.join(dataDir, 'browser-profiles', `seat-${callId.replace(/[:.]/g, '_')}`);
}

/** At runtime start: a crash leaves `seat-<callId>` behind, and agents' delete guards protect browser profiles, so nobody else can clean it. */
export function clearStaleSeats(dataDir: string): void {
  const root = path.join(dataDir, 'browser-profiles');
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) if (name.startsWith('seat-')) rmSync(path.join(root, name), { recursive: true, force: true });
}

/** The start arguments. Off-screen position and size are the agents' own browser's (launch.ts); the three flags keep an off-screen window from being throttled. */
export function seatArgs(profile: string, lang = 'en-US'): string[] {
  return [
    `--user-data-dir=${profile}`, '--remote-debugging-pipe',
    '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    `--window-position=${OFF_SCREEN.left},${OFF_SCREEN.top}`, `--window-size=${WINDOW_SIZE.width},${WINDOW_SIZE.height}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion',
    // Chrome reports `navigator.webdriver = true` for a browser with a DevTools PIPE (a port leaves it false); Google Meet then refuses the visit
    // at page load, before the name field – measured live 09.12.2026 (pipe: refused 3 of 3; port or this flag: the join page). This flag sets it to false again.
    '--disable-blink-features=AutomationControlled',
    '--mute-audio', // the meeting is heard through the page's own tap (seat-page.ts), never out of the PC's speakers
    `--lang=${lang}`,
    'about:blank',
  ];
}

function executable(channelEnv: ChannelEnv): string {
  const channel = detectChannel(channelEnv);
  const found = channelCandidates(channel, channelEnv).find((file) => channelEnv.exists(file));
  if (!found) throw new WorkforceError('unavailable', 'No Google Chrome or Microsoft Edge installation was found.');
  return found;
}

const defaultSpawn = (exe: string, args: string[], env: NodeJS.ProcessEnv): SeatChild =>
  spawnDesktopApp(exe, args, { env, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

export async function openSeatBrowser(options: SeatBrowserOptions): Promise<SeatBrowser> {
  const profile = seatProfileDir(options.dataDir, options.callId);
  const exe = executable(options.channelEnv ?? defaultChannelEnv());
  const child = (options.spawnBrowser ?? defaultSpawn)(exe, seatArgs(profile, options.lang), { ...process.env, ...options.env });
  const exited = new Promise<void>((resolve) => { child.once('exit', () => resolve()); });
  const pipes = child.stdio as unknown as Array<Readable | Writable | null>;
  const toChrome = pipes[3] as Writable | null;
  const fromChrome = pipes[4] as Readable | null;
  if (!toChrome || !fromChrome) { child.kill(); throw new WorkforceError('unavailable', 'The seat browser has no DevTools pipe.'); }
  const cdp = new SeatCdp(pipeTransport(toChrome, fromChrome));
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => closing ??= (async () => {
    try { await cdp.send('Browser.close').catch(() => undefined); } finally { cdp.close(); }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([exited, new Promise<void>((resolve) => { timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 4_000); })]);
    clearTimeout(timer);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  })();
  try {
    const { targetInfos } = await cdp.send<{ targetInfos: Array<{ targetId: string; type: string }> }>('Target.getTargets');
    const page = targetInfos.find((target) => target.type === 'page');
    if (!page) throw new WorkforceError('unavailable', 'The seat browser has no page.');
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    return { cdp, sessionId, pid: child.pid, profile, close };
  } catch (error) {
    await close();
    throw error;
  }
}
