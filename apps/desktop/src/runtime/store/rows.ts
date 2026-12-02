// Small helpers shared by the repositories for mapping SQLite rows to model objects.
// Owns: undefined → NULL for parameters; the column readers are every device's (shared/model/from-row.ts). Never: SQL or business rules.

import type { SQLInputValue } from 'node:sqlite';

/** SQLite NULL → undefined, a number column, and a model object without undefined keys – the readers every device uses. */
export { compact, opt, optNumber } from '../../shared/model/from-row.ts';

/** undefined → NULL for parameters. */
export function nul(value: SQLInputValue | undefined): SQLInputValue {
  return value === undefined ? null : value;
}
