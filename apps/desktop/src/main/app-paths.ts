// Where main finds the shipped app files and the per-user data, and the AppInfo for the runtime.
// Owns: the build output layout (scripts/build.mjs: app/main.cjs, app/preload.cjs,
// app/runtime.mjs, app/ui/**) relative to the app root, and the userData layout main touches.
// Never: imports electron (index.ts passes app.getAppPath()/getPath values in), creates files.

import path from 'node:path';
import { REST_ONLY_FLAG } from './launcher.ts';
import type { AppInfo } from '../shared/api/host-bridge.ts';
import { thisSandbox } from '../host/linux-sandbox.ts';

export interface AppPaths {
  /** Directory holding package.json, app/, resources/, assets/ (app.asar when packaged). */
  root: string;
  preload: string;
  meetingPreload: string; // an agent's meeting window (main/meeting-window.ts)
  sitePreload: string; // the person's website tabs (main/workspace-browser.ts)
  runtime: string;
  ui: string;
  sandboxLib: string; // app/ui/sandbox (wf.js)
  icon: string;
  /** The video preview window's page script (scripts/build.mjs: app/media-preview-page.js). */
  previewPage: string;
  picturePage: string; // what an agent shows in a call (main/picture-window.ts)
  lookPage: string; // the page a plugin's dashboard is drawn in for plugins.look (main/plugin-look.ts)
  bridgePage: string; // the page that carries a call's sound into an outside meeting (main/bridge-window.ts)
  seatPage: string; // what a seat's page in the PC's own browser runs first (main/meeting-browser-page.ts)
  loaderCss: string; // the loader's movement for the bubble's page (main/float-bar-page.ts)
  heyNet: string; // the phone's "Hey Autark" wake net, for the PC's listener (main/float-hey.ts)
  data: string; // userData
  /** Main's folder for the preview copies being written (the runtime stores each and removes it). */
  previews: string;
  blobs: string; // content-addressed files written by the runtime
  logs: string;
  windowState: string;
}

export interface PathInput {
  appPath: string; // app.getAppPath()
  userData: string; // app.getPath('userData')
}

export function appPaths(input: PathInput): AppPaths {
  const root = path.resolve(input.appPath);
  const data = path.resolve(input.userData);
  const build = path.join(root, 'app');
  return {
    root,
    preload: path.join(build, 'preload.cjs'),
    meetingPreload: path.join(build, 'meeting.cjs'),
    sitePreload: path.join(build, 'site.cjs'),
    runtime: path.join(build, 'runtime.mjs'),
    ui: path.join(build, 'ui'),
    sandboxLib: path.join(build, 'ui', 'sandbox'),
    icon: path.join(root, 'assets', 'icon.png'),
    previewPage: path.join(build, 'media-preview-page.js'),
    bridgePage: path.join(build, 'meeting-bridge-page.js'),
    seatPage: path.join(build, 'meeting-seat-page.js'),
    picturePage: path.join(build, 'call-picture-page.js'),
    lookPage: path.join(build, 'plugin-look-page.js'),
    loaderCss: path.join(build, 'loader.css'),
    heyNet: path.join(build, 'hey_autark.bin'),
    data,
    previews: path.join(data, 'previews'),
    blobs: path.join(data, 'blobs'),
    logs: path.join(data, 'logs'),
    windowState: path.join(data, 'window-state.json'),
  };
}

export interface AppInfoInput {
  version: string;
  packaged: boolean;
  paths: AppPaths;
  executable: string; // process.execPath
  companies?: AppInfo['companies']; // B-072: where the companies live (main/companies.ts); none in a test profile
  noSandbox?: boolean; // this process's --no-sandbox switch (host/linux-sandbox.ts says what it means)
}

/**
 * AppInfo for the runtime's `init` message. `resourcesDir` is the app root (app.asar when
 * packaged): the runtime reads `<resourcesDir>/resources/**` (skills, modes, prompts, computer
 * helper) and `<resourcesDir>/app/ui` (PWA files). Files that external processes must execute
 * (resources/**\/*.ps1) are unpacked next to the archive (app.asar.unpacked) by electron-builder.
 */
export function appInfo(input: AppInfoInput): AppInfo {
  const sandboxOff = thisSandbox(input.packaged, input.noSandbox === true);
  return {
    version: input.version,
    packaged: input.packaged,
    resourcesDir: input.paths.root,
    dataDir: input.paths.data,
    executable: input.executable,
    ...(input.companies ? { companies: input.companies } : {}),
    ...(sandboxOff ? { sandboxOff } : {}),
  };
}

/**
 * Command-line flags main understands. `--background`: start with tray and runtime, no window;
 * `--launcher` (B-044): started by the OS launcher – launcher.ts decides at once whether to go on;
 * `--restarted`: the Windows task's start after an unexpected close handed over to this one (its notice);
 * `--sign-in`: started by the Linux autostart entry; `--rest-only`: an automatic wake, never an explicit start.
 */
export function launchFlags(argv: readonly string[]): { background: boolean; launcher: boolean; restarted: boolean; signIn: boolean; restOnly?: true } {
  const restOnly = argv.includes(REST_ONLY_FLAG);
  return { ...(restOnly ? { restOnly: true as const } : {}), background: restOnly || argv.includes('--background'), launcher: argv.includes('--launcher'), restarted: argv.includes('--restarted'), signIn: argv.includes('--sign-in') };
}

/**
 * A start that found this company's app already here. One that comes while it is ending starts it anew afterwards (shutdown.ts
 * startAgain) – not the launcher's: there the wake helper does. Any other shows the window, unless it is a background start.
 * `moves` (Linux, linux-service.ts takeScreen): the start came from the person's desktop and this app is on a virtual screen, where
 * nobody sees it. Then it ends and starts anew over there: when they open it, and already when they sign in.
 */
export function secondStart(argv: readonly string[], running: { startAgain(window: boolean | 'rest'): boolean; requestStop(): void } | null, show: () => void, moves: () => boolean = () => false): void {
  const { background, launcher, restOnly, signIn } = launchFlags(argv);
  if (running && !launcher && (signIn || !background) && moves()) running.requestStop();
  if (!launcher && running?.startAgain(restOnly ? 'rest' : !background)) return;
  if (!background) show();
}

/** Only the resolved test profile can opt into a startup failure. */
export function shouldFailStart(testData: string | null, flag: string | undefined): boolean {
  return testData !== null && flag === '1';
}
