// The roots of the one file engine (rebuild identity-sync P7, 30.11.2026; plan §3.6) – configuration: one entry per kind
// of file that moves between linked devices, with which of its paths travel, who holds it, what wins when two devices
// hold a file differently (hooks.ts) and whether it is a secret. The engine moves the bytes (engine.ts, scan.ts,
// writer.ts); each caller reads its root here:
//
//   root             holders                        conflict           caller (mesh method)
//   data             the CEO's own PCs              newer wins         sync/kinds/files.ts (units 'file'; 'sync.file' get)
//   blobs            any CEO PC, online first       content-addressed  sync/blobs.ts ('sync.file' blob)
//   home:<agent>     the agent's homes              keep both          sync/kinds/home.ts (units 'home'; 'sync.file' home)
//   browser:<agent>  the agent's homes              cookie merge       sync/kinds/browser.ts (units 'browser'; 'sync.file' browser)
//   logins:<plan>    the PCs that share the plan    newer token        sync/kinds/logins.ts (units 'logins')
//   send:<id>        the one target device          never overwrite    send-file.ts, receive-file.ts ('files.put')
//
// data: from <data> theme.css, company-picture.md, prompts/, modes/, agents/** (not the generated agents/README.md nor an agent's context.md, last-run.md and last-request.md), memory/**,
// connectors/mcp.json and mail.json, security/<mode>/<topic>.md (only the topic files, never a rejected copy), and the
// workspace's skills/** – never a dotfile, a temp or part file, or a name with \ : or NUL. blobs: <blobs>/ab/cd/<sha256>.
// home: never .git, node_modules, .venv, __pycache__, a pull's part file, a name another system cannot hold or a file
// over 256 MiB. browser: one state per agent, sealed at rest with this device's keychain, at most 32 MiB. logins: a
// plan's login files (accounts/cli-homes.ts loginFiles), each at most 256 KiB, mode 0600, never logged. send: a file or
// folder an agent sends, each name made one every system can hold (landing.ts clean).
// Holders are as this device sees them; every receiver checks its own and refuses a device that is none.
// Owns: this table, the roots' path rules and their holders. Never: moves a byte or writes a file.

import path from 'node:path';
import type { RuntimeServices } from '../../contracts.ts';
import { SECURITY_DIR } from '../../../shared/model/security-settings.ts';
import { MAX_LOGIN_FILE } from '../../accounts/login-file.ts';
import { ROOT_PICTURE } from '../../root/layout.ts';
import { topicOfRel } from '../../security/topics.ts';
import { isStamp } from '../../../shared/stamp.ts';
import { homesOf, isCeoPc, links, selfId } from '../sync/home.ts';
import { planLink, planPeers } from '../sync/plan-peers.ts';
import type { Tree } from './scan.ts';

/** What wins when two devices hold a file differently (hooks.ts). */
export type Conflict = 'newer' | 'content' | 'both' | 'cookies' | 'token' | 'never';

/** What the holders are read from (a root that needs no agents or plans is asked without them). */
type Holders = Pick<RuntimeServices, 'db' | 'devices'> & Partial<Pick<RuntimeServices, 'org' | 'accounts'>>;

export interface Root extends Tree {
  readonly conflict: Conflict;
  /** The ending of a pull's temp file (its walks and watchers pass such a name by). */
  readonly part: string;
  /** A secret: written with mode 0600, never logged. */
  readonly secret?: boolean;
  /** The devices that hold it, as this device sees them (`key`: the root's agent, plan or target). */
  holders(s: Holders, key?: string): string[];
}

/** My own (CEO) PCs linked here. */
function ceoPcs(s: Pick<RuntimeServices, 'db'>): string[] {
  return links(s.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record.id);
}

/** The other PCs `agentId` is at home on, as this PC sees it: my own linked PCs among the one it runs on and its homes (sync/home.ts homesOf); empty when this PC is none of them. */
export function homePeers(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string): string[] {
  try {
    const agent = s.org?.get(agentId);
    const self = selfId(s.db);
    if (!agent || agent.archivedAt || !self) return [];
    const all = new Set([agent.deviceId || self, ...homesOf(s.db, agent)]);
    return all.has(self) ? [...all].filter((id) => id !== self && isCeoPc(s.db, id)) : [];
  } catch {
    return [];
  }
}

const DATA_TOPS = ['theme.css', ROOT_PICTURE, 'prompts', 'modes', 'agents', 'memory', 'connectors/mcp.json', 'connectors/mail.json', SECURITY_DIR];
const WORKSPACE_TOPS = ['skills'];
const NEVER: ReadonlySet<string> = new Set(['agents/README.md']);
/** An agent's per-turn logs (context/context-file.ts, context/last-run.ts): rewritten every turn, read by no prompt – they stay on their PC. */
const TURN_LOG = /^agents\/[^/]+\/(context|last-run|last-request)\.md$/;
const inTops = (rel: string) => WORKSPACE_TOPS.some((top) => rel === top || rel.startsWith(`${top}/`));

