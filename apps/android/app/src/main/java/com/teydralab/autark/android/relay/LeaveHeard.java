// Owns: when a {t:'left'} heard on one channel counts, and the phone's answer to it (2.1.118). A pinned PC's counts as it
// is. A PC on which the company is already gone still carries the leave: the meeting server shows it as a device of the
// company this phone does not pin, so its frame has to prove itself – `left` {user, keys, at, by, sig}, signed by a PC this
// phone pins (a PC has a key of its own per company, so it speaks for this one only), naming this phone's own key (the
// desktop's shared/company/proofs.ts leaveText and leaveOk, byte for byte). The answer {t:'leftHeard'} goes out once the app
// made sure of the deletion (run()), on the same channel, also when that channel is still being set up; the PC then stops
// carrying the leave to this phone.
// Never: deletes anything, or lets an unpinned device's bare {t:'left'} count.
package com.teydralab.autark.android.relay;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

final class LeaveHeard implements Runnable {
    static final int KEYS_MAX = 64;
    private static final int USER_MAX = 128;
    private static final long TIME_MAX = 9_007_199_254_740_991L; // JavaScript's largest safe integer
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final Pattern SIG = Pattern.compile("[A-Za-z0-9_-]{86}");

    private PeerChannel channel;
    private boolean due;

    /** The channel is up: an answer that waited for it goes out. */
    synchronized void opened(PeerChannel next) {
        channel = next;
        if (due) answer();
    }

    /** The app made sure that the company goes (any thread, also Android's main one): the PC hears it, once, as far as the channel still carries it. */
    @Override public synchronized void run() {
        if (due) return;
        due = true;
        if (channel != null) answer();
    }

    private void answer() {
        PeerChannel to = channel;
        Thread sender = new Thread(() -> {
            try { to.send(Json.map("t", "leftHeard")); } catch (RuntimeException ignored) { /* the channel ended: the PC tells it again, or knows */ }
        }, "autark-left-heard");
        sender.setDaemon(true);
        sender.start();
    }

    /** True when `value` (the frame's `left`) is a leave one of `pinned` signed that names the key `own`. */
    static boolean carried(Object value, List<PhoneConnection.Pc> pinned, byte[] own) {
        if (!(value instanceof Map)) return false;
        Map<?, ?> left = (Map<?, ?>) value;
        Object user = left.get("user"), by = left.get("by"), sig = left.get("sig"), keys = left.get("keys");
        long at = time(left.get("at"));
        if (at < 0 || !person(user) || !matches(KEY, by) || !matches(SIG, sig) || !(keys instanceof List)) return false;
        List<?> named = (List<?>) keys;
        if (named.isEmpty() || named.size() > KEYS_MAX) return false;
        StringBuilder joined = new StringBuilder();
        for (Object key : named) {
            if (!matches(KEY, key)) return false;
            joined.append(joined.length() == 0 ? "" : ",").append(key);
        }
        if (!named.contains(Crypto.b64url(own))) return false;
        boolean known = false;
        for (PhoneConnection.Pc pc : pinned) known |= by.equals(pc.publicKey);
        if (!known) return false;
        try {
            return Crypto.verify(Crypto.fromB64url((String) by), Crypto.utf8("wf-left-v1|" + user + "|" + joined + "|" + at + "|" + by), Crypto.fromB64url((String) sig));
        } catch (RuntimeException error) { return false; }
    }

    private static boolean person(Object value) {
        if (!(value instanceof String)) return false;
        String user = (String) value;
        return !user.isEmpty() && user.length() <= USER_MAX && user.indexOf('|') < 0 && user.indexOf(',') < 0;
    }

    private static boolean matches(Pattern shape, Object value) { return value instanceof String && shape.matcher((String) value).matches(); }

    /** A time in whole milliseconds, or -1. */
    private static long time(Object value) {
        if (!(value instanceof Number)) return -1;
        double exact = ((Number) value).doubleValue();
        return exact >= 0 && exact <= TIME_MAX && exact == Math.floor(exact) ? ((Number) value).longValue() : -1;
    }
}
