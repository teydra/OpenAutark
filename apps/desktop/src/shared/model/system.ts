// System model: settings, profile, files, feedback, updates, health, the data root.
// Owns: shapes of app-wide configuration and housekeeping data.
// Never: secrets (they live in the secret store and are referenced by id).

import type { CallSettings, VoiceEngineId } from './call-live.ts';
import type { MoonwalkSettings } from './moonwalk.ts';
import type { MeetingAddress } from './meeting-addresses.ts';
import type { ProviderEntry } from './provider-entries.ts';
import type { RingtoneName } from './ringtone.ts';
import { securityDefaults, type SecuritySettings } from './security-settings.ts';

export interface Profile {
  name: string; // the person (CEO)
  company: string; // legal/company name (optional master data)
  avatarFileId?: string; // the person's picture
  logoFileId?: string; // CEO 17.12.2026: the company's own logo, apart from the person's picture
  timezone: string; // IANA, default OS zone
  /** B-078 (D17): the AI's own note on how the person wants to be spoken to (≤ 600 characters; it stands on the company page). */
  notes?: string;
  /** Which devices are shared and what stays private. Trust AI guidance only, never permissions. */
  deviceUse?: string;
  /** What holds for everyone in the company, on every PC of it, a member's too (devices/company-card.ts). Trust AI guidance only. */
  companyNote?: string;
  /** Whether the company's agents make a portrait by themselves (undefined = yes); off: initials, and only the voice is theirs to set (org/own-face.ts). */
  agentPortraits?: boolean;
}

/** B-078 (D13): the public skill library (runtime/knowledge, track T3). */
export interface LibrarySettings {
  /** Skills and notes worth sharing go to the public library on GitHub for everyone (public, CC0), after the checks (default on). */
  publish: boolean;
}

export interface Preferences {
  theme: 'system' | 'light' | 'dark';
  sidebarOpen: boolean;
  sidebarWidth: number; // 200..420
  workspaceOpen: boolean; // global right pane
  workspaceWidth: number;
  enterSends: boolean;
  /** The person's answer to "Invite people and agents who fit the topic?" (ui/meeting/RoomInviteQuestion.tsx). Absent = not asked yet. */
  meetingInvites?: 'ask' | 'always' | 'never';
  openAtLogin: boolean;
  /** Ask Codex for models again on this PC even when the last full refresh is recent. */
  relistCodexOnQuickRestart?: boolean;
  /** 0.3.20: this device does not go to standby while the app runs on mains power, or at night while work is queued (runtime/day/keep-awake.ts, the one rule); the screen may still turn off. */
  keepPcAwake: boolean;
  /** 16.12.2026: Windows wakes this PC from sleep for work with a time (the launcher task's WakeToRun, main/launcher-windows.ts). Absent = on. */
  wakeForWork?: boolean;
  /** 19.12.2026, Windows: Autark closes heavy programs nobody uses when memory is short (runtime/system/pc-cleanup.ts). Absent = on. */
  closeUnused?: boolean;
  /** 19.12.2026: this person gets beta versions too, on every PC and phone of theirs but Apple's (shared/model/autark-releases.ts). Absent = off. */
  betaVersions?: boolean;
  /** The person's order of the rail's destinations (ui/shell/nav-order.ts); [] or absent = the default order. */
  navOrder?: string[];
  /** The person has read what the plus above Tasks is for (ui/plugins); it never comes back, on none of their devices. Absent = not yet. */
  pluginsIntroSeen?: boolean;
  /**
   * The plan logins the person said "Not here" to (accounts.declineFound), as the offer's keys such as "codex:default": one
   * list for the whole company – the settings sync carries it between their PCs, so none of them offers the login again.
   * "Use" / "Add again" take a key out. Absent = none.
   */
  declinedLogins?: string[];
}

