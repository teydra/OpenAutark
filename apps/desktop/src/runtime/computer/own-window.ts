// An agent's input into Autark's own window is noted before it goes out (My ID, 24.12.2026), so that no press there counts as
// the person's meanwhile (outside.ts, person/own-screen.ts). Which window an input reaches only the helper knows, at the very
// moment: it holds Autark's process ids and refuses such an input before it does anything ('app_window'). Then the note is
// made and the same input goes once more, cleared for that window. In another app nothing is refused and nothing noted.
// Where the helper cannot tell (no guard on this platform, Autark's process unknown), every press and every key is noted.
// An input whose note could not be written does not go into Autark's window; where the helper cannot tell, it goes out.
// Moves, wheel steps and bringing a window to the front press nothing, so they are never noted.
// Owns: that order. Never: which windows are closed to agents (Secure mode, security/policy.ts – there nothing is cleared).

import { WorkforceError } from '../../shared/errors.ts';
import type { HelperClient } from './helper.ts';
import { intoOwnWindow, perhapsOwnWindow } from './outside.ts';
import type { AppWindowHit, HelperOp } from './protocol.ts';

/** off: nobody asks (My ID is off). closed: the helper refuses Autark's window and that stands. told: it refuses until the note is made. unsure: it cannot tell. */
export type OwnWindow = 'off' | 'closed' | 'told' | 'unsure';

const PRESSES: ReadonlySet<HelperOp> = new Set<HelperOp>(['act', 'click', 'type', 'key']);
const presses = (op: HelperOp, args: Record<string, unknown> | undefined) => PRESSES.has(op) || (op === 'path' && (args?.end === 'click' || args?.end === 'drag'));

const hitOf = (error: unknown) => (error instanceof WorkforceError ? error.details?.appWindow as AppWindowHit | undefined : undefined);

export function noteOwnWindow(inner: HelperClient, state: () => OwnWindow): HelperClient {
  return {
    call: async <T>(...[op, args, options]: Parameters<HelperClient['call']>): Promise<T> => {
      const own = presses(op, args) ? state() : 'off';
      if (own === 'unsure') return perhapsOwnWindow(() => inner.call<T>(op, args, options));
      try { return await inner.call<T>(op, args, options); } catch (error) {
        const hit = own === 'told' ? hitOf(error) : undefined;
        if (!hit) throw error;
        return intoOwnWindow(async () => {
          const cleared = (app: number | true) => inner.call<T>(op, { ...args, app }, options);
          if (hit.window !== undefined) return cleared(hit.window);
          // An element whose window has no name yet; a click on it then names the window it lands on.
          try { return await cleared(true); } catch (again) {
            const named = hitOf(again)?.window;
            if (named === undefined) throw again;
            return cleared(named);
          }
        });
      }
    },
    running: () => inner.running(),
    dispose: () => inner.dispose(),
  };
}
