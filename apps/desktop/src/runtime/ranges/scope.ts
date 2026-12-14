// Synthetic prototype only. A scope label is not authorization.
// Unresolved by default; tests may inject a synthetic scope.
// Owns: the prototype scope callback. Never: real source identity or authorization.
import type { Message } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';
import type { Scope } from '../../shared/model/scope.ts';
import type { Db } from '../db/database.ts';

export type ScopeOf = (db: Db, row: Message | Run) => Scope | undefined;
export const scopeOf: ScopeOf = () => undefined;
