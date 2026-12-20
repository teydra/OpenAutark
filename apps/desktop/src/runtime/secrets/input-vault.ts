// The vault's side of input recordings (input-sequence.ts; owner 06.12.2026), apart from service.ts: reading a stored
// recording for the person's view, their OK for one more try, and the rule that such a value goes only to
// phone.enter_input / computer.enter_input (and nothing else goes there).
// Owns: those checks and the log view. Never: returns a point, a label or the value.

import { WorkforceError } from '../../shared/errors.ts';
import type { SecretInputLog } from '../../shared/model/security.ts';
import type { Host } from '../host.ts';
import { INPUT_KIND, logged, parseInput, type InputValue } from './input-sequence.ts';

/** The stored recording of a catalog row, decrypted and read (the person's view only). */
export async function readInput(row: { kind: string; cipher: Uint8Array | null } | undefined, host: Pick<Host, 'decrypt'>): Promise<InputValue> {
  if (!row || row.kind !== INPUT_KIND || !row.cipher) throw new WorkforceError('not_found', 'No input recording with this id.');
  try { return parseInput(await host.decrypt(row.cipher)); }
  catch { throw new WorkforceError('unavailable', 'This input recording cannot be read on this PC.'); }
}

/** After a replay that seemed to fail: the value with the person's OK (ready again, logged as theirs); undefined when none was needed. */
export function approvedInput(value: InputValue, at: number): InputValue | undefined {
  if (value.status !== 'check') return undefined;
  return logged({ ...value, status: 'ready' }, { at, agent: 'the person', device: 'Settings', action: 'approved', result: 'the person allowed one more try' });
}

/** Status, device, app and the log – the only part of a recording that leaves the vault. */
export function inputLogOf(value: InputValue): SecretInputLog {
  return { status: value.status, device: value.model ? `${value.model} (${value.device})` : value.device, app: value.app, entries: value.log.map((entry) => ({ ...entry })) };
}

/** An input recording is entered on its device only – never typed, sent or put into a command – and only it goes there. */
export function refuseSink(kind: string, input: boolean, id: string): void {
  if (kind === INPUT_KIND && !input) throw new WorkforceError('bad_request', `secret://${id} is an input recording: phone.enter_input or computer.enter_input enters it on its device. It is never typed or sent as text.`);
  if (kind !== INPUT_KIND && input) throw new WorkforceError('bad_request', `secret://${id} is not an input recording (phone.act or computer.act, action type, types a text secret).`);
}
