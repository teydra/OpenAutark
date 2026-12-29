// Owns: what the app's own page asks of My ID and what it hears back (the page's side: ui/shell/my-id/door.ts).
// Page → app {t:'myId', id, call, params?}. App → page {t:'myId', id, result} or {t:'myId', id, error}; {t:'myId.updated'} when there is
// something new; {t:'myId.show'} once after a tap on the notice that a new device asks.
// Friends (29.12.2026; FriendDesk has the calls and the events, shared/model/friends.ts the shapes): the calls of FRIENDS and friendScan,
// the camera for a friend's code; {t:'myId.friends' | 'myId.friendLine' | 'myId.friendCall', …} as they happen; {t:'myId.friendShow', id?}
// once after a tap on a friend's notice, without `id` for somebody who asks.
// - Every call gets one answer, in time, and only the page that asked gets it. A page that is loaded again asks anew.
// - What signs with the person's key, or asks to join, needs the person's own press (OwnPress). A call that is not one, or brings something
//   else than it may, does nothing and uses no press.
// - A friend gets no device, no company and no right, so their calls need no press; but no agent makes or ends a friendship, and on another
//   screen than the phone's own the page hears nothing of friends.
// - Digits stand in the answers and in myId.friends, and only on the phone's own screen. No text in here goes into a log.
// Never: a rule of My ID (MyIdService), Android (Here). On the page's thread, except where it says otherwise.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Qr;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.function.Predicate;

public final class PersonPage {
    /** The phone around the page. */
    public interface Here {
        /** Milliseconds since the phone started. */
        long now();
        /** Only what the person just entered on this phone's own pad. */
        boolean matches(String name, Map<String, Object> params);
        /** When an agent last did something on this phone, on the same clock; 0: never. */
        long acted();
        /** The page stands on another screen than the phone's own. */
        boolean aside();
        /** A screen reader is on: Android gives its touches, not the person's. */
        boolean reader();
        /** Opens the camera over the page. Null: it is open. Otherwise why not. */
        String camera(Scan scan);
        void cameraOff();
        /** Whether this code belongs to a company. */
        boolean ofCompany(String code);
        /** The QR code of `text` as data:image/…; on My ID's thread. */
        String picture(String text);
        /** Whether digits stand on the page, for somebody who types them elsewhere. */
        void digits(boolean shown);
        /** The page of a phone without a company: {name?} of the person who uses it. Null: the page is a company's. */
        Map<String, Object> home();
        /** My ID confirms that this home belongs to a linked user. */
        default void linkedUser() {}
        /** Sets up the person who uses this phone, on such a page alone. Null: done. Otherwise why not. */
        String newUser(String name, String picture);
    }

    /** The page waits 30 seconds, and ten minutes for the camera (door.ts). */
    static final long ANSWER_MS = 25_000, SCAN_MS = 10 * 60_000 - 5_000;

    static final String WRONG = "That did not work. Please try again.";
    static final String LATE = "That took too long. Please try again.";
    static final String CHECKS = "Still checking. This can take a few minutes.";
    static final String OFF = "My ID is not available right now. Please try again in a moment.";
    static final String AGENT = "An agent is using this phone right now. Stop it, then press again.";
    static final String NOT_YOU = "Autark could not tell that this was you. Tap the screen with your finger, then try again.";
    static final String READER = "A screen reader is on, so Autark can't tell that it is you. Turn it off for a moment, then try again.";
    static final String CAMERA_OPEN = "The camera is open already.";
    static final String COMPANY_CODE = "This code belongs to a company. Open My ID on your other device and scan the code there.";
    static final String OTHER_CODE = "This is not the QR code of a My ID.";
    static final String FRIEND_CODE = "This is the code of a friend. Scan it under People.";
    static final String DEVICE_CODE = "This code adds a device, not a friend. Ask for the code under People.";
    static final String NO_FRIEND_CODE = "This is no code of a friend.";
    static final String OTHER_LINK = "This is not the link of a My ID. Copy it again on your other device.";
    /** A company's page asked for what only the page without a company may. */
    static final String NOT_HERE = "not here";

