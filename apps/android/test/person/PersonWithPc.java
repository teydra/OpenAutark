// The JDK runs the phone service and talks to a local meeting server. The Node driver supplies
// the raw WebRTC data channel and scripts user actions over the same JSON-lines stream.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.RtcEngine;
import com.teydralab.autark.android.relay.RtcMeet;
import com.teydralab.autark.android.relay.RtcPipe;
import com.teydralab.autark.android.relay.find.JoinAir;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;

public class PersonWithPc {
    private static final Phone PHONE = new Phone();
    private static Device device;
    /** The public relays, for a phone that pairs without the server too; the PC dials the same ones. */
    private static JoinAir air;
    /** What a phone that stopped waits for (`enterAndStop`). */
    private static CountDownLatch on = new CountDownLatch(0);

    private static final PrintStream out = new PrintStream(System.out, true, StandardCharsets.UTF_8);
    private static final AtomicInteger next = new AtomicInteger();
    private static final Map<Integer, Channel> channels = new ConcurrentHashMap<>();

    public static void main(String[] args) throws Exception {
        PHONE.clock = System.currentTimeMillis();
        RtcMeet.use((offer, stun, events) -> new Channel(events).start(offer));
        // A command can wait for a direct reply. The reader must still deliver SDP and data to it.
        Executor commands = Executors.newSingleThreadExecutor();
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null;) {
            Map<String, Object> frame = Json.object(line);
            if (frame.containsKey("rtc")) {
                Channel channel = channels.get((int) Json.num(frame, "rtc", 0));
                if (channel != null) channel.receive(frame);
            } else commands.execute(() -> command(frame));
        }
        System.exit(0); // the driver is gone
    }

    private static void command(Map<String, Object> ask) {
        Object answer;
        try { answer = does(ask); }
        catch (PersonError no) { answer = Json.map("no", no.code); }
        catch (Exception | AssertionError broken) { answer = Json.map("broken", String.valueOf(broken)); }
        out.println(Json.write(answer));
    }

    /** The JDK has no Android libwebrtc. Only its raw data channel lives in the driver (with-pc-rtc.mjs). */
    private static final class Channel implements RtcEngine.Peer, RtcPipe.Wire {
        private final int id = next.incrementAndGet();
        private final RtcEngine.Events events;
        private final CompletableFuture<String> local = new CompletableFuture<>();

        Channel(RtcEngine.Events events) { this.events = events; }

        Channel start(String offer) throws IOException {
            channels.put(id, this);
            out.println(Json.write(Json.map("rtc", id, "op", "start", "offer", offer)));
            try {
                local.get(10, TimeUnit.SECONDS);
                return this;
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
                close();
                throw new IOException("Interrupted.");
            } catch (ExecutionException | TimeoutException failed) {
                close();
                throw new IOException("Could not gather ICE.");
            }
        }

        void receive(Map<String, Object> frame) {
            switch (Json.str(frame, "op")) {
                case "local": local.complete(Json.str(frame, "sdp")); break;
                case "open": events.open(Json.str(frame, "label"), this); break;
                case "data": events.message(Base64.getDecoder().decode(Json.str(frame, "data")), Boolean.TRUE.equals(frame.get("text"))); break;
                case "closed":
                    channels.remove(id);
                    local.completeExceptionally(new IOException("Closed."));
                    events.closed();
                    break;
                default: throw new AssertionError("Unexpected RTC event");
            }
        }

        @Override public String sdp() { return local.join(); }
        @Override public void accept(String answer) { out.println(Json.write(Json.map("rtc", id, "op", "answer", "sdp", answer))); }
        @Override public long buffered() { return 0; }
        @Override public boolean send(byte[] data, boolean text) {
            if (!channels.containsKey(id)) return false;
            out.println(Json.write(Json.map("rtc", id, "op", "data", "data", Base64.getEncoder().encodeToString(data), "text", text)));
            return true;
        }
        @Override public void close() {
            if (channels.remove(id) != null) out.println(Json.write(Json.map("rtc", id, "op", "close")));
        }
    }

    private static Object does(Map<String, Object> ask) throws Exception {
        switch (Json.str(ask, "do")) {
            case "start": // the app comes to the front
                device = new Device(PHONE, Json.str(ask, "url"), Joining.Doors.of(() -> air == null ? null : air.pairing), Json.str(ask, "own"), (int) Json.num(ask, "port", 0), texts(ask.get("everybody")).toArray(new String[0]));
                return Json.map("ok", true);
            case "air": air = new JoinAir(); return Json.map("hosts", air.hosts());
            case "end": // and goes
                device.end();
                device = null;
                return Json.map("ok", true);
            case "get": return device.get();
            case "first": return device.asks((service, answer) -> service.first(Boolean.TRUE.equals(ask.get("instead")), answer));
            // What the person does to join, and what the window they look at shows.
            case "join": return device.asks((service, answer) -> service.join(Json.str(ask, "number"), Json.str(ask, "url"), Boolean.TRUE.equals(ask.get("instead")), answer));
            case "again": return device.asks(MyIdService::joinAgain);
            case "digits": return device.asks((service, answer) -> service.get(true, answer));
            case "wake": device.running.with(MyIdService::wake); return Json.map("ok", true);
            case "remove": return device.asks((service, answer) -> service.remove(Json.str(ask, "key"), texts(ask.get("mine")), texts(ask.get("asked")), answer));
            case "look": {
                Look look = PHONE.store.look();
                return Json.map("is", look.is.name(), "me", look.me, "root", look.root, "told", device == null ? null : new ArrayList<Object>(device.parts.notes.read().told.keySet()));
            }
            // The companies of the other devices, and the tap on one.
            case "companies": return device.asks((service, answer) -> answer.is(service.companies()));
            case "load": return device.asks((service, answer) -> service.load(Json.str(ask, "key"), answer));
            case "tap": device.running.with(service -> service.load(Json.str(ask, "key"), new MyIdService.Answer() { // pressed, and nobody waits for the end
                @Override public void is(Map<String, Object> answer) {}
                @Override public void no(PersonError why) {}
            })); return Json.map("ok", true);
            case "loading": return device.asks((service, answer) -> service.loading(Json.str(ask, "key"), answer));
            case "given": {
                com.teydralab.autark.android.relay.PhoneConnection.Paired one = device.given.get(Json.str(ask, "key"));
                return one == null ? Json.map() : Json.map("ref", one.deviceId, "pcs", one.pcs.size(), "member", one.company != null);
            }
            // What the person does to let a new device in.
            case "code": return device.asks((service, answer) -> answer.is(Json.map("text", service.openCode())));
            case "link": return device.asks((service, answer) -> answer.is(Json.map("text", service.link())));
            case "own": return device.asks((service, answer) -> service.own(Json.str(ask, "id"), Boolean.TRUE.equals(ask.get("yes")), true, answer));
            case "enter": return device.asks((service, answer) -> service.enter(Json.str(ask, "digits"), null, true, answer));
            case "decline": device.running.with(MyIdService::decline); return Json.map("ok", true);
            case "enterAndStop": stops(Json.str(ask, "digits")); return Json.map("ok", true);
            case "goOn": on.countDown(); return Json.map("ok", true);
            case "list": return Json.map("entries", Phone.values(PHONE.store.look().list.entries));
            // What the joining will do, step by step; the app rests meanwhile.
            case "speak": PHONE.speak(); return Json.map("ok", true);
            case "release": PHONE.speaker.release(); return Json.map("ok", true);
            case "key": return Json.map("key", PHONE.speaker.newKey());
            case "word": {
                Speaker.JoinWord word = PHONE.speaker.joinBy(Json.str(ask, "root"), Json.str(ask, "by"), Json.str(ask, "join"));
                return word.sig == null ? Json.map("why", word.why.name()) : Json.map("sig", word.sig);
            }
            case "in": {
                Speaker.LetIn in = PHONE.speaker.letIn(Json.str(ask, "key"), Json.str(ask, "join"), Json.str(ask, "sig"));
                return in.entry == null ? Json.map("why", String.valueOf(in.why)) : Json.map("list", Phone.values(PHONE.store.look().list.entries));
            }
            case "joined": return Json.map("is", PHONE.speaker.joined(ask.get("list"), new ArrayList<>()).name());
            default: throw new AssertionError("no such thing to do");
        }
    }

    /** Enters the digits, and My ID stops at the moment when the new device stands in the list and has not heard of it, until "goOn". */
    private static void stops(String digits) throws InterruptedException {
        int before = PHONE.store.look().list.entries.size();
        CountDownLatch there = new CountDownLatch(1), wait = new CountDownLatch(1);
        on = wait;
        device.named = () -> {
            if (there.getCount() == 0 || PHONE.store.look().list.entries.size() == before) return;
            there.countDown();
            try { wait.await(30, TimeUnit.SECONDS); } catch (InterruptedException end) { Thread.currentThread().interrupt(); }
        };
        device.running.with(service -> service.enter(digits, null, true, new MyIdService.Answer() {
            @Override public void is(Map<String, Object> answer) {}
            @Override public void no(PersonError why) {}
        }));
        People.check(there.await(20, TimeUnit.SECONDS), "the new device stands in the list");
    }

    private static List<String> texts(Object given) {
        List<String> texts = new ArrayList<>();
        if (given != null) for (Object one : (List<?>) given) texts.add((String) one);
        return texts;
    }
}
