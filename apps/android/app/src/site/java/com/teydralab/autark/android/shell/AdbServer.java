package com.teydralab.autark.android.shell;

// The device side of Android's debug bridge over one byte stream: the PC's ordinary adb at the other end finds a device
// with the rights of the process this runs in (written from AOSP's docs/dev and the behaviour of adbd, Apache 2.0).
// Owns: the greeting, the table of streams, the one writer all of them share, and the end: when run() returns, every
// command, file and socket it opened is ended.
// Never: asks who is there. No key, no TLS: the stream must come from a link that already proved the other side.
// What the services do is in AdbServerServices.java, the flow control of one stream in AdbServerStream.java.

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

final class AdbServer {
    /** Exactly what the services here can do. Without abb, adb installs through `exec:cmd package install`. */
    private static final String FEATURES = "shell_v2,cmd,stat_v2,ls_v2,fixed_push_mkdir,delayed_ack";
    /** After SIGHUP this long until SIGKILL, and after that this long for the threads. */
    private static final long GOODBYE = 500, LAST = 5_000;

    private final InputStream in;
    private final OutputStream out;
    private final AdbServerSystem system;
    private final AdbServerServices services;

    private final Map<Integer, AdbServerStream> streams = new ConcurrentHashMap<>();
    private final Set<Thread> working = ConcurrentHashMap.newKeySet();
    private int lastId;
    private int maxData = 4096;
    private boolean delayed;

    /** Guards what waits to be written. Taken inside a stream's monitor, never the other way round. */
    private final Object line = new Object();
    private final ArrayDeque<AdbPacket> first = new ArrayDeque<>();
    private final ArrayDeque<AdbServerStream> ready = new ArrayDeque<>();
    private boolean ended;
    /** Until the versions are known the other side may still check the sums. */
    private volatile boolean checksum = true;

    AdbServer(InputStream in, OutputStream out, AdbServerSystem system) {
        this.in = in;
        this.out = out;
        this.system = system;
        this.services = new AdbServerServices(system);
    }

    /** Serves until the stream ends or breaks. Closes both its ends. */
    void run() {
        Thread writer = daemon("adb writer", this::write);
        try {
            for (AdbPacket packet; (packet = AdbPacket.read(in)) != null; ) take(packet);
        } catch (IOException broken) {
            // The link is gone; the same end as a clean one.
        } finally {
            end(writer);
        }
    }

    private void end(Thread writer) {
        synchronized (line) {
            ended = true;
            first.clear();
            ready.clear();
            line.notifyAll();
        }
        close(in);
        close(out);
        for (AdbServerStream stream : streams.values()) stream.lost();
        streams.clear();
        services.hangUp();
        boolean stopped = false;
        try {
            join(GOODBYE);
        } catch (InterruptedException hurry) {
            stopped = true;
        }
        services.kill();
        try {
            join(LAST);
            writer.join(GOODBYE);
        } catch (InterruptedException hurry) {
            stopped = true;
        }
        if (stopped) Thread.currentThread().interrupt();
    }

    private void join(long millis) throws InterruptedException {
        long until = System.nanoTime() + millis * 1_000_000;
        for (Thread thread : working) {
            long left = (until - System.nanoTime()) / 1_000_000;
            if (left <= 0) return;
            thread.join(left);
        }
    }

    // ------------------------------------------------------------------ what comes in

    private void take(AdbPacket packet) {
        switch (packet.command) {
            case AdbPacket.CNXN: greet(packet); break;
            case AdbPacket.OPEN: open(packet); break;
            case AdbPacket.OKAY: {
                AdbServerStream stream = find(packet);
                if (stream != null) stream.granted(packet);
                // Whoever asked for it left before it was open: this tells us to end it.
                else if (packet.arg0 != 0) send(new AdbPacket(AdbPacket.CLSE, packet.arg1, packet.arg0));
                break;
            }
            case AdbPacket.WRTE: {
                AdbServerStream stream = find(packet);
                if (stream != null) stream.arrived(packet.data);
                break;
            }
            case AdbPacket.CLSE: {
                AdbServerStream stream = find(packet);
                if (stream == null) break;
                streams.remove(stream.id);
                stream.lost();
                send(new AdbPacket(AdbPacket.CLSE, stream.id, stream.peer));
                break;
            }
            default: // AUTH and STLS: nothing here asks for them.
        }
    }