    private static final Map<String, List<String>> TAKES = new HashMap<>();
    static {
        TAKES.put("get", Collections.singletonList("four"));
        TAKES.put("first", Collections.singletonList("instead"));
        TAKES.put("connect", Arrays.asList("number", "url", "instead")); // one of the two; an older code comes from this phone's camera only
        TAKES.put("again", Collections.emptyList());
        TAKES.put("cancel", Collections.singletonList("waiting"));
        TAKES.put("qr", Collections.singletonList("size"));
        TAKES.put("qrClosed", Collections.emptyList());
        TAKES.put("falls", Collections.singletonList("key"));
        TAKES.put("remove", Arrays.asList("key", "asked", "mine"));
        TAKES.put("enter", Arrays.asList("digits", "group"));
        TAKES.put("own", Arrays.asList("id", "yes"));
        TAKES.put("link", Collections.emptyList());
        TAKES.put("decline", Collections.emptyList());
        TAKES.put("scan", Collections.singletonList("instead"));
        TAKES.put("newUser", Arrays.asList("name", "picture"));
        TAKES.put("companies", Collections.emptyList());
        TAKES.put("load", Collections.singletonList("key"));
        TAKES.put("loading", Collections.singletonList("key"));
        TAKES.put("make", Collections.singletonList("name"));
        TAKES.put("making", Collections.emptyList());
        TAKES.put("friends", Collections.emptyList());
        TAKES.put("friendAdd", Arrays.asList("number", "url")); // one of the two
        TAKES.put("friendStop", Collections.emptyList());
        TAKES.put("friendEnter", Collections.singletonList("digits"));
        TAKES.put("friendNo", Collections.emptyList());
        TAKES.put("friendTap", Arrays.asList("id", "yes"));
        TAKES.put("friendCode", Collections.emptyList());
        TAKES.put("friendCodeOff", Collections.emptyList());
        TAKES.put("friendChat", Arrays.asList("id", "before"));
        TAKES.put("friendSend", Arrays.asList("id", "line", "text"));
        TAKES.put("friendRead", Collections.singletonList("id"));
        TAKES.put("friendRemove", Collections.singletonList("id"));
        TAKES.put("friendCall", Arrays.asList("id", "call", "do", "sdp", "why", "to"));
        TAKES.put("friendScan", Collections.emptyList());
    }
    /** What makes or ends a friendship. */
    private static final Set<String> BEFRIENDS = new HashSet<>(Arrays.asList("friendAdd", "friendEnter", "friendTap", "friendCode", "friendRemove", "friendScan"));
    private static final Set<String> MAY_MISS = new HashSet<>(Arrays.asList("instead", "waiting", "picture", "four", "number", "url", "before", "sdp", "why", "to"));
    private static final Set<String> PRESSED = new HashSet<>(Arrays.asList("first", "connect", "again", "remove", "enter", "own", "link", "decline", "scan", "newUser", "load", "make"));

    /** The person's presses; whoever sees the touches tells it. */
    public final OwnPress press = new OwnPress();

    private final Here here;
    private final Predicate<Consumer<MyIdService>> door;
    private final Executor screen;
    private final Timers timers;
    private final AtomicBoolean news = new AtomicBoolean();
    private Open open;
    private Scan scan;
    /** The notice was tapped, and no page has heard of it yet. */
    private boolean shows;
    /** The same for a friend's notice: that friend, "" for somebody who asks; null: none. */
    private String friend;

    private static final class Open {
        final Consumer<String> send;
        final Map<String, Call> calls = new HashMap<>();
        /** The page shows the QR code. */
        boolean code;
        /** The page shows the code for a friend. */
        boolean friendCode;
        /** Digits that stand on the page: of this phone's request to join, and for a friend. */
        boolean joins, befriends;
        /** This page's own My ID was begun, or is about to be: once for each page, whatever came of it. */
        volatile boolean begun;
        Open(Consumer<String> send) { this.send = send; }
        void send(Map<String, Object> message) { send.accept(Json.write(message)); }
    }

