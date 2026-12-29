// For tests with several phones in one process (29.12.2026): each gets relays of its own (Finding is one per process in the app), and the
// fake data channel (FakeRtc) between them.
package com.teydralab.autark.android.relay;

import java.lang.reflect.Field;
import java.util.function.Supplier;

public final class OwnRelays {
    private OwnRelays() {}

    public static void channels() { FakeRtc.install(); }

    /** The next one that asks gets this; those before keep theirs. */
    public static void next(Supplier<Finding> how) {
        set(null);
        Finding.use(how);
    }

    /** Somebody asked since next(). */
    public static boolean asked() {
        try { return field().get(null) != null; } catch (IllegalAccessException never) { throw new AssertionError(never); }
    }

    private static void set(Finding value) {
        try { field().set(null, value); } catch (IllegalAccessException never) { throw new AssertionError(never); }
    }

    private static Field field() {
        try {
            Field made = Finding.class.getDeclaredField("made");
            made.setAccessible(true);
            return made;
        } catch (NoSuchFieldException gone) { throw new AssertionError(gone); }
    }
}