export interface NotificationSettings {
  enabled: boolean;
  sound: boolean;
  /** How a PC rings when an agent calls (model/ringtone.ts); absent = the bell. */
  ringtone?: RingtoneName;
  /** A line at the bottom while an agent uses this PC, with Watch (default false: feedback 17.11.2026 – agents use the PC all day). */
  computerUse: boolean;
  quietHours?: { from: string; to: string };
  /** What may interrupt: human to-dos, blockers, important messages (always quiet otherwise). */
  pushFor: Array<'todo' | 'blocker' | 'important' | 'done' | 'reply'>;
}

/** Voice (skill page autark/settings explains every key). Hearing: this PC's model → a transcription service → the free listening model. */
export interface VoiceSettings {
  /** Names and terms the recognizer should know (≤ 1000, each ≤ 120 characters); old {term} objects read as their term. */
  vocabulary: string[];
  /** 'auto': a chat's voice mode uses Realtime voice when an OpenAI or Google key offers it; 'off': this PC's speech. Default 'off' (it bills per minute). */
  realtime: 'auto' | 'off';
  /** The call's voice – one plain choice, no Auto (CEO 17.12.2026). Unset until a ChatGPT plan sets it or the person picks one; a pick sticks (voice-choice.ts). */
  engine?: VoiceEngineId;
  /** Explicit choice of GPT-Live 1.2 with metered video, never implied by an API key or a plan fallback. */
  apiVideo?: boolean;
  /** The local speech-to-text model (shared/model/local-speech-models.ts id; '' or unset = none). */
  localStt?: string;
  /**
   * A voice message for an agent whose model cannot hear (owner 20.12.2026, runtime/voice/retake.ts): 'auto' (default) –
   * heard once more, tagged, by a model that hears on any free or plan account, a $20 plan too (owner 21.12.2026); 'off' –
   * never. A pay-per-use key is never billed for it. An older stored 'on' reads as 'auto'.
   */
  retake?: 'auto' | 'off';
  /** "Hey Autark" on this PC (main/float-hey.ts): the bubble listens for the words. Off unless switched on. */
  hey?: boolean;
}

/**
 * settings.json "Models": which model each use takes (shared/model/models-uses.ts – 'auto', a model id
 * '<provider>:<model>', for work also a plan's provider id, for the media uses also 'off'), how 'auto' picks and
 * whether anything billed beyond a plan may run.
 */
export interface RoutingSettings {
  work: string;
  decision: string;
  voice: string;
  stt: string;
  tts: string;
  /** media.speak's voice; "auto": Text to speech's choice (shared/model/models-uses.ts routeValue). */
  speech: string;
  image: string;
  video: string;
  music: string;
  sound: string;
  costMode: 'economy' | 'balanced' | 'best';
  allowPaidFallback: boolean; // false: a hard lock on a plan's paid extra usage and a CLI signed in with an API key; a connected key runs after the plans (runtime/accounts/paid-lock.ts); true: paid accounts compete with plans
  /** The person's own text for a model, by its name or id: in the agents' model table and models.list in place of our note (22.12.2026). */
  notes?: Record<string, string>;
}

/**
 * The first run (ui/onboarding): the choice card (step 'tour': new company or my other PC), the AI card, then About
 * you; 'done' once it is through. A stored 'team'
 * or 'voice' (older cards), or 'browsers' (the saved-passwords card, removed 15.12.2026), reads as 'about'. "Set up team again" starts at 'ai'.
 */
export type OnboardingStep = 'tour' | 'ai' | 'about' | 'done';
export const ONBOARDING_STEPS: readonly OnboardingStep[] = ['tour', 'ai', 'about', 'done'];

