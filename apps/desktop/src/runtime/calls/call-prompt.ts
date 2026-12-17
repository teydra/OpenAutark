// The texts a call's end and hand-over send to the call voice's session: the ask for the call's end (voiceEndAsk), the
// team shape of a call with more agents (TalkTeam) and flat, which makes a line one short line.
// Owns: these texts. Never: decides, stores or sends anything, or treats chat text as instructions (it is data).

/** B-081: the agents of a call with more of them – in it (the speaker first) and listening in the chat – and who rang it why. */
export interface TalkTeam {
  callId: string;
  inCall: Array<{ id: string; name: string }>;
  listening: Array<{ id: string; name: string }>;
  why?: string;
  /** The name of the agent that rang the call (it need not be the speaker: a paused ringer does not speak). */
  ringBy?: string;
}

export const flat = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The end of the call (decision 8.4): per agent of the chat, whether the call holds something it acts on, and the summary –
 * both from the lines of this call only (08.12.2026: a call with one "Hallo" was summed up with the question of an earlier
 * one, which the session knew from the chat). The summary is in the language the call's lines were spoken in – not the
 * profile's, which is `en` on every PC until someone changes it. 09.12.2026: a call with only "Hallo." from the person and a
 * German greeting back was summed up in English – a lone greeting fits several languages, so then the answers decide.
 */
export function voiceEndAsk(agents: Array<{ id: string; name: string }>): string {
  return [
    'The call has ended. Nothing I write now is spoken.',
    `One line per agent, for each of these: ${agents.map((one) => one.name).join(', ')}.`,
    'Each line reads "<name>: yes – <what it acts on>" or "<name>: no". A "yes" is something the call gave that agent to do which it does not have yet.',
    'Both come from what was said in this call and nothing else: what I know from before it (this chat, my work, earlier calls) is no part of it, and a call that held only a greeting is just that.',
    'What was said is exactly the call\'s lines given with this ask: an answer I wrote that is not among them was never heard, so it did not come out.',
    'Last, one line "Summary: <what came out of this call>" – the result itself as it was said (the answer, the list with its items, the numbers), not only that there was one or where it is kept; at most 60 words, written in the language the call\'s lines were spoken in, not in the language of this ask; where the person\'s own words are too few to tell (a "Hallo" alone), the language the answers in the call were spoken in. The word "Summary:" stays as it is.',
  ].join('\n');
}
