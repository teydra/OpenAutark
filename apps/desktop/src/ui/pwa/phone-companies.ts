// B-084 (decision 7) the Android app's companies as the page sees them, over the native port (native-port.ts): the
// 'companies' list (each pairing its own origin, the current one ticked) and the 'status' of the link ("<company> ·
// <PC>" in the profile sheet, shell/ProfileMenu.tsx). A pick and "Add a company" are one message each; the app does the
// switching. There is no PC picker (owner 27.11.2026: every PC of the company that is online is linked). Back to the
// app go this company's card (company, person and both 64 px pictures) and the colours of the top row and the tab bar (decision 2: the app paints its
// status and navigation strips with them; a card picture that did not load goes back as the app holds it, never as none) – on the port's arrival, on a theme or screen change and on 'resume'.
// Owns: those signals and messages. Never: switches, adds or forgets a company itself (the app does), draws anything.

import { effect, signal } from '@preact/signals';
import { companyLabel } from '../../shared/model/companies.ts';
import type { Profile } from '../../shared/model/system.ts';
import { theme } from '../blocks/host.ts';
import { appCard } from '../lib/app-card.ts';
import { pictureBlob } from '../lib/files.ts';
import { route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { settings } from '../lib/store.ts';
import { termsAsked } from '../onboarding/terms-asked.ts';
import { hasNativePort, onNative, sendNative } from './native-port.ts';
import { startShare } from './share.ts';
import { startKeyboardPaste } from './keyboard-paste.ts';

export interface PhoneCompany { id: string; name: string; person?: string; avatar?: string; logo?: string; current: boolean; pc?: string }
/** (Floor hint 0.3.29): why a PC gave this app no channel – 'app': this app is older than `pc` (Autark `app`), 'pc': `pc` is older. */
export interface PhoneFloor { side: 'app' | 'pc'; pc: string; app?: string }
/** `online` of `total` PCs of the company have a channel now (absent while the app knows no PC of it: the PC's name is shown);
 *  `limit` (Konrad #1425): the meeting server's daily limit holds for this phone until then at the latest (ms; absent: none). */
export interface PhoneStatus { pc?: string; connected: boolean; online?: number; total?: number; limit?: number; floor?: PhoneFloor }

/** The companies this phone is paired with (empty outside the Android app). */
export const phoneCompanies = signal<PhoneCompany[]>([]);
/** The link to the PC (null until the app says). */
export const phoneStatus = signal<PhoneStatus | null>(null);

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const AVATAR = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const AVATAR_MAX = 16 * 1024;
/** A picture the app sends: a small image data URL, or none. */
export const picture = (value: unknown, max = AVATAR_MAX) => typeof value === 'string' && value.length <= max && AVATAR.test(value) ? value : undefined;

/** The 'companies' message's list; rows without an id are skipped, a picture is kept only as a small image data URL. */
export function parseCompanies(msg: Record<string, unknown>): PhoneCompany[] {
  if (!Array.isArray(msg.list)) return [];
  const out: PhoneCompany[] = [];
  for (const row of msg.list.slice(0, 50) as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const item = row as Record<string, unknown>;
    const id = text(item.id, 64);
    if (!id) continue;
    const avatar = picture(item.avatar);
    const logo = picture(item.logo);
    const person = text(item.person, 80);
    const pc = text(item.pc, 80);
    out.push({ id, name: text(item.name, 80) || id, current: item.current === true,
      ...(person ? { person } : {}), ...(logo ? { logo } : {}), ...(avatar ? { avatar } : {}), ...(pc ? { pc } : {}) });
  }
  return out;
}

export function parseStatus(msg: Record<string, unknown>): PhoneStatus {
  const pc = text(msg.pc, 80);
  const count = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999 ? value : undefined);
  const online = count(msg.online);
  const total = count(msg.total);
  const limit = typeof msg.limit === 'number' && Number.isSafeInteger(msg.limit) && msg.limit > 0 ? msg.limit : undefined;
  const floorPc = text(msg.floorPc, 40);
  const floorApp = text(msg.floorApp, 40);
  const side = msg.floor === 'app' ? 'app' : msg.floor === 'pc' ? 'pc' : undefined;
  const floor: PhoneFloor | undefined = side && floorPc ? { side, pc: floorPc, ...(floorApp && side === 'app' ? { app: floorApp } : {}) } : undefined;
  return { connected: msg.connected === true, ...(pc ? { pc } : {}), ...(online !== undefined && total !== undefined && total > 0 && online <= total ? { online, total } : {}), ...(limit ? { limit } : {}), ...(floor ? { floor } : {}) };
}

/**
 * The profile sheet's one status line: "<company> · 2 of 3 PCs online" (no PC is named – none outranks another; a single
 * PC: "1 PC online"), the PC's name while the app counts none, or "Connecting…" while the link is down.
 */
export function statusLine(company: string, status: PhoneStatus | null): string {
  if (!status?.connected) return 'Connecting…';
  if (status.online !== undefined && status.total !== undefined) {
    return status.total === 1 ? `${company} · 1 PC online` : `${company} · ${status.online} of ${status.total} PCs online`;
  }
  return status.pc ? `${company} · ${status.pc}` : company;
}

/** The app's list, and what it holds of the company in front (lib/app-card.ts: the stand-in for its picture and names). */
export function takeCompanies(msg: Record<string, unknown>): void {
  phoneCompanies.value = parseCompanies(msg);
  const row = phoneCompanies.value.find((company) => company.current);
  appCard.value = row ? { name: row.name, person: row.person, avatar: row.avatar, logo: row.logo } : null;
}

