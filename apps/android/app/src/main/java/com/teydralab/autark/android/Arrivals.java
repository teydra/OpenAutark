// Owns: what the app was opened with (an Intent) until the screen can take it: after a crash report, after page storage that is wiped
// first, and after WebViewScreen, where it waits for the next start. Each goes to `take` once, in the order it came, with the time it
// came, unless drop() took it out before. Pure, so a host test pins it (PhoneRoutesTest). Never: looks into one (MainActivity.arrive does).
package com.teydralab.autark.android;

import java.util.ArrayDeque;
import java.util.function.BooleanSupplier;
import java.util.function.Predicate;

final class Arrivals<T> {
    interface Take<T> {
        /** Handles one; whether it brought something, a link, a place or a share. The app's icon brings nothing. */
        boolean take(T one, long came);
    }

    private static final class Waiting<T> {
        final T one;
        final long came;
        Waiting(T one, long came) { this.one = one; this.came = came; }
    }

    private final BooleanSupplier ready;
    private final Take<T> take;
    private final ArrayDeque<Waiting<T>> waiting = new ArrayDeque<>();

    /** `ready`: whether the screen can take one now; asked before each. */
    Arrivals(BooleanSupplier ready, Take<T> take) { this.ready = ready; this.take = take; }

    /** One came in: taken at once when the screen is ready, else with a later pass(). */
    void came(T one, long now) {
        if (one == null) return;
        waiting.add(new Waiting<>(one, now));
        pass();
    }

    /** Hands on what waits, as far as the screen takes it; whether any of it brought something. */
    boolean pass() {
        boolean brought = false;
        while (!waiting.isEmpty() && ready.getAsBoolean()) {
            Waiting<T> next = waiting.poll();
            brought |= take.take(next.one, next.came);
        }
        return brought;
    }

    /** Those of them that `which` names wait no more, and nothing takes them. */
    void drop(Predicate<T> which) { waiting.removeIf(next -> which.test(next.one)); }

    /** A cold start may select its host before opening a page, but must never reorder two arrivals. */
    T only() { return waiting.size() == 1 ? last() : null; }

    /** The last one that still waits, or null. */
    T last() { return waiting.isEmpty() ? null : waiting.peekLast().one; }

    /** When last() came; 0 when none waits. */
    long since() { return waiting.isEmpty() ? 0 : waiting.peekLast().came; }
}
