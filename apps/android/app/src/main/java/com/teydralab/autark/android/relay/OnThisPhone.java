// Owns: which PC of a company runs on this phone itself (a company started without a PC, 23.12.2026) and the port its peer
// listener has on 127.0.0.1 right now. PhoneConnection asks it: that PC is there while its port is known, with the meeting
// server reachable, away or blocked, and is dialed at that port before anything else. The port changes with every start of
// the runtime, so it is kept here in memory only and never in the stored pairing.
// 28.12.2026: a phone can also be one more PC of a company that lives on others ("Run agents on this phone"). That one is
// `beside`: it never counts as the company being there and never takes the page by itself, but it is dialed at its port too,
// so a job on this phone's screen runs in here, with no PC and no server in between (PhoneConnection.openBeside).
// Never: decides trust (whatever answers on that port passes the same pinned handshake as any other address), starts or
// ends the runtime (phonepc.PhonePc does), or names a PC that runs somewhere else.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

public final class OnThisPhone {
    private static final String STARTING = "Autark is starting on this phone…";

    /** One PC and its port; port 0: it cannot be dialed yet, and `why` is what the person reads meanwhile. */
    private static final class Here {
        final String fingerprint, why;
        final int port;
        final boolean beside;
        Here(String fingerprint, int port, String why) { this(fingerprint, port, why, false); }
        Here(String fingerprint, int port, String why, boolean beside) { this.fingerprint = fingerprint; this.port = port; this.why = why; this.beside = beside; }
    }

    private static final java.util.Map<String, Here> HERE = new java.util.concurrent.ConcurrentHashMap<>();
    /** What wakes each running connection when the port comes, changes or goes. */
    private static final List<Runnable> CONNECTIONS = new CopyOnWriteArrayList<>();

    private OnThisPhone() {}

    /** The PC with this fingerprint runs on this phone; `port`: its listener on 127.0.0.1, 0 while it has none. */
    public static void at(String fingerprint, int port) { put(fingerprint == null ? null : new Here(fingerprint, port > 0 && port < 65536 ? port : 0, STARTING)); }

    /** It belongs on this phone and does not run; `why`: one sentence for the person, who has no page that could say it. */
    public static void stopped(String fingerprint, String why) { put(fingerprint == null ? null : new Here(fingerprint, 0, why)); }

    /** This phone runs one more PC of a company that lives on others, and its listener is at `port` of 127.0.0.1. */
    public static void beside(String fingerprint, int port) { if (fingerprint != null && port > 0 && port < 65536) put(new Here(fingerprint, port, STARTING, true)); }

    /** That one ended or closed its port. One whose company is on this phone stays as it is. */
    public static void notBeside(String fp) { if (isBeside(fp)) gone(fp); }

    /** No PC of any company belongs on this phone. */
    public static void gone() { HERE.values().removeIf(each -> !each.beside); wakeAll(); }
    public static void gone(String fp) { if (fp != null && HERE.remove(fp) != null) wakeAll(); }

    private static void put(Here next) {
        if (next == null || next.fingerprint.isEmpty()) return;
        Here before = HERE.put(next.fingerprint, next);
        if (before != null && before.port == next.port && before.beside == next.beside && before.why.equals(next.why)) return;
        wakeAll();
    }

    private static void wakeAll() {
        for (Runnable wake : CONNECTIONS) wake.run();
    }

    /** True while the company of `fp` is on this phone and can be dialed. */
    static boolean up(String fp) {
        Here now = fp == null ? null : HERE.get(fp);
        return now != null && now.port > 0 && !now.beside;
    }

    /** True while `fp` runs on this phone beside a company that lives on other PCs. */
    static boolean isBeside(String fp) {
        Here now = fp == null ? null : HERE.get(fp);
        return now != null && now.beside;
    }

    /** Every runtime on this phone beside a company that lives on other PCs, with its port. */
    static java.util.Map<String, Integer> besides() {
        java.util.Map<String, Integer> out = new java.util.HashMap<>();
        for (Here each : HERE.values()) if (each.beside) out.put(each.fingerprint, each.port);
        return out;
    }

    /** True when `fp` belongs on this phone, also while it cannot be dialed. */
    static boolean belongs(String fp) {
        Here now = fp == null ? null : HERE.get(fp);
        return now != null && now.fingerprint.equals(fp);
    }

    /** Why the one of `fps` that belongs on this phone cannot be dialed now, or null when it can or none does. */
    static String waiting(List<String> fps) {
        for (String fp : fps) {
            Here now = fp == null ? null : HERE.get(fp);
            if (now != null && now.port == 0) return now.why;
        }
        return null;
    }

    /** The addresses to dial `fp` at: this phone's own first while it runs here, then the ones its pairing keeps. */
    static List<String> addresses(String fp, List<String> kept) {
        Here now = fp == null ? null : HERE.get(fp);
        if (now == null || now.port == 0 || !now.fingerprint.equals(fp)) return kept;
        List<String> out = new ArrayList<>(kept.size() + 1);
        out.add("http://127.0.0.1:" + now.port);
        out.addAll(kept);
        return out;
    }

    /** `wake` runs on whatever thread brought the news, until quiet(wake); it only marks and notifies. */
    static void listen(Runnable wake) { CONNECTIONS.add(wake); }

    static void quiet(Runnable wake) { CONNECTIONS.remove(wake); }
}
