// Dependencies of the RPC surface that are not part of RuntimeServices (they serve clients,
// not agents): phone/browser access, the linked PCs, onboarding, system/restart, live
// screen preview, transcription, model policies, legacy import, the media library, agent
// portability/backup and connecting PCs.
// The composition root (compose/network.ts) fills one RpcExtras object.
// Owns: the interface shapes only. Never: implementations.

import type { DeviceGift, DeviceGiveInput } from '../../shared/api/methods-devices.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { LocalSpeechModels } from '../../shared/model/local-speech-models.ts';
import type { Device, PushConfig, PwaState } from '../../shared/model/devices.ts';
import type { ModelPolicy } from '../../shared/model/providers.ts';
import type { ResourceState, Settings, SystemInfo } from '../../shared/model/system.ts';
import type { HeardSegment, HeardWord } from '../../shared/api/methods-app.ts';
import type { SpanMark, Stamp } from '../../shared/voice/marks.ts';
import type { MediaFilter, MediaInfo, MediaPatch } from '../../shared/model/media.ts';
import type { RelayState } from '../../shared/model/relay.ts';
import type { InviteRole, InviteView, RemoteOutgoing, RemoteState } from '../../shared/model/remote.ts';
import type { JoinerInfo } from '../devices/pair-proof.ts';
import type { HeldLook } from '../remote/find.ts';
import type { Naming } from '../remote/requests.ts';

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
  /** The devices that are out and that a person is asked about here (company/asks.ts). */
  asked?(): Device[];
}

/** identity-sync P5: the company island (runtime/company) – removals everywhere and communication only. */
export interface CompanyApi {
  /** The company's public key, once this device holds it: the QR codes' links name it. */
  keys: { pub(): string | undefined };
  /** The key of a device of the devices list (by its row id), if it has one. */
  keyOf(deviceId: string): string | undefined;
  /** Removes the device with this key everywhere (any device of the company does it for any other; throws forbidden once this one is out). `own`: this PC's own person said so (company/own-removals.ts). */
  remove(key: string, word?: { own?: boolean }): void;
  /** 23.12.2026: has this very PC removed: a linked PC of the company does it (company/remove-self.ts). Throws, and nothing changed, when none can. */
  removeSelf(): Promise<void>;
  /** A person lets a device go that is on hold here, or says that one they are asked about is still theirs (company/held-view.ts); throws forbidden where this PC may not. */
  keep(deviceId: string): void;
  setCommOnly(deviceId: string, on: boolean): void;
  /** Devices to another person of the company, the reverse, and what the reverse would do (runtime/company/give.ts). */
  give(input: DeviceGiveInput): void;
  giveBack(deviceId: string): void;
  given(deviceId: string): DeviceGift;
  /** 22.12.2026: a sibling company of the account here names a phone's device mark and the keys it had there before (devices/marks.ts sibling). */
  marked(key: string, mark: string, was: readonly string[]): void;
  /** 23.12.2026: this device leaves alone: the others hear its goodbye (company/leaving.ts alone()); the answer takes it back. `stop`: the claim of an add that is stopped. */
  leaveAlone(stop?: string): Promise<() => void>;
  /** A phone's own signed goodbye (phone.forget): whether that phone is off the list now, or as soon as the answer to it is out. */
  phoneGone(key: string, gone: unknown): Promise<boolean>;
  /** 21.12.2026: this company off all my devices (company/leaving.ts). */
  leaveAll(): Promise<void>;
  /** The same for the phone with this key (phone.leave), asked `at` when no PC answered it then; `answer` replies to the phone before this PC goes. */
  leaveForPhone(key: string, answer: () => void, at?: number): Promise<void>;
}

export interface OnboardingApi {
  /** Owner, "Set up team again": onboarding is open again at step 'ai' – the first-run layer and the onboarding skill return. */
  reset(): void;
  /** B-044: the first-run cards are through – step 'done' and the app's start text as the person's line in the Manager's first chat. */
  start(): { conversationId: string };
  /** The PCs whose agents this one still waits for; none once an agent is here. */
  waiting(): { pcs: string[] };
  /** Waits no longer: a Manager of this PC's own, in his first chat. */
  startWithout(): { conversationId: string };
}

