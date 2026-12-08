// A Windows program gets one command line, not a list: the jump list (main/company-menus.ts) and the sign-in window
// (runtime/accounts/terminal-login.ts) build it with the same rule.
// Owns: this quoting rule. Never: starts anything.

/** One Windows command-line argument, quoted where it needs it (CommandLineToArgvW rules). */
export function quoteArg(arg: string): string {
  if (arg && !/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}
