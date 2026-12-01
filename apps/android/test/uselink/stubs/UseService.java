// Host stub for UseLinkReplyTest: the accessibility service, always on. A step's result is its op; "hold" ends only
// when the test releases it.
package com.teydralab.autark.android.phoneuse;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Semaphore;

public final class UseService {
    public static final class UseError extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;
        UseError(String code, String message) { super(message); this.code = code; }
    }

    interface Step { Object run() throws UseError; }

    static final long ASK_MS = 60_000;
    static final List<String> BEGUN = new CopyOnWriteArrayList<>();
    static final List<String> ENDED = new CopyOnWriteArrayList<>();
    static final Semaphore RELEASE = new Semaphore(0);
    /** Runs inside UseLink.stop(): after its flag is set, before it closes the socket. */
    static volatile Runnable onDrop = () -> { };
    private static final UseService ON = new UseService();

    public static UseService current() { return ON; }
    static void onChange(Runnable listener) { }
    static void dropChange(Runnable listener) { onDrop.run(); }

    void link(Object owner, boolean up) { }
    void finished(Object owner, String job) { }

    Step beginStep(Object owner, String op, Map<String, Object> args, String job, String by) throws UseError {
        BEGUN.add(op);
        return () -> {
            try { if ("hold".equals(op)) RELEASE.acquire(); }
            catch (InterruptedException stopped) { throw new UseError("conflict", "interrupted"); }
            ENDED.add(op);
            return op;
        };
    }
}