export interface SystemApi {
  info(): SystemInfo;
  resources(): ResourceState;
  /** May the app restart for an update now without losing work? `personBusy`: a person is in a call or types – an update waits for them as long as it takes, for agents only a while (main/updates/restart-gate.ts). */
  restartReadiness(): { ready: boolean; reasons: string[]; personBusy: boolean };
  /** What keeps this company awake while its window is closed (compose/rest-readiness.ts); `awake`: "Keep this PC awake" is on; `still`: main's last look found nothing. */
  restReadiness(still?: boolean): { busy: readonly string[]; next: number | null; mark: string; awake: boolean };
  /** A person typed on one of their devices just now (ui.saveDraft). */
  personTyped(): void;
  /** Pause new wakes, checkpoint runs, flush WAL (cancel resumes). B-080: `to` – the update's version, answered at the next start. */
  prepareRestart(cancel?: boolean, to?: string): Promise<void>;
}

export interface ComputerPreviewApi {
  preview(input: { deviceId?: string; display?: number }): Promise<{ dataUrl: string; width: number; height: number; at: number }>;
}

export interface VoiceApi {
  /** The plain text with its unsure places as spans (B-082; a local model also gives segment and word times). `before`: context, `live`: a conversation line. */
  transcribe(input: { fileId: string; language?: string; chatId?: string; before?: string; voicedWindow?: boolean; live?: boolean }): Promise<{ text: string; marks?: SpanMark[]; stamps?: Stamp[]; segments?: HeardSegment[]; words?: HeardWord[] }>;
  /** Local speech (voice/local/service.ts through the Transcriber). */
  localModels(): LocalSpeechModels;
  /** One short WAV read by this PC's own speech model, never a service; nothing is stored. */
  hearLocal(bytes: Uint8Array): Promise<string>;
  /** A consenting room speaker's short WAV: included transcription only, never a stored file. */
  canHearRoom?(): boolean;
  hearRoom?(bytes: Uint8Array, signal: AbortSignal): Promise<string>;
  pullLocal(id: string): Promise<{ ok: true }>;
  /** Claude Code at this PC's microphone (voice/claude/hearing.ts; absent: this runtime has none). */
  readonly claude?: import('../voice/claude/hearing.ts').ClaudeHearing | undefined;
}

export interface PolicyApi {
  set(scope: { agentId?: string }, policy: ModelPolicy): void;
}

/** Media library (src/runtime/media/service.ts MediaService). */
export interface MediaApi {
  /** `without`: chats whose files stay out, unless another chat has them too. */
  list(filter: MediaFilter, without?: readonly string[]): MediaInfo[];
  /** `by` = 'human' (RPC) or an agent id (tools). */
  describe(fileId: string, patch: MediaPatch, by: string): MediaInfo;
  get(fileId: string): MediaInfo | undefined;
}

/** Whole-installation backup/restore (src/runtime/portability). */
export interface PortabilityApi {
  backup(dir?: string): Promise<{ path: string; bytes: number }>;
  restore(path: string): Promise<{ ok: true; id: string }>;
}

