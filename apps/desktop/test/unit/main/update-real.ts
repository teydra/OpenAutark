// The real electron-updater under plain Node for update tests: NsisUpdater with a fake app, a node http executor and a local
// feed whose installer is sent piece by piece, so a test decides when a download stands still, breaks or ends.
// Owns: that setup, in folders of the test. Never: the person's own updater cache, GitHub, an install.

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Updater } from '../../../src/main/updates/update-service.ts';

const load = createRequire(import.meta.url);
const { NsisUpdater } = load('electron-updater/out/NsisUpdater') as { NsisUpdater: new (options: object | null, app: object) => RealUpdater };
/** The library's own, from where the app takes it (updates-wiring.ts loadUpdater). */
export const { CancellationToken } = load('electron-updater') as { CancellationToken: new () => { cancel(): void } };
const { HttpExecutor, configureRequestOptions, configureRequestUrl } = load('builder-util-runtime') as {
  HttpExecutor: new () => { doDownload(request: object, task: object, redirects: number): void };
  configureRequestOptions(options: object): void;
  configureRequestUrl(url: URL, options: object): void;
};

export type RealUpdater = Updater & { httpExecutor: unknown; disableDifferentialDownload: boolean; disableWebInstaller: boolean; setFeedURL(feed: object): void; downloadedUpdateHelper: { file: string | null } | null };

class NodeExecutor extends HttpExecutor {
  createRequest(options: http.RequestOptions, callback: (response: http.IncomingMessage) => void): http.ClientRequest {
    return http.request({ ...options, agent: false }, callback);
  }
  download(url: URL, destination: string, options: { headers?: object; cancellationToken: { createPromise<T>(run: (resolve: (value: T) => void, reject: (error: Error) => void, onCancel: unknown) => void): Promise<T> } }): Promise<string> {
    return options.cancellationToken.createPromise((resolve, reject, onCancel) => {
      const request = { headers: options.headers };
      configureRequestUrl(url, request);
      configureRequestOptions(request);
      this.doDownload(request, { destination, options, onCancel, callback: (error: Error | null) => (error ? reject(error) : resolve(destination)), responseHandler: null }, 0);
    });
  }
}

export interface Transfer { range: string | undefined; from: number; send(bytes: number): void; finish(): void; cut(): void }

/** A feed for one version. `hold`: each transfer sends nothing until the test says so; otherwise it runs through. */
export async function feed(options: { version?: string; size?: number; hold?: boolean } = {}) {
  const version = options.version ?? '0.3.0';
  const bytes = Buffer.alloc(options.size ?? 300_000, 'autark-installer-');
  const sha512 = createHash('sha512').update(bytes).digest('base64');
  const name = `Autark-Setup-${version}.exe`;
  const transfers: Transfer[] = [];
  const waiting: Array<{ count: number; resolve(): void }> = [];
  const server = http.createServer((request, response) => {
    if (/^\/latest(-linux[\w-]*)?\.yml/.test(request.url ?? '')) { // the library asks for its platform's name
      response.end(`version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '2026-12-18T00:00:00.000Z'\n`);
      return;
    }
    if (request.url !== `/${name}`) { response.statusCode = 404; response.end(); return; }
    const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? '')?.[1] ?? 0);
    response.writeHead(from ? 206 : 200, { 'Content-Length': bytes.length - from, ...(from ? { 'Content-Range': `bytes ${from}-${bytes.length - 1}/${bytes.length}` } : {}) });
    let at = from;
    const send = (count: number) => { response.write(bytes.subarray(at, at + count)); at += count; };
    const transfer: Transfer = { range: request.headers.range, from, send, finish: () => { response.end(bytes.subarray(at)); at = bytes.length; }, cut: () => { response.destroy(); } };
    transfers.push(transfer);
    if (!options.hold) transfer.finish();
    for (const wait of waiting.filter((item) => item.count <= transfers.length)) { waiting.splice(waiting.indexOf(wait), 1); wait.resolve(); }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, version, name, bytes, sha512, transfers,
    /** Resolves once `count` transfers of the installer were asked for. */
    asked: (count: number) => (transfers.length >= count ? Promise.resolve() : new Promise<void>((resolve) => { waiting.push({ count, resolve }); })),
    close: () => { server.closeAllConnections(); server.close(); },
  };
}

/** The PC's cache folder for a test; `pending` is where electron-updater keeps a finished download. */
export function cacheFolder(): { base: string; pending: string; remove(): void } {
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark-updates-test-'));
  return { base, pending: path.join(base, 'autark-updater', 'pending'), remove: () => rmSync(base, { recursive: true, force: true }) };
}

/** One company's electron-updater: its own instance on the PC's one cache folder. */
export function realUpdater(url: string, base: string, log: (line: string) => void = () => {}): RealUpdater {
  const config = path.join(base, 'app-update.yml');
  writeFileSync(config, `provider: generic\nurl: ${url}\nupdaterCacheDirName: autark-updater\n`);
  const app = { version: '0.2.0', name: 'autark', isPackaged: true, appUpdateConfigPath: config, userDataPath: base, baseCachePath: base, whenReady: () => Promise.resolve(), relaunch() {}, quit() {}, onQuit() {} };
  const updater = new NsisUpdater(null, app);
  updater.httpExecutor = new NodeExecutor();
  updater.setFeedURL({ provider: 'generic', url }); // after the executor: the provider keeps the one it finds here
  updater.disableDifferentialDownload = true;
  updater.disableWebInstaller = true;
  updater.autoDownload = false;
  updater.logger = { info: log, warn: log, error: log, debug: () => {} };
  updater.on('error', () => {});
  return updater;
}
