package com.teydralab.autark.android.shell;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

/**
 * adb's packets and one shell command over them, against written-down bytes: how a packet looks, output spread over packets, errors and exit
 * code, the cap, and what is refused.
 */
public final class AdbWireTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        packet();
        refused();
        asksForTls();
        hungUp();
        command();
        leftovers();
        capped();
        noShell();
        noExit();
        clock();
        System.out.println("AdbWireTest: " + checks + " checks passed");
    }

    private static void packet() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new AdbWire(new ByteArrayInputStream(new byte[0]), out).send(AdbWire.STLS, AdbWire.STLS_VERSION, 0, new byte[] {1, (byte) 0xff});
        byte[] wanted = {'S', 'T', 'L', 'S', 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, ~'S', ~'T', ~'L', ~'S', 1, (byte) 0xff};
        check(Arrays.equals(out.toByteArray(), wanted), "a packet looks different: " + Arrays.toString(out.toByteArray()));
        AdbWire.Packet back = new AdbWire(new ByteArrayInputStream(wanted), out).read();
        check(back.command == AdbWire.STLS && back.first == AdbWire.STLS_VERSION && back.data.length == 2 && back.name().equals("STLS"), "a packet does not come back");
        ByteArrayInputStream more = new ByteArrayInputStream(join(wanted, new byte[] {22, 3}));
        new AdbWire(more, out).read();
        check(more.available() == 2, "reading took bytes that belong to TLS");
    }

    private static void refused() throws Exception {
        byte[] web = "HTTP/1.1 400 Bad Request\r\n\r\n".getBytes(StandardCharsets.US_ASCII);
        byte[] huge = packet(AdbWire.WRTE, 1, 1, new byte[0]);
        huge[15] = 0x7f;
        for (byte[] bytes : new byte[][] {web, huge}) {
            AdbFailure.Kind kind = null;
            try { new AdbWire(new ByteArrayInputStream(bytes), new ByteArrayOutputStream()).read(); } catch (AdbFailure no) { kind = no.kind; }
            check(kind == AdbFailure.Kind.PROTOCOL, "something that is no adb packet was taken");
        }
    }

    private static void asksForTls() throws Exception {
        ByteArrayOutputStream sent = new ByteArrayOutputStream();
        ByteArrayInputStream in = new ByteArrayInputStream(join(packet(AdbWire.STLS, AdbWire.STLS_VERSION, 0, new byte[0]), new byte[] {22, 3}));
        check(new AdbWire(in, sent).asksForTls() && in.available() == 2, "adbd asks for TLS and it is not taken, or bytes of TLS are gone");
        byte[] agreed = packet(AdbWire.STLS, AdbWire.STLS_VERSION, 0, new byte[0]), said = sent.toByteArray();
        check(said.length > agreed.length && Arrays.equals(Arrays.copyOfRange(said, said.length - agreed.length, said.length), agreed), "the client does not agree on TLS");
        AdbFailure.Kind kind = null;
        try { new AdbWire(new ByteArrayInputStream(packet(AdbWire.CNXN, 1, 1, new byte[0])), sent).asksForTls(); } catch (AdbFailure no) { kind = no.kind; }
        check(kind == AdbFailure.Kind.PROTOCOL, "adbd without TLS was taken");
    }

    /** A connection that adbd drops at once: closed with our hello read, or unread (a reset). Silence is neither. */
    private static void hungUp() throws Exception {
        check(!new AdbWire(new ByteArrayInputStream(new byte[0]), new ByteArrayOutputStream()).asksForTls(), "a closed connection counts as an answer");
        try (ServerSocket adbd = new ServerSocket(0, 1, InetAddress.getLoopbackAddress()); Socket client = new Socket(adbd.getInetAddress(), adbd.getLocalPort())) {
            Socket theirs = adbd.accept();
            theirs.setSoLinger(true, 0);
            theirs.close();
            check(!new AdbWire(client.getInputStream(), client.getOutputStream()).asksForTls(), "a reset connection counts as an answer");
        }
        try (ServerSocket adbd = new ServerSocket(0, 1, InetAddress.getLoopbackAddress()); Socket client = new Socket(adbd.getInetAddress(), adbd.getLocalPort()); Socket theirs = adbd.accept()) {
            client.setSoTimeout(50);
            boolean waited = false;
            try { new AdbWire(client.getInputStream(), client.getOutputStream()).asksForTls(); } catch (SocketTimeoutException silent) { waited = true; }
            check(waited, "an adbd that says nothing counts as one that hung up");
        }
    }

    private static void command() throws Exception {
        byte[] out = frame(1, "uid=2000(shell)\n"), err = frame(2, "careful\n"), exit = {3, 1, 0, 0, 0, 7};
        byte[] all = join(out, err, exit);
        for (int cut = 1; cut < all.length; cut++) { // wherever adbd splits it
            ByteArrayOutputStream sent = new ByteArrayOutputStream();
            AdbWire.Answer answer = run(sent, packet(AdbWire.OKAY, 9, 1, new byte[0]), packet(AdbWire.WRTE, 9, 1, Arrays.copyOf(all, cut)),
                packet(AdbWire.WRTE, 9, 1, Arrays.copyOfRange(all, cut, all.length)), packet(AdbWire.CLSE, 9, 1, new byte[0]));
            check(answer.text.equals("uid=2000(shell)\ncareful\n") && answer.exit == 7 && !answer.cut, "split at " + cut + " it reads: " + answer.text);
            if (cut > 1) continue;
            byte[] wanted = join(packet(AdbWire.OPEN, 1, 0, "shell,v2,raw:id\0".getBytes(StandardCharsets.US_ASCII)),
                packet(AdbWire.WRTE, 1, 9, new byte[] {4, 0, 0, 0, 0}), packet(AdbWire.OKAY, 1, 9, new byte[0]), packet(AdbWire.OKAY, 1, 9, new byte[0]),
                packet(AdbWire.CLSE, 1, 9, new byte[0]));
            check(Arrays.equals(sent.toByteArray(), wanted), "the client says something else");
        }
    }

    private static void leftovers() throws Exception {
        AdbWire.Answer answer = run(new ByteArrayOutputStream(), packet(AdbWire.WRTE, 4, 77, frame(1, "old")), packet(AdbWire.CLSE, 4, 77, new byte[0]),
            packet(AdbWire.OKAY, 9, 1, new byte[0]), packet(AdbWire.OKAY, 9, 1, new byte[0]), packet(AdbWire.WRTE, 9, 1, join(frame(1, "new"), new byte[] {3, 1, 0, 0, 0, 0})),
            packet(AdbWire.CLSE, 9, 1, new byte[0]));
        check(answer.text.equals("new") && answer.exit == 0, "an earlier stream's packets got in");
    }

    private static void capped() throws Exception {
        byte[] part = frame(1, "x".repeat(1000 * 1000));
        AdbWire.Answer answer = run(new ByteArrayOutputStream(), packet(AdbWire.OKAY, 9, 1, new byte[0]), packet(AdbWire.WRTE, 9, 1, part), packet(AdbWire.WRTE, 9, 1, part),
            packet(AdbWire.WRTE, 9, 1, new byte[] {3, 1, 0, 0, 0, 0}), packet(AdbWire.CLSE, 9, 1, new byte[0]));
        check(answer.cut && answer.text.length() == AdbWire.KEPT && answer.exit == 0, "too much output is not cut at the cap");
    }

    private static void noShell() throws Exception {
        check(kind(packet(AdbWire.CLSE, 0, 1, new byte[0])) == AdbFailure.Kind.PROTOCOL, "a refused stream is not told");
    }

    private static void noExit() throws Exception {
        check(kind(packet(AdbWire.OKAY, 9, 1, new byte[0]), packet(AdbWire.WRTE, 9, 1, frame(1, "half")), packet(AdbWire.CLSE, 9, 1, new byte[0])) == AdbFailure.Kind.PROTOCOL,
            "a shell that ends without an exit code passes as success");
    }

    private static void clock() throws Exception {
        int[] asked = new int[1];
        boolean stopped = false;
        AdbWire wire = new AdbWire(new ByteArrayInputStream(packet(AdbWire.OKAY, 9, 1, new byte[0])), new ByteArrayOutputStream());
        try {
            wire.run("sleep 9", () -> { if (++asked[0] == 2) throw new IOException("late"); });
        } catch (IOException late) {
            stopped = late.getMessage().equals("late");
        }
        check(stopped, "the clock cannot end a command");
    }

    private static AdbFailure.Kind kind(byte[]... packets) throws IOException {
        try { run(new ByteArrayOutputStream(), packets); return null; } catch (AdbFailure failed) { return failed.kind; }
    }

    private static AdbWire.Answer run(ByteArrayOutputStream sent, byte[]... packets) throws IOException {
        return new AdbWire(new ByteArrayInputStream(join(packets)), sent).run("id", () -> { });
    }

    private static byte[] packet(int command, int first, int second, byte[] data) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        new AdbWire(new ByteArrayInputStream(new byte[0]), out).send(command, first, second, data);
        return out.toByteArray();
    }

    private static byte[] frame(int id, String text) {
        byte[] data = text.getBytes(StandardCharsets.US_ASCII);
        int n = data.length;
        return join(new byte[] {(byte) id, (byte) n, (byte) (n >> 8), (byte) (n >> 16), (byte) (n >> 24)}, data);
    }

    private static byte[] join(byte[]... parts) {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] part : parts) all.write(part, 0, part.length);
        return all.toByteArray();
    }

    private static void check(boolean right, String wrong) {
        if (!right) throw new AssertionError(wrong);
        checks++;
    }
}
