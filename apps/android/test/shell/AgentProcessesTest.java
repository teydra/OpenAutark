package com.teydralab.autark.android.shell;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** What an agent left running ends with the person's switch, and nothing else does: a pretend /proc in a folder. */
public final class AgentProcessesTest {
    private static int checks;
    private static final int SELF = 700;

    private static final class Proc implements AutoCloseable {
        final Path root = Files.createTempDirectory("autark-proc");
        final List<Integer> killed = new ArrayList<>();
        Proc() throws Exception { }

        Proc with(int pid, String... environment) throws Exception {
            Path at = Files.createDirectories(root.resolve(String.valueOf(pid)));
            Files.write(at.resolve("environ"), (String.join("\0", environment) + "\0").getBytes(StandardCharsets.UTF_8));
            return this;
        }

        void gone(int pid) {
            killed.add(pid);
            try { Files.deleteIfExists(root.resolve(pid + "/environ")); Files.deleteIfExists(root.resolve(String.valueOf(pid))); }
            catch (Exception stays) { throw new IllegalStateException(stays); }
        }

        List<Integer> end(String device) { return end(device, this::gone); }

        List<Integer> end(String device, AgentProcesses.Kill kill) {
            killed.clear();
            return ended(AgentProcesses.end(root.toFile(), SELF, device, kill));
        }

        List<Integer> keep(String... devices) {
            killed.clear();
            return ended(AgentProcesses.keep(root.toFile(), SELF, Arrays.asList(devices), this::gone));
        }

        private List<Integer> ended(int count) {
            equal(new java.util.HashSet<>(killed).size(), count, "the number it tells");
            List<Integer> out = new ArrayList<>(killed);
            Collections.sort(out);
            return out;
        }

        @Override public void close() throws java.io.IOException {
            try (java.util.stream.Stream<Path> all = Files.walk(root)) { all.sorted(Collections.reverseOrder()).map(Path::toFile).forEach(File::delete); }
        }
    }

    private static String mark(String device) { return AgentProcesses.MARK + "=" + device; }

    private static Proc phone() throws Exception {
        Proc proc = new Proc().with(1, "PATH=/system/bin", mark("dev_a")) // never, whatever stands there
            .with(400, "PATH=/system/bin", "HOME=/") // Android's own
            .with(SELF, mark("dev_a")) // the helper itself
            .with(801, "PATH=/system/bin", mark("dev_a"), "TERM=dumb").with(802, mark("dev_a"))
            .with(803, mark("dev_ab")) // another company, whose id only begins the same
            .with(804, "NOTE=" + mark("dev_a")); // only speaks of it
        Files.createDirectories(proc.root.resolve("805")); // not readable: another user's
        Files.createDirectories(proc.root.resolve("self"));
        Files.write(proc.root.resolve("uptime"), new byte[] {'1'});
        return proc;
    }

    public static void main(String[] args) throws Exception {
        try (Proc proc = phone()) {
            equal(Arrays.asList(801, 802), proc.end("dev_a"), "one company's");
            equal(Collections.emptyList(), proc.end("dev_a"), "and then none is left");
            equal(Collections.singletonList(803), proc.end(null), "every company's");
        }
        try (Proc proc = phone()) { equal(Arrays.asList(801, 802, 803), proc.end(null), "all at once"); }
        // The helper comes back to the app: what was switched off while it was away ends now, the others' work goes on.
        try (Proc proc = phone()) {
            equal(Collections.emptyList(), proc.keep("dev_ab", "dev_a"), "nothing was switched off, as after an update");
            equal(Collections.singletonList(803), proc.keep("dev_a", "dev_new"), "one company was");
            equal(Arrays.asList(801, 802), proc.keep(), "agents or phone use were: every company's");
        }
        try (Proc proc = phone()) {
            // The first one starts another just before it ends, that one a third.
            List<Integer> ended = proc.end("dev_a", pid -> {
                try { if (pid == 801) proc.with(900, mark("dev_a")); else if (pid == 900) proc.with(901, mark("dev_a")); }
                catch (Exception failed) { throw new IllegalStateException(failed); }
                proc.gone(pid);
            });
            equal(Arrays.asList(801, 802, 900, 901), ended, "what they started meanwhile, too");
        }
        try (Proc proc = phone()) {
            int[] asked = {0};
            AgentProcesses.end(proc.root.toFile(), SELF, "dev_a", pid -> asked[0]++); // one that does not end
            check(asked[0] > 0 && asked[0] < 100, "it does not look for ever");
        }
        equal(0, AgentProcesses.end(new File("no such folder"), SELF, null, pid -> { throw new IllegalStateException("nothing is there"); }), "without a /proc");
        System.out.println("AgentProcessesTest: " + checks + " checks passed.");
    }

    private static void equal(Object expected, Object got, String what) { check(expected.equals(got), what + ": expected " + expected + ", got " + got); }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError(what);
    }
}
