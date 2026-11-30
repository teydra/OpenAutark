// The company an employee's PC from before P5 belongs to, as that PC last heard it (owner 21.11.2026: the company's
// name, how the person is named there, the company's people). identity-sync P5 (30.11.2026): the machine that asked for
// it – 'company.facts' at every link-up and sync round, with the Remote ID and the chain hand-over – is gone; trust is the
// devices list and the company key travels in runtime/company. What an employee's PC stored then (kv 'company.employer')
// is still read, so its colleagues keep their names, until the version-vector sync (P6) brings the users list as a unit
// and people.list reads that instead (runtime/numbers users()).
// Owns: reading the stored facts. Never: asks, answers or writes facts.

import type { RuntimeServices } from '../contracts.ts';
import { DEFAULT_PERSON_SCOPES, type Person } from '../../shared/model/people.ts';
import { defaultAvatar } from '../org/avatar.ts';
import { KvRepo } from '../store/kv.ts';

const NS = 'company.employer';
const KEY = 'facts';

/** A colleague as the company named them to an employee's PC (id in that person's terms). */
export interface Colleague { id: string; name: string; title: string; ceo?: true; pcs?: ColleaguePc[] }
/** 21.11.2026 (pane between people): a colleague's PC, so an employee's PC can put a tab there (runtime/pane/relay.ts). */
export interface ColleaguePc { id: string; name: string }

/** What the company's PC told an employee's PC (kept from before P5). */
export interface CompanyFacts {
  company?: string;
  code?: string;
  person?: { name: string; title: string; ceo?: true };
  people?: Colleague[];
}

/** The facts this PC last heard from its employer's PC; undefined where it is no employee's PC or never heard any. */
export function employerFacts(s: Pick<RuntimeServices, 'db'>): CompanyFacts | undefined {
  try { return new KvRepo(s.db).get<CompanyFacts>(NS, KEY); } catch { return undefined; }
}

/** The company's people as this employee's PC shows them (people.list, names): read-only rows, never its own people. */
export function employerPeople(s: Pick<RuntimeServices, 'db'>): Person[] {
  return (employerFacts(s)?.people ?? []).map((colleague) => ({
    id: colleague.id, name: colleague.name, title: colleague.ceo ? colleague.title || 'CEO' : colleague.title,
    avatar: defaultAvatar(colleague.id, colleague.name), status: 'active', owner: false, role: colleague.ceo ? 'ceo' : 'member',
    scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0, fromEmployer: true,
  }));
}
