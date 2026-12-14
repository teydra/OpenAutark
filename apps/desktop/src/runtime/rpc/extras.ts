// Dependencies of the RPC surface that are not part of RuntimeServices (they serve clients,
// not agents): phone/browser access, the linked PCs, feedback, onboarding, system/restart, live
// screen preview, transcription, model policies, legacy import, the media library, agent
// portability/backup, chat bridges and connecting PCs.
// The composition root (compose/network.ts) fills one RpcExtras object.
// Owns: the interface shapes only. Never: implementations.

import type { ClientScope } from '../../shared/api/protocol.ts';
import type { LocalSpeechModels, SpokenAudio } from '../../shared/model/local-speech-models.ts';
import type { Device, PushConfig, PwaState } from '../../shared/model/devices.ts';
import type { ModelPolicy } from '../../shared/model/providers.ts';
import type { FileRef, ResourceState, Settings, SystemInfo } from '../../shared/model/system.ts';
import type { HeardSegment, HeardWord } from '../../shared/api/methods-app.ts';
import type { SpanMark } from '../../shared/voice/marks.ts';
import type { MediaFilter, MediaInfo, MediaPatch } from '../../shared/model/media.ts';
import type { Bridge, ConnectTelegramInput } from '../../shared/model/bridges.ts';
import type { FeedbackContext, FeedbackHandled, FeedbackImageType, FeedbackInboxFetch, FeedbackInboxItem, FeedbackSetupResult, FeedbackStatus } from '../../shared/model/feedback-delivery.ts';

export interface PwaApi {
  state(): Promise<PwaState>;
  enable(input: { enabled: boolean; bind?: Settings['pwa']['bind'] }): Promise<PwaState>;
  /** Token → device scope (undefined when unknown/revoked). */
  authenticate(token: string): ClientScope | undefined;
  /** P5: a QR image (data URL) of a text – the codes' pair links (remote.qr). */
  qr(text: string): Promise<string>;
  /** True for the token of a removed phone/browser (closed with 4403, not 4401). */
  revoked?(token: string): boolean;
  revoke(deviceId: string, beforeDisconnect?: () => void): Promise<void>;
  pushSubscribe(subscription: unknown, scope?: ClientScope): void;
  /** Push readiness, the VAPID key and whether the caller's subscription is stored. */
  pushConfig(scope: ClientScope | undefined, endpoint?: string): Promise<PushConfig>;
  /** Removes only the caller's own subscription(s); returns how many. */
  pushUnsubscribe(scope: ClientScope | undefined, endpoint?: string): number;
}

export interface MeshApi {
  rename(id: string, name: string): Device;
  revoke(id: string): void;
}

/** identity-sync P5: the company island (runtime/company) – removals everywhere and communication only. */
export interface CompanyApi {
  /** The key of a device of the devices list (by its row id), if it has one. */
  keyOf(deviceId: string): string | undefined;
  /** Removes the device with this key everywhere (a CEO's device only; throws forbidden otherwise). */
  remove(key: string): void;
  setCommOnly(deviceId: string, on: boolean): void;
}

export interface RpcExtras {
  /** P5 (merged into RpcExtras): absent until the composition root wires it – devices.revoke then removes here only. */
  company?: CompanyApi;
}

/** The runtime's feedback parts: no report is created or kept here (each device writes its own row); status, the window's context, the team's reading tool. */
export interface FeedbackApi {
  /** Whether this build can send at all (a receiver is shipped) and whether this PC holds the team key; optional for simple fakes. */
  status?(): FeedbackStatus;
  /** Owner 24.11.2026: the runtime's part of a report the window seals itself (feedback.context); optional for simple fakes. */
  context?(text: string): FeedbackContext;
  /** B-055: the team inbox on the PC holding the team key (owner only; runtime/feedback/inbox.ts); optional for simple fakes. */
  inbox?: {
    list(): FeedbackInboxItem[];
    fetch(): Promise<FeedbackInboxFetch>;
    remove(id: string): { ok: true };
    /** Feedback 16.11.2026: done / not relevant (null clears); removed FEEDBACK_HANDLED_KEEP_MS later. */
    mark(id: string, as: FeedbackHandled | null): FeedbackInboxItem;
    /** Image `index` (0-based) of a stored report. */
    image(id: string, index: number): { mime: FeedbackImageType; dataBase64: string };
    /** R42: file `index` (0-based) of a stored report; optional for fakes. */
    file?(id: string, index: number): { name: string; mime: string; dataBase64: string };
  };
  /** B-055: wf feedback setup (owner only; runtime/feedback/setup.ts). */
  setup?(input: { project: string; apiKey: string; serviceAccountPath: string; rotate?: boolean }): Promise<FeedbackSetupResult>;
}

export interface OnboardingApi {
  /** Owner, "Set up team again": onboarding is open again at step 'ai' – the first-run layer and the onboarding skill return. */
  reset(): void;
  /** B-044: the first-run cards are through – step 'done' and the app's start text as the person's line in the Manager's first chat. */
  start(): { conversationId: string };
}