/** Pairing devices to the company (Settings › Devices): runtime/remote/service.ts and runtime/company (P5). */
export interface RemoteApi {
  state(): RemoteState;
  /** Settings › Devices shows this device's codes (remote.state): the peer listener opens for a while (the linking window). */
  codesShown(): void;
  /** The Company ID and My ID, once here. */
  ids(): { companyId?: string; myId?: string };
  /** Loads a stored company key again when the keychain was slow (5.1.7); true once this device holds it. */
  keyReady(): Promise<boolean>;
  /** Is a device of the company this code (nine digits; `by.company`: its key, when a link named it) names reachable? None: not_found. Asks nobody to accept. `held`: which folder here holds it (a refusal's details). */
  find(code: string, by?: { company?: string }, held?: HeldLook['by']): Promise<void>;
  /** "Enter a code": a Company ID or My ID; `name`: the name I propose for my person (Company ID). */
  connect(input: { code: string; name?: string }): Promise<RemoteOutgoing>;
  /** The person's yes to an agent's request. */
  confirm(): Promise<RemoteOutgoing>;
  /** After typed digits: the code the person reads on the other device. */
  check(typed: string): RemoteOutgoing;
  /** Whom this device joins as (a Company ID request): one of the company's people, or a new person's name. */
  joinAs(name: string): Promise<RemoteOutgoing>;
  cancel(): void;
  /** This device's own request to join a company is open, or still looks for it. */
  joining(): boolean;
  /** A phone of this account, vouched for by a sibling company here; `later`: the person tapped it there, without an Accept. */
  linkPhone(info: JoinerInfo, later?: import('../remote/profile-phone.ts').Later, about?: import('../../shared/company/index.ts').About): Promise<Record<string, unknown> | undefined>;
  /** A new folder on the person's other PC, vouched for by a sibling company here (remote/profile-pc.ts). */
  linkPc(approval: import('../remote/profile-pc.ts').PcApproval): Promise<import('../remote/profile-pc.ts').PcGrant>;
  /** A ticket redeemed on one of the person's own lines. A runtime without this method gives nothing. */
  handOver?: import('../remote/service.ts').RemoteService['handOver'];
  /** How a device of this company's own person stands with it (remote/standing.ts); undefined: it is offered nothing. */
  standing(person: string, device: import('../remote/company-offers.ts').Asking, speaks?: import('../remote/standing.ts').Speaks): import('../remote/company-offers.ts').Standing | undefined;
  /** This new folder's company followed from the person's other PC: `take` gets its grant for this device; `dir`: the folder whose add must still stand (remote/followed.ts). */
  followed(take: (self: JoinerInfo) => Promise<import('../remote/profile-pc.ts').PcGrant>, dir?: string): Promise<{ ok: true }>;
  /** A request waiting on another device is decided there (the promise); one waiting here at once. */
  decide(id: string, accept: boolean, naming: Naming): import('../remote/request-types.ts').Decided;
  /** This device's public key: does a company's QR code name this very device (remote.qr {code})? */
  deviceKey?(): string;
  /** The text of the company's QR code; undefined while this device takes no requests. */
  qrText?(): Promise<string | undefined>;
  /** A new Company ID (a CEO's device): every device takes the new key. */
  newCompanyId(): Promise<string | undefined>;
  /** 2.1.87: a single-use join code (remote/invites.ts) – its text is in this answer only. */
  invite(input: { name?: string; role?: InviteRole }): Promise<{ code: string; invite: InviteView }>;
  invites(): InviteView[];
  revokeInvite(id: string): number;
}

/** The meeting server (devices/rendezvous/service.ts): its state for Settings › Devices. */
export interface RelayApi {
  state(): RelayState;
}

/** The port a phone's runtime opens for another phone of the company for some seconds (http/door.ts). */
export interface DoorApi {
  open(key: string, nets: readonly string[]): Promise<{ addresses: string[]; forMs?: number }>;
}

/** The doors of the meetings' guest links (devices/guest-doors.ts). */
export type GuestLinkApi = Pick<import('../devices/guest-links.ts').GuestLinks, 'list' | 'listen' | 'end'> & { doors: Pick<import('../devices/guest-doors.ts').GuestDoors, 'answer' | 'met' | 'left' | 'close'> };

/** What the composition root hands the handlers. */
export interface RpcExtras {
  media: MediaApi;
  portability: PortabilityApi;
  pwa: PwaApi;
  mesh: MeshApi;
  onboarding: OnboardingApi;
  system: SystemApi;
  computer: ComputerPreviewApi;
  voice: VoiceApi;
  policies: PolicyApi;
  catalogRefresh(): Promise<{ models: number; fetchedAt?: number }>;
  company: CompanyApi;
  remote: RemoteApi;
  /** The companies the person has on their other devices (remote/company-offers.ts). */
  offers: Pick<import('../remote/company-offers.ts').AccountOffers, 'forThisPc' | 'addHere'>;
  /** A device leaves the person's other companies on this PC too (remote/remove-elsewhere.ts). */
  elsewhere: Pick<import('../remote/remove-elsewhere.ts').RemoveElsewhere, 'of' | 'plan' | 'take' | 'holds' | 'removeHere'>;
  relay: RelayApi;
  door: DoorApi;
  guests: GuestLinkApi;
}
