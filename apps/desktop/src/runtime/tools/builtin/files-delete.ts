// files.delete (task_7ja3mcr6, after 24.11. and 27.11.2026: an unquoted `cmd /c rd /s /q` under "…\Autark Companies\…"
// split at its space and deleted the first company's data folder): the agents' structured way to delete. Each path is
// taken as it is – one argument, no shell in between –, must be absolute and exist, and must not pass a link on its way
// (delete-zones.ts linkOnWay); it must not be, hold or lie in a kept folder (every company's data folder, this PC's plan
// logins, the app's installation, the person's browser profiles – delete-zones.ts), as written or as its real path; a
// folder holding a data mark anywhere inside stops it before anything goes (delete-tree.ts planTree). What passes goes one
// of two ways, and the agent picks like a person at the PC would (owner, 10.12.2026: no forced Recycle Bin – it has full
// control): `to: 'bin'` into this PC's Recycle Bin or Trash (host.trash), `to: 'gone'` for good (delete-tree.ts
// removeTree). A call without `to` takes the bin, the way that can be undone. Where the bin cannot take something – a host
// without one, a network drive, a refusal – nothing is deleted and the line says why and names `to: 'gone'`: it never
// switches by itself. A link itself holds nothing and goes as the link alone, either way.
// dryRun answers what would go and deletes nothing. A refused or failed path leaves the
// others as they are; the call is an error when any path did not go. `\\?\` and `\\.\` prefixes are taken off first (same
// file, no wildcard). A link is checked where it lies, not where it points: a junction to a kept folder goes as a link.
// A throwaway copy with a data mark inside the temp folder or a workspace goes with dataCopy: true (dry run names the
// find and the switch); never a kept folder, which refusalOf stops first.
// zonesFor is also the zones of shell.exec's delete guard (files.ts, files/shell-deletes.ts).
// Owns: the tool and the zones of a call. Never: deletes without the checks, or for good unless the call says to: 'gone';
// follows a link, retries.

import { rawFs } from '../../files/raw-fs.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../types.ts';
import { defineTool } from './util.ts';
import { deleteZones, linkOnWay, pathOf, refusalOf, stripDevicePrefix, throwawayPlace, zoneRefusal, type DeleteZones } from '../../files/delete-zones.ts';
import { planTree, removeTree } from '../../files/delete-tree.ts';

const MAX_PATHS = 20;

/** The kept and open folders for a call of `ctx`'s company (what is not known is left out, never a throw). */
export function zonesFor(ctx: Pick<ToolContext, 'services'>): DeleteZones {
  const paths = ctx.services.paths ?? ({} as Partial<ToolContext['services']['paths']>);
  let app: ToolContext['services']['host']['app'] | undefined;
  try { app = ctx.services.host?.app; } catch { app = undefined; }
  return deleteZones({
    data: paths.data, workspace: paths.workspace, temp: paths.temp, accounts: paths.accounts,
    ...(app?.companies ? { companies: app.companies } : {}),
    ...(app ? { app: { packaged: app.packaged, executable: app.executable, resourcesDir: app.resourcesDir } } : {}),
  });
}