export interface SystemApi {
  info(): SystemInfo;
  resources(): ResourceState;
  /** May the app restart for an update now without losing work? */
  restartReadiness(): { ready: boolean; reasons: string[] };
  /** Pause new wakes, checkpoint runs, flush WAL (cancel resumes). B-080: `to` – the update's version, answered at the next start. */
  prepareRestart(cancel?: boolean, to?: string): Promise<void>;
}

export interface ComputerPreviewApi {
  preview(input: { deviceId?: string; display?: number }): Promise<{ dataUrl: string; width: number; height: number; at: number }>;
}

export interface VoiceApi {
  /** The plain text with its unsure places as spans (B-082; a local model also gives segment and word times). `before`: context, `live`: a conversation line. */
  transcribe(input: { fileId: string; language?: string; chatId?: string; before?: string; live?: boolean }): Promise<{ text: string; marks?: SpanMark[]; segments?: HeardSegment[]; words?: HeardWord[] }>;
  /** Local speech (voice/local/service.ts through the Transcriber). */
  localModels(): LocalSpeechModels;
  pullLocal(id: string): Promise<{ ok: true }>;
  speak(input: { text: string; voice?: string; language?: string }): Promise<SpokenAudio>;
}

export interface PolicyApi {
  /** `options.now`: an agent's new start model also runs its next turn at once (the agent page's "Now"), else from its next context. */
  set(scope: { agentId?: string; conversationId?: string }, policy: ModelPolicy, options?: { now?: boolean }): void;
}

// ------------------------------------------------------------------ added by R4 contracts

/** Media library (src/runtime/media/service.ts MediaService). */
export interface MediaApi {
  list(filter: MediaFilter): MediaInfo[];
  /** `by` = 'human' (RPC) or an agent id (tools). */
  describe(fileId: string, patch: MediaPatch, by: string): MediaInfo;
  get(fileId: string): MediaInfo | undefined;
}

/** Agent export, whole-installation backup/restore (src/runtime/portability). */
export interface PortabilityApi {
  exportAgent(id: string, opts: { includeKnowledge?: boolean }): Promise<FileRef>;
  backup(dir?: string): Promise<{ path: string; bytes: number }>;
  restore(path: string): Promise<{ ok: true; restartRequired: true }>;
}

/** Chat bridges to external messengers (src/runtime/bridges/service.ts Bridges). */
export interface BridgesApi {
  list(conversationId?: string): Bridge[];
  connectTelegram(input: ConnectTelegramInput): Promise<Bridge>;
  disconnect(id: string): void;
}

export interface RpcExtras {
  media: MediaApi;
  setCalendarRangeSync?(scope: ClientScope, enabled: boolean): void;
  portability: PortabilityApi;
  bridges: BridgesApi;
  pwa: PwaApi;
  mesh: MeshApi;
  feedback: FeedbackApi;
  onboarding: OnboardingApi;
  system: SystemApi;
  computer: ComputerPreviewApi;
  voice: VoiceApi;
  policies: PolicyApi;
  catalogRefresh(): Promise<{ models: number; fetchedAt?: number }>;
}

/** Pairing devices to the company (Settings › Devices): runtime/remote/service.ts and runtime/company (P5). */
export interface RemoteApi {
  state(): import('../../shared/model/remote.ts').RemoteState;
  /** Settings › Devices shows this device's codes (remote.state): the peer listener opens for a while (the linking window). */
  codesShown?(): void;
  /** The Company ID and My ID, once here. */
  ids(): { companyId?: string; myId?: string };
  /** Loads a stored company key again when the keychain was slow (5.1.7); true once this device holds it. */
  keyReady?(): Promise<boolean>;
  /** "Enter a code": a Company ID or My ID; `name`: the name I propose for my person (Company ID). */
  connect(input: { code: string; name?: string }): Promise<import('../../shared/model/remote.ts').RemoteOutgoing>;
  /** The name I propose while my Company ID request waits. */
  rename(name: string): Promise<void>;
  /** The person's yes to an agent's request. */
  confirm(): Promise<import('../../shared/model/remote.ts').RemoteOutgoing>;
  cancel(): void;
  /** A request waiting on another device is decided there (the promise); one waiting here at once. */
  decide(id: string, accept: boolean, naming: { name?: string; user?: number; personId?: string; newPerson?: import('../../shared/model/remote.ts').NewPerson; replace?: boolean }): void | Promise<void>;
  /** A new Company ID (a CEO's device): every device takes the new key. */
  newCompanyId(): Promise<string>;
}

export interface RpcExtras {
  /** Remote (merged into RpcExtras above): absent until the composition root wires it – remote.* then answer 'unavailable'. */
  remote?: RemoteApi;
}

/** The meeting server (devices/rendezvous/service.ts): its state for Settings › Devices. */
export interface RelayApi {
  state(): import('../../shared/model/relay.ts').RelayState;
}

export interface RpcExtras {
  /** The meeting server (merged into RpcExtras above): absent until wired – remote.relay then answers 'unavailable'. */
  relay?: RelayApi;
}
