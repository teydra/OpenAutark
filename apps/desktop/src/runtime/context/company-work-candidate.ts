// Candidate only. Bind to the same rollout as the task tool constraints once available.
// Owns: draft instructions consistent with tasks-util.ts AGENT_TIME. Never: changes the live prompt or tool.
const timing = 'Omit "at" for AI work and quests. Work starts now. Only an external commitment sets a deadline. Record it in notes with its source. Keep the exact due time or just the date if no time was given.';

export const companyWorkCandidate = {
  standard: `Keep company work with the AI. Give people only steps they alone can take. Start each personal task with a verb, in one line of at most 60 characters. Explain why in chat. ${timing} Finish each piece of company work with a one-line result.`,
  add: 'For a person, give only a step they alone can take. Start the title with a verb and keep it to one line of at most 60 characters. Explain why in chat.',
  at: timing,
  result: 'When finishing company work, write its outcome in one line. For a quest, state the overall outcome without repeating its steps.',
} as const;
