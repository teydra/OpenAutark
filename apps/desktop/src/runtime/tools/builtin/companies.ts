// B-075 (owner 04.11.2026: an agent asked back instead of finding "Company 2" – "grundlegend ... dass es in solchen
// Situationen da richtig arbeitet"): the companies on this PC for agents. companies.list names each one – by its name,
// never its folder (CEO 21.12.2026), which one is this, the person's role there (owner, or employee of another firm), whether it runs, its linked PCs (asked
// from its own runtime) – and runCompanyTool is the receiving side of tools.call with company (tools/placement.ts →
// registry.ts → this runtime's companies.tool): one tool runs here for an agent of another company on this PC through the
// registry's guest door (Einfach-Runde 2, point 24: tools/guest.ts) like a call of this company's own agent – a stand-in
// named with its company, no linked-PC limits, mode, arguments, idempotency and journal – after this company's security
// gate for it (Sicher-Runde 19.11.2026); what goes back has the values of this company's secrets masked.
// Where this PC has several users, both show and take only the companies of this one's user (root/local-users.ts).
// The person is an employee in a company that joined another firm's PC as an employee (devices/sync/home.ts 'employer').
// Owns: that tool, the role rule and that executor. Never: runs a call from another company where the person is an
// employee (another firm's data; none goes out from there either: tools/placement.ts seatRefusal), runs tools.call for one, forwards one on to another PC, or sends values of this company's
// secrets back.

import type { RuntimeServices } from '../../contracts.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { companyNames, type CompanyEntry, type CompanyRole, type CompanyToolCall } from '../../../shared/model/companies.ts';
import type { ToolDef, ToolOutput } from '../types.ts';
import { json, text } from '../types.ts';
import { callAsGuest } from '../guest.ts'; // Einfach-Runde 2, point 24: the registry's one pipeline for a guest
import { withOtherFacts } from '../../root/companies.ts';
import { callerOf, NO_COMPANY } from '../../root/company-caller.ts';
import { companiesOfUser, severalUsers } from '../../root/local-users.ts';
import { links } from '../../devices/sync/home.ts';
import { linkedPcs } from '../../context/setup-facts.ts';
import { employerFacts, type CompanyFacts } from '../../devices/company-facts.ts';
import { askedStart } from '../../devices/connect.ts';
import { defineTool, internal } from './util.ts';

/** How long companies.list waits for another company's own facts. */
const FACTS_MS = 5_000;

/** The person's role in this company: employee where it joined another firm's PC as an employee; throws when the devices cannot be read. */
export function companyRole(services: RuntimeServices): CompanyRole {
  return links(services.db).some(({ link }) => link.kind === 'employer') ? 'employee' : 'owner';
}

/** How the employer names the person: "Designer · Kim", "CEO · Kim" for a CEO member, else "Employee · Kim"; '' when unknown. */
function personTitle(facts: CompanyFacts | undefined): string {
  const person = facts?.person;
  if (!person) return '';
  return `${person.ceo ? 'CEO' : person.title || 'Employee'} · ${person.name}`;
}

/** The list with the current entry's own facts – role, linked PCs and how it was asked for – where they can be read. */
export function withOwnFacts(services: RuntimeServices, entries: CompanyEntry[]): CompanyEntry[] {
  return entries.map((entry) => {
    if (!entry.current) return entry;
    const out: CompanyEntry = { ...entry };
    try { out.role = companyRole(services); } catch { /* not readable: no role named */ }
    if (out.role === 'employee') { const title = personTitle(employerFacts(services)); if (title) out.title = title; } // owner 21.11.2026
    try { out.linkedPcs = linkedPcs(services); } catch { /* no devices here */ }
    try {
      const start = askedStart(services); // B-078: the "+" menu's --start=; FirstRun opens the Connect card that way
      if (start) out.start = start;
    } catch { /* its record is not readable: no start named */ }
    return out;
  });
}

const NOTE = 'A tool runs in another of these companies through tools.call with company (its name as given here): {"name": …, "args": {…}, "company": "…"}; the result names the company that acted. tools.find run that way finds the tools it has, its connected apps and mailboxes among them. Where the role is "employee" the person works for another firm: calls from other companies are not taken there, and none go out from there; a company that rests, because nothing in it was needed, starts by itself for a call, and one its person closed takes calls once it is opened.';

const list = defineTool<Record<string, never>>({
  name: 'companies.list',
  description: "Lists the companies on this PC, this one and the person's others. Each comes with the person's role there and its linked PCs; I act in another one with tools.call and company.",
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('List the companies on this PC'),
  async run(_args, ctx) {
    const app = ctx.services.host.app;
    const entries = await withOtherFacts(app, withOwnFacts(ctx.services, companiesOfUser(app)), { signal: ctx.signal, timeoutMs: FACTS_MS });
    if (!entries.length) return text('This app has no company folders here (a test profile or headless), so this company is the only one.');
    const names = companyNames(entries); // CEO 21.12.2026: by name, never by folder; two of the same name by when each was made
    const companies = entries.map((entry, i) => ({
      name: names[i], ...(entry.current ? { current: true } : {}), running: entry.current || entry.running === true, role: entry.role, linkedPcs: entry.linkedPcs,
    }));
    return json({ companies, note: NOTE });
  },
});

export const companyTools: ToolDef[] = [list];

/** companies.tool: runs one tool here for an agent of another company on this PC – through the registry's guest door
 *  (tools/guest.ts: a stand-in of that agent, mode, arguments, idempotency, journal, this company's gate for it); never
 *  where the person is an employee of another firm. On a PC with several users only a company of this one's user is heard,
 *  by its signature (root/company-caller.ts) and under its name in this PC's list; to any other this company is not there. */
export async function runCompanyTool(services: RuntimeServices, sent: CompanyToolCall, signal: AbortSignal): Promise<ToolOutput> {
  const { folder: _folder, proof: _proof, ...call } = sent;
  const app = services.host?.app;
  if (severalUsers(app)) {
    const caller = callerOf(app, sent);
    if (!caller) throw new WorkforceError('forbidden', NO_COMPANY);
    call.from = caller.label;
  }
  if (companyRole(services) === 'employee') {
    throw new WorkforceError('forbidden', 'The person works in this company as an employee of another firm, so its data is that firm\'s: calls from the person\'s other companies are not taken here.');
  }
  const from = call.from?.trim().slice(0, 80) || 'another company';
  return callAsGuest(services, { ...call, args: call.args ?? {} }, { kind: 'company', id: from, name: from }, signal);
}
