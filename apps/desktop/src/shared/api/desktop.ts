// The desktop bridge: IPC channel names between preload and main, and the shape of
// `window.workforce` that the preload exposes to the UI (src/ui reads it only on desktop).
// Owns: channel names and the typed API surface. Never: business data – everything that is
// state lives in the runtime and travels over the RPC MessagePort, not over these channels.
// Speech never crosses this bridge: the page records and uploads over the runtime port, and only
// asks main to open the microphone (armMedia).

import type { FileRef, UpdateState } from '../model/system.ts';
import type { WorkspaceBrowserApi } from './workspace-browser.ts';
import type { MacRightsStatus } from '../model/mac-rights.ts';

/** The desktop header row's height in CSS px (styles/tokens.css --header-h): native window
 *  controls share that row on every OS (main/title-bar.ts). */
export const TITLE_BAR_HEIGHT = 48;

/** The UI's layout as main needs it for the native caption controls: the column header row, or
 *  the compact (phone-stack) window – on Windows/Linux its top bar is a row of the same height
 *  that holds the controls (styles/mobile.css). */
export type TitleBarLayout = 'columns' | 'compact';

/** window.postMessage payload the preload uses to hand the runtime port to the page. */
export const PORT_MESSAGE = 'workforce-port';

export const IPC = {
  // runtime connection
  runtimeConnect: 'runtime:connect', // renderer → main (send)
  runtimePort: 'runtime:port', // main → renderer, carries the MessagePort
  runtimeStatus: 'runtime:status', // main → renderer
  // updates
  updateGet: 'update:get',
  updateApply: 'update:apply',
  updateCheck: 'update:check',
  updateDefer: 'update:defer',
  updateReady: 'update:ready', // renderer → main: UI is in a restart-safe state (sent on change only)
  updateState: 'update:state', // main → renderer
  prepareRestart: 'app:prepare-restart', // main → renderer (request id)
  prepareRestartAck: 'app:prepare-restart-ack', // renderer → main (request id, ok)
  prepareRestartStep: 'app:prepare-restart-step', // renderer → main (request id, RestartStep): what it begins now, for the log
  // microphone / camera arming (user action): dictation, voice conversation, calls and recorder widgets
  mediaArm: 'media:arm',
  // misc host helpers
  captureWindow: 'capture:window',
  captureScreen: 'capture:screen',
  filesPick: 'files:pick',
  filesPickFolder: 'files:pick-folder',
  filesOpen: 'files:open',
  clipboardWrite: 'clipboard:write',
  clipboardFile: 'clipboard:file', // a text as a .txt or .json file on the clipboard; false where the system has no way
  openExternal: 'shell:open-external',
  navigate: 'app:navigate', // main → renderer (notification click)
  titleBarLayout: 'window:title-bar-layout', // renderer → main (send): TitleBarLayout, on change
  online: 'app:online', // renderer → main (send): the window's navigator 'online' event; main pushes host power 'online' (B-044)
  // owner 19.11.2026: voice goes on while the window is hidden, and the floating bubble shows and ends the page's call
  voiceLive: 'voice:live', // renderer → main (send): boolean, on change – a call, conversation or dictation of the page is live
  bubbleCall: 'bubble:call', // renderer → main (send): BubbleCall | null, on change – the page's call the bubble shows
  bubbleEnd: 'bubble:end-call', // main → renderer: conversation id – the bubble's End
  // 0.3.20 (owner 24.11.2026): the round bubble icon in the app's left rail pulls the floating bubble out under the mouse
  bubbleHandle: 'bubble:handle', // renderer → main (send): BubbleHandleStep – pull, move, drop, press (main reads the pointer itself)
  bubbleStateGet: 'bubble:state-get', // renderer → main (invoke): BubbleHandleState
  bubbleState: 'bubble:state', // main → renderer: BubbleHandleState – the bubble came out or was hidden
  bubbleHome: 'bubble:home', // renderer → main (send): BubbleHome | null – the icon's middle in the page (15.12.2026: the dot snaps onto it)
  // 01.12.2026: the desktop broker (Windows) – Settings shows whether it is set up and starts the asked setup
  brokerGet: 'broker:get', // renderer → main (invoke): BrokerStatus (a missing broker is checked again, read-only)
  brokerSetUp: 'broker:set-up', // renderer → main (invoke): Autark's dialog, then Windows' prompt; BrokerStatus
  brokerState: 'broker:state', // main → renderer: BrokerStatus
  // 22.12.2026: macOS's rights (main/mac-rights/rights.ts) – Settings and the status line show them and open Autark's window for them
  macRightsGet: 'mac-rights:get', // renderer → main (invoke): MacRightsStatus | null
  macRightsShow: 'mac-rights:show', // renderer → main (invoke)
  macRightsState: 'mac-rights:state', // main → renderer: MacRightsStatus
} as const;