    /** `door`: Start::with. `screen` and `timers` run on the page's thread. */
    public PersonPage(Here here, Predicate<Consumer<MyIdService>> door, Executor screen, Timers timers) {
        this.here = here;
        this.door = door;
        this.screen = screen;
        this.timers = timers;
    }

    /** Whether My ID runs on this phone: only then does the page show it. */
    public boolean runs() { return door.test(service -> {}); }

    /** The app's own page stands and hears `send`; the one before it hears nothing more. */
    public void opened(Consumer<String> send) {
        closed();
        open = new Open(send);
        shown();
    }

    /** The page is gone. This phone's request to join goes on: the next page shows the same digits. */
    public void closed() {
        press.away();
        Open was = open;
        open = null;
        if (was == null) return;
        for (Call call : new ArrayList<>(was.calls.values())) call.end(null, null);
        cameraEnds();
        if (was.code) door.test(MyIdService::codeClosed);
        if (was.friendCode) door.test(my -> my.friend("friendCodeOff", Collections.emptyMap(), NOBODY));
        here.digits(false);
    }

    /** From any thread. Many at once are one for the page. */
    public void updated() {
        if (!news.getAndSet(true)) screen.execute(() -> {
            news.set(false);
            if (open != null) open.send(Json.map("t", "myId.updated"));
        });
    }

    /** What friends do, from any thread (FriendDesk). */
    public void friends(Map<String, Object> event) {
        screen.execute(() -> {
            if (open == null || here.aside()) return;
            open.send(event);
            if (event.get("state") instanceof Map) digits((Map<?, ?>) event.get("state"));
        });
    }

    /** The person tapped a friend's notice; `id` null: the one that somebody asks. */
    public void friendShow(String id) {
        friend = id == null ? "" : id;
        shown();
    }

    /** The person tapped the notice that a new device asks: the page opens it once, also one that is still loading. */
    public void show() {
        shows = true;
        shown();
    }

    /** The page that is open has said its first word (NativePort.heard). Until then it may have missed its port, and gets another one. */
    public void answered() {
        hears = open;
        shown();
    }

    private Open hears;

    private void shown() {
        if (open == null || hears != open) return;
        if (shows) open.send(Json.map("t", "myId.show"));
        shows = false;
        if (friend != null) open.send(friend.isEmpty() ? Json.map("t", "myId.friendShow") : Json.map("t", "myId.friendShow", "id", friend));
        friend = null;
    }

    /** The screen stays on while somebody reads digits from it. */
    private void digits(Map<?, ?> stands) {
        boolean friends = stands.containsKey("friends");
        Object asks = stands.get(friends ? "adding" : "joining");
        boolean shown = asks instanceof Map && ((Map<?, ?>) asks).get("digits") != null;
        if (friends) open.befriends = shown; else open.joins = shown;
        here.digits(open.joins || open.befriends);
    }

    private static final MyIdService.Answer NOBODY = new MyIdService.Answer() {
        @Override public void is(Map<String, Object> done) {}
        @Override public void no(PersonError why) {}
    };

    /** One message of the page that is open: {t:'myId', …}. */
    public void heard(String text) {
        Map<String, Object> in;
        try { in = Json.object(text); } catch (IllegalArgumentException none) { return; }
        String id = Json.str(in, "id"), name = Json.str(in, "call");
        if (open == null || id == null || id.isEmpty() || id.length() > 64 || open.calls.containsKey(id)) return;
        boolean scans = "scan".equals(name) || "friendScan".equals(name);
        Call call = new Call(open, id, scans ? SCAN_MS : ANSWER_MS, "enter".equals(name) ? CHECKS : LATE);
        Map<String, Object> params = params(name, in.get("params"));
        String no = params == null ? WRONG : scans && scan != null ? CAMERA_OPEN : refusal(name, params);
        if (no != null) call.end("error", no); else run(name, params, call);
    }

