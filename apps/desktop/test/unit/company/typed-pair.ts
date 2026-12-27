// A new PC that asks a company's device with nine typed digits, for the tests of the typed code: what it sent and got, what
// it wrote into its log, and a way to change either on the road. Owns: this pair. Never: an assertion of its own flow.

import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Body } from './phone.ts';
import { World, linkedIds, settle, type Dev } from './rig.ts';

/** Changes what the new device sends or gets. */
export interface Way { sent?(body: Body): Body; got?(reply: Body, body: Body): Body }

/** A company's device, a new one, what the new one sent, got and logged. `realNumbers`: people and phones as the store keeps them. */
export async function pair(way: Way = {}, options: { realNumbers?: boolean } = {}) {
  const world = new World(options);
  const log: unknown[] = [];
  const write = (message: string, data?: unknown) => { log.push([message, data]); };
  const at = await world.add('Alpha', 'http://10.0.0.1:47812');
  const fresh = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false, log: { debug: write, info: write, warn: write, error: write } });
  await settle();
  const sent: Body[] = [];
  const got: Body[] = [];
  fresh.via = async (address, first) => {
    const body = way.sent?.(first) ?? first;
    sent.push(body);
    const reply = await world.post(fresh, address, body);
    const back = way.got?.(reply, body) ?? reply;
    got.push(back);
    return back;
  };
  const ask = async (code = at.company.ids().companyId!, name = 'Jamie') => {
    await fresh.remote.connect({ code, name });
    await settle();
    return at.remote.state().incoming.at(-1)!;
  };
  return { world, at, fresh, sent, got, log, ask };
}

export const request = (dev: Dev) => dev.remote.state().outgoing!;
export const kinds = (sent: Body[]): string[] => sent.map((body) => String(body.kind));
/** Digits of the same length whose first one is another. */
export const wrongFor = (code: string): string => String((Number(code[0]) + 1) % 10) + code.slice(1);
export const failure = (code: string, message: RegExp | string) => (error: unknown) => {
  assert.ok(error instanceof WorkforceError, String(error));
  assert.equal(error.code, code, error.message);
  if (typeof message === 'string') assert.equal(error.message, message); else assert.match(error.message, message);
  return true;
};
/** Every text and number in `value`. */
export const leaves = (value: unknown): string[] => (value && typeof value === 'object' ? Object.values(value).flatMap(leaves) : [String(value)]);
/** This device has no company and no device but itself. */
export const untouched = (dev: Dev) => assert.deepEqual([dev.company.keys.pub(), linkedIds(dev), dev.rejoins], [undefined, [], []]);
