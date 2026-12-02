// Owns: where UseLink sends a step's result, also once Forget began – the real UseLink, StepThread, StepDeadline,
// StepOrder and WebSocketClient against a WebSocket server on 127.0.0.1; Android and the accessibility service are stubs (stubs/).
// Never: Android itself, the local entrance, the relay or the PC.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import com.teydralab.autark.android.AppNotices;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

public final class UseLinkReplyTest {
    private static final AtomicInteger NOTICES = new AtomicInteger();
    private static int checks;
    private static int failed;

    public static void main(String[] args) throws Exception {
        sameSocket();
        socketChange();
        noSocket();
        stopBeforeClose();
        stopWhileRunning();
        otherPairing();
        forgetUnanswered();
        forgetRefused();
        forgetOthers();
        if (failed > 0) throw new AssertionError("UseLink replies: " + failed + " of " + checks + " checks failed");
        System.out.println("UseLink replies: all " + checks + " checks passed");
    }

    private static void sameSocket() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "fast");
            until("an answer", () -> !a.replies.isEmpty());
            check(a.replies.equals(List.of("pu_1=fast")), "a step answers on its own socket", a.replies);
            link.stop();
        }
    }

    private static void socketChange() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            a.request("dev_1", "pu_2", "queued");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            heard(a); // pu_2 came before this notice: it waits behind pu_1
            a.socket.close();
            Conn b = pc.next();
            heard(b);
            UseService.RELEASE.release();
            await(b.attached, "attach on the new socket"); // the step thread attaches after both steps
            check(b.replies.equals(List.of("pu_1=hold")), "a step that ran through a socket change answers once on the new socket", b.replies);
            check(UseService.BEGUN.equals(List.of("hold")), "a step still waiting on the old socket never starts", UseService.BEGUN);
            int before = b.replies.size();
            b.request("dev_1", "pu_3", "fast");
            until("an answer on the new socket", () -> b.replies.contains("pu_3=fast"));
            check(b.replies.size() == before + 1 && a.replies.isEmpty(), "neither old step is answered again, or on the old socket", b.replies);
            link.stop();
        }
    }

    private static void noSocket() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            CountDownLatch closed = new CountDownLatch(1);
            link.listen(new UseLink.Events() {
                @Override public void event(String name, Map<String, Object> data) { }
                @Override public void closed() { closed.countDown(); }
            });
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            CountDownLatch open = new CountDownLatch(1);
            pc.open = open; // the next upgrade waits
            a.socket.close();
            await(closed, "the socket's end");
            UseService.RELEASE.release();
            until("the step's end", () -> UseService.ENDED.contains("hold"));
            pause(500);
            open.countDown();
            Conn b = pc.attached();
            check(a.replies.isEmpty() && b.replies.isEmpty(), "a step that ends without a socket is not answered later", b.replies);
            link.stop();
        }
    }

    /** The step ends after stop() set its flag and before it closes the socket. */
    private static void stopBeforeClose() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            a.socket.close();
            Conn b = pc.next();
            heard(b);
            UseService.onDrop = () -> {
                UseService.RELEASE.release();
                until("the step's end", () -> UseService.ENDED.contains("hold"));
                pause(500);
            };
            link.stop();
            await(b.ended, "the new socket's end");
            check(a.replies.isEmpty() && b.replies.isEmpty(), "after a socket change, nothing goes out once stop() began", b.replies);
        }
    }

    private static void stopWhileRunning() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            link.stop();
            await(a.ended, "the socket's end");
            UseService.RELEASE.release();
            pause(2_500); // longer than the first backoff
            check(a.replies.isEmpty() && pc.conns.isEmpty(), "stop() during a step: no answer and no new socket", a.replies);
        }
    }

    private static void otherPairing() throws Exception {
        try (Entrance one = new Entrance(); Entrance two = new Entrance()) {
            UseLink first = phone(one, "dev_1");
            Conn a = one.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            UseLink second = start(two, "dev_2");
            Conn other = two.attached();
            a.socket.close();
            Conn b = one.next();
            heard(b);
            UseService.RELEASE.release();
            await(b.attached, "attach on the new socket");
            other.request("dev_2", "pu_9", "fast");
            until("the other pairing's answer", () -> other.replies.contains("pu_9=fast"));
            check(other.replies.equals(List.of("pu_9=fast")), "another pairing never gets the result", other.replies);
            first.stop();
            second.stop();
        }
    }

    /** Konrad: from the start of Forget on, no result of this pairing goes out – here the PC never answers, and the
     *  socket changes before stop(). */
    private static void forgetUnanswered() throws Exception {
        try (Entrance pc = new Entrance()) {
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            FutureTask<Boolean> forget = forget(link);
            until("phone.forget", () -> a.methods.contains("phone.forget"));
            a.socket.close();
            Conn b = pc.next();
            heard(b);
            UseService.RELEASE.release();
            await(b.attached, "attach on the new socket");
            check(a.replies.isEmpty() && b.replies.isEmpty(), "after Forget began, a step that ends answers on no socket", b.replies);
            check(!forget.get(10, TimeUnit.SECONDS), "a Forget the PC did not answer is not confirmed", true);
            link.stop();
        }
    }

    private static void forgetRefused() throws Exception {
        try (Entrance pc = new Entrance()) {
            pc.refuseForget = true;
            UseLink link = phone(pc, "dev_1");
            Conn a = pc.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            check(!forget(link).get(10, TimeUnit.SECONDS), "a Forget the PC refused is not confirmed", true);
            UseService.RELEASE.release();
            until("the step's end", () -> UseService.ENDED.contains("hold"));
            pause(500);
            check(a.replies.isEmpty(), "a refused Forget still keeps the result back", a.replies);
            link.stop();
        }
    }

    /** Forget ends one pairing only: another company's link and a new pairing through the same entrance still answer. */
    private static void forgetOthers() throws Exception {
        try (Entrance one = new Entrance(); Entrance two = new Entrance()) {
            UseLink first = phone(one, "dev_1");
            Conn a = one.attached();
            UseLink second = start(two, "dev_2");
            Conn other = two.attached();
            a.request("dev_1", "pu_1", "hold");
            until("the running step", () -> UseService.BEGUN.contains("hold"));
            FutureTask<Boolean> forget = forget(first);
            until("phone.forget", () -> a.methods.contains("phone.forget"));
            other.request("dev_2", "pu_2", "fast");
            until("the other company's answer", () -> other.replies.contains("pu_2=fast"));
            check(other.replies.equals(List.of("pu_2=fast")), "another company still answers while one is forgotten", other.replies);
            first.stop(); // the local Forget
            forget.get(10, TimeUnit.SECONDS);
            UseLink again = start(one, "dev_3");
            Conn c = one.attached();
            c.request("dev_3", "pu_3", "fast");
            until("the new pairing's answer", () -> c.replies.contains("pu_3=fast"));
            check(c.replies.equals(List.of("pu_3=fast")) && a.replies.isEmpty(), "a new pairing answers its own steps, never the forgotten one's", c.replies);
            second.stop();
            again.stop();
        }
    }

    // ---------------------------------------------------------------- the phone

    /** A phone paired with `pc`, with the service stub as new. */
    private static UseLink phone(Entrance pc, String device) {
        UseService.BEGUN.clear();
        UseService.ENDED.clear();
        UseService.RELEASE.drainPermits();
        UseService.onDrop = () -> { };
        return start(pc, device);
    }

    private static UseLink start(Entrance pc, String device) {
        UseLink link = new UseLink(new Context(), "http://127.0.0.1:" + pc.server.getLocalPort(), "gate", "token", device, new byte[32], (pcs) -> { });
        link.start();
        return link;
    }

    /** forgetHere() on a thread of its own, as CompanyLink.forgetOnPc asks it. */
    private static FutureTask<Boolean> forget(UseLink link) {
        FutureTask<Boolean> task = new FutureTask<>(() -> link.forgetHere(1_000));
        daemon(task);
        return task;
    }

    /** UseLink hears frames only on its current socket, in order: once it passed on a notice, `conn` is that socket, and
     *  a request sent there earlier, while it already was, has been taken. */
    private static void heard(Conn conn) {
        String id = "n" + NOTICES.incrementAndGet();
        until("a notice on the current socket", () -> {
            conn.send(Json.map("event", "notify", "data", Json.map("id", id)));
            return AppNotices.HEARD.contains(id);
        });
    }

    // ---------------------------------------------------------------- the PC's side

    private static final class Entrance implements AutoCloseable {
        final ServerSocket server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        final LinkedBlockingQueue<Conn> conns = new LinkedBlockingQueue<>();
        /** An upgrade is answered once this is down. */
        volatile CountDownLatch open = new CountDownLatch(0);
        /** phone.forget gets an error; else no answer. */
        volatile boolean refuseForget;

        Entrance() throws IOException {
            daemon(() -> {
                try { while (true) { Socket socket = server.accept(); daemon(() -> serve(socket)); } }
                catch (IOException closed) { /* the test is over */ }
            });
        }

        Conn next() throws InterruptedException {
            Conn conn = conns.poll(10, TimeUnit.SECONDS);
            if (conn == null) throw new AssertionError("The phone did not connect");
            return conn;
        }

        Conn attached() throws InterruptedException {
            Conn conn = next();
            await(conn.attached, "attach");
            return conn;
        }

        private void serve(Socket socket) {
            try {
                DataInputStream in = new DataInputStream(socket.getInputStream());
                StringBuilder head = new StringBuilder();
                while (head.indexOf("\r\n\r\n") < 0) head.append((char) in.readUnsignedByte());
                String key = "";
                for (String line : head.toString().split("\r\n")) if (line.startsWith("Sec-WebSocket-Key: ")) key = line.substring(19);
                byte[] hash = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
                open.await();
                socket.getOutputStream().write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "
                        + Crypto.b64urlStd(hash) + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                Conn conn = new Conn(socket, refuseForget);
                conns.add(conn);
                conn.read(in);
            } catch (Exception closed) { /* this socket is over */ }
        }

        @Override public void close() throws IOException { server.close(); }
    }

    private static final class Conn {
        final Socket socket;
        /** Every phoneUse.reply on this socket, in order: "id=result". */
        final List<String> replies = new CopyOnWriteArrayList<>();
        final CountDownLatch attached = new CountDownLatch(1);
        final CountDownLatch ended = new CountDownLatch(1);
        /** Every method the phone called on this socket, in order. */
        final List<String> methods = new CopyOnWriteArrayList<>();
        private final boolean refuseForget;

        Conn(Socket socket, boolean refuseForget) { this.socket = socket; this.refuseForget = refuseForget; }

        void request(String device, String id, String op) {
            send(Json.map("event", "phoneUse.request", "data", Json.map("deviceId", device, "id", id, "op", op, "args", Json.map(), "job", "job_1")));
        }

        /** One unmasked text frame (the test's frames stay under 64 KiB). */
        synchronized void send(Map<String, Object> frame) {
            byte[] text = Json.write(frame).getBytes(StandardCharsets.UTF_8);
            try {
                OutputStream out = socket.getOutputStream();
                out.write(0x81);
                if (text.length < 126) out.write(text.length);
                else { out.write(126); out.write(text.length >>> 8); out.write(text.length & 0xff); }
                out.write(text);
                out.flush();
            } catch (IOException error) { throw new UncheckedIOException(error); }
        }

        void read(DataInputStream in) throws IOException {
            try {
                while (true) {
                    int opcode = in.readUnsignedByte() & 0x0f;
                    int length = in.readUnsignedByte() & 0x7f;
                    if (length == 126) length = in.readUnsignedShort();
                    byte[] mask = new byte[4];
                    in.readFully(mask);
                    byte[] text = new byte[length];
                    in.readFully(text);
                    for (int i = 0; i < length; i++) text[i] ^= mask[i & 3];
                    if (opcode == 0x8) return;
                    if (opcode == 0x1) take(Json.object(new String(text, StandardCharsets.UTF_8)));
                }
            } finally {
                ended.countDown();
                socket.close();
            }
        }

        private void take(Map<String, Object> frame) {
            if (frame.get("method") instanceof String) methods.add((String) frame.get("method"));
            if ("phone.forget".equals(frame.get("method")) && refuseForget)
                send(Json.map("id", Json.num(frame, "id", -1), "error", Json.map("code", "forbidden", "message", "Not now.")));
            if ("phoneUse.attach".equals(frame.get("method"))) attached.countDown();
            if (!"phoneUse.reply".equals(frame.get("method"))) return;
            Map<?, ?> reply = (Map<?, ?>) frame.get("params");
            replies.add(reply.get("id") + "=" + reply.get("result"));
        }
    }

    // ---------------------------------------------------------------- helpers

    private static void daemon(Runnable work) {
        Thread thread = new Thread(work, "use-link-test");
        thread.setDaemon(true);
        thread.start();
    }

    private static void await(CountDownLatch latch, String what) throws InterruptedException {
        if (!latch.await(10, TimeUnit.SECONDS)) throw new AssertionError("Waited 10 s for " + what);
    }

    private static void until(String what, BooleanSupplier ready) {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!ready.getAsBoolean()) {
            if (System.nanoTime() > end) throw new AssertionError("Waited 10 s for " + what);
            pause(10);
        }
    }

    private static void pause(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException error) { throw new IllegalStateException(error); }
    }

    /** Every check is reported, so a run shows which ones hold. */
    private static void check(boolean ok, String what, Object got) {
        checks++;
        if (!ok) failed++;
        System.out.println((ok ? "ok: " : "FAILED: ") + what + (ok ? "" : "; got " + got));
    }
}