    /** Null: this is no call, or not what it may bring. */
    @SuppressWarnings("unchecked")
    private static Map<String, Object> params(String call, Object given) {
        List<String> takes = call == null ? null : TAKES.get(call);
        if (takes == null || given != null && !(given instanceof Map)) return null;
        Map<String, Object> params = given == null ? Collections.emptyMap() : (Map<String, Object>) given;
        for (Map.Entry<String, Object> one : params.entrySet()) if (!takes.contains(one.getKey()) || !fits(one.getKey(), one.getValue())) return null;
        for (String name : takes) if (!params.containsKey(name) && !MAY_MISS.contains(name)) return null;
        if (("connect".equals(call) || "friendAdd".equals(call)) && params.containsKey("number") == params.containsKey("url")) return null;
        return params;
    }

    /** As the PC takes them (desktop runtime/rpc/handlers/my-id.ts). */
    private static boolean fits(String name, Object value) {
        switch (name) {
            case "instead": case "four": case "yes": return value instanceof Boolean;
            case "size": return "small".equals(value) || "large".equals(value);
            case "number": return text(value, 40);
            case "digits": return text(value, 10);
            case "group": case "waiting": case "id": case "line": case "before": case "call": case "do": case "why": return text(value, 64);
            case "url": return text(value, 300);
            case "key": case "to": return text(value, 100);
            case "text": return text(value, Friends.TEXT_MAX);
            case "sdp": return text(value, Friends.SDP_MAX);
            case "name": return text(value, 80);
            case "picture": return value instanceof String && FirstUser.isPicture((String) value);
            default:
                if (!(value instanceof List) || ((List<?>) value).size() > 512) return false;
                for (Object key : (List<?>) value) if (!text(key, 100)) return false;
                return true;
        }
    }

    private static boolean text(Object value, int most) { return value instanceof String && !((String) value).isEmpty() && ((String) value).length() <= most; }

    /** Why this may not be done now; null: it may. "Cancel" the page also says by itself, so it needs no press; it lets nobody in. */
    private String refusal(String call, Map<String, Object> params) {
        if ("newUser".equals(call) && here.home() == null) return NOT_HERE;
        long now = here.now(), acted = here.acted();
        if (call.startsWith("friend")) return here.aside() || BEFRIENDS.contains(call) && OwnPress.agent(now, acted, false) ? AGENT : null;
        if ("cancel".equals(call)) return OwnPress.agent(now, acted, here.aside()) ? AGENT : null;
        if (!PRESSED.contains(call)) return null;
        OwnPress.Is is = press.take(now, acted, here.aside());
        if (!here.matches(call, params) && is == OwnPress.Is.OWN) return NOT_YOU;
        return is == OwnPress.Is.OWN ? null : is == OwnPress.Is.AGENT ? AGENT : here.reader() ? READER : NOT_YOU;
    }

