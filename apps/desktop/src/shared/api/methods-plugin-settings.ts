// RPC contract part: what a plugin asks the person for ("settings" in its plugin.json) and the keys it keeps for itself.
// A key's value goes in and never comes out: the window learns that one is saved, the plugin's own program gets it.
// Owns: these shapes. Never: behaviour, or which words plugin.json may use (runtime/plugins/settings-fields.ts).

export type PluginFieldType = 'string' | 'number' | 'integer' | 'boolean' | 'choice' | 'key';
export type PluginValue = string | number | boolean;

/** One field of a plugin's settings, as the form shows it. The label is the author's words. */
export interface PluginField {
  name: string;
  type: PluginFieldType;
  label: string;
  /** The plugin can live without it. Any other field holds the plugin back until it has a value. */
  optional: boolean;
  /** Of a choice: what can be picked. */
  choices?: PluginValue[];
  /** It has a value: the person's or the author's default. */
  set: boolean;
  /** Never there for a key. */
  value?: PluginValue;
  /** Of a key without a value here: entries of the secrets catalog that this plugin's form once saved, here or on another PC of the person. */
  from?: { id: string; label: string }[];
}

export interface PluginSettings {
  fields: PluginField[];
  /** The labels of what is still missing. */
  needs: string[];
}

declare module '../api/methods.ts' {
  interface Methods {
    'plugins.settings': { params: { id: string }; result: PluginSettings };
    /** By field name; null takes a value out. A key: its value, or `secret://<id>` of one entry of the catalog. `kept`: the names of keys taken out that stay in the catalog, because something else may still use them. */
    'plugins.set': { params: { id: string; values: Record<string, PluginValue | null> }; result: PluginSettings & { kept?: string[] } };
    /** autark.secret: a key the plugin's own program got by itself. Nobody else can call it. Without `value` it reads; null takes it out. */
    'plugins.secret': { params: { id: string; name: string; value?: string | null }; result: { value?: string } };
  }
}
