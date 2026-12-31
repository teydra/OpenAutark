// Owns: one request to the ChatGPT plan's hearing model from the phone (2.1.114, owner 21.12.2026: "even when the PC cannot, it
// must work from the phone"), and the reading of its answer: a Responses request like the PC's lean call
// (runtime/engines/lean-codex.ts leanBody, leanRead) – our system text, our prompt, the take as input_audio, no tool, nothing
// stored, low effort – and the event stream's text, only once the answer is complete. Measured 22.12.2026: 8.5 s of speech
// came back in 4.1 s for 871 tokens in and 92 out. Pure Java, so a host test pins it (test/phoneuse/PlanHearingTest.java).
// Never: the login, the network (PlanHearing), or a judgement of the words (the page's ui/lib/best-direct.ts).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class HearingModel {
    static final String ENDPOINT = "https://chatgpt.com/backend-api/codex/responses";
    /** Stands for the sound while the body is written: its base64 goes in as bytes, never through a string of that size. */
    private static final String SOUND = "@sound@";

    private HearingModel() {}

    /** The request's body for a take of `mime` (audio/wav). */
    static byte[] body(String model, String system, String prompt, byte[] audio, String mime) {
        List<Object> content = Arrays.asList(Json.map("type", "input_text", "text", prompt), Json.map("type", "input_audio", "audio_url", SOUND));
        String json = Json.write(Json.map("model", model, "instructions", system,
                "input", Collections.singletonList(Json.map("type", "message", "role", "user", "content", content)),
                "tools", Collections.emptyList(), "store", false, "stream", true, "reasoning", Json.map("effort", "low")));
        int at = json.lastIndexOf('"' + SOUND + '"') + 1; // the last one: a prompt that says the same word stands before it
        byte[] sound = Base64.getEncoder().encode(audio);
        ByteArrayOutputStream out = new ByteArrayOutputStream(json.length() + sound.length + 1024);
        write(out, json.substring(0, at) + "data:" + mime + ";base64,");
        out.write(sound, 0, sound.length);
        write(out, json.substring(at + SOUND.length()));
        return out.toByteArray();
    }

    private static void write(ByteArrayOutputStream out, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        out.write(bytes, 0, bytes.length);
    }

    /** The text of the event stream, or null when the answer failed, broke off or holds none. */
    static String read(String stream) {
        StringBuilder deltas = new StringBuilder();
        StringBuilder items = new StringBuilder();
        for (String row : stream.split("\r?\n")) {
            if (!row.startsWith("data:")) continue;
            Map<String, Object> event;
            try { event = Json.object(row.substring(5).trim()); } catch (IllegalArgumentException partial) { continue; }
            String type = Json.str(event, "type");
            if (type == null) continue;
            switch (type) {
                case "response.output_text.delta":
                    String delta = Json.str(event, "delta");
                    if (delta != null) deltas.append(delta);
                    break;
                case "response.output_item.done":
                    items.append(said(event.get("item")));
                    break;
                case "response.failed": case "response.incomplete": case "error":
                    return null;
                case "response.completed":
                    String text = (deltas.length() > 0 ? deltas : items).toString().trim();
                    return text.isEmpty() ? null : text;
                default:
            }
        }
        return null;
    }

    /** The filters of OpenAI that stopped this answer ("generation.name"), or null when it ended otherwise: lean-codex.ts AnswerBlocked. */
    static String blockedBy(String stream) {
        Set<String> filters = new LinkedHashSet<>();
        for (String row : stream.split("\r?\n")) {
            if (!row.startsWith("data:")) continue;
            Map<String, Object> event;
            try { event = Json.object(row.substring(5).trim()); } catch (IllegalArgumentException partial) { continue; }
            String type = Json.str(event, "type");
            if ("response.metadata".equals(type)) blocked(fields(fields(event.get("metadata")).get("openai_chatgpt_moderation_metadata")), filters);
            if (!"error".equals(type) && !"response.failed".equals(type)) continue;
            Object code = fields(event.get("error")).get("code");
            if (code == null) code = event.get("code");
            if (code == null) code = fields(fields(event.get("response")).get("error")).get("code");
            return "invalid_response".equals(code) && !filters.isEmpty() ? String.join(", ", filters) : null;
        }
        return null;
    }

    private static void blocked(Map<?, ?> parts, Set<String> filters) {
        for (Map.Entry<?, ?> part : parts.entrySet()) {
            for (Map.Entry<?, ?> filter : fields(part.getValue()).entrySet()) {
                Object outputs = fields(filter.getValue()).get("outputs");
                String name = part.getKey() + "." + filter.getKey();
                if (!(outputs instanceof List) || !name.matches("[\\w.-]{1,60}")) continue;
                for (Object one : (List<?>) outputs) if (Boolean.TRUE.equals(fields(one).get("is_blocked"))) filters.add(name);
            }
        }
    }

    private static Map<?, ?> fields(Object value) {
        return value instanceof Map ? (Map<?, ?>) value : Collections.emptyMap();
    }

    /** The words of a finished message item. */
    private static String said(Object item) {
        if (!(item instanceof Map) || !"message".equals(((Map<?, ?>) item).get("type")) || !(((Map<?, ?>) item).get("content") instanceof List)) return "";
        StringBuilder words = new StringBuilder();
        for (Object part : (List<?>) ((Map<?, ?>) item).get("content")) {
            Object text = part instanceof Map ? ((Map<?, ?>) part).get("text") : null;
            if (text instanceof String) words.append((String) text);
        }
        return words.toString();
    }
}