package com.teydralab.autark.android.shell;

import java.util.Set;
import java.util.TreeSet;

/**
 * Finds the port Android opened for a pairing, in the kernel's list of connections (/proc/net/tcp and tcp6).
 * Android announces that port only on a Wi-Fi and tells it only to its own Settings; the list says it on any network and without one,
 * and `shell` may read it. Owns: reading the list. Never: opens a file or a port (ShellHelper does), or Android (the host test reads it).
 */
final class ShellPorts {
    /** Android's own system process, which opens the pairing. */
    private static final String SYSTEM = "1000", LISTENING = "0A";

    private ShellPorts() { }

    /** The ports on which Android's system process waits for a connection. */
    static Set<Integer> ofSystem(String... lists) {
        Set<Integer> all = new TreeSet<>();
        for (String list : lists) for (String line : list.split("\n")) {
            String[] part = line.trim().split("\\s+"); // number, own address, other address, state, queues, timer, repeats, uid
            if (part.length < 8 || !part[3].equals(LISTENING) || !part[7].equals(SYSTEM)) continue;
            try { all.add(Integer.parseInt(part[1].substring(part[1].lastIndexOf(':') + 1), 16)); } catch (NumberFormatException other) { /* no address */ }
        }
        return all;
    }

    /** The one that came since `before`, or 0. */
    static int opened(Set<Integer> before, Set<Integer> now) {
        for (int one : now) if (!before.contains(one)) return one;
        return 0;
    }
}
