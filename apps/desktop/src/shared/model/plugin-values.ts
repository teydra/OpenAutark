// What a plugin's dashboard gets from wf.settings(): each setting by its name, as long as it has a value. In the app the window
// asks for it (ui/plugins/DashboardView.tsx), for a look the runtime (runtime/rpc/handlers/plugins.ts).
// Owns: that choice. Never: a key, whatever the fields say; only the plugin's own program has it (autark.settings).

import type { PluginField, PluginValue } from '../api/methods-plugin-settings.ts';

export type PluginValues = Record<string, PluginValue>;

export const valuesForPage = (fields: readonly PluginField[]): PluginValues => Object.fromEntries(
  fields.flatMap(({ name, type, value }) => (type === 'key' || value === undefined ? [] : [[name, value] as const])),
);
