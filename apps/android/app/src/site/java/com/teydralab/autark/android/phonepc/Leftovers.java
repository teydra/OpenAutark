package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Programs of the phone's Linux that no run holds any more: Android ended proot alone (its limit takes an app's oldest child first), or
 * the app's process and not what it had started. Without proot they do nothing right, and each still counts against that limit.
 * Owns: finding them in /proc, where an app sees its own processes only, and ending them. Never: a program below this process – a run
 * that lives, or a command of the setup –, or one that is not from the phone's Linux.
 */
final class Leftovers {
    interface Kill { void at(int pid); }

    static final class One {
        final int parent; final String program;
        One(int parent, String program) { this.parent = parent; this.program = program; }
    }

    private Leftovers() {}
    // Only the very first clean, before any Machine.prepare, may identify a shared loader by name.
    // The lock spans that pass: a second worker cannot enter its Linux while the first is looking.
    private static boolean cold = true;

    /** Those of `all` that are from the Linux in `linux`; `self` is this process. */
    static List<Integer> among(Map<Integer, One> all, int self, String linux, boolean first) {
        List<Integer> found = new ArrayList<>();
        for (Map.Entry<Integer, One> one : all.entrySet()) if (one.getKey() != self && ours(one.getValue().program, linux, first) && !below(all, one.getKey(), self)) found.add(one.getKey());
        return found;
    }

    /** Every program in there runs as proot or proot's loader from the APK, whose folder changes with each update of the app. */
    private static boolean ours(String program, String linux, boolean first) {
        return program.startsWith(linux + "/") || first && program.substring(program.lastIndexOf('/') + 1).startsWith("libproot");
    }
    private static boolean below(Map<Integer, One> all, int pid, int above) {
        One one = all.get(pid);
        for (int steps = 0; one != null && steps < all.size(); steps++) { if (one.parent == above) return true; one = all.get(one.parent); }
        return false;
    }

    /** Where proot itself still lives, the runtime is saving since its input ended: that gets `grace`. Nothing found costs one look. */
    static synchronized void end(File proc, int self, File linux, long grace, Kill kill) {
        boolean first = cold;
        cold = false;
        long until = System.nanoTime() + grace * 1_000_000L;
        while (true) {
            Map<Integer, One> all = read(proc);
            List<Integer> found = among(all, self, linux.getPath(), first);
            if (found.isEmpty()) return;
            boolean saves = false;
            for (int pid : found) saves |= all.get(pid).program.contains("/libproot.so");
            if (!saves || System.nanoTime() > until || Thread.currentThread().isInterrupted()) { for (int pid : found) kill.at(pid); return; }
            try { Thread.sleep(200); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
    }

    private static Map<Integer, One> read(File proc) {
        Map<Integer, One> all = new HashMap<>();
        String[] names = proc.list();
        if (names != null) for (String name : names) {
            if (!name.matches("\\d{1,9}")) continue;
            File one = new File(proc, name);
            try {
                // "pid (name) state parent …"; the name may hold spaces and brackets.
                String stat = new String(Files.readAllBytes(new File(one, "stat").toPath()), StandardCharsets.UTF_8);
                int parent = Integer.parseInt(stat.substring(stat.lastIndexOf(')') + 2).split(" ")[1]);
                all.put(Integer.parseInt(name), new One(parent, Files.readSymbolicLink(new File(one, "exe").toPath()).toString()));
            } catch (IOException | RuntimeException gone) { /* it ended meanwhile, or is none of this app's */ }
        }
        return all;
    }
}
