// Synthetic planning prototype only. Not imported by production.
// IDs and origin identifiers are opaque identifiers, never text or edit literals.
/** @typedef {{origin: string, deadline: number|null}} Source */
/** @typedef {{id:string, origins:string[]|null, deadline:number|null}} Derivative */
/** @typedef {{id:string, origins:string[]|null, confirmed:boolean}} Clause */
/** @typedef {{id:string, origins:string[]|null, clauses:Clause[]|null}} Revision */
/** @typedef {{id:string, current:Revision, history:Revision[]}} Note */
/** @typedef {{now:number, disconnected:string[], sources:Source[], derivatives:Derivative[], notes:Note[]}} Input */
/**
 * Plan only; no authorization, execution, write fence, replica acknowledgment or replay.
 * null origins means unknown, [] means verified independent. A complete clause list
 * is required to safely split a mixed revision; confirmed marks authorize stripping.
 * @param {Input} input
 * @returns {Array<{action:string,id:string,noteId?:string,revisionId?:string}>}
 */
export function planPurge(input) {
  const deadlines = new Map();
  for (const s of input.sources) {
    if (s.deadline !== null) deadlines.set(s.origin, Math.min(deadlines.get(s.origin) ?? Infinity, s.deadline));
  }
  const affected = new Set(input.disconnected);
  for (const [origin, deadline] of deadlines) if (deadline <= input.now) affected.add(origin);
  const hit = origins => origins !== null && origins.some(origin => affected.has(origin));
  const actions = [];
  for (const d of input.derivatives) {
    if (d.origins === null) actions.push({action:'hold-derivative', id:d.id});
    else if (hit(d.origins) || (d.deadline !== null && d.deadline <= input.now)) actions.push({action:'invalidate-derivative', id:d.id});
  }
  for (const note of input.notes) for (const revision of [note.current, ...note.history]) {
    const base = {id:revision.id, noteId:note.id};
    if (revision.origins === null) { actions.push({action:'hold-revision', ...base}); continue; }
    if (!hit(revision.origins)) continue;
    const clauses = revision.clauses;
    // Incomplete, unknown, unconfirmed or inconsistent provenance cannot be split.
    if (!clauses || clauses.some(c => c.origins === null || (hit(c.origins) && !c.confirmed)) ||
        revision.origins.some(o => affected.has(o) && !clauses.some(c => c.origins?.includes(o) && c.confirmed)) ||
        clauses.some(c => c.origins?.some(o => !revision.origins.includes(o)))) {
      actions.push({action:'hold-revision', ...base}); continue;
    }
    for (const c of clauses) if (hit(c.origins)) actions.push({action:'strip-clause', id:c.id, noteId:note.id, revisionId:revision.id});
    actions.push({action:'invalidate-revision-derivatives', ...base});
  }
  return actions.sort((a,b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0);
}

