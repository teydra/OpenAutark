// Phone use (B-078) as an optional member of RuntimeServices (module augmentation, like the other late additions in this
// folder): whether an Autark app phone is attached right now and whether phone use is on there, and which phones hang off
// this PC at all. Implemented by phone/app-driver.ts AppPhones and the merged driver (phone/drivers.ts), set where the
// device tools are wired (devices/connect.ts). Missing = not wired (fakes, a runtime without devices): a linked phone
// then reads as not connected right now.
// Owns: the member declaration. Never: behaviour.

import type { AppCallMissing } from '../../shared/model/app-calls.ts';
import type { BubbleInputs } from '../phone/bubble-input.ts';
import type { CommandPipe } from '../phone/adb-pipe.ts';
import type { PhoneDriver } from '../phone/driver.ts';
import type { PhoneNotices } from '../phone/notifications.ts';

declare module '../contracts.ts' {
  interface RuntimeServices {
    /** The app phones attached now: 'on' – phone use is on, 'off' – attached with phone use off, undefined – not attached;
     *  `here` – the phones attached to this PC at all (phone/drivers.ts PhonesHere), app phones by device id, ADB phones by serial;
     *  `adbInstalled` – adb is installed on this PC (phone.* can work then, tools/registry.ts);
     *  `inputs` – the person's lines from the phone bubble (3.4.13, phone/bubble-input.ts);
     *  `files` – one step on an app phone's shared storage (phone/app-driver.ts fileStep; the synced folders use it, devices/folders);
     *  `notices` – an app phone's buffered notifications after `since` (3.1.216, what a notification watch pulls, waits/on/notification.ts);
     *  `fullAccessPipe` – one open command with the shell's rights on a phone with Full access (an app call's sound, calls/app/line.ts);
     *  `callMissing` – what an app call's sound still needs on this phone (phone/app-shell.ts);
     *  `moon` – an app phone's screen for the person's own Moonwalk job there (phone/moon-person.ts). */
    phones?: { useOf(deviceId: string): 'on' | 'off' | undefined; here?(): { app: string[]; adb: string[] }; adbInstalled?(): boolean; inputs?: BubbleInputs; files?(deviceId: string, args: Record<string, unknown>, limitMs: number): Promise<unknown>; notices?(deviceId: string, since: number, signal: AbortSignal): Promise<PhoneNotices>; fullAccessPipe?(deviceId: string, command: string): Promise<{ lease?: CommandPipe; why?: string }>; callMissing?(deviceId: string): Promise<AppCallMissing | undefined>; moon?: Pick<PhoneDriver, 'moon' | 'say' | 'key'> };
  }
}

export {};
