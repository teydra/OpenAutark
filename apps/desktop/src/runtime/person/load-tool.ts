// An agent on this PC gets the same press as the window, not a way to ask for a
// company key, join code or grant. A name must identify a single offered company.
// Owns: companies.load_mine. Never: presses where the person's own rule for agents says no.
import { defineTool } from '../tools/builtin/util.ts';
import { failure, json, localAgentId, type ToolDef } from '../tools/types.ts';
import { agentRule, agentsMay } from './agents.ts';
import { requireOwnScreen } from './own-screen.ts';
import { shortId } from './remove-tool.ts';

export function loadMine(): ToolDef {
  return defineTool<{ company?: string }>({
    name: 'companies.load_mine',
    description: 'Add a company from another of the person’s own devices to this PC. Without company, list the companies available there.',
    inputSchema: { type: 'object', properties: { company: { type: 'string', maxLength: 80, description: 'Name or short id from the list.' } }, additionalProperties: false },
    category: 'device',
    localAgentOnly: true,
    worksWhen: { here: agentsMay },
    needs: { gate: 'setup', personal: (name) => 'In Secure mode only ' + name + ' can add a company here.' },
    describe: ({ company }) => ({ summary: company ? 'Add ' + company + ' to this PC' : 'List companies on the person’s devices', resource: company || 'My ID', reversible: true, external: false }),
    async run({ company }, ctx) {
      const { loadTap, personCompanies } = ctx.services;
      const agentId = localAgentId(ctx);
      if (!loadTap || !personCompanies || !agentId) return failure('My ID is not available here.');
      const press = requireOwnScreen({ kind: 'agent', agentId, runId: ctx.runId ?? '' }, agentRule(ctx.services));
      const rows = personCompanies.menu().filter((row) => !row.load || (row.load.stage === 'asking' && row.adding === undefined));
      const names = rows.map(({ key, name, on, also, off }) => ({ id: shortId(key), name, on, also, off }));
      if (!company) return json({ companies: names });
      const wanted = company.trim().toLowerCase();
      const match = rows.filter(({ name, key }) => name.toLowerCase() === wanted || shortId(key) === wanted);
      if (match.length !== 1 || match[0].off) return json({ ok: false, note: 'Choose one available company by its id.', companies: names });
      const result = await loadTap.load(match[0].key, press);
      return json('ok' in result ? { ok: true, loading: !!result.loading } : { ok: false, reason: result.reason });
    },
  });
}
