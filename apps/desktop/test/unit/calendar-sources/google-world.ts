// The Google world of the connected-calendar tests (B-041 track G): a fake Google (google-fake.ts) behind the
// fixture's world with a configured client ID and its secret in the vault, the whole consent as one step (open,
// the browser comes back with the code, the first sync ends), timed events in Vienna time and a tick-wait.
// Owns: fixtures only. Never imported by src/.

import assert from 'node:assert/strict';
import { humanCalendar } from '../../../src/runtime/calendar/sources/index.ts';
import type { GoogleEvent } from '../../../src/runtime/calendar/sources/google-events.ts';
import { tick, world } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { vienna } from './ics-fixtures.ts';

export const CLIENT = '1234-abc.apps.googleusercontent.com';

export const timed = (id: string, date: string, from: string, to: string, extra: Partial<GoogleEvent> = {}): GoogleEvent => ({
  id, summary: id, start: { dateTime: new Date(vienna(date, from)).toISOString(), timeZone: 'Europe/Vienna' }, end: { dateTime: new Date(vienna(date, to)).toISOString(), timeZone: 'Europe/Vienna' }, ...extra,
});

/** The person's own door (rpc calendar.view / calendar.sync): the only one that reaches Google besides the schedule. */
export const person = (w: ReturnType<typeof world>) => humanCalendar(w.sources)!;

export async function until(check: () => boolean, rounds = 200): Promise<void> {
  for (let i = 0; i < rounds && !check(); i++) await tick();
  assert.ok(check(), 'the condition was reached');
}

/**
 * `own: false`: no app of the person's own in the settings – Autark's built-in one signs in. `google`: one fake Google shared
 * by several PCs (each its own world); `pc`: that PC's id, key, name and the other PCs it knows (fixture.ts world options).
 */
export async function setup(options: { rangeSync?: boolean; secret?: boolean; own?: boolean; env?: Record<string, string>; google?: FakeGoogle; pc?: Pick<Parameters<typeof world>[0] & object, 'pcId' | 'pcKey' | 'pcName' | 'peers'> } = {}) {
  const google = options.google ?? new FakeGoogle();
  const own = options.own !== false;
  const w = world({ fetch: google.fetch, env: options.env, rangeSync: options.rangeSync, ...options.pc, ...(own ? { googleClientId: CLIENT } : {}) });
  if (own && options.secret !== false) {
    const secret = await w.vault.save({ label: 'Google client secret', kind: 'api_key', value: 'GOCSPX-secret-1', source: 'oauth2.googleapis.com' });
    w.settings.calendar.googleSecretId = secret.id;
  }
  /** The whole consent: open, the browser comes back with the code, the first sync ends. */
  const connect = async () => {
    const { authUrl } = await w.sources.connectGoogle();
    const state = new URL(authUrl).searchParams.get('state')!;
    const page = w.loopback.hit(`/?state=${encodeURIComponent(state)}&code=code-1&scope=x`);
    await until(() => !w.sources.google().waiting && w.sources.list('human').some((source) => source.kind === 'google' && source.status !== 'syncing'));
    return { authUrl, page, source: w.sources.list('human').find((source) => source.kind === 'google')! };
  };
  return { google, w, connect };
}
