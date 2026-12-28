// Owns: words for a device on hold in Settings › Devices. The company decides whether it may be kept.

import type { Device } from '../../shared/model/devices.ts';

/** A device on hold (Device.held): whose word is still missing, else who may keep it where this PC may not. */
export function heldHint(device: Pick<Device, 'held' | 'userName'>): string {
  if (!device.held) return '';
  const { waits, keep } = device.held;
  if (waits.length) return `Waiting for ${waits.length < 2 ? waits[0] : `${waits.slice(0, -1).join(', ')} or ${waits.at(-1)}`} to confirm it`;
  return keep ? '' : `${device.userName ?? 'Its person'} can keep it on one of their own devices`;
}

/** What Keep does, asked in the row. */
export const keepBody = (device: Pick<Device, 'held'>): string =>
  `It came into the company after ${device.held?.of ?? 'another device'} was removed, maybe through it. Keep it only if you know it: it then works like every other device of the company.`;