export const switchCompany = (id: string): boolean => sendNative({ t: 'switch', id });
export const addCompany = (): boolean => sendNative({ t: 'add' });

const CARD_PX = 64;

/** A 64 px square JPEG (crop portraits, fit the full logo); null where the browser can't draw it. */
async function thumbnail(blob: Blob, fit: boolean): Promise<string | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  const bitmap = await createImageBitmap(blob);
  const scale = CARD_PX / (fit ? Math.max : Math.min)(bitmap.width, bitmap.height);
  const w = bitmap.width * scale, h = bitmap.height * scale;
  const canvas = document.createElement('canvas');
  canvas.width = CARD_PX;
  canvas.height = CARD_PX;
  const ctx = canvas.getContext('2d');
  try {
    if (!ctx) return null;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, CARD_PX, CARD_PX);
    ctx.drawImage(bitmap, (CARD_PX - w) / 2, (CARD_PX - h) / 2, w, h);
  } finally { bitmap.close(); }
  return canvas.toDataURL('image/jpeg', 0.8);
}

async function cardPicture(id?: string, fit = false): Promise<string | undefined> {
  if (!id) return;
  try {
    return picture(await thumbnail(await pictureBlob(id), fit));
  } catch { return undefined; } // The other badge still works.
}

/** Keep only small local pictures on the phone, never a file reference across companies. */
export async function keepCompanyCard(profile: Pick<Profile, 'name' | 'company' | 'avatarFileId' | 'logoFileId'> | undefined): Promise<boolean> {
  return (await sendCompanyCard(profile)).sent;
}

/** The card, and whether every picture it names came along (a file still on its way from another PC: false). */
async function sendCompanyCard(profile: Pick<Profile, 'name' | 'company' | 'avatarFileId' | 'logoFileId'> | undefined): Promise<{ sent: boolean; whole: boolean }> {
  const [avatar, logo] = await Promise.all([cardPicture(profile?.avatarFileId), cardPicture(profile?.logoFileId, true)]);
  // The app stores a card as it comes, a missing picture as none. So a picture the profile names but that did not load goes
  // back as the app's own (22.12.2026: a card sent without a PC wiped the picture the phone had).
  const held = phoneCompanies.peek().find((row) => row.current);
  const whole = (!profile?.avatarFileId || !!avatar) && (!profile?.logoFileId || !!logo);
  if (!whole && !held) return { sent: false, whole }; // the app's list is not here yet: nothing says what it holds
  const sent = sendNative({
    t: 'card', name: companyLabel(profile), person: profile?.name,
    avatar: avatar ?? (profile?.avatarFileId ? held?.avatar : undefined), logo: logo ?? (profile?.logoFileId ? held?.logo : undefined),
  });
  return { sent, whole };
}

/** A card without a picture it names is sent again once after this long (Stanislaus 21.12.2026: "nur S" on the phone). */
const CARD_RETRY_MS = 20_000;

/** The colour an element shows: its own background, else the nearest painted ancestor's. */
function painted(element: Element | null): string {
  for (let at = element; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return getComputedStyle(document.body).backgroundColor || '#ffffff';
}

/** The top row's and the tab bar's colours (a pushed screen has no tab bar: then whatever ends the screen). */
export function barColors(): { top: string; bottom: string } {
  const shell = document.querySelector('.mobile-shell');
  const top = shell?.querySelector(':scope > .mobile-top, :scope.own-header > .mobile-main > * > .frame-header') ?? document.elementFromPoint(innerWidth / 2, 1);
  const bottom = shell?.querySelector(':scope > .tab-bar') ?? document.elementFromPoint(innerWidth / 2, innerHeight - 1);
  return { top: painted(top ?? shell), bottom: painted(bottom ?? shell) };
}

let sent = '';
function sendColors(force = false): void {
  requestAnimationFrame(() => {
    const colors = barColors();
    const key = `${colors.top}|${colors.bottom}`;
    if ((force || key !== sent) && sendNative({ t: 'colors', ...colors })) sent = key;
  });
}

let wired = false;
/** Wires the Android app's port (main.tsx, once): companies, status, share, the card, the bar colours. */
export function startPhoneShell(): void {
  if (wired || typeof window === 'undefined') return;
  wired = true;
  onNative('companies', takeCompanies);
  onNative('status', (msg) => { phoneStatus.value = parseStatus(msg); });
  startShare();
  startKeyboardPaste(); // FCMWSZNH: a picture from the keyboard's clipboard row
  let card = '';
  let retried = '';
  let partial = '';
  const sendCard = (force: boolean) => {
    const profile = settings.peek()?.profile;
    const key = profile ? `${profile.name}|${profile.company}|${profile.avatarFileId ?? ''}|${profile.logoFileId ?? ''}` : '';
    if (!profile || !hasNativePort() || (!force && key === card)) return;
    card = key;
    void sendCompanyCard(profile).then(({ whole }) => {
      partial = whole ? '' : key;
      if (whole || retried === key) return; // a picture that did not load: once more, later, while it is still this card
      retried = key;
      setTimeout(() => { if (card === key) sendCard(true); }, CARD_RETRY_MS);
    });
  };
  onNative('port', () => { sendColors(true); sendCard(true); });
  rpc.onOpen(() => { if (partial && partial === card) sendCard(true); }); // a PC answers again: the picture that was missing
  onNative('resume', () => sendColors(true));
  effect(() => { void theme.value; void route.value; void termsAsked.value; if (hasNativePort()) sendColors(); });
  effect(() => { void settings.value?.profile; sendCard(false); });
}
