// THROWAWAY: the meeting server and one PC of the company for the dark phone, on the runner's port 8126 (10.0.2.2 on the emulator).
// The PC is online, takes the phone's channel and answers every call with {ok: true}. A line each 30 s says whether the phone holds.
// RigRelay <port> [<control port>]: the driver's words there, one a connection – "pc off|on" (the PC leaves the server, or is back),
// "server off|on" (nothing answers at the port any more, or again).
package com.teydralab.autark.android.relay;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.TreeMap;

final class RigRelay {
    private static RigMeeting.Pc pc;
    private static RigMeeting server;
    private static int port;

    public static void main(String[] args) throws Exception {
        pc = new RigMeeting.Pc(Crypto.sha256(Crypto.utf8("hey-dark rig pc")));
        port = Integer.parseInt(args[0]);
        told("server on");
        System.out.println(System.currentTimeMillis() + " up, PC " + pc.fp);
        if (args.length > 1) {
            ServerSocket control = new ServerSocket(Integer.parseInt(args[1]), 5, InetAddress.getByName("127.0.0.1"));
            Thread driver = new Thread(() -> control(control), "control");
            driver.setDaemon(true);
            driver.start();
        }
        for (;;) {
            Thread.sleep(30_000);
            state();
        }
    }

    private static synchronized void state() {
        int phones = server == null ? -1 : server.beat();
        TreeMap<String, Integer> asked = new TreeMap<>();
        for (var call = pc.calls.poll(); call != null; call = pc.calls.poll()) asked.merge("call " + call.get("method"), 1, Integer::sum);
        for (var frame = pc.frames.poll(); frame != null; frame = pc.frames.poll()) asked.merge("frame " + frame.get("t"), 1, Integer::sum);
        System.out.println(System.currentTimeMillis() + (server == null ? " no server" : " phones " + phones + ", registered " + server.registered + ", replaced " + server.replaced)
                + ", channels " + pc.channels + ", asked " + asked);
    }

    private static synchronized String told(String words) throws IOException {
        switch (words) {
            case "server on" -> { if (server == null) { server = new RigMeeting(port); server.online(pc); } }
            case "server off" -> { if (server != null) { server.close(); server = null; } }
            case "pc on" -> server.online(pc);
            case "pc off" -> server.offline(pc);
            default -> { return "what? " + words; }
        }
        System.out.println(System.currentTimeMillis() + " DRIVER " + words);
        return "ok";
    }

    private static void control(ServerSocket control) {
        for (;;) {
            try (Socket one = control.accept()) {
                String words = new BufferedReader(new InputStreamReader(one.getInputStream(), StandardCharsets.UTF_8)).readLine();
                String said;
                try { said = told(String.valueOf(words).trim()); } catch (IOException | RuntimeException wrong) { said = "failed: " + wrong; }
                one.getOutputStream().write((said + "\n").getBytes(StandardCharsets.UTF_8));
            } catch (IOException next) { /* the driver left */ }
        }
    }
}
