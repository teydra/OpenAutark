// Fake adb for the phone tests (PH1): an AdbPhone over a fake AdbExec that records every
// argument array and answers from small handlers – no real adb ever runs.

import assert from 'node:assert/strict';
import { AdbPhone, type ExecResult } from '../../../src/runtime/phone/adb.ts';
import { MemoryLogger } from '../fakes.ts';

export const DEVICES = [
  'List of devices attached',
  '192.168.1.20:37099      device product:oriole model:Pixel_6 device:oriole transport_id:3',
  'adb-R58N123-AbCdEf._adb-tls-connect._tcp device product:a52 model:SM_A525F transport_id:5',
  'R58N999 unauthorized usb:1-1 transport_id:4',
  '',
].join('\n');

export const MDNS = [
  'List of discovered mdns services',
  'adb-R58N123-AbCdEf\t_adb-tls-connect._tcp\t192.168.1.30:40111',
  'adb-R58N123-AbCdEf\t_adb-tls-pairing._tcp.\t192.168.1.30:37005',
  'adb-XYZ\t_adb-tls-connect._tcp\t192.168.1.20:37099',
  'adb-legacy\t_adb._tcp\t192.168.1.40:5555',
  'weird line',
  'adb-bad\t_adb-tls-connect._tcp\tnot-an-address',
  'adb-other\t_googlecast._tcp\t192.168.1.50:8009',
  'adb-R58N123-AbCdEf\t_adb-tls-connect._tcp\t192.168.1.30:40111',
].join('\n');

/** Text as adb-exec.ts gives it: a plain Uint8Array. A Buffer in its place would read well where the real answer does not. */
export const utf8 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text));

export type Answer = (args: string[]) => Partial<ExecResult> | undefined;

/** The command as one argument list: a step's goes to the phone's shell over stdin (`shell sh`), in the frame adb.ts puts around it. */
export function sentTo(args: string[], options?: { stdin?: string }): string[] {
  if (options?.stdin === undefined) return args;
  const command = /^\{ (.*)\n\} <\/dev\/null\nexit\n$/s.exec(options.stdin)?.[1];
  assert.ok(command !== undefined && args.at(-1) === 'sh' && args.at(-2) === 'shell', 'one command, whole, for the shell');
  return [...args.slice(0, -1), ...command.split(' ')];
}

/** AdbPhone over a fake AdbExec: answers in order, then `adb devices` / empty success. */
export function fakeAdb(answers: Answer[] = []) {
  const calls: string[][] = [];
  const exec = async (_command: string, line: string[], options?: { stdin?: string }): Promise<ExecResult> => {
    const args = sentTo(line, options);
    calls.push(args);
    for (const answer of answers) {
      const result = answer(args);
      if (result) return { code: 0, stdout: new Uint8Array(), stderr: '', ...result };
    }
    if (args[0] === 'devices') return { code: 0, stdout: utf8(DEVICES), stderr: '' };
    return { code: 0, stdout: new Uint8Array(), stderr: '' };
  };
  const phone = new AdbPhone({ log: new MemoryLogger(), exec, finder: { find: async () => ({ command: 'adb', prefixArgs: [], path: 'adb' }) } });
  return { phone, calls };
}

export const out = (text: string, code = 0): Partial<ExecResult> => ({ code, stdout: utf8(text) });

