// Device model: this PC, linked PCs, phones and browsers.
// 19.11.2026 (Sicher-Runde D2): a linked PC says why it goes (`away`, device.bye before a deliberate stop), the public key of
// its wake helper (`caps.wakeKey`, runtime/devices/wake.ts) and what its Update button did (`UpdateAnswer`, system.update).
// Fest round 22.11.2026 (G): the connection's quality now (`link`, LinkQuality – measured, never stored).
// Owns: the device registry shapes shared by runtime and UI, phone/browser access state, and the app version order (compareAppVersions).
// Never: carries private keys or one-time pairing secrets to the UI.

import type { PcSecurity } from './security-settings.ts';
import type { UpdateState } from './system.ts';

export type DeviceKind = 'pc' | 'phone' | 'browser';
// Every PC is home of its own data and linked PCs are peers ('home'); 'node' is only read from older
// pairings and means nothing else; phones and browsers are 'client'.
export type DeviceRole = 'home' | 'node' | 'client';

export interface DeviceCaps {
  engines?: string[]; // engines with logged-in accounts on that device
  computerUse?: boolean;
  browser?: boolean;
  shell?: boolean;
  screens?: number;
  adbPhones?: string[]; // phones attached to that PC over ADB (serials), as it last saw them
  appPhones?: string[]; // phones whose Autark app is attached to that PC (device ids): phone.* reaches them through it
  os?: string;
  /** F25 (16.11.2026): the Autark version that PC runs (Settings › Devices; a newer one on my own PC checks for the update here). Older PCs send none. */
  version?: string;
  /** 19.11.2026: the base64url Ed25519 public key of that PC's wake helper (runtime/devices/wake.ts); absent: it cannot be woken. */
  wakeKey?: string;
  /** 20.12.2026 (8-L3): that PC's own network cards' MACs (aa:bb:cc:dd:ee:ff), for a Wake-on-LAN packet while it sleeps (runtime/devices/wol.ts). */
  macs?: string[];
  /** 22.12.2026 (2.1.101): this PC runs inside that phone's Autark app (the phone's device id): a Linux without a screen or a browser. */
  onPhone?: string;
  /** 22.12.2026 (2.1.101): phones that say themselves whether agents may work on them (device ids), as that PC last heard: their switch is on the phone. */
  switchPhones?: string[];
  /** 23.12.2026: that PC's version starts a resting PC of mine when it has something for it (runtime/devices/rest-wake.ts); without it this PC does not rest. */
  restWakes?: boolean;
  /** That PC turns speech into text with what is set up on it (runtime/voice/linked-hearing.ts); absent: an older PC, nobody knows. */
  hears?: boolean;
}

/**
 * Fest round 22.11.2026 (G): how good this PC's connection to a device is now (runtime/devices/link-quality.ts, memory only):
 * the round trip (median of the last pings), `slow` from SLOW_LINK_MS, and for a linked PC its clock minus this PC's
 * (`offsetMs`, NTP-style); `at` is the newest sample.
 */
export interface LinkQuality { rttMs: number; slow?: true; offsetMs?: number; at: number }
/** A voice call turns awkward past ~150 ms each way (ITU-T G.114): a round trip from here on is a slow connection. */
export const SLOW_LINK_MS = 300;
/** A figure older than this says nothing about now (two catch-up rounds of a PC link, twenty pings of a page). */
export const LINK_STALE_MS = 5 * 60_000;

/** Why a linked PC is away: the person closed its app, it installs an update, or its Windows session ended. */
export type AwayReason = 'quit' | 'update' | 'session-end';
/**
 * What a linked PC said with `device.bye` right before a deliberate stop (cleared when its link is back). `rests`: nobody quit it –
 * its company stood still and ended itself, and starts again when something is due or for it (shared/model/company-rest.ts); it
 * comes with 'quit', which is all an older version reads.
 */
export interface DeviceAway { reason: AwayReason; at: number; rests?: true }

/**
 * system.update's answer (E4): what the PC's own updater says right after its fresh check – 'downloading' / 'downloaded' /
 * 'installing' (it goes on by itself), 'current' (the official feed has nothing newer), 'available' with
 * automaticInstall false (it installs by hand there), 'error' with its message, 'development' (no updater). A PC on an
 * older version answers only `{ ok: true }`.
 */
export type UpdateAnswer = { ok: true } & Partial<Pick<UpdateState, 'status' | 'version' | 'availableVersion' | 'message' | 'automaticInstall'>>;

/**
 * Orders two app versions ("0.3.8", "0.3.6-local.3"): negative when `a` is older, 0 when equal, positive when newer. The
 * numbers count first; a pre-release ("-local.3") is older than its plain version; unreadable parts count as 0.
 */
