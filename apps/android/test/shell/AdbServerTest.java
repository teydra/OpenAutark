package com.teydralab.autark.android.shell;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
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
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

/**
 * AdbServer over a real socket, with this test playing the PC's adb: greeting, both ways of flow control, commands with their
 * exit code, file transfer with its errors, forwarded sockets, and that nothing is left when the stream ends. Run by
 * apps/android/test.ps1. The real adb against it on real Androids was run once, in the branch that added it.
 */
@SuppressWarnings("try") // Pc.close() waits for threads.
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

    // ------------------------------------------------------------------ the PC's side

    private static final class Wire {
        final LinkedBlockingQueue<AdbPacket> got = new LinkedBlockingQueue<>();
        final int id;
        int peer;
        Wire(int id) { this.id = id; }
    }

    private static final class Pc implements AutoCloseable {
        final AdbServerPlain system;
        final Socket socket;
        final Thread server;
        final boolean delayed;
        final Map<Integer, Wire> wires = new ConcurrentHashMap<>();
        final LinkedBlockingQueue<AdbPacket> greetings = new LinkedBlockingQueue<>();
        int last;
        volatile boolean ended;

        Pc(Path root, boolean delayed) throws Exception {
            this.delayed = delayed;
            system = new AdbServerPlain(root);
            try (ServerSocket door = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
                socket = new Socket(InetAddress.getLoopbackAddress(), door.getLocalPort());
                Socket there = door.accept();
                server = new Thread(() -> {
                    try {
                        new AdbServer(there.getInputStream(), there.getOutputStream(), system).run();
                    } catch (IOException broken) {
                        broken.printStackTrace();
                    }
                });
                server.start();
            }
            Thread reader = new Thread(() -> {
                try {
                    for (AdbPacket packet; (packet = AdbPacket.read(socket.getInputStream())) != null; ) {
                        Wire wire = wires.get(packet.arg1);
                        if (packet.command == AdbPacket.CNXN) greetings.add(packet);
                        else if (wire != null) wire.got.add(packet);
                    }
                } catch (IOException over) {
                    // Closed by the test.
                }
                ended = true;
                for (Wire wire : wires.values()) wire.got.add(new AdbPacket(AdbPacket.CLSE, 0, 0));
            });
            reader.setDaemon(true);
            reader.start();
            say(new AdbPacket(AdbPacket.CNXN, AdbPacket.VERSION, AdbPacket.MAX_DATA,
                bytes("host::features=shell_v2,cmd,stat_v2,ls_v2" + (delayed ? ",delayed_ack" : ""))));
        }

        synchronized void say(AdbPacket packet) throws IOException { packet.write(socket.getOutputStream(), false); }

        /** Null when it is refused. */
        Wire open(String name) throws Exception {
            Wire wire = new Wire(++last);
            wires.put(wire.id, wire);
            say(new AdbPacket(AdbPacket.OPEN, wire.id, delayed ? 32 << 20 : 0, bytes(name + "\0")));
            AdbPacket answer = wire.got.poll(20, TimeUnit.SECONDS);
            if (answer == null) throw new AssertionError("no answer to " + name);
            if (answer.command == AdbPacket.CLSE) return null;
            same("the answer to " + name, AdbPacket.OKAY, answer.command);
            same("its window", delayed ? 4 : 0, answer.length);
            wire.peer = answer.arg0;
            return wire;
        }

        void write(Wire wire, byte[] data) throws Exception { say(new AdbPacket(AdbPacket.WRTE, wire.id, wire.peer, data)); }

        void okay(Wire wire, int bytes) throws Exception {
            byte[] data = new byte[delayed ? 4 : 0];
            if (delayed) AdbPacket.put(data, 0, bytes);
            say(new AdbPacket(AdbPacket.OKAY, wire.id, wire.peer, data));
        }

        /** The next data, taken with OKAY; null when it was closed. */
        byte[] read(Wire wire) throws Exception {
            while (true) {
                AdbPacket packet = wire.got.poll(30, TimeUnit.SECONDS);
                if (packet == null) throw new AssertionError("nothing came");
                if (packet.command == AdbPacket.CLSE) return null;
                if (packet.command != AdbPacket.WRTE) continue;
                okay(wire, packet.length);
                return packet.data;
            }
        }

        byte[] all(Wire wire) throws Exception {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            for (byte[] data; (data = read(wire)) != null; ) all.write(data);
            return all.toByteArray();
        }

        byte[] exactly(Wire wire, int length) throws Exception {
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            while (all.size() < length) {
                byte[] data = read(wire);
                if (data == null) throw new AssertionError("closed after " + all.size() + " of " + length);
                all.write(data);
            }
            same("nothing more than asked for", length, all.size());
            return all.toByteArray();
        }

        void waitOkay(Wire wire) throws Exception {
            AdbPacket okay = wire.got.poll(30, TimeUnit.SECONDS);
            same("the data was taken", AdbPacket.OKAY, okay == null ? 0 : okay.command);
        }

        @Override public void close() throws Exception {
            socket.close();
            server.join(8_000);
            check("run() returned", !server.isAlive());
            for (Process process : system.running) check("no command is left", !process.isAlive());
            for (Thread thread : Thread.getAllStackTraces().keySet()) {
                // The writer and the services; a stdin thread may take a moment to see its end.
                if (thread.getName().startsWith("adb ")) thread.join(3_000);
                check("no thread is left: " + thread.getName(), !(thread.getName().startsWith("adb ") && thread.isAlive()));
            }
        }
    }

    /** Takes the shell protocol apart: [0] stdout, [1] stderr, [2] the exit code. */
    private static byte[][] frames(byte[] all) {
        ByteArrayOutputStream[] parts = {new ByteArrayOutputStream(), new ByteArrayOutputStream(), new ByteArrayOutputStream()};
        for (int at = 0; at < all.length; ) {
            int length = AdbPacket.word(all, at + 1);
            parts[all[at] - 1].write(all, at + 5, length);
            at += 5 + length;
        }
        return new byte[][] {parts[0].toByteArray(), parts[1].toByteArray(), parts[2].toByteArray()};
    }

    private static byte[] frame(int id, byte[] data) {
        byte[] all = new byte[5 + data.length];
        all[0] = (byte) id;
        AdbPacket.put(all, 1, data.length);
        System.arraycopy(data, 0, all, 5, data.length);
        return all;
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
        try (Pc pc = new Pc(root, delayed)) {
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
            Wire wrong = new Wire(99);
            pc.wires.put(99, wrong);
            pc.say(new AdbPacket(AdbPacket.OPEN, 99, delayed ? 0 : 1000, bytes("root:\0")));
            same("a wrong window", AdbPacket.CLSE, wrong.got.poll(10, TimeUnit.SECONDS).command);
            // An answer for somebody who already left.
            Wire gone = new Wire(98);
            pc.wires.put(98, gone);
            pc.say(new AdbPacket(AdbPacket.OKAY, 98, 4711));
            same("closed for one who left", AdbPacket.CLSE, gone.got.poll(10, TimeUnit.SECONDS).command);
        }
    }

    private static void commands(Path root, boolean delayed) throws Exception {
        try (Pc pc = new Pc(root, delayed)) {
            byte[][] both = frames(pc.all(pc.open("shell,v2,raw:both")));
            same("stdout", "to out", text(both[0]));
            same("stderr apart", "to err", text(both[1]));
            same("the exit code", 7, (int) both[2][0]);
            String merged = text(pc.all(pc.open("exec:both")));
            check("exec has both in one: " + merged, merged.contains("to out") && merged.contains("to err"));

            byte[] binary = new byte[700_000];
            new Random(1).nextBytes(binary);
            Wire cat = pc.open("shell,v2,raw:cat");
            pc.write(cat, frame(0, binary));
            pc.write(cat, frame(5, bytes("24x80,0x0\0")));
            pc.write(cat, frame(4, new byte[0]));
            byte[][] back = frames(pc.all(cat));
            check("binary goes in and comes out the same", Arrays.equals(binary, back[0]));
            same("and ends well", 0, (int) back[2][0]);

            Wire deaf = pc.open("shell,v2,raw:deaf");
            for (int i = 0; i < 3; i++) {
                Thread.sleep(150);
                pc.write(deaf, frame(0, new byte[100_000]));
            }
            same("a closed stdin is no error", "heard nothing", text(frames(pc.all(deaf))[0]));

            // Nobody reads for a while: the server must not collect it.
            Wire much = pc.open("exec:much 40");
            Thread.sleep(1_500);
            long held = 0;
            for (AdbPacket packet : much.got) held += packet.length;
            check("only the window is under way: " + held, held <= (delayed ? 40 << 20 : 1 << 20));
            long total = 0;
            for (byte[] data; (data = pc.read(much)) != null; ) total += data.length;
            same("and all of it comes", 40L << 20, total);

            // Closed by the PC: the command ends although the connection lives on.
            Wire long1 = pc.open("shell,v2,raw:wait");
            pc.read(long1);
            Process process = null;
            for (Process one : pc.system.running) if (one.isAlive()) process = one;
            check("it runs", process != null);
            pc.say(new AdbPacket(AdbPacket.CLSE, long1.id, long1.peer));
            check("it ends with its stream", process.waitFor(10, TimeUnit.SECONDS));
            for (Process one : pc.system.running) check("nothing runs yet", !one.isAlive());
            Wire plain = pc.open("exec:wait");
            pc.read(plain);
            for (Process one : pc.system.running) if (one.isAlive()) process = one;
            check("so does one without the protocol", process.isAlive());
            pc.say(new AdbPacket(AdbPacket.CLSE, plain.id, plain.peer));
            check("it ends with its stream too", process.waitFor(15, TimeUnit.SECONDS));

            // `adb exec-in 'cat > file'` closes the stream as its end of input: the command still finishes.
            Path late = root.resolve("late");
            Wire in = pc.open("exec:late " + late);
            pc.write(in, new byte[900_000]);
            pc.waitOkay(in);
            pc.say(new AdbPacket(AdbPacket.CLSE, in.id, in.peer));
            for (int i = 0; i < 100 && !Files.exists(late); i++) Thread.sleep(100);
            Thread.sleep(100);
            same("the command gets all of its input and its time", "900000", Files.readString(late));
            Files.delete(late);
        }
    }

    private static byte[] request(String id, byte[] data) {
        byte[] all = new byte[8 + data.length];
        System.arraycopy(bytes(id), 0, all, 0, 4);
        AdbPacket.put(all, 4, data.length);
        System.arraycopy(data, 0, all, 8, data.length);
        return all;
    }

    private static byte[] done(int time) {
        byte[] all = request("DONE", new byte[0]);
        AdbPacket.put(all, 4, time);
        return all;
    }

    private static byte[] join(byte[]... parts) {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] part : parts) all.write(part, 0, part.length);
        return all.toByteArray();
    }

    private static void files(Path root, boolean delayed) throws Exception {
        try (Pc pc = new Pc(root, delayed)) {
            pc.system.forbidden = "/locked";
            pc.system.full = "/full";
            byte[] content = new byte[150_000];
            new Random(2).nextBytes(content);
            String path = "/new/folder/file" + delayed;
            Wire sync = pc.open("sync:");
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

    private static String refused(Pc pc, String path) throws Exception {
        Wire sync = pc.open("sync:");
        pc.write(sync, join(request("SEND", bytes(path + ",33188")), request("DATA", new byte[1000]), request("DATA", new byte[1000]), done(1)));
        byte[] all = pc.all(sync);
        same("it failed", "FAIL", text(Arrays.copyOf(all, 4)));
        return text(Arrays.copyOfRange(all, 8, all.length));
    }

    private static void sockets(Path root, boolean delayed) throws Exception {
        try (Pc pc = new Pc(root, delayed); ServerSocket echo = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
            Wire wire = pc.open("tcp:" + echo.getLocalPort());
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
            Wire second = pc.open("tcp:" + echo.getLocalPort());
            echo.accept().close();
            check("closed by the socket", pc.read(second) == null);
            // Still open when the connection ends; close() finds no thread left.
            pc.open("tcp:" + echo.getLocalPort());
        }
    }

    private static void manyAtOnce(Path root, boolean delayed) throws Exception {
        try (Pc pc = new Pc(root, delayed)) {
            List<Wire> wires = new ArrayList<>();
            Files.write(root.resolve("many"), new byte[3_000_000]);
            for (int i = 0; i < 30; i++) {
                Wire wire = pc.open("sync:");
                pc.write(wire, request("RECV", bytes("/many")));
                wires.add(wire);
            }
            // The first is not read at all; the others must still come.
            for (int i = 29; i > 0; i--) {
                Wire wire = wires.get(i);
                int got = 0;
                while (got < 3_000_000 + 46 * 8 + 8) got += pc.read(wire).length;
                same("stream " + i, 3_000_000 + 46 * 8 + 8, got);
            }
        }
    }

    /** The PC disappears in the middle of everything; Pc.close() checks what is left. */
    private static void leaves(Path root, boolean delayed) throws Exception {
        try (Pc pc = new Pc(root, delayed)) {
            pc.read(pc.open("shell,v2,raw:wait"));
            pc.read(pc.open("exec:wait"));
            pc.open("exec:much 200");
            Wire sync = pc.open("sync:");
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

    private static byte[] bytes(String text) { return text.getBytes(StandardCharsets.UTF_8); }
    private static String text(byte[] bytes) { return new String(bytes, StandardCharsets.UTF_8); }

    private static void check(String what, boolean holds) {
        if (!holds) throw new AssertionError(what);
        checks++;
    }

    private static void same(String what, Object wanted, Object got) {
        if (!wanted.equals(got)) throw new AssertionError(what + ": wanted " + wanted + ", got " + got);
        checks++;
    }
}
