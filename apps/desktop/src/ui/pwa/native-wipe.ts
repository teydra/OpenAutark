// Owns: the Android offline-deletion request/receipt and its timeout.
import { isAndroidApp } from './native.ts';
import { onNative, sendNative } from './native-port.ts';

let request = 0;

/** Transport acceptance is not a deletion receipt. An older shell, a lost port and a timeout fail closed. */
export function wipeNativeCopy(reason: string): Promise<void> {
  if (!isAndroidApp()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const id = ++request;
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      offReply();
      offPort();
      if (ok) resolve();
      else reject(new Error('Android could not confirm deletion of the offline copy'));
    };
    const offReply = onNative('offline.dropped', (response) => {
      if (response.request === id) finish(response.ok === true);
    });
    const timer = setTimeout(() => finish(false), 3500);
    // A native page can receive its bridge after boot; send on arrival and again if the port is replaced.
    const offPort = onNative('port', () => { sendNative({ t: 'offline.drop', reason, request: id }); });
  });
}
