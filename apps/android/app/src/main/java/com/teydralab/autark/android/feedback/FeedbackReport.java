// Owns: one feedback report as the maker's Firebase takes it – the same request as the page's and the desktop's one send
// (apps/desktop/src/shared/feedback.ts): a new document of plain fields, the text redacted (FeedbackRedact) and cut, the
// screenshot only when it fits; which answers mean it arrived, and the words for one that does not. The rules are the
// protection (resources/feedback/firestore.rules: anyone may create a report, nobody may read one); the key in the address is
// the public web key of that project. Never: Android classes, sends, stores or retries.
package com.teydralab.autark.android.feedback;

import com.teydralab.autark.android.relay.Json;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class FeedbackReport {
    static final int TEXT_MAX = 20_000;
    /** Longest screenshot data URL: a Firestore document holds 1 MiB (the rules check the same number). */
    static final int IMAGE_MAX = 950_000;
    private static final int SHORT_MAX = 200;

    private FeedbackReport() {}

    /** Where report `id` is created; the same id again answers 409. */
    static String url(String project, String apiKey, String id) {
        return "https://firestore.googleapis.com/v1/projects/" + project + "/databases/(default)/documents/feedback?documentId=" + id
                + "&mask.fieldPaths=at&key=" + apiKey;
    }

    /** The request's JSON; image, appVersion and device may be null. */
    static String body(String text, long at, String image, String appVersion, String device) {
        Map<String, Object> fields = Json.map("text", string(cut(FeedbackRedact.text(text.trim()), TEXT_MAX)), "at", Json.map("integerValue", String.valueOf(at)));
        if (fits(image)) fields.put("image", string(image));
        if (appVersion != null && !appVersion.isEmpty()) fields.put("appVersion", string(cut(appVersion, SHORT_MAX)));
        if (device != null && !device.isEmpty()) fields.put("device", string(cut(device, SHORT_MAX)));
        return Json.write(Json.map("fields", fields));
    }

    static boolean fits(String image) { return image != null && !image.isEmpty() && image.length() <= IMAGE_MAX; }

    /** Firebase holds the report: stored now, or an earlier try had arrived (409). */
    static boolean arrived(int status) { return (status >= 200 && status < 300) || status == 409; }

    /** "Firebase answered 403: Missing or insufficient permissions." */
    static String refusal(int status, String answer) {
        String why = null;
        try {
            Object error = Json.object(answer).get("error");
            if (error instanceof Map) { Object message = ((Map<?, ?>) error).get("message"); if (message instanceof String) why = (String) message; }
        } catch (RuntimeException unreadable) { /* the status says it */ }
        return "Firebase answered " + status + (why == null || why.isEmpty() ? "" : ": " + why);
    }

    /** The page's device label (ui/feedback/feedback.ts deviceLabel), from the version and the user agent's device group " (Android 16; maker model)". */
    static String device(String version, String agent) {
        Matcher group = Pattern.compile("\\(([^)]*)\\)").matcher(agent == null ? "" : agent);
        return "Android app " + version + (group.find() && !group.group(1).isEmpty() ? " · " + group.group(1) : "");
    }

    private static Map<String, Object> string(String value) { return Json.map("stringValue", value); }

    /** At most `max` UTF-16 units, never half a character at the end. */
    private static String cut(String value, int max) {
        if (value.length() <= max) return value;
        return value.substring(0, Character.isHighSurrogate(value.charAt(max - 1)) ? max - 1 : max);
    }
}