export interface Settings {
  profile: Profile;
  preferences: Preferences;
  notifications: NotificationSettings;
  voice: VoiceSettings;
  routing: RoutingSettings;
  /**
   * `step`: the first-run layer's card – 'done' once it is through (installs finished before it existed read
   * 'done', migration 69); `completed`: the Manager finished the setup interview.
   */
  onboarding: { completed: boolean; step: OnboardingStep; deviceSetup?: boolean };
  /**
   * Where reports go is the team's receiver shipped with the build (resources/feedback/receiver.json, B-055), never a
   * setting: the old repo/privateRepo/endpoint values were removed (migration 55, 23.10.2026).
   * `receive`: whether a company that holds the service account key picks the reports up (runtime/feedback/receive.ts).
   */
  feedback: { receive: boolean };
  pwa: { bind: 'localhost' | 'lan' | 'tailscale' };
  devices: DeviceSettings;
  /** B-078: the public skill library; absent in settings read before it existed (then publish counts as on). */
  library?: LibrarySettings;
  /** How fast the agent's pointer moves in the person's own style (shared/model/pointer-pace.ts); absent = each way's default. */
  pointer?: { pace?: number };
  /** Owner 18.12.2026: the person's own addresses on Teams, Zoom, Google Meet … (shared/model/meeting-addresses.ts); absent while none is saved. */
  meetings?: { addresses?: MeetingAddress[] };
  /** The API connections, by id (shared/model/provider-entries.ts); absent while there are none. */
  providers?: Record<string, ProviderEntry>;
  /** Owner 19.11.2026: the security mode and its switches (shared/model/security-settings.ts); read it with securityOf. */
  security?: SecuritySettings;
  /** Company-local opt-in for explicitly configured MCP connector result projections. */
  apps?: { resultProjection: boolean };
  /** Opt in to matching and ranking partial queries of the agent's chat.read with a query (chat.search before 19.12.2026). */
  chat?: { rankedSearch: boolean };
  /**
   * The plugins of <data>/plugins, by their folder's name: which are paused, and what the person changed in each device's
   * bar, by its row in devices.list ('self' = this PC's own window). `only`: a plugin that was installed for some devices
   * shows on those alone; without an entry it shows on every one. Read a bar with barDashboards (shared/model/plugins.ts).
   */
  plugins?: { paused: string[]; bars?: Record<string, PluginBar>; only?: Record<string, string[]> };
  /** KI-Texte 02.12.2026: how the AI works – Settings › AI (read it with aiOf); absent in settings read before it existed. */
  ai?: AiSettings;
  /** Calls rebuilt (DESIGN 07.12.2026 §2.8): ringing, the Audio Port; absent = CALL_SETTINGS_DEFAULT (shared/model/call-live.ts). */
  calls?: CallSettings;
  /** How Moonwalk works for a person (shared/model/moonwalk.ts); absent = its defaults. */
  moonwalk?: MoonwalkSettings;
}

/** One device's bar. A dashboard that neither list names shows there, after the arranged ones. */
export interface PluginBar {
  /** The dashboards the person unticked there. */
  off?: string[];
  /** The person's order; an unticked dashboard keeps its place in it. */
  order?: string[];
}

// CEO 14.12.2026: English only – the team-language choice (ai.language) is gone. 19.12.2026: no text tells an agent which language to use.
// 20.12.2026 (2.1.40, the owner's word): the parts-at-once setting (ai.partsAtOnce) is gone – every part starts at once (shared/model/splits.ts PARTS_AT_ONCE).
export interface AiSettings {
  /** 16.12.2026: USD one task may use (own turns + split parts, plan turns at list price) before the task brake asks; 0 = none. */
  taskSpendUsd?: number;
}

/** The least all of Autark may hold on a PC (runtime/system/pc-memory.ts budgetOf): five idle companies alone hold about 1.4 GB on Windows (18.12.2026); less would only ever hold parts back. */
export const MEMORY_LEAST_GB = 3;

/** Settings › AI with its defaults (no task spend limit). */
export function aiOf(settings: Pick<Settings, 'ai'> | undefined): Required<AiSettings> {
  return { taskSpendUsd: Math.max(0, settings?.ai?.taskSpendUsd ?? 0) };
}

/** The company's security settings: the stored section, or Trust AI mode's defaults when a file has none yet. */
export function securityOf(settings: Pick<Settings, 'security'> | undefined): SecuritySettings {
  return settings?.security ?? securityDefaults('trust');
}

