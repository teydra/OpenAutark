// Owns: host checks of the meetings the open bubble shows (SoonMeetings): meetings.upcoming, the calendar.list fallback, which
// entries, their order and words, and that only the person's tap joins. Never: a device test.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

public final class SoonMeetingsTest {
    private static int assertions;
    private static final long NOW = 1_800_000_000_000L, MIN = 60_000L;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Map<String, Object> event(String title, long start, long end, String url, Object... more) {
        Map<String, Object> event = Json.map("kind", "event", "title", title, "startAt", start, "endAt", end,
                "meeting", url == null ? null : Json.map("joinUrl", url));
        for (int i = 0; i < more.length; i += 2) event.put((String) more[i], more[i + 1]);
        return event;
    }

    private static List<SoonMeetings.Meeting> of(Object... events) {
        return SoonMeetings.of(wire(Json.map("events", new ArrayList<>(Arrays.asList(events)))), NOW);
    }

    /** As it comes from the PC: parsed text, whose numbers are not the ones written here. */
    private static Object wire(Object value) { return Json.parse(Json.write(value)); }

    public static void main(String[] args) throws Exception {
        check(Json.write(SoonMeetings.query(NOW)).equals("{\"from\":" + NOW + ",\"to\":" + (NOW + SoonMeetings.SOON_MS) + "}"), "a quarter of an hour ahead, in whole numbers");

        List<SoonMeetings.Meeting> list = of(
                event("Later", NOW + 10 * MIN, NOW + 40 * MIN, "https://meet.example/b"),
                event("Running", NOW - 5 * MIN, NOW + 25 * MIN, "https://meet.example/a"),
                event("Over", NOW - 30 * MIN, NOW, "https://meet.example/c"),
                event("Too far", NOW + 16 * MIN, NOW + 40 * MIN, "https://meet.example/d"),
                event("No link", NOW + MIN, NOW + 30 * MIN, null),
                event("Plain", NOW + MIN, NOW + 30 * MIN, "http://meet.example/e"),
                event("Day", NOW - MIN, NOW + 30 * MIN, "https://meet.example/f", "allDay", true),
                event("To-do", NOW + MIN, NOW + 30 * MIN, "https://meet.example/g", "kind", "todo"),
                event("No", NOW + MIN, NOW + 30 * MIN, "x", "meeting", Json.map("joinUrl", "https://meet.example/h", "response", "declined")),
                event("Later twice", NOW + 12 * MIN, NOW + 40 * MIN, "https://meet.example/b"));
        check(list.size() == 2 && list.get(0).title.equals("Running") && list.get(1).title.equals("Later"), "the joinable ones, earliest first, one link once");
        check(list.get(1).url.equals("https://meet.example/b"), "its link");
        check(of(event(" ", NOW, NOW + MIN, "https://meet.example/a")).get(0).title.equals("Meeting"), "a nameless one still says what it is");
        Object[] many = new Object[5];
        for (int i = 0; i < many.length; i++) many[i] = event("m" + i, NOW + i * MIN, NOW + 30 * MIN, "https://meet.example/" + i);
        check(of(many).size() == SoonMeetings.MOST, "a few at most");
        check(SoonMeetings.of(null, NOW).isEmpty() && SoonMeetings.of(Json.map("events", "?"), NOW).isEmpty() && of("?", Json.map()).isEmpty(), "an odd answer shows nothing");

        check(SoonMeetings.when(list.get(0), NOW, false).equals("now") && SoonMeetings.when(list.get(0), NOW, true).equals("läuft"), "running");
        check(SoonMeetings.when(list.get(1), NOW + 1, false).equals("in 10 min") && SoonMeetings.when(list.get(1), NOW, true).equals("in 10 Min."), "soon");

        Map<String, Object> calendar = Json.map("events", new ArrayList<>(Arrays.asList(event("Linked", NOW + MIN, NOW + 30 * MIN, "https://meet.example/a"))));
        Map<String, Object> upcoming = Json.map("meetings", new ArrayList<>(Arrays.asList(
                Json.map("meetingId", "c1", "title", "Room", "start", NOW - MIN, "end", NOW + 20 * MIN, "access", "company"),
                Json.map("meetingId", "c2", "title", "Far", "start", NOW + 16 * MIN, "end", NOW + 40 * MIN, "access", "restricted"),
                Json.map("meetingId", "c3", "title", "Over", "start", NOW - 30 * MIN, "end", NOW, "access", "company"))));
        List<String> asked = new ArrayList<>();
        List<SoonMeetings.Meeting> rooms = SoonMeetings.load((method, params) -> { asked.add(method + Json.write(params)); return wire(upcoming); }, NOW);
        check(rooms.size() == 1 && rooms.get(0).room.equals("c1") && rooms.get(0).url == null && rooms.get(0).title.equals("Room"), "a PC with meetings.upcoming: its meetings");
        check(asked.equals(Arrays.asList("meetings.upcoming{\"until\":" + (NOW + SoonMeetings.SOON_MS) + ",\"limit\":3}")), "asked once, the calendar not at all");

        SoonMeetings.Pc older = (method, params) -> {
            if (method.equals("meetings.upcoming")) throw new Exception("unknown method");
            return wire(calendar);
        };
        List<SoonMeetings.Meeting> links = SoonMeetings.load(older, NOW);
        check(links.size() == 1 && links.get(0).room == null && links.get(0).url.equals("https://meet.example/a"), "an older PC: the calendar's links, no error");
        check(SoonMeetings.load((method, params) -> { if (method.equals("meetings.upcoming")) throw new Exception("unknown method"); return wire(Json.map("events", new ArrayList<>())); }, NOW).isEmpty(), "an older PC with none: nothing");
        check(SoonMeetings.load((method, params) -> wire(method.equals("meetings.upcoming") ? Json.map("meetings", new ArrayList<>()) : calendar), NOW).size() == 1, "no meeting of Autark's: the calendar's still show");

        String button = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(System.getProperty("autark.android"),
                "app/src/main/java/com/teydralab/autark/android/phoneuse/TodoButton.java")), java.nio.charset.StandardCharsets.UTF_8).replace("\r\n", "\n");
        // Declared, the rows' tap, and itself again after the microphone question that tap led to.
        check(button.split("joinMeeting", -1).length == 4 && button.contains("this::joinMeeting") && button.contains("withMic(() -> joinMeeting(meeting))")
                && button.split("joinRoom", -1).length == 3, "only a row's tap joins: never by itself");
        check(button.contains("private void joinMeeting(SoonMeetings.Meeting meeting) {\n        if (aiTap()) return;"), "and not the AI's tap");
        check(button.contains("if (link == null || !BubbleLock.readable(locked())) return;"), "no names on the locked phone");
        check(button.contains("if (!BubbleLock.readable(locked) && cards != null) cards.hideMeetings();"), "and none stay when it locks");
        System.out.println("SoonMeetingsTest: " + assertions + " checks passed");
    }
}
