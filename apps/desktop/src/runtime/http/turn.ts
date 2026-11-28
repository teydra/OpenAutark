// B-082: GET /turn/<name> – the conversation's turn detector files by fixed name for a phone page (onnxruntime-web's wasm
// and loader next to the app's package.json, Silero VAD and Smart Turn from this PC's downloaded models; shared/model/
// local-speech-models.ts turnFile), never a path from the client. The PC hands no interface over HTTP (owner 27.11.2026):
// these files are data the phone's own page asks for, like /files and /sandbox/app.
// Owns: the fixed name → file mapping and streaming one file with its type and ETag.
// Never: serves a file the name list does not name, or anything authenticated (files.ts does that).

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { mimeForPath } from '../../shared/files/mime.ts';
import { TURN_ROUTE, turnFile } from '../../shared/model/local-speech-models.ts';
import { modelDir } from '../voice/local/store.ts';
import { BASE_HEADERS, sendError } from './body.ts';

export class TurnFiles {
  private readonly appDir: string;
  private readonly dataDir?: () => string;

  /** `appDir`: the built app folder (app/ui), whose package root holds onnxruntime-web; `dataDir`: where the models are. */
  constructor(appDir: string, dataDir?: () => string) {
    this.appDir = path.resolve(appDir);
    this.dataDir = dataDir;
  }

  /** Serves a GET/HEAD below TURN_ROUTE. Always answers (404/405 included). */
  async serve(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'bad_request', 'Method not allowed.', { Allow: 'GET, HEAD' });
      return;
    }
    const file = this.fileOf(pathname.slice(TURN_ROUTE.length));
    if (!file || !(await this.send(req, res, file))) sendError(res, 404, 'not_found', 'Not found.');
  }

  /** The file behind one fixed turn name: ort next to the app's package.json (unpacked from the asar), a model in its folder. */
  private fileOf(name: string): string | null {
    const source = turnFile(name);
    if (!source) return null;
    if ('ort' in source) return path.join(this.appDir, '..', '..', 'node_modules', 'onnxruntime-web', 'dist', source.ort).replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    const dataDir = this.dataDir?.();
    return dataDir ? path.join(modelDir(dataDir, source.model), source.model.files[0]) : null;
  }

  /** Streams one file with its headers; false when it does not exist (nothing written). */
  private async send(req: IncomingMessage, res: ServerResponse, file: string): Promise<boolean> {
    let info;
    try { info = await stat(file); } catch { return false; }
    if (!info.isFile()) return false;
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const headers: Record<string, string> = { ...BASE_HEADERS, 'Content-Type': mimeForPath(file), 'Cache-Control': 'no-cache', ETag: etag, 'Last-Modified': info.mtime.toUTCString() };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }
    headers['Content-Length'] = String(info.size);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return true;
    }
    try {
      await pipeline(createReadStream(file), res);
    } catch {
      res.destroy(); // client went away or the file vanished mid-stream
    }
    return true;
  }
}
