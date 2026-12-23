// Which elements of a side tab hold a secret right now, for the snapshot and the screenshot (23.12.2026: a one-time code
// split over one-digit fields was hidden in its first field only). The page's own fields come from the one rule every
// reader uses (shared/secrets/hidden-fields.ts, run by page-script.ts in the driver's world); boxes nothing on the page
// names count when they hold a code a `secret://` step typed in this tab.
// Owns: that reading. Never: hands a value on – what it reads goes to the tab's in-memory redactor only.

import { holdsCode } from '../../shared/secrets/code-boxes.ts';
import type { SideTab } from './tab.ts';

const GROUP = 'wf-side-pw';

interface Codes { groups?: unknown; shown?: unknown; loose?: unknown }
const isBoxes = (value: unknown): value is string[] => Array.isArray(value) && value.every((char) => typeof char === 'string');
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export interface HiddenNodes {
  /** Backend node ids: secret fields, all boxes of a split code, and what the page draws of a code beside its one field. */
  ids: Set<number>;
  /** Codes of one field that the page draws in boxes. */
  shown: string[];
  /** An element went away while it was read: its value is in no snapshot, but a screenshot reads again. */
  missed?: boolean;
}

export async function hiddenNodes(tab: SideTab): Promise<HiddenNodes> {
  const read = (await tab.cdp.inWorld<Codes | undefined>('__wfSide.codes()')) ?? {};
  const shown = list(read.shown).filter((code): code is string => typeof code === 'string');
  tab.hidden.learn([...list(read.groups).filter(isBoxes), ...shown.map((code) => [...code])]);
  const known = tab.hidden.known();
  const loose = list(read.loose).flatMap((run, at) => {
    const { boxes, sure } = (run ?? {}) as { boxes?: unknown; sure?: unknown };
    return isBoxes(boxes) && holdsCode(boxes, sure === true, known) ? [at] : [];
  });
  const ids = new Set<number>();
  let missed = false;
  try {
    const found = await tab.cdp.send('Runtime.evaluate', { expression: `__wfSide.passwords(${JSON.stringify(loose)})`, contextId: await tab.cdp.world(), objectGroup: GROUP }) as { result?: { objectId?: string }; exceptionDetails?: unknown };
    if (!found.result?.objectId || found.exceptionDetails) throw new Error('the page did not name its secret fields');
    const props = await tab.cdp.send('Runtime.getProperties', { objectId: found.result.objectId, ownProperties: true }) as { result?: Array<{ name: string; value?: { objectId?: string } }> };
    for (const prop of props.result ?? []) {
      if (!/^\d+$/.test(prop.name) || !prop.value?.objectId) continue;
      const described = await (tab.cdp.send('DOM.describeNode', { objectId: prop.value.objectId }) as Promise<{ node?: { backendNodeId?: number } }>).catch(() => undefined);
      if (typeof described?.node?.backendNodeId === 'number') ids.add(described.node.backendNodeId); else missed = true;
    }
  } finally {
    void tab.cdp.send('Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => {});
  }
  return { ids, shown, ...(missed ? { missed } : {}) };
}
