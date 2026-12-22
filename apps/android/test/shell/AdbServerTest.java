package com.teydralab.autark.android.shell;

import static com.teydralab.autark.android.shell.AdbServerPc.done;
import static com.teydralab.autark.android.shell.AdbServerPc.frame;
import static com.teydralab.autark.android.shell.AdbServerPc.frames;
import static com.teydralab.autark.android.shell.AdbServerPc.join;
import static com.teydralab.autark.android.shell.AdbServerPc.request;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/**
 * AdbServer over a real socket, with this test playing the PC's adb: greeting, both ways of flow control, commands with their
 * exit code, file transfer with its errors, forwarded sockets, and that nothing is left when the stream ends. Run by
 * apps/android/test.ps1. The real adb against it on real Androids was run once, in the branch that added it.
 */
@SuppressWarnings("try") // AdbServerPc.close() waits for threads.
public final class AdbServerTest {
    private static int checks;

    public static void main(String[] args) {
        try {
            Path root = Files.createTempDirectory("adbserver");
            try {
                packets();
                for (boolean delayed : new boolean[] {false, true}) {
                    greeting(root, delayed);
                    commands(root, delayed);
                    files(root, delayed);
                    sockets(root, delayed);
                    manyAtOnce(root, delayed);
                    leaves(root, delayed);
                }
                typing();
            } finally {
                try (Stream<Path> all = Files.walk(root)) {
                    all.sorted(java.util.Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
                }
            }
        } catch (Throwable failed) {
            failed.printStackTrace();
            System.exit(1);
        }
        System.out.println("AdbServerTest: " + checks + " checks passed");
        System.exit(0);
    }

    /** What a command does here: the first word of its line. */
    public static final class TestCommand {
        public static void main(String[] args) throws Exception {
            String[] words = args.length == 0 ? new String[] {""} : args[0].split(" ");
            switch (words[0]) {
                case "both":
                    System.out.print("to out");
                    System.err.print("to err");
                    System.exit(7);
                    break;
                case "cat":
                    System.in.transferTo(System.out);
                    System.out.flush();
                    break;
                case "much": {
                    byte[] piece = new byte[1 << 16];
                    for (int i = Integer.parseInt(words[1]) * 16; i > 0; i--) System.out.write(piece);
                    System.out.flush();
                    break;
                }
                case "late": // Takes all of its input, thinks for a moment and only then writes the file.
                    long all = System.in.transferTo(OutputStream.nullOutputStream());
                    Thread.sleep(500);
                    Files.writeString(Path.of(words[1]), "" + all);
                    break;
                case "deaf": // Closes its stdin and still ends well.
                    System.in.close();
                    Thread.sleep(300);
                    System.out.print("heard nothing");
                    break;
                default:
                    System.out.println("ready");
                    Thread.sleep(600_000);
            }
        }
    }

    // ------------------------------------------------------------------ the checks

    private static void packets() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new AdbPacket(AdbPacket.OPEN, 5, 0, bytes("shell:id\0")).write(out, true);
        byte[] raw = out.toByteArray();
        same("head and data", 24 + 9, raw.length);
        same("the word OPEN", "OPEN", text(Arrays.copyOf(raw, 4)));
        int sum = 0;
        for (byte one : bytes("shell:id\0")) sum += one;
        same("the sum", sum, AdbPacket.word(raw, 16));
        AdbPacket back = AdbPacket.read(new java.io.ByteArrayInputStream(raw));
        same("the name without its end", "shell:id", back.text());
        raw[20] ^= 1;
        try {
            AdbPacket.read(new java.io.ByteArrayInputStream(raw));
            check("a wrong head is refused", false);
        } catch (IOException refused) {
            check("a wrong head is refused", true);
        }
    }

