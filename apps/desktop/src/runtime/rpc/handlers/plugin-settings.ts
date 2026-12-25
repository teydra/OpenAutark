// plugins.settings, plugins.set and plugins.secret: what the person gives a plugin, and the keys its own program keeps
// (runtime/plugins/settings.ts holds both).
//   plugins.set is the person's, for plain values too: a changed address would send a plugin's key somewhere else. It takes
// a key's value, so it is refused over plain http, like secrets.save.
//   plugins.secret gives a key's value back, so it answers one caller only: the program of that very plugin. The guard lets
// a program through by its lists (security/plugin-calls.ts); everyone else, the person's window too, is refused here.
// Owns: the three calls and who may use them. Never: a value in a description or an error.

import '../../../shared/api/methods-plugin-settings.ts';
import '../../contracts/plugins.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { PluginSettingsStore } from '../../plugins/settings.ts';
import { input, obj, text } from '../params.ts';
import type { HandlerTable } from '../table.ts';

const ID = { type: 'string', maxLength: 255, description: "The plugin's folder name in <data>/plugins." } as const;
const idOf = (params: unknown): string => text(input(params), 'id', { max: 255 });

const store = (services: RuntimeServices): PluginSettingsStore => {
  if (!services.pluginSettings) throw new WorkforceError('unavailable', 'Plugins are not available here.');
  return services.pluginSettings;
};

export function register(table: HandlerTable): void {
  table.add('plugins.settings', { agent: 'open', params: { // never a key in it, so a phone over plain http reads it too
    type: 'object', properties: { id: ID }, required: ['id'], additionalProperties: false,
    description: 'What a plugin asks the person for, with what they gave. A key only says that it is set.',
  } }, (params, ctx) => store(ctx.services).view(idOf(params)));

  table.add('plugins.set', { agent: 'person-secure', secure: true, params: {
    type: 'object', properties: {
      id: ID,
      values: { type: 'object', description: 'By field name, as plugins.settings lists them; null takes a value out. A key: its value, or secret://<id> of one API key, token or password in the secrets catalog. Fields that are not named stay as they are.' },
    }, required: ['id', 'values'], additionalProperties: false,
    description: 'Fills in what a plugin asks for. Its code starts again with the new values.',
  } }, (params, ctx) => store(ctx.services).set(idOf(params), obj(input(params), 'values')));

  table.add('plugins.secret', { agent: 'open', secure: true, params: {
    type: 'object', properties: { id: ID, name: { type: 'string', description: 'The name the plugin gave this key.' }, value: { description: 'The key to keep; null takes it out; without it the call reads.' } },
    required: ['id', 'name'], additionalProperties: false,
    description: "autark.secret of a plugin's own program. Nobody else can call it.",
  } }, (params, ctx) => {
    const id = idOf(params);
    const { scope } = ctx;
    if (scope?.kind !== 'owner' || scope.plugin !== id) throw new WorkforceError('forbidden', "Only a plugin's own program can use the keys it keeps, with autark.secret.");
    const { name, value } = input(params);
    return store(ctx.services).own(id, name, value);
  });
}