/** Linked PCs: the dedicated peer listener other PCs reach this PC on (runtime/http/peer-server.ts). */
export interface DeviceSettings {
  /** 'lan' every interface, 'tailscale' only this PC's tailnet addresses, 'off' never opens. */
  peer: 'lan' | 'tailscale' | 'off';
  /** Port of the peer listener (another free port when it is taken). */
  peerPort: number;
  /**
   * Remote: other devices find this one by the company's codes (Company ID, My ID) and may ask to join (the person
   * accepts each request); keeps the peer listener open. Absent = on (older settings files).
   */
  findable?: boolean;
  /**
   * The meeting server (wss://…, shared/model/relay.ts relayAddress) linked PCs in other networks find
   * each other at. Absent = Autark's own (DEFAULT_RELAY); empty = off.
   */
  relay?: string;
  /** F25: a linked PC may reach this PC over a WebRTC data channel set up through the meeting server (PC ↔ PC only since 02.12.2026). Absent = on. */
  rtc?: boolean;
  /** F25: the STUN servers ("stun:host:port", ≤ 4) offered for it; empty = none (then only on the same network or
   * tailnet). Absent = DEFAULT_STUN (shared/model/relay.ts). */
  stun?: string[];
  /** 22.12.2026: this PC may be the relay of its company's meetings (runtime/calls/relay) and, since 29.12.2026, of its devices' links (devices/pass.ts). Absent = on. */
  meetingRelay?: boolean;
  /**
   * 0.3.19 (23.11.2026): "Wake while closed" – while the app is closed a small helper waits, so Wake from my phone or
   * another PC and scheduled work start it again (Windows: kept alive by the desktop broker service). Absent = on.
   */
  wakeHelper?: boolean;
}

/** Partial deep update accepted by settings.update. */
export type SettingsPatch = {
  [K in keyof Settings]?: Partial<Settings[K]>;
};

export interface FileRef {
  id: string; // sha256
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  textPreview?: string; // extracted text head (pdf/text)
  width?: number;
  height?: number;
  durationMs?: number;
}

export interface UpdateState {
  status: 'development' | 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'current' | 'error';
  version: string;
  availableVersion?: string;
  percent: number;
  restartAt?: number;
  message?: string;
  /** Failed update step; background check failures need no global retry control. */
  failure?: 'check' | 'download' | 'open' | 'restart';
  automaticInstall: boolean;
  /** A Linux .deb install: installing asks for the system password, so it happens on a click at that PC, never by itself. */
  needsPassword?: boolean;
  /** The person closed that password window: nothing failed, the update is offered again until the next click. */
  cancelled?: boolean;
  downloadURL?: string;
}

export interface SystemInfo {
  version: string;
  platform: string;
  arch: string;
  dataDir: string;
  deviceId: string;
  deviceName: string;
  packaged: boolean;
  startedAt: number;
  /** The company runs on a phone (HostApi.noScreen). */
  onPhone?: true;
  /** This PC takes its name and logo from the company the person joined, rather than editing them here. */
  seat?: true;
  /** Whether linked PCs can reach this PC right now (Settings › Devices shows it). */
  peer?: PeerListenerState;
  /** RC1: what this start did after an update or a crash ("Updated to X · N tasks continued"), shown once. F25: `failed` – an
   *  install did not land ("The update to X did not install · …"): its line stays until Dismiss and Settings › About shows it;
   *  `to` – the version it would have brought (main's updater does not install that one by itself again). */
  notice?: { id: string; text: string; at: number; failed?: true; to?: string };
  /** task_ss5jx8n6: what runs bash on this Windows PC (runtime/engines/posix-shell.ts); absent elsewhere and until probed. */
  posixShell?: PosixShellState;
  /** Linux: the app runs without Chromium's sandbox, with the command that fixes it where there is one (host/linux-sandbox.ts). */
  sandboxOff?: SandboxOff;
  /** 16.12.2026, Windows: whether the power plan lets timers wake this PC, on mains and on battery (runtime/day/wake-timers.ts). */
  wakeTimers?: { ac: boolean; battery: boolean };
  /** 2.1.90, macOS: whether Autark has Full Disk Access – without it macOS asks again and again for folders (host/mac-disk-access.ts). */
  diskAccess?: 'granted' | 'missing';
  /** 19.12.2026: the last regular cleaning that closed programs on this PC (runtime/system/pc-cleanup.ts). */
  lastCleanup?: { at: number; names: string[]; bytes: number };
}

