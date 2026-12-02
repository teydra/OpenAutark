// Owns: a host stand-in for android.os.SystemClock.elapsedRealtime (monotonic milliseconds). Never: Android's.
package android.os;

public final class SystemClock {
    private SystemClock() { }
    public static long elapsedRealtime() { return System.nanoTime() / 1_000_000L; }
}