    @SuppressWarnings("unchecked")
    private void run(String name, Map<String, Object> params, Call call) {
        boolean digits = !here.aside(), instead = Boolean.TRUE.equals(params.get("instead"));
        String key = Json.str(params, "key");
        switch (name) {
            case "get": {
                boolean older = !Boolean.TRUE.equals(params.get("four"));
                door.test(my -> my.pageIsOlder(older));
                look(digits, call);
                break;
            }
            case "newUser": {
                String no = runs() ? here.newUser(Json.str(params, "name"), Json.str(params, "picture")) : OFF;
                if (no == null) look(digits, call); else call.end("error", no);
                break;
            }
            case "first": ask(call, my -> my.first(instead, call)); break;
            case "connect": {
                String url = Json.str(params, "url");
                if (url != null && !ofThisVersion(url)) call.end("error", OTHER_LINK);
                else ask(call, my -> my.join(Json.str(params, "number"), url, instead, then(my, digits, call)));
                break;
            }
            case "again": ask(call, my -> my.joinAgain(then(my, digits, call))); break;
            case "cancel": ask(call, my -> {
                String waiting = Json.str(params, "waiting");
                if (waiting == null) my.joinCancel(); else my.cancelEntry(waiting);
                my.get(digits, call);
            }); break;
            case "enter": ask(call, my -> my.enter(Json.str(params, "digits"), Json.str(params, "group"), true, call)); break;
            case "own": ask(call, my -> my.own(Json.str(params, "id"), Boolean.TRUE.equals(params.get("yes")), true, call)); break;
            case "link": ask(call, my -> {
                String url = digits ? my.link() : null;
                call.is(url == null ? null : Json.map("url", url));
            }); break;
            case "decline": ask(call, my -> { my.decline(); call.is(Json.map("ok", true)); }); break;
            case "falls": ask(call, my -> call.is(Json.map("falls", my.falls(key)))); break;
            case "remove": ask(call, my -> my.remove(key, (List<String>) params.get("mine"), (List<String>) params.get("asked"), call)); break;
            case "companies": ask(call, my -> call.is(my.companies())); break;
            case "load": ask(call, my -> my.load(key, call)); break;
            case "loading": ask(call, my -> my.loading(key, call)); break;
            case "make": ask(call, my -> my.make(Json.str(params, "name"), call)); break;
            case "making": ask(call, my -> my.making(call)); break;
            case "qr":
                open.code = digits;
                ask(call, my -> call.is(digits ? code(my) : null));
                break;
            case "qrClosed":
                open.code = false;
                ask(call, my -> { my.codeClosed(); call.is(Json.map("ok", true)); });
                break;
            case "friendCode":
                open.friendCode = true;
                ask(call, my -> my.friend(name, params, new MyIdService.Answer() {
                    @Override public void is(Map<String, Object> code) {
                        call.is(Json.map("url", code.get("url"), "qrDataUrl", here.picture((String) code.get("code")), "until", code.get("until")));
                    }
                    @Override public void no(PersonError why) { call.no(why); }
                }));
                break;
            case "scan": case "friendScan":
                scan = new Scan(call, instead, "friendScan".equals(name));
                String no = here.camera(scan);
                if (no == null) break;
                scan = null;
                call.end("error", no);
                break;
            default: // friends
                if ("friendCodeOff".equals(name)) open.friendCode = false;
                ask(call, my -> my.friend(name, params, call));
        }
    }

    /** What stands. A person who uses this phone without a company gets a My ID of their own with it, so that another device can ask to join. */
    private void look(boolean digits, Call call) {
        Open page = open;
        Map<String, Object> home = here.home();
        boolean named = home != null && home.containsKey("name");
        ask(call, my -> my.get(digits, !named || page.begun ? call : new MyIdService.Answer() {
            @Override public void is(Map<String, Object> view) {
                if (page.begun || !"ask".equals(view.get("is")) || view.get("joining") != null) { call.is(view); return; }
                page.begun = true;
                my.first(false, new MyIdService.Answer() {
                    @Override public void is(Map<String, Object> done) { my.get(digits, call); }
                    @Override public void no(PersonError why) { my.get(digits, call); } // the person stays; the page's My ID says what is missing
                });
            }
            @Override public void no(PersonError why) { call.no(why); }
        }));
    }

    /** What stands, with who uses this phone where no company does. */
    private Object withHome(Object answer) {
        if (!(answer instanceof Map) || !((Map<?, ?>) answer).containsKey("is") || ((Map<?, ?>) answer).containsKey("friends")) return answer;
        Map<String, Object> home = here.home();
        if (home == null) return answer;
        if ("in".equals(((Map<?, ?>) answer).get("is"))) here.linkedUser();
        Map<String, Object> all = new LinkedHashMap<>();
        for (Map.Entry<?, ?> one : ((Map<?, ?>) answer).entrySet()) all.put((String) one.getKey(), one.getValue());
        all.put("home", home);
        return all;
    }

    /** The code of a My ID that names a device; one that names a number is an older version's (ScanCode). */
    private static boolean ofThisVersion(String code) {
        Qr qr = Qr.read(code);
        return qr != null && qr.want.equals(ProofV2.DEVICE);
    }
    private static boolean ofFriend(String code) {
        Qr qr = Qr.read(code);
        return qr != null && qr.want.equals(ProofV2.PERSON);
    }

