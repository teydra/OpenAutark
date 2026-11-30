// RPC handlers (identity-sync P8, 30.11.2026): this PC's interface files for the iPhone web app over its link – the shell
// comes from the website, the interface from a device of the company, and since P8 not over HTTP but as calls on the one
// channel: phone.ui – the SHA-256 of every file of the UI folder (the list F29 checks every file against, shared/model/
// ui-hashes.ts), phone.uiPiece – one file's bytes at an offset, at most 1 MiB (the file engine's PIECE). Only a phone's link
// asks (a device scope or a person's); the files are the PC's own build, nothing private.
// Owns: param checks. Never: serves a path outside the UI folder (http/static.ts resolveUnder) or a dotfile.

import { WorkforceError } from '../../../shared/errors.ts';
import type { UiHashes } from '../../../shared/model/ui-hashes.ts';
import type { Piece } from '../../devices/files/index.ts';
import { input, num, text } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** The UI folder as a phone reads it (http/static.ts StaticFiles). */
export interface UiFilesApi {
  list(): Promise<Record<string, string>>;
  piece(relative: string, offset: number): Promise<Piece | undefined>;
  /** The `wf` helper of ```app frames (sandbox/wf.js), for blocks.sandboxDoc; undefined without one. */
  sandboxHelper?(): Promise<string | undefined>;
}

declare module '../extras.ts' {
  interface RpcExtras {
    /** P8: the UI folder for the iPhone web app (absent in a runtime without one). */
    ui?: UiFilesApi;
  }
}

const PHONE = new Set(['device', 'person']);

function folder(ctx: HandlerContext): UiFilesApi {
  if (!PHONE.has(ctx.scope.kind) && ctx.scope.kind !== 'owner') throw new WorkforceError('forbidden', 'Only a device of the company reads the interface files.');
  const ui = ctx.extras.ui;
  if (!ui) throw new WorkforceError('unavailable', 'This device serves no interface.');
  return ui;
}

export function register(table: HandlerTable): void {
  table.add('phone.ui', { agent: 'open', person: 'member', params: { type: 'object', description: 'identity-sync P8: the SHA-256 of every interface file (the iPhone web app checks each file it runs against it).', properties: {} } }, async (_params, ctx): Promise<UiHashes> => {
    try { return { files: await folder(ctx).list() }; } catch (error) {
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('unavailable', 'The interface folder is changing; ask again.');
    }
  });

  table.add('phone.uiPiece', { agent: 'open', person: 'member', params: {
    type: 'object',
    description: 'identity-sync P8: an interface file\'s bytes at `offset` (at most 1 MiB, base64) with its whole size.',
    properties: { path: { type: ['string', 'null'], maxLength: 300 }, offset: { type: ['integer', 'null'], minimum: 0 } },
  } }, async (params, ctx): Promise<Piece> => {
    const o = input(params);
    const relative = text(o, 'path', { max: 300 });
    const piece = await folder(ctx).piece(relative, num(o, 'offset', { min: 0, max: Number.MAX_SAFE_INTEGER }));
    if (!piece) throw new WorkforceError('not_found', 'No such interface file.', { details: { path: relative } });
    return piece;
  });
}
