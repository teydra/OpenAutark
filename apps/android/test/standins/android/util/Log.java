// Owns: a host stand-in for android.util.Log: the lines of a test run are kept in `lines`, not printed. Never: logcat.
package android.util;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public final class Log {
    public static final List<String> lines = new CopyOnWriteArrayList<>();
    private Log() { }
    public static int w(String tag, String message) { lines.add(tag + ": " + message); return 0; }
}