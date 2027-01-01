// Where the iPhone program lies: iph (github.com/HyunSeob/iphone-cli, MIT), built from a pinned commit by
// .github/workflows/iphone-helper.yml and shipped in the Windows app, so it carries the app's own signature.
// Owns: its path and its private folder in the company's data. Never: a download, or iph's own folders in the user profile.
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { unpackedPath } from '../computer/service.ts';

export class NativeHelper {
  readonly folder: string;
  readonly exe: string;
  constructor(data: string, resources: string) {
    this.folder = path.join(data, 'iphone-native');
    this.exe = unpackedPath(path.join(resources, 'iphone', 'iph.exe'));
  }
  installed(): boolean { return process.platform === 'win32' && existsSync(this.exe); }
  async prepare(): Promise<void> { await mkdir(this.folder, { recursive: true }); }
  async remove(): Promise<void> { await rm(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
}