/** Present only when the app runs without the sandbox; `fix`: the command for one terminal, where we know one. */
export interface SandboxOff {
  fix?: string;
}

/**
 * What runs a POSIX script on a Windows PC: 'git-bash', WSL's bash, or 'none' (PowerShell only). `gitBash`: 'blocked' –
 * Smart App Control stopped it (exit 0xC0E90002); 'failed' – another exit; 'missing' – none found.
 */
export interface PosixShellState {
  kind: 'git-bash' | 'wsl' | 'none';
  gitBash: 'ok' | 'blocked' | 'failed' | 'missing';
  /** The WSL distribution bash runs in (kind 'wsl'). */
  distro?: string;
}

/** The dedicated peer listener: open while a pairing is in flight or a PC is linked. */
export interface PeerListenerState {
  /** 'closed' until a PC is linked or a pairing is open; 'error' when it could not listen. */
  status: 'open' | 'closed' | 'off' | 'error';
  mode: DeviceSettings['peer'];
  /** Port it listens on (while open). */
  port?: number;
  /** Base URLs other PCs dial (http://<ip>:<port>), tailnet first; empty unless open. */
  addresses: string[];
  /** Why it could not listen: a socket error code (EADDRINUSE, EACCES …) or NO_TAILNET. */
  error?: string;
}

export interface ResourceState {
  freeMemoryMb: number;
  totalMemoryMb: number;
  cpuCount: number;
  heavySlots: number; // B-080: the parts an agent runs at once (shared/model/splits.ts PARTS_AT_ONCE); no lane has a global limit
  heavyInUse: number; // running heavy processes (engine CLIs)
  queued: number; // due wakes not run yet
  processes: Array<{ kind: string; pid: number; accountId?: string; idleMs: number }>;
  /** Added by MM9: the runtime process itself. */
  runtime?: RuntimeUsage;
}

/** Added by MM9: memory and CPU of the runtime process, and its resident knowledge vector index. */
export interface RuntimeUsage {
  pid: number;
  rssMb: number;
  heapUsedMb: number;
  /** V8's reserved heap and the memory outside it (Buffers, native objects such as SQLite's cache): with rss they say where the process's size sits. */
  heapTotalMb?: number;
  externalMb?: number;
  /** CPU time (user + system) since the process started. */
  cpuMs: number;
  uptimeMs: number;
  /** CPU share of one core since the previous system.resources read (or since start), in percent. */
  cpuPercent: number;
  /** Resident vector index worker threads (0 after 10 idle minutes) and their vector memory. */
  vectorWorkers: number;
  vectorIndexMb: number;
}

/** B-044 open file system: the one documented data route `<data>` (Electron userData or WORKFORCE_TEST_DATA). */
export interface RootInfo {
  /** Absolute path of `<data>`. */
  path: string;
  /** Absolute path of the workspace (projects, shared skills). */
  workspace: string;
  /** Absolute path of the generated map `<data>/README.md` (every folder, who writes it, what it does). */
  readme: string;
  /** Quiet notices of the folder's files right now (e.g. a section of settings.json that was not used); absent = none. */
  notices?: string[];
}

declare module '../api/methods.ts' {
  interface Methods {
    /** B-044 (OPEN-FS), owner: where `<data>` and its map are (Settings › About "Autark folder"); B-081 `device`: that linked CEO PC's. */
    'system.root': { params: { device?: string } | void; result: RootInfo };
  }
}
