// The vault's side of input recordings (input-sequence.ts; owner 06.12.2026), apart from service.ts: reading a stored
// recording for the person's view, and the rule that such a value is only entered as touches or clicks (never as text).
// Owns: those checks and the log view. Never: returns a point, a label or the value.

import { WorkforceError } from '../../shared/errors.ts';
import type { SecretInputLog } from '../../shared/model/security.ts';
import type { Host } from '../host.ts';
import { INPUT_KIND, parseInput, type InputValue } from './input-sequence.ts';

/** The stored recording of a catalog row, decrypted and read (the person's view only). */
export async function readInput(row: { kind: string; cipher: Uint8Array | null } | undefined, host: Pick<Host, 'decrypt'>): Promise<InputValue> {
  if (!row || row.kind !== INPUT_KIND || !row.cipher) throw new WorkforceError('not_found', 'No input recording with this id.');
  try { return parseInput(await host.decrypt(row.cipher)); }
  catch { throw new WorkforceError('unavailable', 'This input recording cannot be read on this PC.'); }
}

/** Device, app and the log – the only part of a recording that leaves the vault. */
export function inputLogOf(value: InputValue): SecretInputLog {
  return { device: value.model ? `${value.model} (${value.device})` : value.device, app: value.app, entries: value.log.map((entry) => ({ ...entry })) };
}

/** An input recording is entered as touches or clicks – never typed as text, sent or put into a command, where its points would show – and only it goes there. */
export function refuseSink(kind: string, input: boolean, id: string): void {
  if (kind === INPUT_KIND && !input) throw new WorkforceError('bad_request', `secret://${id} is an input recording: phone.act or computer.act (type) enters it, with its handle alone as value. It is never typed or sent as text.`);
  if (kind !== INPUT_KIND && input) throw new WorkforceError('bad_request', `secret://${id} is not an input recording (phone.act or computer.act, action type, types a text secret).`);
}
