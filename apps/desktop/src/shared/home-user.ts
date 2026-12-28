// Main (before the app is ready), the runtime and wf must agree which user can be opened.
// Owns: reading the identity part of a binding only, never a code, and the registration rule of root/local-users.ts.
// Never: a substitute for that module's checks when granting access, nor a writer of either file.

const PERSON = /^(legacy|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
export const personId = (id: unknown): id is string => typeof id === 'string' && PERSON.test(id);
/** Old companies can have generated ids of their own. Only ids assigned at local registration can be registered. */
export const registrationId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Missing or an old placeholder: no binding here. Malformed: callers must not group it with anybody. */
export function folderBinding(text: string | undefined): { user: string; storeId: string; reserved: boolean } | undefined {
  if (text === undefined) return;
  const { id, shown, storeId, company, start, code } = JSON.parse(text);
  const user = shown ?? id;
  if (!personId(id) || !personId(user) || !personId(storeId ?? id)) throw new Error('Unreadable local profile.');
  // As in root/person.written: these versions wrote the same placeholder for every user.
  if (id === 'legacy' && !shown && !storeId && company === undefined) return;
  return { user, storeId: storeId ?? id, reserved: company !== undefined || start !== undefined || code !== undefined };
}

/** One bucket for older profile ids. Without a binding the PC's folder record may still identify a registered
 * person. Main and wf do not open that record: ask about any registration and decline to redirect on a shared PC. */
export function homeUser(user: string | undefined, registered: (id: string | undefined) => boolean): string | undefined {
  if (!user) return registered(undefined) ? undefined : '';
  return registrationId.test(user) && registered(user) ? user : '';
}
