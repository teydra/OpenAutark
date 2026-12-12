// Scope (Rebuild A step 0, 12.12.2026): every piece of data belongs to one scope – the company, or one human user. This is
// the one home of that type; no other file declares it, and no area (chats, tasks, calendar, the agent's mind) invents a
// value of its own: they store a Scope and ask runtime/scope.ts `scopeOf` which one a row has.
// The text form is the stored form ('company', 'user:3' – the user's number, numbers/types.ts UserEntry.n), so a column
// and a wire field hold it as it is.
// Owns: the type and its parse/format helpers. Never: which row has which scope (runtime/scope.ts) or what a scope allows.

export type UserScope = `user:${number}`;
export type Scope = 'company' | UserScope;

export const COMPANY: Scope = 'company';

/** The scope of the human user with this number. */
export function userScope(n: number): UserScope {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`not a user number: ${n}`);
  return `user:${n}`;
}

/** Whether this is one human user's scope (not the company's). */
export function isUser(scope: Scope): scope is UserScope {
  return scope !== COMPANY;
}

/** The user number of a user scope; undefined for the company. */
export function userOfScope(scope: Scope): number | undefined {
  return isUser(scope) ? Number(scope.slice('user:'.length)) : undefined;
}

/** The stored text as a Scope; undefined when it is none (a missing, empty or malformed value – the caller decides what that means). */
export function parseScope(text: unknown): Scope | undefined {
  if (text === COMPANY) return COMPANY;
  const match = typeof text === 'string' ? /^user:([1-9]\d{0,8})$/.exec(text) : null;
  return match ? userScope(Number(match[1])) : undefined;
}

/** Whether user `n` holds this scope's data: the company's – every user –, or their own. */
export function heldBy(scope: Scope, n: number): boolean {
  return scope === COMPANY || scope === userScope(n);
}
