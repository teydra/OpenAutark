// git in an agent's shell knows the GitHub sign-in stored in Autark (2.1.101): one line of git configuration, given through git's
// own variables (GIT_CONFIG_COUNT, GIT_CONFIG_KEY_n, GIT_CONFIG_VALUE_n), names `wf git-credential` as the credential helper of
// https://github.com. So `git clone`, `pull` and `push` just work for shell.exec, Claude Code and Codex, on a phone and on a PC,
// and nobody's git configuration is changed. The variables hold the helper's path, never a token.
// It stands behind what is there: the person's own helpers are asked first, and Autark's only when none of them knew an answer.
// Owns: that line, and which variables carry it (Codex gives its shells only the ones it is told: engines/registry.ts shellEnv).
// Never: reads the sign-in, writes a file, or takes away a configuration the environment already carries.

export const GITHUB_HELPER_KEY = 'credential.https://github.com.helper';

/** The helper as git runs it, through sh on every system; `wf` is the absolute path of the shim (wf-shim.ts). */
const helperLine = (wf: string): string => `!'${wf.replace(/\\/g, '/').replace(/'/g, `'\\''`)}' git-credential`;

/** `env` with the helper behind the configuration it already carries; a count git itself would refuse stays as it is. */
export function withGitSignIn(env: NodeJS.ProcessEnv, wf: string): NodeJS.ProcessEnv {
  const given = env.GIT_CONFIG_COUNT?.trim() || '0';
  if (!/^\d{1,4}$/.test(given)) return env;
  const count = Number(given);
  const value = helperLine(wf);
  for (let n = 0; n < count; n++) if (env[`GIT_CONFIG_KEY_${n}`] === GITHUB_HELPER_KEY && env[`GIT_CONFIG_VALUE_${n}`] === value) return env;
  return { ...env, GIT_CONFIG_COUNT: String(count + 1), [`GIT_CONFIG_KEY_${count}`]: GITHUB_HELPER_KEY, [`GIT_CONFIG_VALUE_${count}`]: value };
}

/** The variables above alone, for a shell that gets only what it is told. All or none: a count without its keys stops every git command. */
export function gitConfigVars(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined && /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(entry[0])));
}