    private Map<String, Object> code(MyIdService my) {
        String url = my.openCode();
        return url == null ? null : Json.map("number", my.number(), "url", url, "qrDataUrl", here.picture(url));
    }

    private void ask(Call call, Consumer<MyIdService> work) {
        boolean runs = door.test(my -> {
            try { work.accept(my); }
            catch (PersonError no) { call.no(no); }
            catch (RuntimeException failed) { call.no(new PersonError("unavailable", WRONG)); }
        });
        if (!runs) call.end("error", OFF);
    }

    /** The page shows what stands after the step. */
    private static MyIdService.Answer then(MyIdService my, boolean digits, Call call) {
        return new MyIdService.Answer() {
            @Override public void is(Map<String, Object> done) { my.get(digits, call); }
            @Override public void no(PersonError why) { call.no(why); }
        };
    }

    private void cameraEnds() {
        if (scan == null) return;
        scan = null;
        here.cameraOff();
    }

    /** One call of one page. My ID answers on its own thread. */
    private final class Call implements MyIdService.Answer {
        private final Open page;
        private final String id;
        private final String late;
        private Object timer;
        private boolean over;

        Call(Open page, String id, long ms, String late) {
            this.page = page;
            this.id = id;
            this.late = late;
            page.calls.put(id, this);
            within(ms);
        }

        void within(long ms) {
            if (timer != null) timers.clear(timer);
            timer = timers.set(() -> {
                if (over) return;
                if (scan != null && scan.call == this) cameraEnds();
                end("error", late);
            }, ms);
        }

        @Override public void is(Map<String, Object> answer) { screen.execute(() -> end("result", answer)); }
        @Override public void no(PersonError why) { screen.execute(() -> end("error", why.getMessage())); }

        /** `what` null: nobody hears it any more. */
        void end(String what, Object answer) {
            if (over) return;
            over = true;
            timers.clear(timer);
            page.calls.remove(id);
            if (what == null) return;
            page.send(Json.map("t", "myId", "id", id, what, withHome(answer)));
            if (page == open && answer instanceof Map && ((Map<?, ?>) answer).containsKey("is")) digits((Map<?, ?>) answer);
        }
    }

    /** The open camera. It asks by itself, to join or to be somebody's friend: what it read never goes to the page. */
    public final class Scan {
        private final Call call;
        private final boolean instead, friend;
        private final long since = here.now();
        private String last;

        private Scan(Call call, boolean instead, boolean friend) {
            this.call = call;
            this.instead = instead;
            this.friend = friend;
        }

        /** It looks for a friend's code, not for one of the person's devices. */
        public boolean forFriend() { return friend; }

        /** Null: the code belongs here. */
        private String wrong(String code) {
            boolean friends = ofFriend(code), device = ofThisVersion(code) || ScanCode.read(code) != null;
            if (friend ? friends : device) return null;
            if (friends) return FRIEND_CODE;
            if (device) return DEVICE_CODE;
            return friend ? NO_FRIEND_CODE : here.ofCompany(code) ? COMPANY_CODE : OTHER_CODE;
        }

        /** Each time the camera reads a code. True: the camera closes. `says` hears a sentence about a code that does not belong here, once each. */
        public boolean read(String code, Consumer<String> says) {
            if (scan != this) return true;
            String wrong = wrong(code);
            if (wrong != null) {
                if (!code.equals(last)) says.accept(wrong);
                last = code;
                return false;
            }
            scan = null;
            long acted = here.acted();
            if (here.aside() || acted != 0 && acted >= since) { call.end("error", AGENT); return true; }
            call.within(ANSWER_MS);
            if (friend) ask(call, my -> my.friend("friendAdd", Json.map("url", code), call));
            else ask(call, my -> my.join(null, code, instead, then(my, true, call)));
            return true;
        }

        /** The person closed the camera. */
        public void closed() {
            if (scan != this) return;
            scan = null;
            call.end("result", null);
        }
    }
}
