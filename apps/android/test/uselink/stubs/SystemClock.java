// Host stub for UseLinkReplyTest: the JVM's monotonic clock (no deep sleep).
package android.os;

public final class SystemClock {
    private SystemClock() {}
    public static long elapsedRealtime() { return System.nanoTime() / 1_000_000; }
}