/** Whether `rel` lies in the data root (`above`: it may also be a folder above its files). */
function dataCarries(rel: string, above = false): boolean {
  const parts = rel.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.') || /[\\:\u0000]/.test(part)) || NEVER.has(rel)) return false;
  if (/\.(tmp|part)$/i.test(rel) || TURN_LOG.test(rel)) return false;
  if (parts[0] === SECURITY_DIR && parts.length > 2 && !topicOfRel(rel)) return false; // only the topic files, never a rejected copy
  return [...DATA_TOPS, ...WORKSPACE_TOPS].some((top) => rel === top || rel.startsWith(`${top}/`) || (above && top.startsWith(`${rel}/`)));
}

/** Folders of a home project that stay on their PC (each PC builds its own). */
const SKIP: ReadonlySet<string> = new Set(['.git', 'node_modules', '.venv', '__pycache__']);
/** A pull grows beside its target under this ending; the mirror never looks at it. */
const PART = '.autark-part';
/** Names one of the systems cannot hold: its forbidden characters, a trailing dot or space, a device name. */
const UNPORTABLE = /[\\:*?"<>|\u0000-\u001f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Whether `rel` (forward slashes, below a home project) is a path the mirror carries. */
function homeCarries(rel: string): boolean {
  if (!rel || rel.length > 1024 || rel.endsWith(PART)) return false;
  return rel.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !SKIP.has(part) && !UNPORTABLE.test(part));
}

const SHA256 = /^[a-f0-9]{64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** An agent's id: an old one (g_…) or, since identity-sync P4, a stamp (1.1.5, shared/stamp.ts). */
export const isAgentId = (id: string): boolean => AGENT_ID.test(id) || isStamp(id);

export const ROOTS = {
  data: {
    conflict: 'newer', part: '.tmp', carries: (rel: string) => dataCarries(rel), holders: ceoPcs,
    /** Its top entries (files or folders), in <data> or – skills – in the workspace. */
    tops: [...DATA_TOPS, ...WORKSPACE_TOPS] as readonly string[],
    /** Whether `rel` is in the root or a folder above some of it (a change reported there is looked at). */
    above: (rel: string) => dataCarries(rel, true),
    /** The folder `rel` lies in: the workspace for skills/, else <data>. */
    base: (paths: { data: string; workspace: string }, rel: string) => (inTops(rel) ? paths.workspace : paths.data),
    /** The root's path of `file` (one of its files on this disk). */
    relOf(paths: { data: string; workspace: string }, file: string): string {
      const workspace = path.relative(paths.workspace, file);
      const rel = !workspace.startsWith('..') && !path.isAbsolute(workspace) && workspace.split(path.sep)[0] === 'skills' ? workspace : path.relative(paths.data, file);
      return rel.split(path.sep).join('/');
    },
  },
  blobs: {
    conflict: 'content', part: '.part', carries: (rel: string) => SHA256.test(rel),
    holders: (s: Holders) => ceoPcs(s).sort((a, b) => Number(s.devices.online(b)) - Number(s.devices.online(a))),
  },
  home: { conflict: 'both', part: PART, carries: homeCarries, maxBytes: 256 * 1024 * 1024, holders: (s: Holders, agentId?: string) => homePeers(s, agentId ?? '') },
  browser: {
    conflict: 'cookies', part: '.tmp', secret: true, carries: isAgentId, maxBytes: 32 * 1024 * 1024,
    holders: (s: Holders, agentId?: string) => homePeers(s, agentId ?? ''),
  },
  logins: {
    conflict: 'token', part: '.tmp', secret: true, maxBytes: MAX_LOGIN_FILE,
    carries: (name: string) => Boolean(name) && !/[\\/\u0000]/.test(name) && name !== '.' && name !== '..',
    /** The PCs that share the plan (plan-peers.ts); a login that names no plan here goes only to my own PCs. */
    holders(s: Holders, accountId?: string): string[] {
      const account = accountId ? s.accounts?.get(accountId) : undefined;
      return account ? planPeers(s.db).filter((peer) => planLink(s.db, peer, account)) : ceoPcs(s);
    },
  },
  send: { conflict: 'never', part: '.part', carries: (rel: string) => rel.length > 0 && rel.length <= 2048, holders: (_s: Holders, target?: string) => (target ? [target] : []) },
} as const satisfies Record<string, Root & Readonly<Record<string, unknown>>>;