    private static void greeting(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed)) {
            AdbPacket hello = pc.greetings.poll(10, TimeUnit.SECONDS);
            check("a greeting came", hello != null);
            check("who it is: " + hello.text(), hello.text().startsWith("device::ro.product.name=test-name;ro.product.model=test-model;ro.product.device=test-device;features="));
            check("shell_v2", hello.text().contains("shell_v2"));
            check("no abb, so install goes through cmd", !hello.text().contains("abb"));
            check("jdwp is refused", pc.open("jdwp:1") == null);
            check("nonsense is refused", pc.open("nonsense") == null);
            check("a reboot with a trick is refused", pc.open("reboot:;id") == null);
            check("a closed port is refused", pc.open("tcp:1") == null);
            same("root", "adbd cannot run as root in production builds\n", text(pc.all(pc.open("root:"))));
            check("reverse says no in adb's way", text(pc.all(pc.open("reverse:forward:tcp:1;tcp:1"))).startsWith("FAIL00"));
            // The window without delayed_ack, and none with it: adbd closes both.
            AdbServerPc.Wire wrong = new AdbServerPc.Wire(99);
            pc.wires.put(99, wrong);
            pc.say(new AdbPacket(AdbPacket.OPEN, 99, delayed ? 0 : 1000, bytes("root:\0")));
            same("a wrong window", AdbPacket.CLSE, wrong.got.poll(10, TimeUnit.SECONDS).command);
            // An answer for somebody who already left.
            AdbServerPc.Wire gone = new AdbServerPc.Wire(98);
            pc.wires.put(98, gone);
            pc.say(new AdbPacket(AdbPacket.OKAY, 98, 4711));
            same("closed for one who left", AdbPacket.CLSE, gone.got.poll(10, TimeUnit.SECONDS).command);
        }
    }

    private static void commands(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed)) {
            byte[][] both = frames(pc.all(pc.open("shell,v2,raw:both")));
            same("stdout", "to out", text(both[0]));
            same("stderr apart", "to err", text(both[1]));
            same("the exit code", 7, (int) both[2][0]);
            String merged = text(pc.all(pc.open("exec:both")));
            check("exec has both in one: " + merged, merged.contains("to out") && merged.contains("to err"));

            byte[] binary = new byte[700_000];
            new Random(1).nextBytes(binary);
            AdbServerPc.Wire cat = pc.open("shell,v2,raw:cat");
            pc.write(cat, frame(0, binary));
            pc.write(cat, frame(5, bytes("24x80,0x0\0")));
            pc.write(cat, frame(4, new byte[0]));
            byte[][] back = frames(pc.all(cat));
            check("binary goes in and comes out the same", Arrays.equals(binary, back[0]));
            same("and ends well", 0, (int) back[2][0]);

            AdbServerPc.Wire deaf = pc.open("shell,v2,raw:deaf");
            for (int i = 0; i < 3; i++) {
                Thread.sleep(150);
                pc.write(deaf, frame(0, new byte[100_000]));
            }
            same("a closed stdin is no error", "heard nothing", text(frames(pc.all(deaf))[0]));

            // Nobody reads for a while: the server must not collect it.
            AdbServerPc.Wire much = pc.open("exec:much 40");
            Thread.sleep(1_500);
            long held = 0;
            for (AdbPacket packet : much.got) held += packet.length;
            check("only the window is under way: " + held, held <= (delayed ? 40 << 20 : 1 << 20));
            long total = 0;
            for (byte[] data; (data = pc.read(much)) != null; ) total += data.length;
            same("and all of it comes", 40L << 20, total);

            // Closed by the PC: the command ends although the connection lives on.
            AdbServerPc.Wire long1 = pc.open("shell,v2,raw:wait");
            pc.read(long1);
            Process process = null;
            for (Process one : pc.system.running) if (one.isAlive()) process = one;
            check("it runs", process != null);
            pc.say(new AdbPacket(AdbPacket.CLSE, long1.id, long1.peer));
            check("it ends with its stream", process.waitFor(10, TimeUnit.SECONDS));
            for (Process one : pc.system.running) check("nothing runs yet", !one.isAlive());
            AdbServerPc.Wire plain = pc.open("exec:wait");
            pc.read(plain);
            for (Process one : pc.system.running) if (one.isAlive()) process = one;
            check("so does one without the protocol", process.isAlive());
            pc.say(new AdbPacket(AdbPacket.CLSE, plain.id, plain.peer));
            check("it ends with its stream too", process.waitFor(15, TimeUnit.SECONDS));

            // `adb exec-in 'cat > file'` closes the stream as its end of input: the command still finishes.
            Path late = root.resolve("late");
            AdbServerPc.Wire in = pc.open("exec:late " + late);
            pc.write(in, new byte[900_000]);
            pc.waitOkay(in);
            pc.say(new AdbPacket(AdbPacket.CLSE, in.id, in.peer));
            for (int i = 0; i < 100 && !Files.exists(late); i++) Thread.sleep(100);
            Thread.sleep(100);
            same("the command gets all of its input and its time", "900000", Files.readString(late));
            Files.delete(late);
        }
    }

    private static void files(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed)) {
            pc.system.forbidden = "/locked";
            pc.system.full = "/full";
            byte[] content = new byte[150_000];
            new Random(2).nextBytes(content);
            String path = "/new/folder/file" + delayed;
            AdbServerPc.Wire sync = pc.open("sync:");
            byte[] upload = join(request("SEND", bytes(path + ",33188")), request("DATA", Arrays.copyOf(content, 65536)),
                request("DATA", Arrays.copyOfRange(content, 65536, 131072)), request("DATA", Arrays.copyOfRange(content, 131072, 150_000)), done(1_700_000_000));
            pc.write(sync, upload);
            pc.waitOkay(sync);
            same("the upload arrived", "OKAY", text(Arrays.copyOf(pc.exactly(sync, 8), 4)));
            check("with every byte", Arrays.equals(content, Files.readAllBytes(root.resolve(path.substring(1)))));

            pc.write(sync, request("STAT", bytes(path)));
            pc.waitOkay(sync);
            byte[] stat = pc.exactly(sync, 16);
            same("its mode, the owner's for everybody", 0100666, AdbPacket.word(stat, 4));
            same("its size", 150_000, AdbPacket.word(stat, 8));
            same("its time", 1_700_000_000, AdbPacket.word(stat, 12));
            pc.write(sync, request("STAT", bytes("/none")));
            pc.waitOkay(sync);
            same("nothing there is all zero", 0, AdbPacket.word(pc.exactly(sync, 16), 4));
            pc.write(sync, request("STA2", bytes("/none")));
            pc.waitOkay(sync);
            same("the newer form says why", 2, AdbPacket.word(pc.exactly(sync, 72), 4));

            pc.write(sync, request("LIST", bytes("/new/folder")));
            pc.waitOkay(sync);
            // Files "filefalse" and, in the second round, "filetrue" beside it; 20 bytes before each name and at the end.
            byte[] list = pc.exactly(sync, delayed ? 29 + 28 + 20 : 29 + 20);
            check("the list names it", text(list).contains("file" + delayed));
            check("and ends", text(list).contains("DONE"));

            pc.write(sync, request("RECV", bytes(path)));
            pc.waitOkay(sync);
            byte[] down = pc.exactly(sync, 150_000 + 3 * 8 + 8);
            check("the download is the same", Arrays.equals(Arrays.copyOf(content, 65536), Arrays.copyOfRange(down, 8, 8 + 65536)));
            same("and ends", "DONE", text(Arrays.copyOfRange(down, down.length - 8, down.length - 4)));
            pc.write(sync, request("RECV", bytes("/locked/file")));
            pc.waitOkay(sync);
            String no = "open failed: Permission denied";
            same("a refused download says why", no, text(Arrays.copyOfRange(pc.exactly(sync, 8 + no.length()), 8, 8 + no.length())));
            pc.write(sync, request("QUIT", new byte[0]));

            same("a refused upload", "couldn't create file: Permission denied", refused(pc, "/locked/file"));
            same("a full disk", "write failed: No space left on device", refused(pc, "/full"));
            check("leaves no half file", !Files.exists(root.resolve("full")));
        }
    }

    private static String refused(AdbServerPc pc, String path) throws Exception {
        AdbServerPc.Wire sync = pc.open("sync:");
        pc.write(sync, join(request("SEND", bytes(path + ",33188")), request("DATA", new byte[1000]), request("DATA", new byte[1000]), done(1)));
        byte[] all = pc.all(sync);
        same("it failed", "FAIL", text(Arrays.copyOf(all, 4)));
        return text(Arrays.copyOfRange(all, 8, all.length));
    }

    private static void sockets(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed); ServerSocket echo = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
            AdbServerPc.Wire wire = pc.open("tcp:" + echo.getLocalPort());
            try (Socket there = echo.accept()) {
                there.setSoTimeout(10_000);
                pc.write(wire, bytes("ping"));
                same("there", "ping", text(there.getInputStream().readNBytes(4)));
                there.getOutputStream().write(bytes("pong"));
                pc.waitOkay(wire);
                same("and back", "pong", text(pc.exactly(wire, 4)));
                pc.say(new AdbPacket(AdbPacket.CLSE, wire.id, wire.peer));
                same("closed with the stream", -1, there.getInputStream().read());
            }
            AdbServerPc.Wire second = pc.open("tcp:" + echo.getLocalPort());
            echo.accept().close();
            check("closed by the socket", pc.read(second) == null);
            // Still open when the connection ends; close() finds no thread left.
            pc.open("tcp:" + echo.getLocalPort());
        }
    }

    private static void manyAtOnce(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed)) {
            List<AdbServerPc.Wire> wires = new ArrayList<>();
            Files.write(root.resolve("many"), new byte[3_000_000]);
            for (int i = 0; i < 30; i++) {
                AdbServerPc.Wire wire = pc.open("sync:");
                pc.write(wire, request("RECV", bytes("/many")));
                wires.add(wire);
            }
            // The first is not read at all; the others must still come.
            for (int i = 29; i > 0; i--) {
                AdbServerPc.Wire wire = wires.get(i);
                int got = 0;
                while (got < 3_000_000 + 46 * 8 + 8) got += pc.read(wire).length;
                same("stream " + i, 3_000_000 + 46 * 8 + 8, got);
            }
        }
    }

    /** The PC disappears in the middle of everything; AdbServerPc.close() checks what is left. */
    private static void leaves(Path root, boolean delayed) throws Exception {
        try (AdbServerPc pc = new AdbServerPc(root, delayed)) {
            pc.read(pc.open("shell,v2,raw:wait"));
            pc.read(pc.open("exec:wait"));
            pc.open("exec:much 200");
            AdbServerPc.Wire sync = pc.open("sync:");
            pc.write(sync, join(request("SEND", bytes("/half,33188")), request("DATA", new byte[1000])));
            pc.waitOkay(sync);
            Thread.sleep(200);
        }
        check("a half upload is taken away", !Files.exists(root.resolve("half")));
    }

    private static void typing() {
        AdbServerTerminal terminal = new AdbServerTerminal();
        AdbServerTerminal.Typed typed = terminal.typed(bytes("lz\u007fs\u001b[A\r"), 8);
        same("the line that was meant", "ls\n", text(typed.lines));
        same("and what is seen", "lz\b \bs\r\n", text(Arrays.copyOfRange(typed.echo, 5, typed.echo.length)));
        check("Ctrl-C", terminal.typed(new byte[] {'x', 3}, 2).interrupt);
        check("Ctrl-D ends", terminal.typed(new byte[] {4}, 1).end);
        byte[] shown = terminal.shown(bytes("a\nb\n"), 0, 4);
        same("each line begins at the left", "a\r\nb\r\n", text(Arrays.copyOfRange(shown, 5, shown.length)));
    }

    // ------------------------------------------------------------------

    static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    private static String text(byte[] bytes) { return new String(bytes, StandardCharsets.UTF_8); }

    static void check(String what, boolean holds) {
        if (!holds) throw new AssertionError(what);
        checks++;
    }

    static void same(String what, Object wanted, Object got) {
        if (!wanted.equals(got)) throw new AssertionError(what + ": wanted " + wanted + ", got " + got);
        checks++;
    }
}
