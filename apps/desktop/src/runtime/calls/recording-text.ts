// What the recording of a call says (recording.ts): why it ended, who could not see its sign, and times as people read them.
// Owns: these words. Never: when a recording starts or ends.

import { WorkforceError } from '../../shared/errors.ts';
import { isOutsideLeg, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { unseen } from './call-row.ts';
import { flat } from './voice-text.ts';

/** Why a recording ended: stopped by the person, the call or their place in it ended, the window went silent, no room, too long, the app stopped,
 *  someone came in whose app draws no sign, an outside meeting was linked. */
export type Why = 'stopped' | 'left' | 'quiet' | 'disk' | 'long' | 'restart' | 'unseen' | 'outside';

const ENDED: Record<Why, string> = {
  stopped: 'This recording was stopped.',
  left: 'The recording ended with the call, or with this PC\'s place in it.',
  quiet: 'The recording ended: nothing came from the window any more.',
  disk: 'The disk is almost full, so the recording ended. What was recorded until now is kept and comes into the chat.',
  long: 'The recording reached its longest length and ended. It comes into the chat.',
  restart: 'The recording ended when the app stopped.',
  unseen: 'The recording ended: {who} came in with an app that cannot show that you record. What was recorded until then comes into the chat. Once Autark is up to date there, you can record again.',
  outside: 'The recording ended: a Teams, Meet or Zoom meeting was linked, and the people there would not reliably see that you record. What was recorded until then comes into the chat.',
};
/** What the message says about an end nobody chose. */
export const BROKE_OFF: Partial<Record<Why, string>> = {
  quiet: 'The recording broke off; its last seconds may be missing.',
  restart: 'The app stopped while it recorded; the last seconds may be missing.',
  disk: 'The disk was almost full, so the recording ended early. What came before is here.',
  long: 'The recording reached its longest length and ended there.',
  unseen: 'The recording ended early: the app of {who} cannot show that the meeting is recorded. What came before is here.',
  outside: 'The recording ended when a Teams, Meet or Zoom meeting was linked to this call. What came before is here.',
};

/** The first line of a recording's transcript. */
export const transcriptHead = (title: string) => `# ${title}: transcript`;
/** This stored text is a recording's transcript (its turns were heard one by one, and it knows who spoke). */
export const isCallTranscript = (text: string | undefined) => /^# [^\n]*: transcript\n/.test(text ?? '');

/** A name or title on one line that mentions nobody. */
export const plain = (value: string, max = 80) => flat(value, max).replace(/@/g, '');
export const naming = (text: string, who?: string) => text.replace('{who}', () => who || 'someone');
/** The error a window gets that still sends to a recording that is over. */
export const ended = ({ why, who }: { why: Why; who?: string }) => new WorkforceError(why === 'disk' ? 'unavailable' : 'not_found', naming(ENDED[why], who), { details: { recording: why } });
export const whose = (leg: CallJoin) => plain(leg.person && leg.person !== leg.name ? `${leg.person} (on ${leg.name})` : leg.name) || 'someone';
/** Nothing is recorded while someone in the call could not see it. */
export function mustShow(record: CallRecord | undefined): void {
  const leg = record && unseen(record);
  if (!leg) return;
  throw new WorkforceError('conflict', isOutsideLeg(leg)
    ? 'A call with a linked Teams, Meet or Zoom meeting cannot be recorded yet: the people there would not reliably see that you record.'
    : `Nothing is recorded: the app of ${whose(leg)} cannot show that you record. Once Autark is up to date there and they have joined the call again, you can start.`);
}

export const two = (value: number) => String(value).padStart(2, '0');
export const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`; };
export const day = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const lasted = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);
