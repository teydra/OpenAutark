// What the caller knows when it sends a spoken request.
// Owns: the input contract, including what the caller can do. Never: decides what was meant.
import type { SpokenAsk } from '../../shared/model/call-spoken.ts';

export interface SpokenInput {
  words: string;
  /** The person has been quiet for long: no more comes. */
  final?: boolean;
  /** The words answer this question back. */
  asked?: SpokenAsk;
  /** This phone can send to a chat or a task, and at a time. */
  places?: boolean;
  /** A wake client which can override its selected chat for an explicit Tasks order. */
  tasksDestination?: boolean;
  /** The caller can start a job itself, without sending to Tasks. */
  moonwalk?: boolean;
  /** The phone could not make out its name in the words; they start where the take does. */
  doubt?: boolean;
  /** The phone knows its name by the sound, but the words, which start where the take does, hold only what was made of it. */
  called?: boolean;
  /** Never from a caller: the words as heard, where words lost the bent name at their start. */
  bent?: string;
  /** A phone app from before the one lock-screen setting: it was locked, so what goes out waits for its owner. */
  locked?: boolean;
  /** Somebody still speaks: the phone did not wait for a pause to have an order read. */
  amid?: boolean;
  /** The person ended a take by tapping the mic, not by calling the phone. */
  closingOnly?: boolean;
  /** A draft a send order can take along. A Moonwalk order alone must not send it. */
  draft?: boolean;
}
