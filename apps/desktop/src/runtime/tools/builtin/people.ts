// people.list (B-050 K10): the people of the organisation as agents may reach them – the owner ('human') and every
// colleague (per_…) who is not revoked, with name, title, manager and whether they joined yet. It is the directory
// each person sees too (people/rpc-base.ts people.list): no devices, invites, scopes or chats, so it holds nothing
// of any chat. chat.open and chat.update (add) take these ids, not those marked `viewOnly` (the company's people as an
// employee's PC lists them). Per person also their own PC linked here
// (its name, online or not); on an employee's PC one more line names the company ('owner') the same way. F13: the CEOs –
// the owner and anyone with the role 'ceo' – carry `role: 'ceo'`; I work for each of them.
// Owns: that read. Never: changes people, shows revoked people, invites, scopes, another PC's addresses, or anyone's calendar.

import type { ToolContext, ToolDef } from '../types.ts';
import { json, text } from '../types.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { OWNER_ALIAS } from '../../../shared/model/people.ts';
import '../../contracts/people.ts';
import { links } from '../../devices/sync/home.ts';
import { authorName, defineTool, internal } from './util.ts';

/** A linked PC's rows of the company's people: chat.open and chat.update find no such member here. */
const VIEW_ONLY = { viewOnly: 'chat.open does not take this id on this PC' };

/** The person's own PC linked here, an online one first ('owner': the company's PC). Never throws. */
function reach(ctx: ToolContext, id: string): Record<string, unknown> {
  try {
    const pcs = links(ctx.services.db)
      .filter(({ link }) => (id === OWNER_ALIAS ? link.kind === 'employer' : link.kind === 'employee' && link.personId === id))
      .map(({ record }) => ({ name: record.name, online: ctx.services.devices.online(record.id) }));
    const pc = pcs.find((one) => one.online) ?? pcs[0];
    return pc ? { pc } : id === HUMAN_ID ? { pc: 'this PC' } : {};
  } catch { return {}; }
}

const listPeople = defineTool<Record<string, never>>({
  name: 'people.list',
  description: 'Lists the people of the organisation with id, name, title, manager and their PC. The CEOs I work for carry the role ceo; the others are colleagues.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: () => internal('List the people of the organisation'),
  async run(_args, ctx) {
    const people = ctx.services.people?.list().filter((person) => person.status !== 'revoked' && !person.nameOnly) ?? [];
    const company = reach(ctx, OWNER_ALIAS); // only on an employee's PC
    const companyRow = company.pc && !people.some((person) => person.id === OWNER_ALIAS) ? [{ id: OWNER_ALIAS, name: 'The owner of the company this PC works in', ...company }] : [];
    if (!people.length && !companyRow.length) return text('Only the person I work for ("human") – no colleagues in the organisation yet.');
    return json([...people.slice(0, 200).map((person) => ({
      id: person.id, name: person.id === HUMAN_ID ? authorName(ctx, HUMAN_ID) : person.name, ...(person.role === 'ceo' ? { role: 'ceo' } : {}), ...(person.title ? { title: person.title } : {}),
      ...(person.managerId ? { manager: `${authorName(ctx, person.managerId)} (${person.managerId})` } : {}),
      ...(person.status === 'invited' ? { joined: false } : {}), ...reach(ctx, person.id),
      ...(person.fromEmployer ? VIEW_ONLY : {}),
    })), ...companyRow.map((row) => ({ ...row, ...VIEW_ONLY }))]);
  },
});

export const peopleTools: ToolDef[] = [listPeople];
