// Host stub for UseLinkReplyTest: logcat's warnings go to the test's output.
package android.util;

public final class Log {
    private Log() {}
    public static int w(String tag, String line) { System.out.println(tag + ": " + line); return 0; }
}
