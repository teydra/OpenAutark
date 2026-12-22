package com.teydralab.autark.android.shell;

// What an agent started on the phone and left running ("nohup … &", a loop): it outlives its adb stream, as it does over a cable,
// but not the person's switch.
// Owns: the mark in the environment of every command an agent starts, with the company it came from, and ending all that carry it.
// A child inherits the mark, also in a session of its own, and it is still there when the helper was started anew by an update.
// Never: ends a process without the mark, so nothing of the person's, of Android's or of the helper's own. What a command starts
// with an emptied environment ("env -i") or as another user ("run-as") is not found.

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.HashSet;
import java.util.Set;

final class AgentProcesses {
    /** Its value is the device id this phone has at the company. */
    static final String MARK = "AUTARK_FULL_ACCESS";
    private static final int ROUNDS = 10;

    interface Kill { void now(int pid); }

    private AgentProcesses() { }

    /** Ends what the agents of this company left running, null: of every company. `proc` is /proc, `self` never ends. Returns how many it were. */
    static int end(File proc, int self, String device, Kill kill) {
        Set<Integer> ended = new HashSet<>();
        for (int round = 0; round < ROUNDS; round++) { // one of them may start another while this looks
            boolean found = false;
            String[] all = proc.list();
            for (String name : all == null ? new String[0] : all) {
                int pid = number(name);
                if (pid <= 1 || pid == self || !marked(new File(new File(proc, name), "environ"), device)) continue;
                found = true;
                ended.add(pid);
                kill.now(pid);
            }
            if (!found) break;
        }
        return ended.size();
    }

    private static int number(String name) {
        try { return Integer.parseInt(name); } catch (NumberFormatException word) { return -1; }
    }

    private static boolean marked(File environ, String device) {
        String all;
        try { all = new String(Files.readAllBytes(environ.toPath()), StandardCharsets.UTF_8); }
        catch (IOException | RuntimeException notOurs) { return false; } // another user's, or gone meanwhile
        for (String one : all.split("\0")) if (device == null ? one.startsWith(MARK + "=") : one.equals(MARK + "=" + device)) return true;
        return false;
    }
}