/** The desktop broker as this PC's app knows it (main/broker-setup.ts). 'unavailable': not a Windows install;
 *  'asking': Autark's dialog is open; 'waiting': Windows was asked; `why`: how a missing broker got there; `older`: an older
 *  broker is installed and running (after an update), so it needs an update, not a first setup. 'other-user' (03.12.2026):
 *  the broker serves another Windows user of this PC – nothing to set up here. */
export interface BrokerStatus {
  state: 'unavailable' | 'checking' | 'installed' | 'missing' | 'asking' | 'waiting' | 'other-user';
  why?: 'later' | 'declined' | 'unanswered' | 'failed';
  older?: boolean;
}

/** The rail icon's gesture steps (coordinates are never sent: main takes the pointer's place from the screen). */
export type BubbleHandleStep = 'pull' | 'move' | 'drop' | 'park' | 'press' | 'moonwalk';
export interface BubbleHome { x: number; y: number }
/** A BubbleHome read from the wire, or null (anything else). */
export function bubbleHomeOf(value: unknown): BubbleHome | null {
  const at = value as BubbleHome | null;
  return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : null;
}
/** What the rail icon needs: this PC has the floating bubble (first company only), and whether it is out on the screen. */
export interface BubbleHandleState { moonKeys?: boolean; available: boolean; out: boolean; wayland?: boolean /* no bubble on this session (Settings says so) */; why?: BubbleWhy }
/** Why the bubble does not come here: another company's Autark has it and did not answer, it did not open, or this disk takes no lock (then the first company alone has it). */
export type BubbleWhy = 'other' | 'failed' | 'first';
/** The global shortcut that opens or closes the floating bubble (Electron accelerator syntax; main registers it, the window lists it). */
export const FLOAT_KEYS = 'CommandOrControl+Alt+N';
/** Control on macOS too: Command+Option+M already minimizes all windows. */
export const MOON_KEYS = 'Control+Alt+M';

/** The call the page holds, as the floating bubble shows it (owner 19.11.2026): the chat and its title (the agent's name in a 1:1). */
export interface BubbleCall { conversationId: string; title: string }

/**
 * Envelope of every invoke channel's answer (main never throws across IPC, so the preload can
 * rethrow a clean Error with the code instead of Electron's wrapped message).
 */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };

export type RuntimeStatus =
  | { state: 'starting' }
  | { state: 'up'; waits?: boolean } // `waits`: no company yet, see RuntimeReady; call connect() again after every 'up' (a restarted runtime closed the old port)
  | { state: 'restarting'; inMs: number }
  | { state: 'stopped' };

export interface PickChat { conversationId: string; chatRef: string }
export type PickKind = 'files' | 'folder' | 'images' | 'audio' | 'video';
/** What a picked folder is for – main chooses the dialog's title and button from it (Settings › About: the backup to restore; Settings › Security: a folder the team works in). */
export type FolderPurpose = 'backup' | 'restore' | 'chats' | 'security' | 'agent-home' | 'plugin';
export interface AgentFolderChoice { home: string; name: string; role: string }
export type FolderSelection<P extends FolderPurpose> = P extends 'agent-home' ? AgentFolderChoice : string;

/** Where the app window opens: a chat or a task; `call` (the floating to-do button, owner 18.11.2026) starts the chat's call there.
 * When supplied, chatRef binds the call to that chat even if the number changes hands while the window loads. */
export interface NavigateRequest { moonTab?: string; hear?: true | 'choose'; conversationId?: string; chatRef?: string; taskId?: string; call?: true; view?: 'tasks' | 'chats' | 'my-id'; meeting?: true } // hear: what should turn speech into text (moon-hears.ts), 'choose': its place in Settings; meeting: that chat's meeting screen (a reminder's click); view: the bubble's quick area (float-quick.ts); my-id: a new device asks to join (host-services.ts)

/**
 * `window.workforce` (desktop only; the PWA has no such object).
 *
 * Connecting to the runtime (package C1): contextBridge cannot pass MessagePorts, so the preload re-posts the port to
 * the page with window.postMessage, where the main-world wrapper takes it (see the guarded hand-over below); the port
 * carries JSON-RPC frames (protocol.ts) both ways, owner scope. After `onRuntime({state:'up'})` following a restart,
 * connect again.
 */
/** What the page does between main's request to save the drafts and its answer; 'heard': the request arrived. */
export const RESTART_STEPS = ['heard', 'all drafts', 'task line', 'open chat'] as const;
export type RestartStep = typeof RESTART_STEPS[number];

