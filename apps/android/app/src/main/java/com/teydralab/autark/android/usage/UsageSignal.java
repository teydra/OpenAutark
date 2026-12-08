// Owns: what one anonymous usage count is (owner 25.11.2026, README › What Autark counts), as pure functions – the same
// request as the desktop's runtime/usage/signal.ts: one Firestore REST commit that raises `n` of the document
// use/<UTC day>-android-<UTC hour> by 1 and, on the first count of a UTC day, `dev` by 1 and exactly one of `d1` … `d7`
// by 1: the number says on how many of the last 7 UTC days (today included) this phone's app was used (owner 08.12.2026:
// "begrenzt auf sieben Tage … muss extrem anonym sein"). The days themselves never leave the phone. The rules
// (apps/desktop/resources/feedback/firestore.rules) accept no other field, no value but +1 and no other hour or day than
// the one the request arrives in. This file is the whole request: no device or install id, no version, no language.
// Never: reads settings or files, or touches the network.
package com.teydralab.autark.android.usage;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

public final class UsageSignal {
    static final String PLATFORM = "android";
    /** The days looked back on, today included: the highest number a count can say, and the most days that are kept. */
    static final int WINDOW = 7;
    private static final DateTimeFormatter HOUR = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH").withZone(ZoneOffset.UTC);

    private UsageSignal() {}

    /** The UTC hour of a time as "YYYY-MM-DDTHH" (its first ten characters are the day). */
    public static String hourKey(long millis) {
        return HOUR.format(Instant.ofEpochMilli(millis));
    }

    /** The Firestore document of a count: "<day>-android-<HH>" in the collection use. */
    static String documentId(String hour) {
        return hour.substring(0, 10) + "-" + PLATFORM + "-" + hour.substring(11, 13);
    }

    /** Whether `hour` is the first count of its UTC day on this install, given the last hour that was counted (null: none). */
    static boolean firstOfDay(String hour, String lastHour) {
        return lastHour == null || !lastHour.startsWith(hour.substring(0, 10));
    }

    /**
     * The commit body: `n` +1; on the first count of a day (`used` 1 … WINDOW: the days used of the last WINDOW; 0 on a
     * later count) also `dev` +1 and `d<used>` +1. These fields are all there is.
     */
    static String body(String project, String hour, int used) {
        return "{\"writes\":[{\"transform\":{\"document\":\"projects/" + project + "/databases/(default)/documents/use/" + documentId(hour)
            + "\",\"fieldTransforms\":[" + plusOne("n") + (used > 0 ? "," + plusOne("dev") + "," + plusOne("d" + used) : "") + "]}}]}";
    }

    private static String plusOne(String field) {
        return "{\"fieldPath\":\"" + field + "\",\"increment\":{\"integerValue\":\"1\"}}";
    }

    /** The commit URL for a project and its public web key (the key of the feedback receiver, restricted to Firestore). */
    static String url(String project, String apiKey) {
        return "https://firestore.googleapis.com/v1/projects/" + project + "/databases/(default)/documents:commit?key=" + apiKey;
    }

    /**
     * The stored line "<hour>[ <day>]…" split at its spaces: the last hour counted, then the earlier UTC days that had a
     * count (an older app stored the hour alone). Null when there is none or it is damaged: "nothing counted yet".
     */
    static String[] readState(String text) {
        if (text == null) return null;
        String line = text.trim();
        return line.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}( \\d{4}-\\d{2}-\\d{2})*") ? line.split(" ") : null;
    }

    /**
     * The UTC days of the last WINDOW on which the app was used, today (`hour`'s day) first; `last` is readState's. Older
     * days and days after today (a clock set back) are left out, so the size is always 1 … WINDOW.
     */
    static List<String> daysUsed(String hour, String[] last) {
        List<String> known = new ArrayList<>(); // no List.of: it is Android 11, the app runs from Android 8
        if (last != null) {
            known.add(last[0].substring(0, 10));
            for (int i = 1; i < last.length; i++) known.add(last[i]);
        }
        LocalDate today = LocalDate.parse(hour.substring(0, 10));
        List<String> used = new ArrayList<>();
        used.add(today.toString());
        for (int back = 1; back < WINDOW; back++) {
            String day = today.minusDays(back).toString();
            if (known.contains(day)) used.add(day);
        }
        return used;
    }

    /** The line to keep after a count of `hour`: `days` is daysUsed of it, whose first entry the hour already says. */
    static String stateLine(String hour, List<String> days) {
        StringBuilder line = new StringBuilder(hour);
        for (String day : days.subList(1, days.size())) line.append(' ').append(day);
        return line.toString();
    }
}
