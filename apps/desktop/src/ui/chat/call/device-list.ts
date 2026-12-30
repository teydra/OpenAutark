// The microphones, speakers and cameras of this device: what the browser names, what the person picked (localStorage
// 'autark.callAudio' = {input, output, camera} device ids; absent: the system default) and the rows that offer them.
// The app (audio-devices.ts, the audio picker, the camera card) and the guest page in the browser (meeting/guest-room.ts)
// both use it, so it stays a plain module: no signals, no JSX (apps/website/build.mjs ships it with its types stripped).
// Owns: the stored shape, the device list, the rows and opening the picked camera. Never: draws.

export const AUDIO_KEY = 'autark.callAudio';

export interface CallDevices { input?: string; output?: string; camera?: string }
export type DeviceKind = keyof CallDevices;

/** The part of localStorage this file uses (tests: a map). */
export interface ChoiceStore { getItem(key: string): string | null; setItem(key: string, value: string): void }

/** This device's localStorage; undefined where there is none or it is blocked (the reading voice's too: composer/device-speech.ts). */
export const deviceStore = (): ChoiceStore | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } };

const KINDS: readonly DeviceKind[] = ['input', 'output', 'camera'];

/** The remembered choice (empty: the defaults). */
export function audioChoice(store: ChoiceStore | undefined = deviceStore()): CallDevices {
  try {
    const value = JSON.parse(store?.getItem(AUDIO_KEY) ?? '{}') as unknown;
    if (!value || typeof value !== 'object') return {};
    const found = value as Record<string, unknown>;
    return Object.fromEntries(KINDS.flatMap((kind) => (typeof found[kind] === 'string' && found[kind] ? [[kind, found[kind]]] : [])));
  } catch { return {}; }
}

/** `choice` with `patch` over it (undefined or '' in the patch: back to the default). */
export function patched(choice: CallDevices, patch: CallDevices): CallDevices {
  const next: CallDevices = { ...choice };
  for (const kind of KINDS) {
    if (!(kind in patch)) continue;
    const value = patch[kind];
    if (value) next[kind] = value; else delete next[kind];
  }
  return next;
}

/** This page can send audio to a chosen speaker (desktop browsers; not phones' web views). */
export function canPickOutput(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
}

export interface DeviceLists { inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[]; cameras: MediaDeviceInfo[] }

/** What this page may name: nothing of a kind before the browser allowed it. Chromium's 'default' and 'communications'
 *  entries are left out: they repeat a real one, so one microphone never shows a choice. */
export async function devices(): Promise<DeviceLists> {
  let list: MediaDeviceInfo[] = [];
  try { list = typeof navigator === 'undefined' || !navigator.mediaDevices ? [] : await navigator.mediaDevices.enumerateDevices(); } catch { list = []; }
  const named = (kind: MediaDeviceKind) => list.filter((device) => device.kind === kind && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications');
  return { inputs: named('audioinput'), outputs: named('audiooutput'), cameras: named('videoinput') };
}

/** The picked camera; also while that one is not there, the camera that `video` with `otherwise` means. */
export async function openChosenCamera(camera: string | undefined, video: MediaTrackConstraints, otherwise: MediaTrackConstraints = {}): Promise<MediaStream> {
  if (camera) {
    try { return await navigator.mediaDevices.getUserMedia({ video: { ...video, deviceId: { exact: camera } }, audio: false }); } catch (error) {
      if (!['OverconstrainedError', 'NotFoundError'].includes((error as Error).name)) throw error;
    }
  }
  return navigator.mediaDevices.getUserMedia({ video: { ...video, ...otherwise }, audio: false });
}

const ROWS = { input: ['Microphone', 'inputs'], output: ['Speaker', 'outputs'], camera: ['Camera', 'cameras'] } as const;

export interface DeviceSection { title: string; items: { label: string; checked: boolean; onSelect(): void }[] }

/** One kind's rows: Default and each device. A chosen one that is not there shows as Default, which is what is used. */
export function deviceSection(lists: Partial<DeviceLists>, choice: CallDevices, kind: DeviceKind, pick: (kind: DeviceKind, id: string) => void): DeviceSection {
  const [title, key] = ROWS[kind];
  const found = lists[key] ?? [];
  const chosen = found.some((device) => device.deviceId === choice[kind]) ? choice[kind] : '';
  return {
    title,
    items: [{ deviceId: '', label: 'Default' }, ...found].map((device) => ({
      label: device.label || 'Unnamed device', checked: chosen === device.deviceId, onSelect: () => pick(kind, device.deviceId),
    })),
  };
}

/** The rows of those kinds where there is something to choose: more than one device. */
export function deviceChoices(lists: Partial<DeviceLists>, choice: CallDevices, kinds: readonly DeviceKind[], pick: (kind: DeviceKind, id: string) => void): DeviceSection[] {
  return kinds.filter((kind) => (lists[ROWS[kind][1]]?.length ?? 0) > 1).map((kind) => deviceSection(lists, choice, kind, pick));
}