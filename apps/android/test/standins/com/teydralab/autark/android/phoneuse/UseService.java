// Owns: a host stand-in for UseService (an AccessibilityService on the phone): no service is running (current() is null) unless
// a test installs one, and it keeps what UseLink told it about the link. Never: a step on a screen.
package com.teydralab.autark.android.phoneuse;

import java.util.Map;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public final class UseService {
    public static final class UseError extends Exception {
        private static final long serialVersionUID = 1L;
        public final String code;
        UseError(String code, String message) { super(message); this.code = code; }
    }

    interface Step { Object run() throws UseError; }

    static final long ASK_MS = 60_000;
    /** "up" / "down": every link(owner, up) the link made. */
    static final List<String> links = new CopyOnWriteArrayList<>();
    private static volatile UseService current;

    public static UseService current() { return current; }
    static void install(UseService service) { current = service; }
    public static void onChange(Runnable listener) { /* no service that changes */ }
    public static void dropChange(Runnable listener) { /* no service that changes */ }

    void link(Object owner, boolean up) { links.add(up ? "up" : "down"); }
    void finished(Object owner, String job) { /* no job runs */ }
    Step beginStep(Object owner, String op, Map<String, Object> args, String job, String by) throws UseError {
        throw new UseError("unavailable", "no screen on the host");
    }
}