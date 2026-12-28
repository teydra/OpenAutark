// Owns: words for a device on hold in Settings › Devices. The company decides whether it may be kept.

import type { Device } from '../../shared/model/devices.ts';

/** A device on hold (Device.held): whose word is still missing, else who may keep it where this PC may not. Is its removal in doubt: who took out the one that said it. */
export function heldHint(device: Pick<Device, 'held' | 'userName'>): string {
  if (!device.held) return '';
  const { waits, keep, pair } = device.held;
  if (pair) return pair.by && pair.other ? `${pair.other} removed ${pair.by}` : '';
  if (waits.length) return `Waiting for ${waits.length < 2 ? waits[0] : `${waits.slice(0, -1).join(', ')} or ${waits.at(-1)}`} to confirm it`;
  return keep ? '' : `${device.userName ?? 'Its person'} can keep it on one of their own devices`;
}

/** The first line of a device on hold: since when; is its removal in doubt (runtime/company/asks.ts), who removed it, and the question. Undefined for one that is not, this PC itself too unless it was removed so. */
export function heldState(device: Pick<Device, 'held' | 'self' | 'status'>): { dot: 'offline'; text: string } | undefined {
  const { pair, keep, of } = device.held ?? {};
  if (!pair) return device.held && !device.self ? { dot: 'offline', text: `On hold since ${of ?? 'another device'} was removed` } : undefined;
  const removed = `emoved${pair.by ? ` by ${pair.by}` : ''}`;
  return { dot: 'offline', text: `${device.self || device.status === 'revoked' ? `R${removed}` : `On hold: r${removed}`}${keep ? '. Still yours?' : ''}` };
}

/** What Keep does to a device whose removal is in doubt: the one that goes first, then what comes back. */
function pairBody({ name, held, self, status }: Pick<Device, 'held' | 'name' | 'self' | 'status'>): string {
  const only = `Press Keep only if ${name} is still yours.`;
  if (held?.pair?.out) return `This takes ${held.pair.out} out of the company and brings ${name} back. ${only}`;
  return `${self || status === 'revoked' ? 'It comes back into the company' : 'It is not removed'} and works like every other device of the company. ${only}`;
}

/** What Keep does, asked in the row. */
export const keepBody = (device: Pick<Device, 'held' | 'name' | 'self' | 'status'>): string => (device.held?.pair ? pairBody(device) :
  `It came into the company after ${device.held?.of ?? 'another device'} was removed, maybe through it. Keep it only if you know it: it then works like every other device of the company.`);
