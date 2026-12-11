// 3.4.53 Watch: a watch's source in a few English words ("when mail comes from "telekom""), for the agents' tool answers
// (runtime/schedules/when.ts ruleWords) and the app's schedule lists (ui/chat/composer/schedule-rule.ts) alike.
// Owns: that wording. Never: a hook's token.

import type { WatchSource } from '../model/tasks.ts';

export function watchWords(watch: WatchSource): string {
  const q = (value: string) => `"${value.slice(0, 80)}"`;
  if ('page' in watch) return `when ${watch.part ? `the value after ${q(watch.part)} on ` : ''}${watch.page.slice(0, 160)} changes`;
  if ('folder' in watch) return `when a file is added or changed in ${watch.folder.slice(0, 160)}`;
  if ('mail' in watch) return `when mail comes${watch.mail.from ? ` from ${q(watch.mail.from)}` : ''}${watch.mail.subject ? ` with ${q(watch.mail.subject)} in the subject` : ''}`;
  if ('notification' in watch) {
    const { app, from, text } = watch.notification;
    return `when a notification comes${app ? ` in ${q(app)}` : ''}${from ? ` from ${q(from)}` : ''}${text ? ` with ${q(text)} in its text` : ''}`;
  }
  return 'when its URL is called';
}
