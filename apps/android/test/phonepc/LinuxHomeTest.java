package com.teydralab.autark.android.phonepc;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * The app's own LinuxHome on a plain Linux, with the APK's real proot and assets: installs, breaks off, heals, removes. Run by
 * .github/workflows/phone-pc.yml on both processors; everything happens in <folder>, and Alpine's servers are asked for real.
 * "live <folder> <libraries> <assets>" runs all of it, "run <folder> <libraries> <assets> <line>" one shell line in what it left there,
 * "killed <folder> <libraries> <assets> <step>" is the installation that dies in that step, "full <folder> <libraries> <assets>" fills
 * the disk <folder> lies on, which therefore is a small one of its own (600 MB).
 * Never: as root, for whom no folder is unreadable.
 */
public final class LinuxHomeTest {
    private static final class Machine implements LinuxHome.Phone {
        final Path assets;
        boolean online = true;
        Machine(Path assets) { this.assets = assets; }
        @Override public String[] abis() { return new String[] { System.getProperty("os.arch").equals("aarch64") ? "arm64-v8a" : "x86_64" }; }
        @Override public InputStream asset(String name) throws IOException { return new FileInputStream(assets.resolve(name).toFile()); }
        @Override public String[] assets(String folder) { return assets.resolve(folder).toFile().list(); }
        @Override public boolean online() { return online; }
        @Override public List<String> nameServers() {
            try (Stream<String> lines = Files.lines(Path.of("/etc/resolv.conf"))) { return lines.filter(l -> l.startsWith("nameserver ")).map(l -> l.substring(11).trim()).collect(Collectors.toList()); }
            catch (IOException e) { return List.of(); }
        }
    }

    private static int checks;
    private static File out;

    public static void main(String[] args) throws Exception {
        File folder = new File(args[1]), libraries = new File(args[2]);
        Machine machine = new Machine(Path.of(args[3]));
        LinuxHome linux = new LinuxHome(folder, libraries, machine);
        out = new File(linux.logs, "said.log");
        if (args[0].equals("run")) {
            linux.prepare((step, done, total) -> { });
            int exit = linux.run(Arrays.asList("/bin/sh", "-c", args[4]), out);
            Files.copy(out.toPath(), System.out);
            System.exit(exit);
        }
        if (args[0].equals("killed")) {
            LinuxHome.Step at = LinuxHome.Step.valueOf(args[4]);
            linux.prepare((step, done, total) -> {
                if (step != at || done == 0) return;
                // Android ends an app with everything it started.
                ProcessHandle.current().descendants().forEach(ProcessHandle::destroyForcibly);
                Runtime.getRuntime().halt(137);
            });
            throw new AssertionError("the installation never came to " + at);
        }
        if (args[0].equals("full")) { full(linux, folder); System.out.println("LinuxHomeTest full: " + checks + " checks passed"); return; }
        machine.online = false;
        equal("OFFLINE", refused(linux, (step, done, total) -> { }).reason.name());
        check(!linux.root.exists(), "nothing half is left");
        machine.online = true;

        for (LinuxHome.Step step : LinuxHome.Step.values()) {
            killed(args, step);
            if (step == LinuxHome.Step.PACKAGES) { // a program inside made a folder its own user may not read
                Path closed = Files.createDirectories(new File(linux.root, "var/closed/within").toPath());
                LinuxFiles.mode(closed.getParent(), 0);
            }
        }
        equal("RUNTIME", steps(linux)); // the Linux itself was whole, only what comes with the app was missing
        equal("", steps(linux));
        check(said(linux, "node --version").matches("v\\d+\\..*"), "node runs");
        check(!Files.exists(new File(folder, "gone").toPath()) && !new File(folder, "base.part").exists(), "no rest of what broke off");

        equal("0000000000000000", said(linux, "sed -n 's/^SigBlk:[[:space:]]*//p' /proc/self/status")); // native/proot/signals.c

        // Hard links, moves and clones between people's folder and the rest, then a Linux built again.
        said(linux, "git config --global user.name T && git config --global user.email t@example.invalid && git init -q repo && cd repo && echo one > a && git add a && git commit -qm one && git clone -q /root/repo /tmp/b && git clone -q /tmp/b /root/c && echo x > /root/first && ln /root/first /root/second && mv /root/second /root/c/moved");
        said(linux, "echo mine > /usr/local/marker");

        Path tool = Files.createDirectories(machine.assets.resolve("tools")).resolve("added.mjs");
        try {
            Files.writeString(tool, "console.log('new tool')");
            equal("RUNTIME", steps(linux));
            equal("new tool", said(linux, "node /opt/phonepc/added.mjs"));
        } finally { Files.delete(tool); }
        equal("RUNTIME", steps(linux));
        equal("mine", said(linux, "cat /usr/local/marker; ls /opt/phonepc | grep added || true"));

        stops(linux);

        LinuxFiles.mode(Files.createDirectories(new File(linux.root, "var/closed/within").toPath()).getParent(), 0);
        linux.removeLinux();
        check(!linux.root.exists() && new File(linux.home, "repo").isDirectory(), "the Linux is gone, people's work is not");
        equal("DOWNLOAD UNPACK PACKAGES RUNTIME", steps(linux));
        equal("x", said(linux, "cd /root/c && git fsck --strict 2>&1 && git status --porcelain --untracked-files=no && cat moved && test ! -e /tmp/b"));

        linux.removeWork();
        equal("0", linux.home.list().length + "");
        check(new File(linux.root, "bin/busybox").isFile(), "the Linux stays when people's work goes");
        steps(linux);
        equal("0", said(linux, "ls -A /root | wc -l"));
        System.out.println("LinuxHomeTest: " + checks + " checks passed");
    }

