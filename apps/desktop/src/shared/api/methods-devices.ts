// RPC contract part: linked devices (list, rename, remove; 19.11.2026 bye and wake), the phone/browser app (push), computer use on this PC (the live preview, the activity pill and the person's simple
// Stop / Resume), and the session. Handlers: runtime/rpc/handlers/devices.ts (session.info:
// session.ts). Connecting PCs: shared/model/remote.ts.
// Merged into Methods by module augmentation (split from methods.ts by area).
// Owns: these method shapes and their result types (SessionInfo – re-exported by methods.ts).
// Never: behaviour.

import type { AwayReason, Device, DeviceElsewhere, DeviceKind, PushConfig, PwaState } from '../model/devices.ts';
import type { FolderView } from '../model/folders.ts';
import type { PcSecurity } from '../model/security-settings.ts';
import type { Settings } from '../model/system.ts';
import type { ComputerActivityState } from '../model/computer.ts';
import type { MethodName } from './methods.ts';

/** devices.give: the devices' row ids, the person who gets them, whether they become a CEO with it, the name of the one who is left. */
export interface DeviceGiveInput { devices: string[]; to: string; ceo?: boolean; name?: string }
/** devices.given: what giving back would do – to whom, the devices' names, when it was given, and whether the person is a member, or only invited, again; `refused`: whom the device cannot go to from here, by record id, and where it can. */
export interface DeviceGift { back?: { to: string; at: number; devices: string[]; member?: true; invited?: true }; refused?: Record<string, string> }

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- devices, phone app
    'devices.list': { params: void; result: Device[] };
    'devices.rename': { params: { id: string; name: string }; result: Device };
    /**
     * Removes a device from the company everywhere (identity-sync P5: signed, it reaches every linked device and the meeting
     * server; its links end at once). A browser without a key: its token ends here. `companies` (24.12.2026): the folders of
     * the person's other companies on this PC it leaves too – only its own person says that; `failed` names those that did not.
     */
    'devices.revoke': { params: { id: string; companies?: string[] }; result: { ok: true; failed?: string[] } };
    /** Asked before that (24.12.2026): where else the person's own device is; null: it is not theirs, or it is the PC that answers. */
    'devices.elsewhere': { params: { id: string }; result: DeviceElsewhere | null };
    /** A person lets a device go that is on hold here (Device.held). */
    'devices.keep': { params: { id: string }; result: { ok: true } };
    /** The device switch "Agents may work on this device" (17.12.2026): `on` true switches agents off there – nothing runs there for an agent. */
    'devices.commOnly': { params: { id: string; on: boolean }; result: { ok: true } };
    /** 2.1.83: a CEO sets a member's PC's mode and switches (the whole section, without pcUse) – that PC takes them from the devices list. */
    'devices.setSecurity': { params: { id: string; security: PcSecurity }; result: { ok: true; security: PcSecurity } };
    /**
     * Gives devices of one person to another active person of the company (18.12.2026, runtime/company/give.ts) – the person at
     * a CEO's device, or an agent here in Trust AI mode; all or nothing. `devices.giveBack` undoes the last gift the device was in; `devices.given` says what
     * that would be.
     */
    'devices.give': { params: DeviceGiveInput; result: { ok: true } };
    'devices.giveBack': { params: { id: string }; result: { ok: true } };
    'devices.given': { params: { id: string }; result: DeviceGift };
    /**
     * Sicher-Runde 19.11.2026: main's own link only, right before a deliberate stop – this PC tells its linked PCs why it goes
     * (device.bye) and, on the person's quit, writes the wake helper's file; `sleeper`: main starts the helper after the stop.
     */
    'devices.bye': { params: { reason: AwayReason; /** with 'quit': the company stood still and ends itself (main/company-rest.ts) */ rests?: true }; result: { ok: true; sleeper: boolean } };
    /**
     * Starts my own linked PC: a signed wake through the meeting server to its wake helper (runtime/devices/wake.ts) – `helper`: it took it –, else a
     * wake-up packet (`packet`) from my PCs that are on, `by` their names (sync/wake-near.ts). `there` false: none of them is in that PC's network.
     */
    'devices.wake': { params: { id: string }; result: { ok: true; packet?: true; helper?: true; by?: string[]; there?: false } };
    /** Is my own linked PC on, with only its Autark closed? True while its wake helper waits; it starts nothing, and rejects when nobody can tell. */
    'devices.waiting': { params: { id: string }; result: { waiting: boolean } };
    /** The synced folders (19.12.2026, runtime/devices/folders/): their devices, state and conflicts. The AI sets one up (folders.sync). */
    'folders.list': { params: void; result: FolderView[] };
    /** Decides a conflict as it was shown: `keep` a version's id or 'both'. Refused (conflict) when a version changed since. */
    'folders.settle': { params: { folder: string; path: string; shown: string; keep: string }; result: { ok: true } };
    /** Ends a synced folder, or only one device's part in it; the files stay. */
    'folders.end': { params: { folder: string; device?: string }; result: { ok: true } };
    'pwa.state': { params: void; result: PwaState };
    'pwa.enable': { params: { enabled: boolean; bind?: Settings['pwa']['bind'] }; result: PwaState };
    'pwa.pushSubscribe': { params: { subscription: unknown }; result: { ok: true } };
    /** Any paired device: can the PC push, its VAPID key, and is this browser's subscription (`endpoint`) stored? */
    'pwa.pushConfig': { params: { endpoint?: string } | void; result: PushConfig };
    /** Any paired device: removes only the caller's own subscription(s) (the owner's only by endpoint). */
    'pwa.pushUnsubscribe': { params: { endpoint?: string } | void; result: { ok: true; removed: number } };
    /** One current screenshot of a device's screen for the person's live view (not an agent tool). */
    'computer.preview': { params: { deviceId?: string; display?: number }; result: { dataUrl: string; width: number; height: number; at: number } };
    /** What agents do on this PC right now and whether the person stopped computer use. */
    'computer.activity': { params: void; result: ComputerActivityState };
    /** Whether the mouse or key input this PC got at `at` (epoch ms) was an agent's, of any company here (computer/injected.ts). */
    'computer.agentInput': { params: { at: number }; result: { agent: boolean } };
    /** The person's Stop: agents' computer calls here end and new ones are refused until Resume. */
    'computer.stop': { params: void; result: ComputerActivityState };
    /** The person's Resume. */
    'computer.resume': { params: void; result: ComputerActivityState };

    // ----------------------------------------------------------------- session
    /** Who this connection is and which methods it may call (open to every authenticated client). */
    'session.info': { params: void; result: SessionInfo };
  }
}

