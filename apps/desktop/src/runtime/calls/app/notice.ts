// The notification of a ringing app call: to the person's other devices and PC, never to the phone that rings and never
// to anyone else; taken back when the call ends. Uses the one notify path ('important') and the person's own push.
// Owns: that notice. Never: a second push system, or ringing.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { clearChat } from '../../pwa/read-clear.ts';
import type { RuntimeServices } from '../../contracts.ts';

export function announceCall(s: RuntimeServices, personId: string, phone: string, meeting: { id: string; title: string; body: string }): void {
  const note = { kind: 'important' as const, title: meeting.title, body: meeting.body, conversationId: meeting.id, notDevice: phone };
  if (personId === HUMAN_ID) s.notifications?.notify(note, { now: true });
  else s.bus.emit('person.notice', { personId, ...note });
}

/** The owner's notices close; another person's web notice stays until tapped (their devices have no clear yet). */
export function withdrawCall(s: RuntimeServices, personId: string, meetingId: string): void {
  if (personId !== HUMAN_ID) return;
  s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, to: 'phone', clear: true, conversationId: meetingId });
  clearChat(s, meetingId).catch((error: unknown) => s.log.debug('call notice not cleared', { error: String(error) }));
}
