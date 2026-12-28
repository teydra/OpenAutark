// Owns: one picker window's selection, opaque rows and the decision to launch after a lookup.
// Never: a global user, a company renderer RPC, a retry of a write or an error message from the runtime.

import { randomUUID } from 'node:crypto';
import { isPairText } from '../shared/company/codes.ts';
import { WorkforceError } from '../shared/errors.ts';
import { companyNames, type LocalUserCard, type LocalUserHome } from '../shared/model/companies.ts';
import type { PickerAction, PickerResult } from '../shared/model/local-user-picker.ts';
import type { HeldHere } from '../shared/model/remote.ts';
import type { RpcClient } from './runtime/rpc-client.ts';

type Page =
  | { view: 'list'; rows: Map<string, string> }
  | { view: 'home'; resume?: string | null; profileId: string; rows: Map<string, string | null>; shown: Extract<PickerResult, { view: 'home' }> }
  | { view: 'reload'; profileId?: string };

type Request = { phase: 'read' | 'lookup' | 'write' };
type Reason = Extract<PickerResult, { view: 'error' }>['reason'];
const error = (reason: Reason): PickerResult => ({ view: 'error', reason });

/** Why a lookup ended. A company this PC has already is told apart, by its folder's id alone: one of the picked user's (`rows`), or not. */
function refused(failed: unknown, rows: Map<string, string | null>): Reason {
  if (!(failed instanceof WorkforceError) || failed.code !== 'conflict') return 'lookup';
  const { heldBy } = (failed.details ?? {}) as HeldHere;
  return heldBy !== undefined && [...rows.values()].includes(heldBy) ? 'yours' : 'held';
}

function name(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim() && !/[\u0000-\u001f]/.test(value);
}

function action(input: unknown): input is PickerAction {
  if (!input || typeof input !== 'object' || Object.getPrototypeOf(input) !== Object.prototype) return false;
  const a = input as Record<string, unknown>;
  const keys = Reflect.ownKeys(a);
  if (!keys.includes('op')) return false;
  const only = (key: string) => keys.length === 2 && keys.includes(key);
  switch (a.op) {
    case 'link': return only('setup') && typeof a.setup === 'boolean';
    case 'resume': return keys.length === 1 || (only('setup') && a.setup === true);
    case 'list': case 'refresh': case 'back': case 'cancel': return keys.length === 1;
    case 'open': case 'select': return only('row') && typeof a.row === 'string';
    case 'join': return only('code') && isPairText(a.code);
    case 'newCompany': return only('company') && name(a.company, 200);
    case 'create':
      if (!name(a.name, 120)) return false;
      if (only('name')) return true;
      if (keys.length !== 3 || !keys.includes('name') || !keys.includes('photo')) return false;
      return a.photo === undefined || (typeof a.photo === 'string' && a.photo.length <= 48000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(a.photo));
    default: return false;
  }
}

function card({ name, photo }: LocalUserCard) {
  return { name, ...(photo ? { photo } : {}) };
}