export interface WorkforceDesktopApi {
  /** This app is not packaged (a development or test run): the UI may show its demo states (ui/calls/call-live-store.ts). */
  development?: boolean;
  /** This window's folder held a company when the window opened. Only a hint for the first paint, before the settings are
   *  here: absent says nothing, and no access is ever decided by it. */
  holdsCompany?: boolean;
  workspaceBrowser?: WorkspaceBrowserApi;
  platform: string;
  titleBarHeight: number;
  /** Reports the UI's layout so the caption controls match its header row (send on change). */
  setTitleBarLayout?(layout: TitleBarLayout): void;
  /** Asks main for a fresh runtime port; resolves once the port was posted to the page. */
  connect(): Promise<void>;
  onRuntime(listener: (status: RuntimeStatus) => void): () => void;
  updates: {
    state(): Promise<UpdateState>;
    apply(): Promise<UpdateState>;
    /** Asks the release feed now (Settings › About). */
    check(): Promise<UpdateState>;
    defer(): Promise<UpdateState>;
    /** Tell main whether the UI is safe to restart (no open dialog/settings, empty composer). Send on change. */
    setReady(ready: boolean): void;
  };
  onUpdate(listener: (state: UpdateState) => void): () => void;
  /** Called before an update restart; resolve after drafts are saved (they normally already are). */
  onPrepareRestart(handler: (step: (name: RestartStep) => void) => Promise<void> | void): () => void;
  /** Arms microphone/camera permission for 15 s (call from a user gesture before getUserMedia). */
  armMedia(kinds: Array<'audio' | 'video'>): Promise<void>;
  capture: {
    window(): Promise<string>; // PNG data URL
    screen(): Promise<string>; // PNG data URL of the primary display
  };
  files: {
    pick(kind: PickKind, chat?: PickChat): Promise<FileRef[]>; // uploaded into the runtime blob store
    openPath(fileId: string, reveal?: boolean): Promise<void>;
    /** The absolute path of a folder the person chose (nothing is read or uploaded); null when cancelled. */
    pickFolder?<P extends FolderPurpose>(purpose: P): Promise<FolderSelection<P> | null>;
  };
  /** writeFile: a text as a .txt file to paste; false where this system cannot. */
  clipboard: { writeText(text: string): Promise<void>; writeFile?(name: string, text: string): Promise<boolean> };
  openExternal(url: string): Promise<void>;
  onNavigate(listener: (request: NavigateRequest) => void): () => void;
  /** A call, conversation or dictation of this page is live (true) or none is: main keeps the hidden window's page at full
   *  speed meanwhile (send on change). */
  voiceLive?(on: boolean): void;
  /** The call this page holds now, or null – the floating bubble shows it (send on change). */
  bubbleCall?(call: BubbleCall | null): void;
  /** The floating bubble's End: end this page's call in that chat. */
  onEndCall?(listener: (conversationId: string) => void): () => void;
  /** The rail's bubble icon: one gesture step (send); main moves the floating bubble to the pointer. */
  bubbleHandle?(step: BubbleHandleStep): void;
  bubbleState?(): Promise<BubbleHandleState>;
  onBubbleState?(listener: (state: BubbleHandleState) => void): () => void;
  /** Where the bubble icon's middle is in the page (CSS px), or null when it is gone: the floating dot snaps onto it. */
  bubbleHome?(at: BubbleHome | null): void;
  /** The desktop broker on this PC; setUp() shows Autark's dialog first and never asks Windows without its Yes. */
  broker?: {
    state(): Promise<BrokerStatus>;
    setUp(): Promise<BrokerStatus>;
    onState(listener: (status: BrokerStatus) => void): () => void;
  };
  /** macOS's rights for Autark on this Mac; state() is null where there is nothing to ask for. show() opens Autark's window for them. */
  macRights?: {
    state(): Promise<MacRightsStatus | null>;
    show(): Promise<void>;
    onState(listener: (status: MacRightsStatus) => void): () => void;
  };
}

/**
 * The guarded hand-over of the runtime port (preload/main-world.ts and ui/lib/runtime-port.ts) – the one way:
 *
 * - `window.workforce.claimConnector()` is one-shot: the UI boot claims it before any other
 *   code loads and gets a connector `(done: (port?: MessagePort, error?: unknown) => void) =>
 *   void` that opens one runtime port per call (calls run one at a time, in order). A second
 *   claim throws, and from then on the public `connect()` rejects ("The runtime connection
 *   belongs to the app window."). Reconnects after a runtime restart use the same connector.
 * - Tagged port message: the preload posts a real port with the data `${PORT_MESSAGE}:<random
 *   hex>` (a per-page tag only the wrapper knows), not with PORT_MESSAGE. A capture-phase
 *   window 'message' listener, registered before any page script, swallows every message whose
 *   data is the tag or PORT_MESSAGE (stopImmediatePropagation): page listeners never see a
 *   runtime port, and a port a page script posts with PORT_MESSAGE is closed unused.
 * The connector's type lives with its two ends (preload/main-world.ts PortConnector, mirrored
 * by ui/lib/runtime-port.ts); `claimConnector` is added to `window.workforce` by the wrapper,
 * not by the preload's WorkforceDesktopApi object.
 */
