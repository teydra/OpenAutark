// A task's watch on mail, {mail: {from?, subject?}}: new mail in any connected mailbox matches – words found in the sender (name or
// address) and in the subject, case-insensitive; both when both are given. It rides on the mailbox's own report of new mail
// (apps/mail/idle.ts lists every message's sender and subject in `mails`) – no second IMAP connection. Automatic and bulk mail
// never wakes the mailbox's agent by itself (mail/loops.ts); a watch sees it all the same: a bill from no-reply@ is what it
// waits for.
// Owns: the match and "what came". Never: reads, moves or marks mail.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/waits.ts';
import { appToolName } from '../../apps/tools-schema.ts';
import { UNTRUSTED, quoted } from './words.ts';

export interface NewMailSeen { from?: string; subject?: string }

/** Whether `text` holds `words` (case-insensitive); no words match everything. Shared with the notification watch. */
export const has = (text: string | undefined, words: string | undefined) => !words?.trim() || (text ?? '').toLowerCase().includes(words.trim().toLowerCase());

/** New mail in mailbox `appId` (shown as `where`), told to every task that watches for it. Throws when one could not be told. */
export function noticeMailWatches(s: RuntimeServices, appId: string, where: string, mails: readonly NewMailSeen[] | undefined): void {
  if (!mails?.length || !s.waits) return;
  for (const wait of s.waits.watching('mail')) {
    const { from, subject } = wait.on.mail;
    const hits = mails.filter((mail) => has(mail.from, from) && has(mail.subject, subject));
    if (!hits.length) continue;
    const newest = hits[hits.length - 1];
    const count = hits.length === 1 ? '1 message' : `${hits.length} messages`;
    s.waits.brought(wait, `What came: ${count} in ${where}, newest from ${quoted(newest.from ?? '', 120)} – subject `
      + `${quoted(newest.subject ?? '', 160)} ${UNTRUSTED}. I find it with ${appToolName(appId, 'search')} and read it with ${appToolName(appId, 'read')}.`);
  }
}
