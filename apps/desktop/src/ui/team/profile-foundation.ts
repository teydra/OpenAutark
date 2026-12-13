// The one adapter to Rebuild A's scope module (branch vera/rebuild-a-scope: `company | user:<n>`, scopeOf(row), runs.principal).
// No role, chat membership, device ID or origin can prove that a run was opened with its principal's key, and B keeps no
// scope column or value of its own. Until A's module lands, every reader here fails CLOSED: Profile and Work show only
// "Working · for <name>" and never a run's detail. When A lands, only the bodies below change.
// Owns: what of another part's data a profile may show (runs, edit right, device rows). Never: decides it from a role for viewing.
import type { SessionInfo } from '../../shared/api/methods.ts';
import type { Person } from '../../shared/model/people.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

export interface ProfileRunAccess {
  opened?: AgentActivity;
  /** Only A may provide the public display name of the principal for a sealed run. */
  forName?: string;
}

export function profileRunAccess(_run: AgentActivity): ProfileRunAccess {
  return {};
}

/** Use the authenticated connection, never the displayed directory row. Unknown fails closed. */
export function mayEditCompanyProfile(viewer: SessionInfo | null): boolean {
  return viewer?.kind === 'owner' || (viewer?.kind === 'device' && viewer.secure && viewer.allowedMethods.includes('settings.update'));
}

export interface ProfileDeviceRows {
  link?: { qrUrl?: string };
  phoneKey?: { sharing?: boolean; update?: (share: boolean) => Promise<void> };
}

/** A supplies expiring, authorized pairing data and key-delegation state here, never a secret stored in Profile. */
export function profileDeviceRows(person: Person | undefined, self: boolean, companyEditor: boolean): ProfileDeviceRows {
  if (!person || person.status === 'revoked' || person.fromEmployer) return {};
  return {
    link: (self || companyEditor) && (person.status === 'invited' || (!person.owner && person.devices?.length === 0)) ? {} : undefined,
    phoneKey: self ? {} : undefined,
  };
}

/** A must provide scope-open rows to Work before the log, run cards or task details are read there.
 * Never turn this on while Work still uses an unscoped reader. */
export function hasScopedWorkReader(): boolean {
  return false;
}
