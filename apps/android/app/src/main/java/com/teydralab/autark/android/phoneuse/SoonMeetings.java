// Owns: which meetings the open bubble shows and where they come from: the PC's meetings.upcoming (Autark's own meetings); when
// it has none or the PC is older, calendar.list's entries with a link. Both: those that start within a quarter of an hour or
// still run. BubbleCards draws them. Never: joins one – only the person's tap does.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

final class SoonMeetings {
    static final long SOON_MS = 15 * 60_000L;
    static final int MOST = 3;

    /** One row: `room` is an Autark meeting's chat, joined by a call; else `url` is the link that opens it. */
    static final class Meeting {
        final String title, url, room;
        final long start;
        Meeting(String title, String url, String room, long start) { this.title = title; this.url = url; this.room = room; this.start = start; }
    }

    interface Pc { Object ask(String method, Map<String, Object> params) throws Exception; }

    /** What the card shows. An older PC refuses meetings.upcoming: the calendar answers, and nothing is said about it. */
    static List<Meeting> load(Pc pc, long now) throws Exception {
        List<Meeting> rooms = new ArrayList<>();
        try { rooms = rooms(pc.ask("meetings.upcoming", upcoming(now)), now); }
        catch (InterruptedException stop) { throw stop; }
        catch (Exception older) { /* the calendar */ }
        return rooms.isEmpty() ? of(pc.ask("calendar.list", query(now)), now) : rooms;
    }

    static Map<String, Object> upcoming(long now) { return Json.map("until", now + SOON_MS, "limit", MOST); }

    /** meetings.upcoming's answer, times in ms; the PC sorted it and kept what this person may see. */
    static List<Meeting> rooms(Object answer, long now) {
        List<Meeting> list = new ArrayList<>();
        Object meetings = answer instanceof Map ? ((Map<?, ?>) answer).get("meetings") : null;
        if (!(meetings instanceof List)) return list;
        for (Object item : (List<?>) meetings) {
            Map<String, Object> meeting = map(item);
            if (meeting == null || list.size() == MOST) continue;
            String id = Json.str(meeting, "meetingId");
            long start = Json.num(meeting, "start", -1), end = Json.num(meeting, "end", Long.MAX_VALUE);
            if (id == null || id.isEmpty() || start < 0 || start > now + SOON_MS || end <= now) continue;
            list.add(new Meeting(named(Json.str(meeting, "title")), null, id, start));
        }
        return list;
    }

    /** calendar.list's params: everything overlapping now to a quarter of an hour ahead. */
    static Map<String, Object> query(long now) { return Json.map("from", now, "to", now + SOON_MS); }

    /** The meetings of calendar.list's answer, the earliest first; one link once. */
    static List<Meeting> of(Object answer, long now) {
        Map<String, Meeting> found = new LinkedHashMap<>();
        Object events = answer instanceof Map ? ((Map<?, ?>) answer).get("events") : null;
        if (!(events instanceof List)) return new ArrayList<>();
        for (Object item : (List<?>) events) {
            Map<String, Object> event = map(item);
            if (event == null || !"event".equals(event.get("kind")) || Boolean.TRUE.equals(event.get("allDay"))) continue;
            Map<String, Object> meeting = map(event.get("meeting"));
            if (meeting == null || "declined".equals(meeting.get("response"))) continue;
            String url = Json.str(meeting, "joinUrl");
            long start = Json.num(event, "startAt", -1), end = Json.num(event, "endAt", -1);
            if (url == null || !url.startsWith("https://") || start < 0 || start > now + SOON_MS || end <= now) continue;
            Meeting held = found.get(url);
            if (held == null || start < held.start) found.put(url, new Meeting(named(Json.str(event, "title")), url, null, start));
        }
        List<Meeting> list = new ArrayList<>(found.values());
        Collections.sort(list, (a, b) -> Long.compare(a.start, b.start));
        return list.size() > MOST ? new ArrayList<>(list.subList(0, MOST)) : list;
    }

    private static String named(String title) { return title == null || title.trim().isEmpty() ? "Meeting" : title.trim(); }

    static String when(Meeting meeting, long now, boolean german) {
        if (meeting.start <= now) return german ? "läuft" : "now";
        long minutes = (meeting.start - now + 59_999) / 60_000;
        return german ? "in " + minutes + " Min." : "in " + minutes + " min";
    }

    static String join(boolean german) { return german ? "Beitreten" : "Join"; }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return value instanceof Map ? (Map<String, Object>) value : null; }

    private SoonMeetings() { }
}
