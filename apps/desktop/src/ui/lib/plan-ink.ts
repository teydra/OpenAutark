// A login's colour wherever its usage shows (20.12.2026, owner: every login's usage in that login's own colour, for every
// kind of plan): the rail's badge and details card (shell/QuotaRail.tsx, also in the phone's profile menu) and the bars and
// used-up daily lines of Settings › Models (settings/AccountRow.tsx) – the same colour in both places. Every plan kind has a
// fixed colour of its own, close to its maker's where that is not taken (Claude's clay, Gemini's violet); until now the
// sum of an id's char codes picked one of four, which gave Gemini CLI, Antigravity and Copilot CLI the same ochre. A
// provider named nowhere here still gets a palette colour by its id. A key of the same maker shares its plan's colour.
// 2.1.118: several logins of one kind are told apart too: `tone` is the login's place among them (Account.tone, given once and
// the same on every device: runtime/accounts/tones.ts). The first keeps the kind's colour, each further one has its own.
// The colours: tokens.css --provider-*, the classes: shell.css .ink-*.
// Owns: provider and tone → colour class. Never: names a provider in text or colours anything but usage.

/** The palette beside Claude and Codex (tokens.css --provider-other-0…4). */
const OTHER_COLOURS = 5;

const FIXED: Readonly<Record<string, string>> = {
  claude: 'claude', anthropic: 'claude',
  codex: 'codex', openai: 'codex',
  'gemini-cli': 'other-0', google: 'other-0',
  copilot: 'other-1',
  'grok-cli': 'other-2', xai: 'other-2',
  'kimi-cli': 'other-3',
  antigravity: 'other-4',
};

/** How many colours a kind has, its own first (tokens.css); one where a PC holds a single sign-in. More logins than that start over. */
export const TONES: Readonly<Record<string, number>> = { claude: 6, codex: 6, 'other-0': 3, 'other-2': 3, 'other-3': 3 };

/** The colour class of a login's usage ("ink-claude", its second login "ink-claude-1"): fixed per plan kind, else stable per provider id. */
export function planInk(provider: string, tone = 0): string {
  const fixed = FIXED[provider];
  if (fixed) {
    const place = tone % (TONES[fixed] ?? 1);
    return place > 0 ? `ink-${fixed}-${place}` : `ink-${fixed}`;
  }
  let sum = 0;
  for (const char of provider) sum += char.charCodeAt(0);
  return `ink-other-${sum % OTHER_COLOURS}`;
}