    private AdbServerStream find(AdbPacket packet) {
        AdbServerStream stream = streams.get(packet.arg1);
        return stream != null && (packet.arg0 == stream.peer || packet.arg0 == 0) ? stream : null;
    }

    private void greet(AdbPacket hello) {
        for (AdbServerStream stream : streams.values()) stream.lost();
        streams.clear();
        boolean old = Integer.compareUnsigned(hello.arg0, AdbPacket.VERSION) < 0;
        maxData = Integer.compareUnsigned(hello.arg1, AdbPacket.MAX_DATA) < 0 ? Math.max(hello.arg1, 1) : AdbPacket.MAX_DATA;
        delayed = features(hello.text()).contains("delayed_ack");
        String banner = "device::ro.product.name=" + system.property("ro.product.name")
            + ";ro.product.model=" + system.property("ro.product.model")
            + ";ro.product.device=" + system.property("ro.product.device")
            + ";features=" + FEATURES;
        checksum = true;
        send(new AdbPacket(AdbPacket.CNXN, AdbPacket.VERSION, AdbPacket.MAX_DATA, banner.getBytes(StandardCharsets.UTF_8)));
        if (!old) checksum = false;
    }

    private static List<String> features(String banner) {
        int at = banner.indexOf("features=");
        if (at < 0) return List.of();
        String list = banner.substring(at + "features=".length());
        int end = list.indexOf(';');
        return Arrays.asList((end < 0 ? list : list.substring(0, end)).split(","));
    }

    private void open(AdbPacket packet) {
        int peer = packet.arg0;
        // The window belongs to delayed_ack: with it there must be one, without it none.
        if (peer == 0 || delayed != (packet.arg1 != 0)) {
            send(new AdbPacket(AdbPacket.CLSE, 0, peer));
            return;
        }
        String name = packet.text();
        AdbServerStream stream = new AdbServerStream(this, ++lastId, peer, maxData, delayed, packet.arg1 & 0xffffffffL);
        Thread thread = new Thread(() -> serve(name, stream), "adb " + stream.id);
        thread.setDaemon(true);
        working.add(thread);
        thread.start();
    }

    private void serve(String name, AdbServerStream stream) {
        try {
            AdbServerServices.Service service;
            try {
                service = services.open(name);
            } catch (IOException | RuntimeException refused) {
                send(new AdbPacket(AdbPacket.CLSE, 0, stream.peer));
                return;
            }
            streams.put(stream.id, stream);
            synchronized (line) {
                // The connection ended while the service was being opened: nobody would tell this stream.
                if (ended) stream.lost();
            }
            send(stream.okay(AdbServerStream.GRANT));
            try {
                service.run(stream);
            } catch (IOException | InterruptedException over) {
                // The other side left, or the server ends.
            } finally {
                stream.finish();
            }
        } finally {
            working.remove(Thread.currentThread());
        }
    }

    // ------------------------------------------------------------------ what goes out

    /** Goes out before all data. */
    void send(AdbPacket packet) {
        synchronized (line) {
            if (ended) return;
            first.add(packet);
            line.notifyAll();
        }
    }

    /** This stream has something to send; its turn comes after the others that wait. */
    void ready(AdbServerStream stream) {
        synchronized (line) {
            if (ended) return;
            ready.add(stream);
            line.notifyAll();
        }
    }

    private void write() {
        try {
            while (true) {
                AdbPacket packet;
                AdbServerStream stream = null;
                synchronized (line) {
                    while (first.isEmpty() && ready.isEmpty() && !ended) line.wait();
                    if (ended) return;
                    packet = first.poll();
                    if (packet == null) stream = ready.poll();
                }
                if (stream != null) {
                    packet = stream.next();
                    if (packet == null) continue;
                    if (packet.command == AdbPacket.CLSE) streams.remove(stream.id);
                }
                packet.write(out, checksum || packet.command == AdbPacket.CNXN);
            }
        } catch (IOException | InterruptedException broken) {
            // Wakes the reader, which ends the server.
            close(in);
        }
    }

    // ------------------------------------------------------------------ small things the services share

    static Thread daemon(String name, Runnable work) {
        Thread thread = new Thread(work, name);
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    static void close(AutoCloseable what) {
        try {
            if (what != null) what.close();
        } catch (Exception already) {
            // Closing is all that was wanted.
        }
    }
}
