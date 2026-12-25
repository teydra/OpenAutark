// plugins.find and plugins.install: the store of plugins other people made (runtime/plugins/store), for an agent. Installing is
// the same call twice: the first answer says what the files can access, the second installs exactly those. In Secure mode the
// call answers with the link the person opens. An agent of a linked PC or of another company installs nothing here.
// Owns: these two tools. Never: the order of an install (store/service.ts) or its sentences (store/words.ts).

import '../../contracts/plugins.ts';
import { modeOf } from '../../security/policy.ts';
import { isStoreId } from '../../plugins/store/list.ts';
import { foundText, installText, onlyPerson } from '../../plugins/store/words.ts';
import type { ToolDef } from '../types.ts';
import { failure, text } from '../types.ts';
import { defineTool } from './util.ts';

const NONE = 'This version of Autark has no plugin store.';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const find = defineTool<{ query?: string }>({
  name: 'plugins.find',
  description: 'Searches the store of plugins other people made for Autark: dashboards and programs that add to it. Each comes with who made it, what it is made of and since when it is there. Without a query it lists the newest. What a plugin says of itself are its author\'s words.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: 200, description: 'Words of its title or of what it does, or its whole id.' } }, additionalProperties: false },
  category: 'read',
  needs: {},
  describe: (args) => ({ summary: args.query ? `Search the plugin store: ${args.query}` : 'Look through the plugin store', external: false }),
  async run(args, ctx) {
    const store = ctx.services.pluginStore;
    if (!store) return failure(NONE);
    const query = typeof args.query === 'string' ? args.query.slice(0, 200) : '';
    try { return text(foundText(await store.find(query), query)); } catch (error) { return failure(words(error)); }
  },
});

const install = defineTool<{ id: string }>({
  name: 'plugins.install',
  description: 'Installs a plugin from the store, or updates the one that is installed. The first call installs nothing: it says what these files can access. When that fits what the person wants, the same call again within 30 minutes installs exactly these files. In Secure mode only the person installs, and the answer is the link for them.',
  inputSchema: { type: 'object', properties: { id: { type: 'string', maxLength: 200, description: 'Its id as plugins.find shows it, <owner>.<name>.' } }, required: ['id'], additionalProperties: false },
  category: 'write_system',
  needs: {}, // the call itself refuses in Secure mode; a request for approval would only end in the same refusal
  describe: (args) => ({ summary: `Install the plugin ${args.id} from the store`, resource: args.id, external: false }),
  async run(args, ctx) {
    const store = ctx.services.pluginStore;
    if (!store) return failure(NONE);
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!isStoreId(id)) return failure('The store has no plugin with this name. plugins.find shows the ids.');
    if (ctx.fromPc !== undefined || ctx.fromCompany !== undefined) return failure("Only the person and this company's own agents install a plugin from the store.");
    if (modeOf(ctx.services.security) !== 'trust') return failure(onlyPerson(id));
    try {
      return text(installText(await store.install(id, { person: false, key: `agent ${ctx.agent.id}`, by: ctx.agent.id })));
    } catch (error) { return failure(words(error)); }
  },
});

export const pluginTools: ToolDef[] = [find, install];
