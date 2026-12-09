// The first line of a tool result whose step was held for the person's permission and then let through (09.12.2026,
// task 24.1.16, Sara's Gerda case on 0.3.42: after "Allow once" the agent told the person the command "ran straight away
// and never waited" – the result it had read said nothing of the wait). The fact sits at its source, in the result; no
// prompt rule has to say it. Texts for the model, in my voice, plain words.
// Owns: these two lines. Never: decides, waits or writes a result (service.ts, tools/registry.ts).

/**
 * The first line of the result of a step that was held and then allowed (09.12.2026, task 24.1.16: after "Allow once" the
 * agent told the person the command "ran straight away and never waited" – its result had said nothing of the wait). The
 * fact sits here, at its source; no prompt rule has to say it.
 */
export function waitedText(name: string, how: string): string {
  return `This step waited for ${name}'s permission and ran after ${how}.`;
}

/** The same step asked again after a late answer (the call had given up waiting, the "once" waited for the retry). */
export function heldEarlierText(name: string): string {
  return `This step was held for ${name}'s permission earlier; ${name} clicked "Allow once", so it ran now.`;
}
