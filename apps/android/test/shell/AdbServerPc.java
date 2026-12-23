package com.teydralab.autark.android.shell;

import static com.teydralab.autark.android.shell.AdbServerTest.bytes;
import static com.teydralab.autark.android.shell.AdbServerTest.check;
import static com.teydralab.autark.android.shell.AdbServerTest.same;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The PC's adb as AdbServerTest plays it: one connection to a server of its own, its streams, and the pieces of the shell and
 * file protocols. Owns: that connection; closing it checks that the server left nothing. Never: the checks of what a service does.
 */
@SuppressWarnings("try") // close() waits for threads.
final class AdbServerPc implements AutoCloseable {
    static final class Wire {
        final LinkedBlockingQueue<AdbPacket> got = new LinkedBlockingQueue<>();
        final int id;
        int peer;
        Wire(int id) { this.id = id; }
    }

    final AdbServerPlain system;
    final Socket socket;
    final Thread server;
    final boolean delayed;
    final Map<Integer, Wire> wires = new ConcurrentHashMap<>();
    final LinkedBlockingQueue<AdbPacket> greetings = new LinkedBlockingQueue<>();
    int last;
    volatile boolean ended;

    AdbServerPc(Path root, boolean delayed) throws Exception {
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

    /** Takes the shell protocol apart: [0] stdout, [1] stderr, [2] the exit code. */
    static byte[][] frames(byte[] all) {
        ByteArrayOutputStream[] parts = {new ByteArrayOutputStream(), new ByteArrayOutputStream(), new ByteArrayOutputStream()};
        for (int at = 0; at < all.length; ) {
            int length = AdbPacket.word(all, at + 1);
            parts[all[at] - 1].write(all, at + 5, length);
            at += 5 + length;
        }
        return new byte[][] {parts[0].toByteArray(), parts[1].toByteArray(), parts[2].toByteArray()};
    }

    static byte[] frame(int id, byte[] data) {
        byte[] all = new byte[5 + data.length];
        all[0] = (byte) id;
        AdbPacket.put(all, 1, data.length);
        System.arraycopy(data, 0, all, 5, data.length);
        return all;
    }

    static byte[] request(String id, byte[] data) {
        byte[] all = new byte[8 + data.length];
        System.arraycopy(bytes(id), 0, all, 0, 4);
        AdbPacket.put(all, 4, data.length);
        System.arraycopy(data, 0, all, 8, data.length);
        return all;
    }

    static byte[] done(int time) {
        byte[] all = request("DONE", new byte[0]);
        AdbPacket.put(all, 4, time);
        return all;
    }

    static byte[] join(byte[]... parts) {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] part : parts) all.write(part, 0, part.length);
        return all.toByteArray();
    }
}