/**
 * Result of `session.info`: computed from the handler table for the caller's scope with the rule the server enforces
 * (each method's `who`, rpc/table.ts) – the interface gates its controls with it and keeps no list of its own.
 */
export interface SessionInfo {
  kind: 'owner' | 'device' | 'person'; // person: a person of the organisation (shared/model/people.ts)
  /** Loopback, local https proxy or tailnet. */
  secure: boolean;
  /** 2.1.163: the row of devices.list this session is – the phone or browser asking; the PC's own window is the row with `self`. Absent from older PCs. */
  device?: string;
  /** That row's kind; absent like `device`, and from PCs before plugins could be for PCs or phones only. */
  deviceKind?: DeviceKind;
  allowedMethods: MethodName[];
  /** This session's voice.transcribe accepts voicedWindow. Older runtimes reject unknown keys. */
  voicedWindow?: true;
  /** This PC takes files of any size its disk has room for, and the `size` with a chunk of files.uploadChunk. Absent from older PCs: 300 MB at most, and they refuse the unknown key. */
  anySizeUpload?: true;
  /** This runtime checks chatRef on sends, draft saves and upload chunks. */
  chatRefs?: true;
  /** chats.thread can require the task's original creation time. */
  taskRefs?: true;
  /** The methods this connection would be allowed over a secure transport only ("Open the HTTPS address"); absent from PCs before 0.3.28. */
  insecure?: MethodName[];
  /**
   * The old capability list, fixed per kind – sent for interfaces before 0.3.28, which still check it (a phone app carries
   * its own interface); this interface never reads it. It goes once no supported interface reads it.
   */
  capabilities?: readonly string[];
}

export {};
