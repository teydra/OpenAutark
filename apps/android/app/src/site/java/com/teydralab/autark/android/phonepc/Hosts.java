package com.teydralab.autark.android.phonepc;

/** Stable storage names: zero is the original installation, never a fallback for an unknown host.
 * Additional hosts are monotonically allocated and their document IDs never reused. */
final class Hosts {
    private Hosts() {}
    static String suffix(int id) {
        if (id < 0) throw new IllegalArgumentException("Invalid host");
        return id == 0 ? "" : "-" + id;
    }
    static String folder(int id) { return "phonepc" + suffix(id); }
    static String prefs(int id) { return "phonePc" + suffix(id); }
    static String root(int id) { return "work" + suffix(id); }

    static String alias(int id) { return "autark-phonepc-key" + suffix(id); }
    static String box(int id) { return folder(id) + "-key/box"; }

    /** Zero keeps its old paths on a fresh install and on upgrade. Never hand a Files grant to a later company. */
    static int next(int last, boolean zeroTaken) {
        if (last == -1) return zeroTaken ? 1 : 0;
        return last < 0 || last >= 999999999 ? -1 : last + 1;
    }

    static boolean resumable(int user, int founder, boolean own, boolean listed, boolean removing) {
        return user >= 0 && user == founder && own && !listed && !removing;
    }

    static int ofDocument(String id) {
        if (id == null) return -1;
        String root = id.split("/", 2)[0];
        if (root.equals(root(0))) return 0;
        if (!root.matches("work-[1-9][0-9]{0,8}")) return -1;
        return Integer.parseInt(root.substring(5));
    }
}
