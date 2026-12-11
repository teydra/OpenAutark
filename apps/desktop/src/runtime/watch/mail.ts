// 3.4.53 Watch, mail source: {mail: {from?, subject?}} fires when new mail in any connected mailbox matches – words
// found in the sender (name or address) and in the subject, case-insensitive; both when both are given. It rides on the
// mailbox's existing IDLE report (apps/mail/idle.ts lists every new message's sender and subject in `mails`) – no second
// IMAP connection. B-059's rule (automatic and bulk mail never wakes the mailbox's agent, mail/loops.ts) stays for that
// default wake; a watch an agent set itself also sees automatic mail: a bill from no-reply@ is what it waits for.
// Sender and subject reach the note quoted as untrusted data.
// Owns: the match and the note's "what came". Never: reads, moves or marks mail.

import { appToolName } from '../apps/tools-schema.ts';
import { UNTRUSTED, fireWatch, quoted, watchesHere, type WatchDeps } from './fire.ts';

export interface NewMailSeen { from?: string; subject?: string }

/** Whether `text` holds `words` (case-insensitive); no words match everything. Shared with the notification watch (notification.ts). */
export const has = (text: string | undefined, words: string | undefined) => !words?.trim() || (text ?? '').toLowerCase().includes(words.trim().toLowerCase());

/** New mail in mailbox `appId` (shown as `where`): fires every mail watch it matches. */
export function noticeMailWatches(s: WatchDeps, appId: string, where: string, mails: readonly NewMailSeen[] | undefined): void {
  if (!mails?.length) return;
  for (const watch of watchesHere(s, 'mail')) {
    const { from, subject } = watch.spec.watch.mail;
    const hits = mails.filter((mail) => has(mail.from, from) && has(mail.subject, subject));
    if (!hits.length) continue;
    const newest = hits[hits.length - 1];
    const count = hits.length === 1 ? '1 message' : `${hits.length} messages`;
    fireWatch(s, watch.id, `What came: ${count} in ${where}, newest from ${quoted(newest.from ?? '', 120)} – subject `
      + `${quoted(newest.subject ?? '', 160)} ${UNTRUSTED}. I find it with ${appToolName(appId, 'search')} and read it with ${appToolName(appId, 'read')}.`);
  }
}
