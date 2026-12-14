// Owns: ledger projection fields and ordered replay queries.

import { RUN_ACCESS } from './originals.ts';

export const COLUMNS = `agent_id, conversation_id, item_id, kind, run_id, "order", created_at, tokens, title, state, condensed, pinned_until, origin_engine, origin_model, ref, applied, marked_by, mark_reason, marked_at, bytes, pruned_at`;
// Stage local and PC previews alike. Even a mislabeled row can point at a
// denied tool. SQLite CASE keeps its title, condensation and reason unread.
export const DEFER = `kind IN ('tool','skill','file') OR (ref GLOB 'item:*' AND EXISTS (
  SELECT 1 FROM run_items ri WHERE ri.id = substr(context_items.ref, 6)
    AND (ri.kind IN ('tool_call','tool_result') OR ri.name = 'chat.search')))`;
export const PROJECTED = COLUMNS.replace('title', `CASE WHEN ${DEFER} THEN '' ELSE title END AS title`)
  .replace('condensed', `CASE WHEN ${DEFER} THEN NULL ELSE condensed END AS condensed`)
  .replace('mark_reason', `CASE WHEN ${DEFER} THEN NULL ELSE mark_reason END AS mark_reason`) + ', pc';
export const PIN_FIELDS = COLUMNS.replace('title', "'' AS title").replace('condensed', 'NULL AS condensed').replace('mark_reason', 'NULL AS mark_reason');
export const SOURCE = 'agent_id, conversation_id, item_id, kind, run_id, ref, state, origin_engine, pruned_at';
export const POSTED = `kind = 'assistant' AND ref GLOB 'item:?*' AND pruned_at IS NULL AND state IN ('keep','condensed')
  AND EXISTS (SELECT 1 FROM run_items ri JOIN runs r ON r.id = ri.run_id AND r.agent_id = context_items.agent_id
    WHERE ri.id = substr(context_items.ref, 6) AND CASE WHEN ri.kind = 'note' AND ri.name IS NOT 'chat.search' AND ri.run_id = context_items.run_id AND ${RUN_ACCESS}
      THEN CASE WHEN json_valid(ri.data) THEN json_extract(ri.data, '$.messageId') IS NOT NULL OR json_extract(ri.data, '$.visibility') = 'notify' OR json_extract(ri.data, '$.messageIds') IS NOT NULL END END)`;
export const KEY = 'agent_id = ? AND conversation_id = ?';

export const REPLAY_SQL = {
  changed: `SELECT ${SOURCE}, "order", tokens, applied, CASE WHEN ${DEFER} THEN NULL ELSE condensed END AS condensed, pc FROM context_items WHERE ${KEY} AND state <> applied AND "order" >= ? ORDER BY "order"`,
  view: `SELECT ${PROJECTED} FROM context_items WHERE ${KEY}
        AND (state <> 'hidden' OR CASE WHEN kind = 'tool' AND COALESCE(origin_engine, '') IN ('', 'codex') AND ref GLOB 'item:*'
          THEN EXISTS (SELECT 1 FROM run_items WHERE id = substr(context_items.ref, 6) AND (name IN (?, ?) OR name IS NULL)) ELSE 0 END)
        ORDER BY "order"`,
  lines: `SELECT ${PROJECTED} FROM context_items WHERE ${KEY} AND state <> 'hidden'
        AND (kind = 'message' OR (${POSTED}))
        ORDER BY "order"`,
};