export function compareAppVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const [core = '', pre = ''] = value.trim().replace(/^v/, '').split('-', 2);
    return { nums: core.split('.').map((part) => Number.parseInt(part, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i++) {
    const diff = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (diff) return diff;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/**
 * Why a device waits here (runtime/company/heard.ts): it came into the company after another one was removed, maybe through it. Nothing
 * runs on it from here and nothing is sent to it. `of`: that removed device. `waits`: the PCs whose word is still missing – theirs lets
 * it go by itself. `keep`: a person may let it go on this PC (devices.keep). `pair`: two removals speak against each other, so a person
 * is asked whether it is still theirs (runtime/company/asks.ts): `by` took it out, `other` took that one out, `out` goes when they
 * keep it. Such a device may be removed here already, or be this one.
 */
export interface DeviceHold { of?: string; waits: string[]; keep: boolean; pair?: { by?: string; other?: string; out?: string } }

export interface Device {
  id: string;
  /**
   * identity-sync P4 (30.11.2026): the device's number in the company's devices list – what the AI, its tools (`device: 3`)
   * and stamps (`u.d.c`) say; the next free number for ever. Absent only before it got one (a removed row from before).
   */
  n?: number;
  /** P4: the number of the user this device belongs to (runtime/numbers). */
  user?: number;
  /** That user's name as the numbers island names them (the legend's) – read when the row goes out (devices/mesh.ts view), never stored. */
  userName?: string;
  /** Agents off: the device's switch "Agents may work on this device" is off – nothing runs there for an agent (17.12.2026). */
  commOnly?: boolean;
  /**
   * 2.1.83 (21.12.2026): a PC's security mode – on a member's PC with its switches, a CEO's word – as the company's devices
   * list says it (runtime/security/pc-security.ts), the same on every device; absent: not said yet (a PC before 0.3.75).
   */
  security?: PcSecurity;
  /** 2.1.83: the device's user is a member, not a CEO – read when the row goes out (devices/mesh.ts view), never stored. */
  member?: true;
  /** This PC is a member's and nothing but their seat: its company note is a CEO's word – read when the row goes out, never stored. */
  seat?: true;
  name: string; // "Laptop Küche"
  kind: DeviceKind;
  role: DeviceRole;
  fingerprint: string; // sha256 of the device public key
  addresses: string[]; // base URLs it was reached on (LAN, tailnet, the address the meeting server saw)
  caps: DeviceCaps;
  /** Linked PCs: 'connecting' until the first dial ends, 'offline' after a failed dial or a closed link. */
  status: 'online' | 'connecting' | 'offline' | 'pairing' | 'revoked';
  self: boolean; // this installation
  pairedAt?: number;
  lastSeenAt?: number;
  revokedAt?: number;
  /**
   * A linked PC that joined as an employee: the person (people/*) it belongs to. Absent = the CEO's
   * own device (everything the same). An employee's PC may not run tools on this PC.
   */
  personId?: string;
  /**
   * B-081: this PC joined that PC – as its CEO (everything the same) or as an employee there (files stay there).
   * identity-sync P5: 'colleague' – another member's device, in the devices list but not linked until P6 decides what
   * colleagues share (runtime/company/rules.ts relationOf).
   */
  joinedAs?: 'ceo' | 'employee' | 'colleague';
  /** 19.11.2026: a linked PC that said goodbye before a deliberate stop (device.bye); gone again once its link is back. */
  away?: DeviceAway;
  /** G (22.11.2026): this PC's connection to it now, while measured (never stored). */
  link?: LinkQuality;
  /**
   * identity-sync P2 (30.11.2026): this linked PC is below the version floor (runtime/devices/floor.ts) – its link is up
   * but carries only its update; `version` as it last said (absent: unknown). Memory only, while that link is up.
   */
  outdated?: { version?: string };
  /** 29.12.2026: linked, but it cannot find this PC over the public relays before it is updated (floor.ts needsServer). Memory only, while that link is up. */
  needsServer?: true;
  /** Round 16: its data is behind this PC's since then (runtime/devices/sync/health.ts behindSince). Read with the view, never stored. */
  behindSince?: number;
  /** 7-2.4: the route of the live link – straight (direct, WebRTC), through a PC of the company that passes it on (pc) or through the meeting server (tunnel). Read with the view, never stored. */
  via?: 'direct' | 'rtc' | 'pc' | 'tunnel';
  /** It is on hold here (company/held-view.ts). Read with the view, never stored. */
  held?: DeviceHold;
  /** 16.1.4: with `via` tunnel, the files still to come from it and what is left of them (runtime/devices/sync/lane.ts). Read with the view, never stored. */
  waiting?: { files: number; bytes: number };
}

/**
 * Where else a device is (devices.elsewhere, runtime/remote/remove-elsewhere.ts): the person's other companies on this PC that
 * have it now, by folder and name, and the names of those that may have it: closed here, only on another device, or unable to
 * tell whether one of their devices is this one.
 */
export interface DeviceElsewhere { companies: { folder: string; name: string }[]; maybe: string[] }

export interface PwaState {
  enabled: boolean;
  urls: string[]; // reachable URLs (localhost, LAN, tailnet)
  secure: boolean; // https available (needed for install/mic/push on phones)
  /** Paired phones/browsers; `notifications` = the PC holds a push subscription from it. */
  devices: Array<{ id: string; name: string; createdAt: number; lastSeenAt?: number; notifications?: boolean }>;
  /** The PC can send Web Push: its VAPID key is available. */
  pushReady: boolean;
  vapidPublicKey?: string; // base64url VAPID public key for PushManager.subscribe (when pushReady)
}

/**
 * What a phone/browser needs to turn notifications on (pwa.pushConfig, open to every paired
 * device): whether the PC can push, the key to subscribe with, and whether this very browser's
 * subscription is stored on the PC (the "On" state – a granted browser permission alone is not).
 */
export interface PushConfig {
  pushReady: boolean;
  vapidPublicKey?: string;
  subscribed: boolean;
  /** Why push is not ready ("The PC could not prepare notifications." …), when it is not. */
  reason?: string;
}
