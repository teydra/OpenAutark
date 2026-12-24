"""Runs CodeSwitchTest: the real CodeSwitch.java over a stand-in for Android's SharedPreferences whose disk can be full or stuck."""
from argparse import ArgumentParser
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

parser = ArgumentParser(description=__doc__)
parser.add_argument("--java", required=True)
parser.add_argument("--javac", required=True)
args = parser.parse_args()

here = Path(__file__).resolve().parent
package = "com.teydralab.autark.android"
switch = here.parents[2] / "app/src/site/java/com/teydralab/autark/android/code/CodeSwitch.java"

stubs = {
    "android.content.Context": """
        public static final int MODE_PRIVATE = 0;
        private static SharedPreferences prefs;
        public Context getApplicationContext() { return this; }
        public SharedPreferences getSharedPreferences(String name, int mode) {
            if (!name.equals("agent_code")) throw new AssertionError(name);
            return prefs == null ? prefs = new SharedPreferences() : prefs;
        }
        public boolean deleteSharedPreferences(String name) { prefs = null; return SharedPreferences.delete(); }
        public static void restart() { prefs = null; }
    """,
    # As SharedPreferencesImpl.writeToFile and loadFromDisk do it (read in Android 8 and 16): the change is in memory first, the old file
    # becomes the backup, and a backup that still stands at the next start wins.
    "android.content.SharedPreferences": """
        public static boolean full, stuck;
        private static java.util.Map<String, Object> file, backup;
        private final java.util.Map<String, Object> memory = new java.util.HashMap<>();
        SharedPreferences() {
            java.util.Map<String, Object> disk = backup != null ? backup : file;
            if (disk != null) memory.putAll(disk);
        }
        static boolean delete() {
            if (!stuck) file = backup = null;
            return !stuck;
        }
        public boolean contains(String key) { return memory.containsKey(key); }
        public Editor edit() { return new Editor(); }
        public class Editor {
            private final java.util.Map<String, Object> next = new java.util.HashMap<>(memory);
            public Editor putLong(String key, long value) { next.put(key, value); return this; }
            public Editor putBoolean(String key, boolean value) { next.put(key, value); return this; }
            public Editor remove(String key) { next.remove(key); return this; }
            public boolean commit() {
                memory.clear();
                memory.putAll(next);
                if (stuck) return false;
                if (file != null && backup == null) backup = file;
                file = null;
                if (full) return false;
                file = new java.util.HashMap<>(memory);
                backup = null;
                return true;
            }
        }
    """,
    package + ".AgentsHere": "public static void tell() {}",
    # The real recheck needs Android; CodeAttemptTest reads that it asks the same.
    package + ".code.AgentCode": """
        static String runs;
        static void recheck(android.content.Context context) { if (runs != null && !CodeSwitch.on(context, runs)) runs = null; }
    """,
}

with TemporaryDirectory() as out:
    sources = [here / "CodeSwitchTest.java", switch]
    for name, body in stubs.items():
        namespace, _, cls = name.rpartition(".")
        source = Path(out) / (cls + ".java")
        source.write_text(f"package {namespace}; public class {cls} {{\n{body}\n}}", encoding="utf-8")
        sources.append(source)
    run([args.javac, "-encoding", "UTF-8", "-cp", out, "-d", out, *sources], check=True)
    run([args.java, "-cp", out, package + ".code.CodeSwitchTest"], check=True, timeout=30)