/** Why `given` is no path files.delete takes as it is; undefined when it is one. */
function shapeRefusal(given: string, platform: NodeJS.Platform): string | undefined {
  if (!given.trim()) return 'an empty path';
  if (given !== given.trim()) return 'the path starts or ends with a space – it is taken exactly as given';
  if (/[*?]/.test(given) || (platform === 'win32' && /[<>|"]/.test(given))) return 'a wildcard or a sign a path cannot hold – one exact path per entry';
  const absolute = platform === 'win32' ? /^(?:[a-z]:[\\/]|\\\\)/i.test(given) : given.startsWith('/');
  if (!absolute) return 'not an absolute path – the whole path, from the drive or /';
  return undefined;
}

const size = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);

export interface DeleteOptions {
  /** A throwaway copy with a data mark inside may go (only in the temp folder or a workspace). */
  dataCopy?: boolean;
  /** Into the Recycle Bin or Trash, or deleted for good; left out: the bin. */
  to?: 'bin' | 'gone';
  /** host.trash: into this PC's Recycle Bin or Trash; rejects when it cannot. Missing on a host without one. */
  trash?: (path: string) => Promise<void>;
}

const FOR_GOOD = "To delete it for good instead, call again with to: 'gone'.";
const binName = (platform: NodeJS.Platform) => (platform === 'win32' ? 'Recycle Bin' : 'Trash');

/**
 * Why the bin must not be asked for `full`: Windows' shell drops a dot or space at the end of a name, so it could move
 * another item than the one checked ("x." read as "x"). Node's own fs takes the name as written.
 */
function binRefusal(full: string, platform: NodeJS.Platform): string | undefined {
  return platform === 'win32' && /[. ](?:\\|$)/.test(full) ? 'a name in it ends with a dot or a space, which the Recycle Bin would read as another item' : undefined;
}

/** Moves `full` into the bin: the line says where it went, or why it is still there. */
async function binOne(full: string, what: string, platform: NodeJS.Platform, trash: DeleteOptions['trash']): Promise<{ ok: boolean; line: string }> {
  const bin = binName(platform);
  const stays = (why: string) => ({ ok: false, line: `NOT DELETED ${full} – ${why}. ${FOR_GOOD}` });
  if (!trash) return stays(`there is no ${bin} here (Autark runs without its app on this computer)`);
  const unfit = binRefusal(full, platform);
  if (unfit) return stays(unfit);
  try { await trash(full); } catch (error) {
    return stays(`the ${bin} refused: ${(error instanceof Error ? error.message : String(error)).replace(/\.+$/, '') || 'no reason given'}`);
  }
  if (await rawFs.lstat(full).catch(() => undefined)) return stays(`the ${bin} reported success, but it is still there`);
  return { ok: true, line: `MOVED TO THE ${bin.toUpperCase()} ${full} – ${what}` };
}

async function deleteOne(typed: string, zones: DeleteZones, dryRun: boolean, options: DeleteOptions, signal: AbortSignal): Promise<{ ok: boolean; line: string }> {
  const { dataCopy = false, to = 'bin', trash } = options;
  const forGood = to === 'gone'; // only this word deletes for good
  const refuse = (why: string) => ({ ok: false, line: `REFUSED ${typed} – ${why}` });
  const given = stripDevicePrefix(typed, zones.platform); // `\\?\C:\x` is C:\x: compared with the kept folders as such, and its `?` is no wildcard
  const shape = shapeRefusal(given, zones.platform);
  if (shape) return refuse(shape);
  const full = pathOf(zones.platform).resolve(given);
  const info = await rawFs.lstat(full).catch(() => undefined);
  if (!info) return refuse('it does not exist');
  const link = linkOnWay(full, zones);
  if (link) return refuse(`the way to it passes the link ${link}; I give the path the link points to`);
  // A link goes as the link alone, so only where the link itself lies counts – not the folder it points to (a junction to
  // a kept folder can be removed; the folder stays).
  const why = info.isSymbolicLink() ? zoneRefusal(full, zones, false) : refusalOf(full, zones, false);
  if (why) return refuse(why);
  if (info.isSymbolicLink()) {
    if (dryRun) return { ok: true, line: `WOULD DELETE ${full} – a link: the link alone, not what it points to` };
    const removal = await removeTree(full, signal);
    return removal.failed ? { ok: false, line: `FAILED ${full} – ${removal.failed.code}` } : { ok: true, line: `DELETED ${full} – the link alone` };
  }
  const place = throwawayPlace(full, zones);
  const plan = await planTree(full, signal, dataCopy && place !== undefined);
  if (signal.aborted) return { ok: false, line: `STOPPED ${full} – nothing deleted` };
  if (plan.marked && !(dataCopy && place)) {
    const how = place
      ? `it lies in ${place}, a throwaway place: if this is a throwaway copy (a test's temp folder, a copied browser profile), call again with dataCopy: true`
      : dataCopy ? 'dataCopy only lifts this inside the temp folder or a workspace' : 'a company\'s data or a browser profile, also as a copy, does not go this way';
    return refuse(`it holds a data folder: ${plan.marked} – ${how}`);
  }
  const what = (info.isDirectory()
    ? `${plan.files} files in ${plan.folders} folders, ${size(plan.bytes)}${plan.links ? `, ${plan.links} links removed as links` : ''}`
    : `a file, ${size(plan.bytes)}`) + (plan.marked ? `, holds a data copy: ${plan.marked}` : '');
  if (dryRun) {
    const way = forGood ? 'for good' : trash ? `into the ${binName(zones.platform)}` : `only with to: 'gone' (no ${binName(zones.platform)} here)`;
    return { ok: true, line: `WOULD DELETE ${full} – ${what}; ${way}` };
  }
  if (!forGood) return binOne(full, what, zones.platform, trash);
  const removal = await removeTree(full, signal);
  if (removal.failed?.code === 'ABORTED') return { ok: false, line: `STOPPED ${full} – ${removal.removed} entries deleted, then the call was stopped` };
  if (removal.failed) return { ok: false, line: `FAILED ${full} – ${removal.removed} entries deleted, then ${removal.failed.code} at ${removal.failed.path}` };
  return { ok: true, line: `DELETED FOR GOOD ${full} – ${what}` };
}

export async function runDelete(paths: string[], dryRun: boolean, zones: DeleteZones, signal: AbortSignal, options: DeleteOptions = {}): Promise<ToolOutput> {
  const lines: string[] = [];
  let failed = false;
  for (const given of paths) {
    if (signal.aborted) { lines.push(`STOPPED ${given} – not reached`); failed = true; continue; }
    const result = await deleteOne(given, zones, dryRun, options, signal).catch((error: NodeJS.ErrnoException) => ({ ok: false, line: `FAILED ${given} – ${error.code ?? 'error'}` }));
    lines.push(result.line);
    failed ||= !result.ok;
  }
  return { content: [{ type: 'text', text: lines.join('\n') }], ...(failed ? { isError: true } : {}) };
}

const listOf = (args: { path?: string; paths?: string[] }): string[] => [...(args.path !== undefined ? [args.path] : []), ...(args.paths ?? [])];

export const deleteTool: ToolDef = defineTool<{ path?: string; paths?: string[]; dryRun?: boolean; dataCopy?: boolean; to?: 'bin' | 'gone' }>({
  name: 'files.delete',
  description: 'Deletes files or folders by exact path, into the Recycle Bin or for good. I pick with to, as a person would. to: \'bin\' (Recycle Bin; macOS, Linux: Trash) can be got back: for the person\'s own files and whatever someone may want again. to: \'gone\' deletes for good and frees the space at once: for temporary files, build output and caches I made, to free disk space, or when the person wants it gone. Without to it goes into the bin. Where the bin cannot take something (a network drive, a refusal, a computer without the app) nothing is deleted and the result says so. dryRun first shows what would go. Each path is one absolute path, taken as it is (no shell, so spaces need no quotes); links inside go as links, never entered. A link itself (a junction) goes with its own path, as the link alone either way, never through the folder it points to (in a shell: -LiteralPath, or the real path). It refuses company data folders, this PC\'s plan logins, the app\'s installation, browser profiles, any folder holding one of them, a path that passes a link on its way, and a folder with a data copy inside – a throwaway copy in the temp folder or a workspace (a test\'s workforce.db, a copied profile) goes with dataCopy: true.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', minLength: 1, maxLength: 1024, description: 'One absolute path.' },
      paths: { type: 'array', items: { type: 'string', minLength: 1, maxLength: 1024 }, maxItems: MAX_PATHS, description: 'Several absolute paths.' },
      dryRun: { type: 'boolean', description: 'Only show what would go.' },
      to: { type: 'string', enum: ['bin', 'gone'], description: 'bin: into the Recycle Bin or Trash, it can be got back. gone: deleted for good, the space is free. Left out: bin.' },
      dataCopy: { type: 'boolean', description: 'The folder is a throwaway copy of company or browser data (a data mark such as workforce.db or Local State inside) in the temp folder or a workspace: it may go. Never for real data folders, the app or real browser profiles – those stay refused.' },
    },
    additionalProperties: false,
  },
  category: 'delete', remote: true,
  // task_7ja3mcr6: write for each path it deletes (a dry run too: it reads where it would write).
  needs: { gate: 'write', files: ['path', 'paths'], effect: ['to', 'dryRun'] },
  describe: (args) => {
    const all = listOf(args);
    return { summary: `${args.dryRun ? 'Check delete of' : args.to === 'gone' ? 'Delete for good' : 'Move to the bin'} ${all[0] ?? 'nothing'}${all.length > 1 ? ` and ${all.length - 1} more` : ''}`, resource: all.join(' | '), reversible: Boolean(args.dryRun) || args.to !== 'gone', external: false, ...(args.dryRun ? {} : { ask: { verb: 'delete' as const, ...(all.length > 1 ? { more: all.length - 1 } : {}), detail: all.join('\n') } }) };
  },
  async run(args, ctx) {
    const all = listOf(args);
    if (!all.length) return { content: [{ type: 'text', text: 'No path given: path or paths names what to delete.' }], isError: true };
    if (all.length > MAX_PATHS) return { content: [{ type: 'text', text: `At most ${MAX_PATHS} paths per call.` }], isError: true };
    let trash: DeleteOptions['trash'];
    try { const host = ctx.services.host; trash = host?.trash?.bind(host); } catch { trash = undefined; }
    return runDelete(all, args.dryRun === true, zonesFor(ctx), ctx.signal, { dataCopy: args.dataCopy === true, to: args.to, trash });
  },
});
