package com.teydralab.autark.android.shell;

import java.util.Set;
import java.util.TreeSet;

/** The port of a pairing comes from the kernel's list, so the key is renewed on any network and on none (14.1.6). */
public final class ShellPortsTest {
    private static final String HEAD = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
    private static int checks;

    public static void main(String[] args) {
        // As Android 12 and 17 write it: system_server's pairing port in tcp6, adbd's own (uid 0 or 2000) and an app's beside it
        String four = HEAD + "   0: 0100007F:13AD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  2000        0 20011 1 0000000000000000 100 0 0 10 0\n"
            + "   1: 0F02000A:A3C4 0202000A:01BB 01 00000000:00000000 00:00000000 00000000  1000        0 31200 1 0000000000000000 20 4 30 10 -1\n";
        String six = HEAD + "   0: 00000000000000000000000000000000:8F21 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 40100 1 0000000000000000 100 0 0 10 0\n"
            + "   1: 00000000000000000000000000000000:9C40 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 10234        0 40200 1 0000000000000000 100 0 0 10 0\n";
        equal(ports(0x8F21), ShellPorts.ofSystem(four, six), "only what the system process waits on: no connection of it, no port of adbd or of an app");
        equal(ports(), ShellPorts.ofSystem(HEAD, ""), "nothing open, and a phone without the second list");
        equal(ports(), ShellPorts.ofSystem("  garbage\n\n 0: x:zz y 0A a b c 1000 0\n"), "a line that is none");

        equal(0x8F21, ShellPorts.opened(ports(), ports(0x8F21)), "the pairing's port");
        equal(0x8F21, ShellPorts.opened(ports(5037, 40000), ports(5037, 0x8F21, 40000)), "beside ports that were there before");
        equal(0, ShellPorts.opened(ports(5037), ports(5037)), "none came yet");
        equal(0, ShellPorts.opened(ports(5037), ports()), "one that closed is not it");
        System.out.println("ShellPortsTest: " + checks + " checks passed");
    }

    private static Set<Integer> ports(int... all) {
        Set<Integer> set = new TreeSet<>();
        for (int one : all) set.add(one);
        return set;
    }

    private static void equal(Object expected, Object got, String what) {
        if (!expected.equals(got)) throw new AssertionError(what + ": expected " + expected + ", got " + got);
        checks += 1;
    }
}
