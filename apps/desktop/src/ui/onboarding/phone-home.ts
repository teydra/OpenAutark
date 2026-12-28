// The Android app's page of a phone without a company (28.12.2026), loaded as /?home: what it asks the app itself ({t:'home', id, call,
// params?} -> {t:'home', id, result} | {t:'home', id, error}). My ID goes through shell/my-id/door.ts as everywhere.
// Owns: these calls and whether this page is the home. Never: the network, storage, or a call of a company – there is none.
import { signal } from '@preact/signals';
import { TERMS_VERSION } from '../../shared/model/terms.ts';
import { inNativeApp } from '../pwa/native.ts';
import { picture } from '../pwa/phone-companies.ts';
import { NAME_MAX, type HomeStage } from './home-model.ts';
import { onNative, sendNative } from '../pwa/native-port.ts';

/** The app loads this address only for its home; its first 'status' then says so too (startPhoneHome). */
export const wantsPhoneHome = (): boolean => inNativeApp() && location.search === '?home';

/** The home stands: the app's 'status' said home:true. */
export const phoneHome = signal(false);

/** A company's link brought the person here: the app holds its code until this page asks for the company. */
export const phoneLink = signal(false);

/** What the app knows of this phone. `own`: it can make a company itself. */
export interface PhoneUser { slot: number; name: string }
export interface HomeLook {
  users?: PhoneUser[];
  slot?: number;
  adding?: boolean;
  picking?: boolean;
  returnMenu?: boolean;
  paired?: boolean;
  creating?: boolean;
  begin?: 'new' | 'connect';
  creation?: string;
  accepted: number; app: string; own: boolean; name?: string; picture?: string;
}
/** The picker takes precedence over the background user. Actual proof takes precedence over a stale draft. */
export function phoneStage(look: HomeLook | null, stage: HomeStage, link: boolean) {
  if (!look) return 'waiting';
  if (look.picking && look.users?.length) return 'who';
  if (look.accepted < TERMS_VERSION) return 'terms';
  if (look.picking) return 'who';
  if (stage === 'who' && look.begin) return look.begin === 'new' ? 'create' : 'connect';
  if (stage === 'home' || (stage === 'who' && look.paired)) return look.creating && !link ? 'company' : 'home';
  return stage;
}

/** Null until the app has said it. */
export const homeLook = signal<HomeLook | null>(null);

/** The app answers at once; one that does not is an older one or is about to show another screen. */
const ANSWER_MS = 10_000;

/** The small square picture of a user (shell/LocalProfile.tsx squareThumb). */
const FACE_MAX = 48_000;

let asked = 0;

/** Rejects with the app's own word, or with 'no answer'. */
export function callHome(call: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const id = `h${++asked}`;
  return new Promise((resolve, reject) => {
    const end = () => { clearTimeout(timer); off(); };
    const timer = setTimeout(() => { end(); reject(new Error('no answer')); }, ANSWER_MS);
    const off = onNative('home', (msg) => {
      if (msg.id !== id) return;
      end();
      if (typeof msg.error === 'string') reject(new Error(msg.error));
      else resolve(msg.result && typeof msg.result === 'object' ? msg.result as Record<string, unknown> : {});
    });
    if (!sendNative({ t: 'home', id, call, ...(params ? { params } : {}) })) { end(); reject(new Error('no answer')); }
  });
}

export function readLook(row: Record<string, unknown>): HomeLook {
  const word = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
  const name = word(row.name, NAME_MAX);
  const face = picture(row.picture, FACE_MAX);
  const users: PhoneUser[] = [];
  if (Array.isArray(row.users)) for (const one of row.users as Record<string, unknown>[]) {
    const title = word(one?.name, NAME_MAX);
    if (title && Number.isSafeInteger(one.slot) && Number(one.slot) >= 0) users.push({ slot: Number(one.slot), name: title });
  }
  return {
    ...(Array.isArray(row.users) ? { users, slot: Number(row.slot), adding: row.adding === true, picking: row.picking === true,
      returnMenu: row.returnMenu === true, paired: row.paired === true, creating: row.creating === true, creation: word(row.creation, 80),
      ...(row.begin === 'new' || row.begin === 'connect' ? { begin: row.begin } : {}) } : {}),
    accepted: Number.isSafeInteger(row.accepted) && (row.accepted as number) > 0 ? row.accepted as number : 0,
    app: word(row.app, 40) ?? '', own: row.own === true, ...(name ? { name } : {}), ...(face ? { picture: face } : {}),
  };
}

let looks = 0;
/** The calls that answer with the whole look; the last one asked is the one that counts. */
export async function askLook(call: 'look' | 'accept' | 'rename' | 'pick' | 'choose' | 'setup' | 'menu', params?: Record<string, unknown>): Promise<void> {
  const turn = ++looks;
  const answer = await callHome(call, params);
  // A slot switch tears down this document. Only the next page may show that user's data.
  if (turn === looks && 'accepted' in answer) homeLook.value = readLook(answer);
}

/** "Connect to an existing company": the app's own screen, with the link's code the first time. */
export async function askCompany(): Promise<void> {
  await callHome('company');
  phoneLink.value = false;
}

/** Follows the app's 'status': `stands` once it says home:true, `other` when this is a company's page after all. */
export function followHome(stands: () => void, other: () => void): () => void {
  return onNative('status', (msg) => {
    if (msg.home !== true) { other(); return; }
    phoneLink.value = msg.link === true;
    if (phoneHome.value) return;
    phoneHome.value = true;
    stands();
  });
}
