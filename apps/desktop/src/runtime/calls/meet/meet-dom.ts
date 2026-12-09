// F4 (meetings, PR 2): everything the seat knows about Google Meet's PAGE, in one file – so when Meet changes its page there is one
// file and its fixtures to fix. The page gives one small JSON snapshot (its address, its visible text, its visible controls with their
// labels and places, the name field); `meetState` reads the state of the visit from it in Node (German and English), and the actions
// are TRUSTED mouse and keyboard events (CDP Input.*, as a person's), found by a control's role/label text – never by Meet's CSS classes.
// The patterns come from the probe's screenshots (prejoin, knock, in the meeting; German) and Meet's English wording; a live run on a
// real host checks them (test/live/meet-place.test.ts). A state that matches nothing is 'unknown' and the place keeps waiting – it never
// takes 'unknown' for 'in the meeting', because the voice must not speak into a lobby.
// Owns: the snapshot script, the state reading, the page actions. Never: the browser (seat-browser.ts), the call or the audio.

import type { PageEval } from './seat-audio.ts';

export type MeetState = 'prejoin' | 'lobby' | 'denied' | 'in-call' | 'ended' | 'unknown';

export interface MeetControl { label: string; x: number; y: number; disabled: boolean }
export interface MeetSnapshot {
  /** The tab's address. */
  url: string;
  /** The page's visible text, one line, the first 1500 characters. */
  text: string;
  /** Visible buttons: the aria-label, else the text. */
  controls: MeetControl[];
  /** The visible name field, where to click it. */
  field: { x: number; y: number } | null;
}

/** The only host the seat's tab may stay on. */
export const MEET_HOST = 'meet.google.com';

/** The script that reads the page (run through Runtime.evaluate; nothing in the page is changed). */
export function meetSnapshotScript(): string {
  return `(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const controls = [];
  for (const e of document.querySelectorAll('button, [role=button], [role=menuitem]')) {
    if (!visible(e)) continue;
    const label = (e.getAttribute('aria-label') || e.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
    if (!label) continue;
    const r = e.getBoundingClientRect();
    controls.push({ label, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true' });
    if (controls.length >= 80) break;
  }
  const input = [...document.querySelectorAll('input[type=text], input:not([type])')].find(visible);
  const r = input ? input.getBoundingClientRect() : null;
  return { url: location.href, text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 1500), controls, field: r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null };
})()`;
}

// ---------------------------------------------------------------- reading the state (German and English)

/** The knock button. Without a camera Meet words it "Ohne Kamera um Teilnahme bitten" (seen live 09.12.2026); "Other ways to join" is not it. */
export const ASK_TO_JOIN = /\b(ask to join|join now|join without (a )?camera|teilnahme erbitten|um teilnahme bitten|jetzt teilnehmen|ohne kamera teilnehmen)\b/i;
/** The first step for a visitor who is not signed in (seen live 09.12.2026, German): "Als Gast fortfahren" before the name field and the join button. */
export const CONTINUE_AS_GUEST = /\b(continue as guest|als gast fortfahren)\b/i;
export const LEAVE_CALL = /\b(leave call|anruf verlassen)\b/i;
/** Controls only a meeting's bar has – the lobby's bar has a hang-up button too, but none of these. */
const MEETING_CONTROLS = /\b(raise hand|lower hand|hand heben|hand senken|present now|share screen|send a reaction|jetzt präsentieren|bildschirm präsentieren|bildschirm freigeben|reaktion senden)\b/i;
const REJOIN = /\b(rejoin|return to home screen|wieder teilnehmen|erneut teilnehmen|zurück zum startbildschirm)\b/i;
const LOBBY_TEXT = /(asking to be let in|someone will let you in|wait until[^.]{0,60}(brings you into the call|lets? you in)|bitte wart[^.]{0,90}(eingelassen|zugelassen)|(eingelassen|zugelassen) (werden|wirst)|teilnahme wird angefragt)/i;
const DENIED_TEXT = /(denied your request|request to join (was )?denied|you can.?t join this (video )?call|no one (responded|let you in)|abgelehnt|nicht an diesem (video)?anruf teilnehmen|niemand hat (auf|reagiert)|keine antwort)/i;
const ENDED_TEXT = /(you left the meeting|you.ve left|removed from the (meeting|call)|the (meeting|call) has ended|call ended|du hast den anruf verlassen|sie haben den anruf verlassen|aus dem anruf entfernt|(anruf|besprechung) (wurde )?beendet)/i;

