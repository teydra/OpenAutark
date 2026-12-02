// Floor hint 0.3.29 (task_vmdqwmrz, 02.12.2026): why a PC of the company gives this app no channel, in words the page's
// connection line shows (MainActivity → NativePort 'status' floor/floorPc/floorApp → ui/shell/connection-line.ts). Either
// the PC is newer than this app links with – it says so in one encrypted frame {t:'floor', need, app} before it closes
// (runtime/devices/rendezvous/phone.ts) – or the PC is older (its welcome names a lower protocol). The app-old case also
// starts the update check at once (MainActivity).
// Owns: reading the floor frame and the two texts. Never: decides a channel, or retries anything itself.
package com.teydralab.autark.android.relay;

import java.util.Map;
import java.util.regex.Pattern;

public final class PhoneFloor {
    private static final Pattern VERSION = Pattern.compile("v?\\d{1,4}\\.\\d{1,4}\\.\\d{1,6}[0-9A-Za-z.+-]{0,30}");

    /** True: this app is older than the PC links with; false: the PC is older than this app. */
    public final boolean appOld;
    /** The PC's name as the phone keeps it. */
    public final String pc;
    /** The PC's Autark version when it named a readable one, else null. */
    public final String app;
    /** The PC's fingerprint (a channel to another PC ends the hint). */
    final String fingerprint;

    private PhoneFloor(boolean appOld, String fingerprint, String pc, String app) {
        this.appOld = appOld; this.fingerprint = fingerprint; this.pc = pc == null ? "PC" : pc; this.app = app;
    }

    /** The PC's floor frame {t:'floor', need, app?} from `fingerprint`, or null for any other message. */
    public static PhoneFloor heard(Map<String, Object> message, String fingerprint, String pc) {
        if (message == null || !"floor".equals(Json.str(message, "t"))) return null;
        String app = Json.str(message, "app");
        return new PhoneFloor(true, fingerprint, pc, app != null && VERSION.matcher(app).matches() ? app : null);
    }

    /** The PC named a protocol below this app's: it needs the update. */
    public static PhoneFloor pcOld(String fingerprint, String pc) { return new PhoneFloor(false, fingerprint, pc, null); }

    /** The connection line's words (the page says the same from floor/floorPc/floorApp). */
    public String text() {
        return appOld ? "This app is older than " + pc + (app != null ? " (Autark " + app + ")" : "") + " – update it"
                : "Update Autark on " + pc + " – it is older than this app.";
    }
}
