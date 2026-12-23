// THROWAWAY: the meeting server and one PC of the company for the dark phone, on the runner's port 8126 (10.0.2.2 on the emulator).
// The PC is online, takes the phone's channel and answers every call with {ok: true}. A line each 30 s says whether the phone holds.
package com.teydralab.autark.android.relay;

import java.util.TreeMap;

final class RigRelay {
    public static void main(String[] args) throws Exception {
        RigMeeting.Pc pc = new RigMeeting.Pc(Crypto.sha256(Crypto.utf8("hey-dark rig pc")));
        RigMeeting server = new RigMeeting(Integer.parseInt(args[0]));
        server.online(pc);
        System.out.println(System.currentTimeMillis() + " up, PC " + pc.fp);
        for (;;) {
            Thread.sleep(30_000);
            int phones = server.beat();
            TreeMap<String, Integer> asked = new TreeMap<>();
            for (var call = pc.calls.poll(); call != null; call = pc.calls.poll()) asked.merge("call " + call.get("method"), 1, Integer::sum);
            for (var frame = pc.frames.poll(); frame != null; frame = pc.frames.poll()) asked.merge("frame " + frame.get("t"), 1, Integer::sum);
            System.out.println(System.currentTimeMillis() + " phones " + phones + ", registered " + server.registered + ", replaced " + server.replaced + ", channels " + pc.channels + ", asked " + asked);
        }
    }
}