export function localUsersController(rpc: Pick<RpcClient, 'call'>) {
  let page: Page = { view: 'list', rows: new Map() };
  let closed = false;
  let active: Request | undefined;

  function home({ profile, companies, home: resume }: LocalUserHome, expected?: string): PickerResult {
    if (!profile.id || (expected !== undefined && profile.id !== expected)) return error(expected ? 'unavailable' : 'reload');
    const labels = companyNames(companies);
    const rows = new Map<string, string | null>();
    const items = companies.map(({ id }, index) => {
      const row = randomUUID();
      rows.set(row, id);
      return { row, label: labels[index] };
    });
    const shown = { view: 'home' as const, ...(resume !== undefined ? { resume: true as const } : {}), ...card(profile), companies: items };
    page = { view: 'home', resume, rows, profileId: profile.id, shown };
    return shown;
  }

  async function handle(raw: unknown): Promise<PickerResult> {
    if (closed) return error('cancelled');
    if (!action(raw)) return error('invalid');
    const input: PickerAction = raw;
    const { op } = input;
    if (active?.phase === 'write') return error('busy');
    if (op === 'cancel') {
      if (page.view !== 'home') return error('busy');
      active = undefined;
      return page.shown;
    }
    if (active && op !== 'back') return error('busy');

    // Back can supersede a read or a lookup. Even a failed old request must not clear a newer one.
    const request: Request = { phase: 'read' };
    active = request;
    try {
      if (op === 'list' || op === 'back' || (op === 'refresh' && (page.view === 'list' || !page.profileId))) {
        page = { view: 'reload' };
        const { users } = await rpc.call('localUsers.list', {});
        if (active !== request) return error('cancelled');
        const rows = new Map<string, string>();
        // Stable ordinals even for namesakes when another company becomes the launcher.
        users.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        const items = users.map(user => {
          const row = randomUUID();
          rows.set(row, user.id);
          return { row, ...card(user) };
        });
        page = { view: 'list', rows };
        return { view: 'list', users: items };
      }
      if (op === 'link' || op === 'resume') {
        const args = op === 'link' && page.view === 'list' ? { setup: input.setup }
          : op === 'resume' && page.view === 'home' && page.resume !== undefined ? { profileId: page.profileId, home: page.resume, ...(input.setup ? { setup: true as const } : {}) } : undefined;
        if (!args) return error('invalid');
        request.phase = 'write';
        page = { view: 'reload' };
        const result = await rpc.call('localUsers.link', args);
        return active !== request ? error('cancelled') : result.ok ? { view: 'opened' } : error('reload');
      }
      if (op === 'create') {
        if (page.view !== 'list') return error(page.view === 'reload' ? 'reload' : 'invalid');
        request.phase = 'write';
        page = { view: 'reload' };
        const { name, photo } = input;
        const result = await rpc.call('localUsers.create', { name, ...(photo ? { photo } : {}) });
        return active === request ? home(result) : error('cancelled');
      }
      if (op === 'select' || op === 'refresh') {
        const profileId = op === 'select'
          ? page.view === 'list' && page.rows.get(input.row)
          : page.view !== 'list' && page.profileId;
        if (!profileId) return error('invalid');
        page = { view: 'reload', profileId: op === 'refresh' ? profileId : undefined };
        const result = await rpc.call('localUsers.home', { profileId });
        return active === request ? home(result, profileId) : error('cancelled');
      }

      if (page.view !== 'home') return error(page.view === 'reload' ? 'reload' : 'invalid');
      const { profileId, rows, shown } = page;
      if (op !== 'open' && !shown.name.trim()) return error('invalid');
      let launch: () => Promise<{ ok: true }>;
      if (op === 'open') {
        const id = rows.get(input.row);
        if (id === undefined) return error('invalid'); // null is the first company
        launch = () => rpc.call('localUsers.open', { profileId, id });
      } else if (op === 'join') {
        const { code } = input;
        request.phase = 'lookup';
        // The meeting service alone may take 45 seconds. Nothing has been created yet.
        const found = await rpc.call('remote.find', { code }, 60_000);
        if (active !== request) return error('cancelled');
        if (found.ok !== true) return error('lookup');
        launch = () => rpc.call('localUsers.start', { profileId, start: 'join', code });
      } else {
        const { company } = input;
        launch = () => rpc.call('localUsers.start', { profileId, company });
      }

      // No await from the last check until dispatch. From here on only a read can restore the page.
      request.phase = 'write';
      page = { view: 'reload', profileId };
      const result = await launch();
      if (active !== request) return error('cancelled');
      return result.ok === true ? { view: 'opened' } : error('reload');
    } catch (failed) {
      if (active !== request) return error('cancelled');
      if (request.phase === 'lookup' && page.view === 'home') return error(refused(failed, page.rows));
      return error(request.phase === 'write' ? 'reload' : 'unavailable');
    } finally {
      if (active === request) active = undefined;
    }
  }

  function close() {
    closed = true;
    active = undefined;
    page = { view: 'reload' };
  }

  return { handle, close };
}
