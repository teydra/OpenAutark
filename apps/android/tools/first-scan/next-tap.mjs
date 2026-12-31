// What a person taps next while Chrome, Android's installer and Google Play Protect bring a downloaded APK onto a phone, and what a
// finished install says about Google's scan. The words are those of Android 16 in English, as real screens showed them (24.12.2026).
// Owns: reading one `uiautomator dump`, the next tap, the outcome. Never: touches a phone (scan.mjs does).

const plain = (text) => text.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** What stands on the screen: { text, app, id, box: [left, top, right, bottom], switchable, enabled } for each part of it. */
export function readScreen(dump) {
  return [...dump.matchAll(/<node ([^>]*)>/g)].map(([, node]) => {
    const of = (name) => plain(new RegExp(`(?:^| )${name}="([^"]*)"`).exec(node)?.[1] ?? '').trim();
    return {
      text: of('text') || of('content-desc'), app: of('package'), id: of('resource-id'),
      box: of('bounds').match(/-?\d+/g)?.map(Number) ?? [0, 0, 0, 0],
      switchable: of('checkable') === 'true', enabled: of('enabled') !== 'false',
    };
  });
}

export const words = (parts) => parts.map((part) => part.text).filter(Boolean).join(' | ');
const button = (parts, what, app) => parts.find((part) => part.enabled && what.test(part.text) && (!app || app.test(part.app)) && part.box[2] > part.box[0]);

/**
 * The next tap: { tap: part }, { back: true }, or null when there is nothing to tap.
 * `seen` lasts for one install: asked, safe, sent, blocked (what Google said and got) and allowed (the source whose switch was tapped last).
 */
export function nextTap(parts, file, seen) {
  const all = words(parts);
  const tap = (what, app) => { const part = button(parts, what, app); return part ? { tap: part } : null; };
  // "… isn't responding" on a slow runner: wait for the app, never close it.
  if (parts.some((part) => part.id === 'android:id/aerr_wait')) return tap(/^Wait$/, /^android$/);
  if (/app blocked|blocked to protect|harmful app|unsafe app/i.test(all)) { seen.blocked = true; return null; }
  if (/This app looks safe/i.test(all)) seen.safe = true;
  if (button(parts, /^Scan app$/i)) { seen.asked = true; return tap(/^Scan app$/i); }
  if (button(parts, /^Send this time$/i)) { seen.sent = true; return tap(/^Send this time$/i); } // the second question, see wantsCopy
  // Google's own sign-in page can come over Chrome on a new phone; a person goes back to the download.
  if (parts.some((part) => part.app === 'com.google.android.gms') && /Google Accounts|Sign in with ease|Checking info/i.test(all)) return { back: true };
  if (/Allow from this source/i.test(all)) { // Android's page for one source: Chrome, or its Download Manager. The switch never says that it is on, and the page closes by itself.
    const source = parts.find((part) => part.text)?.text, allow = parts.find((part) => part.switchable) ?? button(parts, /^Allow from this source$/i);
    if (seen.allowed === source || !allow) { seen.allowed = ''; return { back: true }; } // asked for it once more, the tap was lost: then again
    seen.allowed = source;
    return { tap: allow };
  }
  return tap(/^(Use without an account|No,? thanks|Download anyway|Keep)$/i, /chrome/)
    ?? (/allowed to install unknown apps/i.test(all) ? tap(/^Settings$/i, /packageinstaller/) : null)
    ?? tap(/^(Install|Update)$/i, /packageinstaller|vending/)
    ?? tap(/^Open$/i, /chrome/) // Chrome's line "File downloaded"
    ?? (() => { const row = parts.find((part) => part.text.replace(/ \(\d+\)(?=\.apk$)/, '') === file && /chrome|documentsui/.test(part.app)); return row ? { tap: row } : null; })();
}

/** Google's answers to the phone, from the Play Store's log: 9 asks for a scan; 15 and 0 let the file through. beta.8's app without accessibility got 15 on its first day and 0 a few hours later, on three new phones out of three (run 51721934547, 25.12.2026). Some phones never write one, whatever Google says. */
export const answersIn = (log, app) => [...log.matchAll(/Verification package=([\w.]+), id=\d+, response=(\d+)/g)].filter(([, name]) => name === app).map(([, , code]) => Number(code));

/** Google lets a file through and still wants a copy of it: then it can ask "Send app for a security check?" (seen 25.12.2026, run 51694886535). */
export const wantsCopy = (log, app) => log.split('\n').some((line) => line.includes(`Verification package=${app}, `) && line.includes('upload_requested=true'));

/** Did this install leave a file behind that Google no longer asks about? { ok, says } */
export function outcome({ installed, same, asked, safe, sent, copy, blocked, answers }) {
  if (blocked) return { ok: false, says: 'Google Play Protect BLOCKS this file. Look at the pictures before anybody else gets it.' };
  if (!installed) return { ok: false, says: 'The file was not installed. Look at the pictures, then rerun this job.' };
  if (!same) return { ok: false, says: 'Another file was installed than the release publishes.' };
  if (asked) return safe ? { ok: true, says: 'Google asked for a scan. It is done: "This app looks safe".' } : { ok: false, says: 'Google asked for a scan, and its result never showed. Rerun this job.' };
  const answer = answers.at(-1);
  if (answer === 15 || answer === 0) return { ok: true, says: sent ? 'Google let this file through and asked for a copy; the phone answered "Send this time".' : copy ? 'Google let this file through. It wants a copy, but its question never came.' : 'Google knew this file already and asked for nothing.' };
  if (answer !== undefined) return { ok: false, says: `It was installed without a question, but Google answered with code ${answer}, and only 0 and 15 are known to let a file through. Look at the pictures and the phone’s log (<n>-google.txt).` };
  return { ok: false, says: 'It was installed without a question, but Google’s answer is not in the phone’s log, so nobody knows about the next phone. Rerun this job.' };
}
