// A plugin's data folder, <data>/plugin-data/<id>: the place for its files (autark.data). It lies outside the plugin's own
// folder, because a file written there changes what the person's yes is to (fingerprint.ts), and an update replaces that folder.
// The plugin's process makes it at the first use (host/api.ts), so a plugin that never asks for it has none.
// Owns: where it is and its end. Never: what lies in it.

import { rm } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { ROOT_PLUGIN_DATA } from '../root/layout.ts';

/** `id` is a plugin's folder name as the list has it (service.ts), so it is one part of a path. */
export const dataFolder = (dataDir: string, id: string): string => path.join(dataDir, ROOT_PLUGIN_DATA, id);

/**
 * With the plugin. What another program holds open stays, and the error says where: the next plugin of this name would find it.
 * `kept`: the names of its keys that stay in the catalog. The answer would have named them, so the error does.
 */
export async function forgetData(dataDir: string, id: string, kept: readonly string[] = []): Promise<void> {
  const folder = dataFolder(dataDir, id);
  try { await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (error) {
    throw new WorkforceError('conflict', `The plugin is removed, but not all of its files in ${folder}: ${error instanceof Error ? error.message : String(error)}. Close the program that uses them and delete that folder.${kept.length ? ` Also still there, in Settings › Secrets: ${kept.join(', ')}.` : ''}`);
  }
}
