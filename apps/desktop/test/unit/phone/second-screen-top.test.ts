// Which app the helper on the phone says fills the agent's screen (resources/phone-display/PhoneDisplay.java). phone.open believes that
// answer for an app and for an entry of the phone's list. The two rules are taken out of the source and run by Java itself, over
// pretend windows; that Android really puts a video's small window first was seen on an emulator (docs/PHONE_SECOND_SCREEN.md).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SOURCE = readFileSync(new URL('../../../resources/phone-display/PhoneDisplay.java', import.meta.url), 'utf8');

/** One class or method of the helper as it stands in its source, from `head` to the brace that closes it. */
function part(head: string): string {
  const from = SOURCE.indexOf(head);
  assert.ok(from >= 0 && SOURCE.indexOf(head, from + 1) < 0, `"${head}" stands in PhoneDisplay.java once`);
  let open = 0;
  for (let at = from; at < SOURCE.length; at++) {
    if (SOURCE[at] === '{') open++;
    if (SOURCE[at] === '}' && --open === 0) return SOURCE.slice(from, at + 1);
  }
  throw new Error(`"${head}" does not end`);
}

const java = [process.env.JAVA_HOME_17_X64, process.env.JAVA_HOME].filter(Boolean)
  .map((home) => path.join(home!, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')).find((file) => existsSync(file));

test('a small window of picture in picture is not what fills the agent\'s screen: the app below it is', { skip: java ? false : 'needs a JDK (JAVA_HOME)' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-top-'));
  try {
    const file = path.join(dir, 'Top.java');
    writeFileSync(file, `import java.util.*;
class Top {
    ${part('private static final class Task {')}
    ${part('private static boolean small(')}
    ${part('private static Task top(')}
    static class ActivityManager { static class RunningTaskInfo {} }
    static class Mode extends ActivityManager.RunningTaskInfo {
        final int mode;
        Mode(int mode) { this.mode = mode; }
        public int getWindowingMode() { return mode; }
    }
    static Task task(String pkg, int display, boolean visible, ActivityManager.RunningTaskInfo info) {
        Task task = new Task();
        task.pkg = pkg; task.display = display; task.visible = visible; task.small = small(info);
        return task;
    }
    static void say(Task... tasks) { Task top = top(Arrays.asList(tasks), 7); System.out.println(top == null ? "none" : top.pkg); }
    public static void main(String[] args) {
        ActivityManager.RunningTaskInfo full = new Mode(1), pinned = new Mode(2), silent = new ActivityManager.RunningTaskInfo();
        say(task("video", 7, true, pinned), task("home", 7, true, full));
        say(task("video", 7, true, pinned));
        say(task("person", 0, true, full), task("old", 7, false, full), task("video", 7, true, full), task("home", 7, true, full));
        say(task("maps", 7, true, silent));
    }
}
`);
    const said = execFileSync(java!, [file], { encoding: 'utf8', windowsHide: true, timeout: 60_000 }).trim().split(/\r?\n/);
    assert.deepEqual(said, [
      'home', // the video goes on in its small window above the home screen
      'none', // it is all there is: no app is named, so nothing is called open
      'video', // the same app over the whole screen; what is on another screen or hidden does not count
      'maps', // an Android that does not say how a window stands: as before
    ]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