const has = (snapshot: MeetSnapshot, pattern: RegExp) => snapshot.controls.some((control) => pattern.test(control.label));

/** Where the visit stands. The meeting's own controls decide 'in-call' first (a guest's name or chat line in the page text must not move the state); then what the page says. */
export function meetState(snapshot: MeetSnapshot): MeetState {
  const leave = has(snapshot, LEAVE_CALL);
  if (leave && has(snapshot, MEETING_CONTROLS)) return 'in-call';
  if (DENIED_TEXT.test(snapshot.text) && !leave) return 'denied';
  if (ENDED_TEXT.test(snapshot.text) && !leave) return 'ended';
  if (leave && LOBBY_TEXT.test(snapshot.text)) return 'lobby';
  if (!leave && (has(snapshot, ASK_TO_JOIN) || has(snapshot, CONTINUE_AS_GUEST) || snapshot.field)) return 'prejoin';
  if (!leave && has(snapshot, REJOIN)) return 'ended';
  return 'unknown';
}

/** Whether the tab is still on Meet. */
export function onMeet(snapshot: MeetSnapshot): boolean {
  try { const url = new URL(snapshot.url); return url.protocol === 'https:' && url.hostname === MEET_HOST; } catch { return false; }
}

// ---------------------------------------------------------------- doing things in the page

/** What the actions need of the seat: JavaScript in the page and CDP commands to it. */
export interface MeetPage { eval: PageEval; send(method: string, params?: Record<string, unknown>): Promise<unknown> }

export async function readMeet(page: MeetPage): Promise<MeetSnapshot> {
  const got = await page.eval(meetSnapshotScript()) as Partial<MeetSnapshot> | undefined;
  return { url: got?.url ?? '', text: got?.text ?? '', controls: got?.controls ?? [], field: got?.field ?? null };
}

async function click(page: MeetPage, x: number, y: number, clickCount = 1): Promise<void> {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
}

/** Writes `name` into the prejoin name field (select what stands there, then type). False when the page shows no field. */
export async function typeName(page: MeetPage, snapshot: MeetSnapshot, name: string): Promise<boolean> {
  if (!snapshot.field) return false;
  await click(page, snapshot.field.x, snapshot.field.y, 3);
  await page.send('Input.insertText', { text: name });
  return true;
}

/** Clicks "Ask to join" / "Join now" once, when it is there and not greyed out. */
export async function askToJoin(page: MeetPage, snapshot: MeetSnapshot): Promise<boolean> {
  const control = snapshot.controls.find((one) => ASK_TO_JOIN.test(one.label) && !one.disabled);
  if (!control) return false;
  await click(page, control.x, control.y);
  return true;
}

/** Clicks "Continue as guest" when the page asks for it first. False when it is not there. */
export async function continueAsGuest(page: MeetPage, snapshot: MeetSnapshot): Promise<boolean> {
  const control = snapshot.controls.find((one) => CONTINUE_AS_GUEST.test(one.label) && !one.disabled);
  if (!control) return false;
  await click(page, control.x, control.y);
  return true;
}

/** Clicks "Leave call". False when the page has no such button (it already left). */
export async function leaveCall(page: MeetPage, snapshot: MeetSnapshot): Promise<boolean> {
  const control = snapshot.controls.find((one) => LEAVE_CALL.test(one.label));
  if (!control) return false;
  await click(page, control.x, control.y);
  return true;
}
