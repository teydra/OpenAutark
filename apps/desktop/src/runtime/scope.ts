// Scope (Rebuild A step 0, 12.12.2026): which scope a row has TODAY, and for which scope a turn acts. Tags only – nothing is
// hidden or allowed by it; step 4 turns the tag into a key. The type is shared/model/scope.ts.
//  * scopeOf(db, row): what today's visibility already says – a piece every member's PC receives is the company's; a piece
//    only one person's devices receive is theirs (devices/sync/access.ts, people/access.ts). A chat asks people/access.ts
//    companyChat – the one rule – and is not copied here. undefined: fits neither (a person↔person 1:1, a group with only
//    some humans, a stored file, settings): docs/SCOPE.md lists them – step 4's migration input.
//  * the principal: the scope the running turn acts for. A person's line makes that person the principal (linePrincipal); a
//    part, a wake, a reminder and a task handed on inherit the principal of the turn that made them (currentPrincipal where
//    each is stored: wakes/queue.ts, schedules/repo.ts). Work runs inside withPrincipal at three doors – the dispatcher
//    (agents/dispatch-runs.ts), an RPC call (rpc/server.ts) and an agent's tool call (tools/registry.ts) –, so no caller
//    passes it along. A monitor, an event and anything unmarked run as the company.
// Owns: scopeOf, the principal's context and its inheritance rules. Never: what a scope may see (that is the key).

import { AsyncLocalStorage } from 'node:async_hooks';
import type { ClientScope } from '../shared/api/protocol.ts';
import { HUMAN_ID, isId } from '../shared/ids.ts';
import type { Message } from '../shared/model/chat.ts';
import { originChat } from '../shared/model/origin.ts';
import { isHumanActor, OWNER_ALIAS } from '../shared/model/people.ts';
import type { Run } from '../shared/model/runs.ts';
import { COMPANY, isUser, parseScope, userScope, type Scope } from '../shared/model/scope.ts';
import type { Task } from '../shared/model/tasks.ts';
import type { Db } from './db/database.ts';
import { selfNumbers, userNumberOf } from './numbers/index.ts';
import { companyChat } from './people/access.ts';

/** A row whose scope is asked: by kind, with what the rule needs of it. */
export type ScopedRow =
  | { kind: 'chat' | 'chat_notes'; id: string }
  | { kind: 'message'; conversationId: string }
  | { kind: 'task'; task: Pick<Task, 'assigneeKind' | 'assigneeId' | 'origin'> }
  | { kind: 'calendar'; ownerId: string }
  | { kind: 'run'; run: Pick<Run, 'principal'> }
  /** Company rows by design (DESIGN §2): agents and their memory, spaces, people. docs/SCOPE.md lists the rows with no answer yet. */
  | { kind: 'agent' | 'space' | 'person' | 'memory' };

/** The scope of the human with this record id ('human' = the owner, or a per_… id); undefined when they have no user number. */
export function userScopeOf(db: Db, ref: string): Scope | undefined {
  const n = userNumberOf(db, ref);
  return n === undefined ? undefined : userScope(n);
}

/** A chat is the company's when people/access.ts says so; else its one human's; else it fits neither (undefined). */
function chatScope(db: Db, id: string): Scope | undefined {
  if (companyChat(db, id)) return COMPANY;
  const humans = db.all<{ member_id: string }>(`SELECT member_id FROM members WHERE conversation_id = ? AND left_at IS NULL AND kind = 'human'`, [id]);
  return humans.length === 1 ? userScopeOf(db, String(humans[0].member_id)) : undefined;
}