    /** A phone without room: said before anything is fetched where it can be known, and by the same name when it fills up on the way. */
    private static void full(LinuxHome linux, File folder) throws Exception {
        long mb = 1024 * 1024;
        File filler = new File(folder, "filler");
        check(folder.getTotalSpace() < 1024 * mb, "a small disk of its own, or this would fill the machine");
        leave(filler, 200 * mb);
        LinuxFailure before = refused(linux, (step, done, total) -> { throw new AssertionError("began with " + step); });
        equal("SPACE", before.reason.name());
        check(before.free <= 200 * mb && before.needed > before.free && !linux.root.exists(), "what is there and what it takes: " + before.getMessage());
        // 60 MB: room for the small packages and not for Node, whose half file apk takes away again, so the phone does not look full.
        // The packages find it full when they begin: on a fast machine all of them are there before apk's first number is read
        // (0.9 s on GitHub's arm64, 22.12.2026), and then a whole Linux stays, as it should.
        for (String way : new String[] { "UNPACK 0", "PACKAGES 0", "PACKAGES 60", "RUNTIME 0" }) {
            LinuxHome.Step at = LinuxHome.Step.valueOf(way.split(" ")[0]);
            long left = Long.parseLong(way.split(" ")[1]) * mb;
            filler.delete();
            boolean[] filled = new boolean[1];
            LinuxFailure failure = refused(linux, (step, done, total) -> { if (step == at && (done > 0 || at == LinuxHome.Step.PACKAGES) && !filled[0]) { filled[0] = true; leave(filler, left); } });
            System.out.println("  full in " + way + ": " + failure.getMessage().split("\n")[0]);
            equal("SPACE", failure.reason.name());
            check(failure.needed > failure.free && failure.free == folder.getUsableSpace(), "both numbers as the next start finds them");
            check(filled[0] && !new File(folder, "incoming").exists() && linux.root.exists() == (at == LinuxHome.Step.RUNTIME), "half a Linux does not stay, a whole one does");
        }
        filler.delete();
        equal("RUNTIME", steps(linux));
        check(said(linux, "node --version").startsWith("v"), "node runs");
    }

    private static void leave(File filler, long left) {
        byte[] some = new byte[64 * 1024];
        try (FileOutputStream out = new FileOutputStream(filler, true)) { while (filler.getUsableSpace() > left) out.write(some); }
        catch (IOException full) { if (left > 0) throw new AssertionError(full); }
    }

    /** proot ends with every program it started, and nothing happens to one that has ended. */
    private static void stops(LinuxHome linux) throws Exception {
        Process process = linux.start(Arrays.asList("/bin/sh", "-c", "sleep 987 & (sleep 987 & sleep 987) & echo up >&2; echo up; cat; wait"), new File(linux.logs, "errors.log"));
        byte[] up = new byte[3];
        check(process.getInputStream().readNBytes(up, 0, 3) == 3, "it reads what the program says");
        process.getOutputStream().write(bytes("back\n")); process.getOutputStream().flush();
        equal("back", new String(process.getInputStream().readNBytes(5), StandardCharsets.UTF_8).trim());
        List<ProcessHandle> programs = process.descendants().collect(Collectors.toList());
        check(programs.size() >= 4, "programs run in it: " + programs.size());
        LinuxHome.stop(process);
        check(!process.isAlive(), "it has ended");
        Thread.sleep(200);
        equal("0", programs.stream().filter(ProcessHandle::isAlive).count() + "");
        LinuxHome.stop(process);
        equal("up", Files.readAllLines(new File(linux.logs, "errors.log").toPath()).get(0)); // proot says after it that it was ended
    }

    private static void killed(String[] args, LinuxHome.Step step) throws Exception {
        Process other = new ProcessBuilder(System.getProperty("java.home") + "/bin/java", "-Xmx128m", "-cp", System.getProperty("java.class.path"), LinuxHomeTest.class.getName(), "killed", args[1], args[2], args[3], step.name()).inheritIO().start();
        equal("137", other.waitFor() + "");
        System.out.println("  died in " + step + ", left: " + String.join(" ", sorted(new File(args[1]).list())));
    }

    /** Prepares and names the steps it took; each one's numbers only ever grow and end at their total. */
    private static String steps(LinuxHome linux) throws Exception {
        List<String> names = new ArrayList<>();
        long[] last = new long[2];
        linux.prepare((step, done, total) -> {
            if (names.isEmpty() || !names.get(names.size() - 1).equals(step.name())) {
                check(names.isEmpty() || last[1] == 0 || last[0] <= last[1], "a step ends within its total");
                names.add(step.name()); last[0] = 0;
            }
            check(done >= last[0] && (total == 0 || done <= total), step + " " + done + "/" + total);
            last[0] = done; last[1] = total;
        });
        System.out.println("  prepared: " + (names.isEmpty() ? "all there" : String.join(" ", names)));
        return String.join(" ", names);
    }

    private static LinuxFailure refused(LinuxHome linux, LinuxHome.Progress progress) throws InterruptedException {
        try { linux.prepare(progress); } catch (LinuxFailure failure) { return failure; }
        throw new AssertionError("prepared");
    }

    private static String said(LinuxHome linux, String line) throws Exception {
        int exit = linux.run(Arrays.asList("/bin/sh", "-ec", line), out);
        String text = Files.readString(out.toPath()).trim();
        check(exit == 0, "exit " + exit + " of: " + line + "\n" + text);
        return text;
    }

    private static String[] sorted(String[] names) { Arrays.sort(names); return names; }
    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    private static void equal(String want, String got) { check(want.equals(got), "wanted <" + want + ">, got <" + got + ">"); }
    private static void check(boolean right, String what) { if (!right) throw new AssertionError(what); checks++; }
}
