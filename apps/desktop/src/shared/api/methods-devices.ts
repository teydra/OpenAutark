// RPC contract part: linked devices and phones (list, rename, remove; 19.11.2026 bye and wake), computer use on this PC
// (the live preview, the activity pill and the person's simple Stop / Resume), and the session. Handlers:
// runtime/rpc/handlers/devices.ts (session.info: session.ts). Connecting PCs: shared/model/remote.ts.
// Merged into Methods by module augmentation (split from methods.ts by area).
// Owns: these method shapes and their result types (SessionInfo – re-exported by methods.ts).
// Never: behaviour.

import type { AwayReason, Device } from '../model/devices.ts';
import type { ComputerActivityState } from '../model/computer.ts';
import type { DeviceCapability } from './protocol.ts';
import type { MethodName } from './methods.ts';

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- devices, phone app
    'devices.list': { params: void; result: Device[] };
    'devices.rename': { params: { id: string; name: string }; result: Device };
    /** Removes a linked PC (the link ends on both sides) or a phone/browser (its token ends). */
    'devices.revoke': { params: { id: string }; result: { ok: true } };
    /**
     * Sicher-Runde 19.11.2026: main's own link only, right before a deliberate stop – this PC tells its linked PCs why it goes
     * (device.bye) and, on the person's quit, writes the wake helper's file; `sleeper`: main starts the helper after the stop.
     */
    'devices.bye': { params: { reason: AwayReason }; result: { ok: true; sleeper: boolean } };
    /** Wakes my own linked PC whose app is closed: a signed wake through the meeting server to its wake helper (runtime/devices/wake.ts). */
    'devices.wake': { params: { id: string }; result: { ok: true } };
    /** One current screenshot of a device's screen for the person's live view (not an agent tool). */
    'computer.preview': { params: { deviceId?: string; display?: number }; result: { dataUrl: string; width: number; height: number; at: number } };
    /** What agents do on this PC right now and whether the person stopped computer use. */
    'computer.activity': { params: void; result: ComputerActivityState };
    /** The person's Stop: agents' computer calls here end and new ones are refused until Resume. */
    'computer.stop': { params: void; result: ComputerActivityState };
    /** The person's Resume. */
    'computer.resume': { params: void; result: ComputerActivityState };

    // ----------------------------------------------------------------- session
    /** Who this connection is and which methods it may call (open to every authenticated client). */
    'session.info': { params: void; result: SessionInfo };
  }
}

/** Result of `session.info`: computed from the handler table for the caller's scope. */
export interface SessionInfo {
  kind: 'owner' | 'device' | 'person'; // person: a person of the organisation (shared/model/people.ts)
  /** The device's capabilities (the owner holds all of them). */
  capabilities: DeviceCapability[];
  /** Loopback, local https proxy or tailnet. */
  secure: boolean;
  allowedMethods: MethodName[];
}

export {};