/** The scope `row` has today (mirrors people/access.ts readsTask for a task); undefined: neither the company's nor one human's. */
export function scopeOf(db: Db, row: ScopedRow): Scope | undefined {
  switch (row.kind) {
    case 'chat': case 'chat_notes': return chatScope(db, row.id);
    case 'message': return chatScope(db, row.conversationId);
    case 'task': {
      const chat = originChat(row.task.origin);
      if (chat) return chatScope(db, chat); // said in a chat: that chat's
      const own = row.task.assigneeKind === 'human' && (row.task.assigneeId === undefined || row.task.assigneeId === HUMAN_ID);
      return own ? userScopeOf(db, HUMAN_ID) : COMPANY; // the owner's own to-do is theirs; every other task the company's
    }
    case 'calendar': {
      const { ownerId } = row;
      // Calendar is local today: 'human' means the person on this PC, not always the company's CEO.
      const local = ownerId === HUMAN_ID ? selfNumbers(db)?.user : undefined;
      if (local !== undefined) return userScope(local);
      if (isHumanActor(ownerId)) return userScopeOf(db, ownerId === OWNER_ALIAS ? HUMAN_ID : ownerId);
      return isId(ownerId, 'ag') || ownerId.startsWith('room:') ? COMPANY : undefined;
    }
    case 'run': return row.run.principal ?? COMPANY; // a run's items take its principal's scope; a run from before is the company's
    default: return COMPANY;
  }
}

interface Acting { principal: Scope; over?: true }
const acting = new AsyncLocalStorage<Acting>();

/**
 * Runs `fn` as work for `principal`; none: as it is. It holds while `fn` runs (a promise: until it settles): a timer or
 * loop started inside – a watch, a mail listener – does not carry one person's principal on.
 */
export function withPrincipal<T>(principal: Scope | undefined, fn: () => T): T {
  if (!principal) return fn();
  const held: Acting = { principal };
  let pending = false;
  try {
    const out = acting.run(held, fn);
    if (!(out instanceof Promise)) return out;
    pending = true;
    return out.finally(() => { held.over = true; }) as T;
  } finally {
    if (!pending) held.over = true;
  }
}

/** Who the code running now acts for; undefined outside any work for someone (a monitor, a timer: the company). */
export function currentPrincipal(): Scope | undefined {
  const held = acting.getStore();
  return held && !held.over ? held.principal : undefined;
}

/** The principal of a run (runs.principal); undefined: none known. */
export function runPrincipal(db: Db, runId: string): Scope | undefined {
  try {
    return parseScope(db.get<{ principal: string | null }>('SELECT principal FROM runs WHERE id = ?', [runId])?.principal);
  } catch {
    return undefined; // a tag only: a run without a readable row is nobody's in particular
  }
}

function personScope(db: Db, ref: string): Scope | undefined {
  try {
    return userScopeOf(db, ref);
  } catch {
    return undefined;
  }
}

/**
 * Who an RPC caller is: a person on their device or in the window is that person, an agent's lease its run's principal;
 * the launch token, a linked PC and an external agent name nobody.
 */
export function callerPrincipal(db: Db, scope: ClientScope): Scope | undefined {
  if (scope.kind === 'agent') return runPrincipal(db, scope.runId);
  if (scope.kind === 'person') return personScope(db, scope.personId);
  return scope.kind === 'device' || (scope.kind === 'owner' && scope.person && !scope.agentId) ? personScope(db, HUMAN_ID) : undefined;
}

/** Who a chat line asks for: its human writer; an agent's line, the run that wrote it; undefined: whoever the code acts for. */
export function linePrincipal(db: Db | undefined, line: Pick<Message, 'authorKind' | 'authorId' | 'runId'>): Scope | undefined {
  if (!db) return undefined;
  if (line.authorKind === 'human') return personScope(db, line.authorId);
  return line.runId ? runPrincipal(db, line.runId) : undefined;
}

/** Of two principals the one that holds: a person's request beats the company's, the older beats the newer (undefined: none). */
export function strongerPrincipal(older: Scope | undefined, newer: Scope | undefined): Scope | undefined {
  if (older === undefined || (!isUser(older) && newer !== undefined && isUser(newer))) return newer ?? older;
  return older;
}
