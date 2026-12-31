// Owns: host checks of the phone's own dictation hearing (PlanHearing, STIMME 21.11.2026): the request is the PC's
// (POST the endpoint, Bearer + ChatGPT-Account-Id, multipart file named dictation.<wav|ogg> with its type, then the PC's
// language hint), the login is asked once and kept per PC until it nears its expiry or the language changes, a 401 asks
// the PC for a fresh login once and tries again, a second 401 rests that PC's direct way for REST_MS, every other failure
// is Missed (a PC without a login, a 500, a broken answer, a format the endpoint is not sent), no words is "", and the
// token never appears in a text or a reason. A phone that leaves its company holds that company's login no longer, neither in
// memory nor in the keep (Forget; a PC of the company says it was removed; or turned away for good by the PC that gave it). The PC's login is asked with the device key's proof: the same signature the
// PC's test checks (test/unit/rpc/voice-plan-login.test.ts, seed 32 × 7). Never: the network or a real login (fakes).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class PlanHearingTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private interface Meanwhile { void run() throws PlanHearing.Missed, InterruptedException; }

    /** A fake PC: hands out logins tok-1, tok-2, … (or refuses), counts the asks. */
    private static final class Pc implements PlanHearing.Pc {
        final List<String> asks = new ArrayList<>();
        String place = "http://company-1.localhost:4711";
        /** Which PC of the company the link is on; null: none. */
        String id = "pc-a";
        boolean refuse;
        boolean hears;
        long expiresAt;
        /** What names the login's account; null: a PC from before it sent that. */
        List<Object> names = List.of();
        /** The expiry of a login Codex renewed there; 0: it has none to give, -1: the one it has already. */
        long renewedUntil = -1;
        /** Runs once while an ask waits for this PC's answer. */
        Meanwhile meanwhile;
        Pc(long expiresAt) { this.expiresAt = expiresAt; }
        @Override public Map<String, Object> login(String language, boolean fresh) throws PlanHearing.Missed, InterruptedException {
            if (meanwhile != null) meanwhile.run();
            asks.add((fresh ? "fresh " : "") + language);
            if (refuse || fresh && renewedUntil == 0) throw new PlanHearing.Missed("the PC gives no plan login");
            if (fresh && renewedUntil > 0) expiresAt = renewedUntil;
            Map<String, Object> answer = new LinkedHashMap<>();
            answer.put("token", "tok-" + asks.size());
            answer.put("accountId", "acct-test");
            if (names != null) answer.put("names", names);
            answer.put("expiresAt", (double) expiresAt);
            if (language != null) answer.put("language", language.substring(0, 2));
            if (hears) answer.put("hearing", Json.map("model", "model-that-hears", "system", "The rules.\nNames: Tomasz"));
            return answer;
        }
        @Override public String place() { return place; }
        @Override public String id() { return id; }
    }

    /** A fake endpoint: answers in turn, records each request. */
    private static final class Http implements PlanHearing.Http {
        final List<Integer> statuses = new ArrayList<>();
        final List<String> bodies = new ArrayList<>();
        final List<Map<String, String>> headers = new ArrayList<>();
        final List<String> sent = new ArrayList<>();
        final List<String> types = new ArrayList<>();
        final List<String> urls = new ArrayList<>();
        final List<Integer> waits = new ArrayList<>();
        boolean down;
        Http answer(int status, String body) { statuses.add(status); bodies.add(body); return this; }
        @Override public PlanHearing.Reply post(String url, Map<String, String> head, String contentType, byte[] body, int timeoutMs) throws IOException {
            if (down) throw new IOException("offline");
            waits.add(timeoutMs); urls.add(url); headers.add(head); types.add(contentType); sent.add(new String(body, StandardCharsets.ISO_8859_1));
            int index = urls.size() - 1;
            return index < statuses.size() ? new PlanHearing.Reply(statuses.get(index), bodies.get(index)) : new PlanHearing.Reply(500, "");
        }
    }

    private static final long NOW = 1_800_000_000_000L;
    private static final long DAY = 24 * 60 * 60_000L;
    private static final byte[] WAV = { 'R', 'I', 'F', 'F', 1, 2, 3 };

    public static void main(String[] args) throws Exception {
        request();
        cached();
        soon();
        refreshed();
        rests();
        missed();
        proof();
        keeping();
        best();
        ready();
        left();
        removed();
        told();
        accountName();
        System.out.println("PlanHearingTest: " + assertions + " assertions passed");
    }

    private static void request() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc(NOW + 3_600_000);
        Http http = new Http().answer(200, "{\"text\":\"  Hallo Welt. \",\"asset_pointer\":\"x\"}");
        String text = new PlanHearing(pc, http, () -> NOW).hear(WAV, "audio/wav", "de-DE");
        check("Hallo Welt.".equals(text), "the plan's text, trimmed");
        check(http.urls.get(0).equals(PlanHearing.ENDPOINT), "the PC's endpoint");
        check("Bearer tok-1".equals(http.headers.get(0).get("Authorization")) && "acct-test".equals(http.headers.get(0).get("ChatGPT-Account-Id")), "the login in the headers");
        String type = http.types.get(0);
        check(type.startsWith("multipart/form-data; boundary="), "a multipart form");
        String boundary = type.substring(type.indexOf('=') + 1);
        String body = http.sent.get(0);
        check(body.startsWith("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"dictation.wav\"\r\nContent-Type: audio/wav\r\n\r\nRIFF"), "the file first, named as the PC names it");
        check(body.contains("name=\"language\"\r\n\r\nde\r\n") && body.endsWith("--" + boundary + "--\r\n"), "then the PC's language hint, then the end");
        check(pc.asks.equals(List.of("de-DE")), "the PC was asked once, with the person's tag");
        PlanHearing.forgetAll();
        Http ogg = new Http().answer(200, "{\"text\":\"   \"}");
        check("".equals(new PlanHearing(new Pc(NOW + 3_600_000), ogg, () -> NOW).hear(WAV, "audio/ogg", null)), "no words is a text");
        check(ogg.sent.get(0).contains("filename=\"dictation.ogg\"\r\nContent-Type: audio/ogg") && !ogg.sent.get(0).contains("name=\"language\""), "Ogg as it is; no hint, no field");
    }

    private static void cached() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc(NOW + 3_600_000);
        Http http = new Http().answer(200, "{\"text\":\"a\"}").answer(200, "{\"text\":\"b\"}").answer(200, "{\"text\":\"c\"}").answer(200, "{\"text\":\"d\"}").answer(200, "{\"text\":\"e\"}");
        long[] now = { NOW };
        PlanHearing hearing = new PlanHearing(pc, http, () -> now[0]);
        hearing.hear(WAV, "audio/wav", "de");
        hearing.hear(WAV, "audio/wav", "de");
        check(pc.asks.size() == 1, "the login is kept");
        new PlanHearing(pc, http, () -> now[0]).hear(WAV, "audio/wav", "de");
        check(pc.asks.size() == 1, "kept for the whole app, not one hearing");
        hearing.hear(WAV, "audio/wav", "en");
        check(pc.asks.size() == 2, "another language: asked again (the PC's hint differs)");
        now[0] = NOW + 3_600_000 - PlanHearing.MARGIN_MS + 1;
        pc.expiresAt = NOW + 7_200_000; // the PC hands a newer login
        hearing.hear(WAV, "audio/wav", "en");
        check(pc.asks.size() == 3, "near its expiry: asked again");
        PlanHearing.forgetAll();
    }

    /** A sound that is worth hearing only at once (the name of "Hey Autark" alone): the login at hand, one request, a short wait. */
    private static void soon() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc(NOW + 3_600_000);
        Http http = new Http().answer(200, "{\"text\":\"a\"}").answer(200, "{\"text\":\" Hey Autark. \"}").answer(401, "").answer(500, "").answer(401, "").answer(401, "");
        PlanHearing hearing = new PlanHearing(pc, http, () -> NOW);
        check(missesSoon(hearing, "de") && http.urls.isEmpty() && pc.asks.isEmpty(), "no login at hand: nobody is asked for one");
        hearing.hear(WAV, "audio/wav", "de");
        check("Hey Autark.".equals(hearing.soon(WAV, "de", 2_000)), "with the login the take got before");
        check(http.waits.equals(List.of(PlanHearing.REQUEST_MS, 2_000)) && http.sent.get(1).contains("filename=\"dictation.wav\"\r\nContent-Type: audio/wav"), "the same request, with its own short wait");
        check(missesSoon(hearing, "de") && missesSoon(hearing, "de") && http.urls.size() == 4 && pc.asks.size() == 1, "refused or failed: one request each, and no fresh login for it");
        check(missesSoon(hearing, "en") && http.urls.size() == 4, "another language's login is none for this one");
        try { hearing.hear(WAV, "audio/wav", "de"); check(false, "refused twice"); } catch (PlanHearing.Missed expected) { /* the direct way rests */ }
        check(missesSoon(hearing, "de") && http.urls.size() == 6, "while the direct way rests nothing goes out");
        pc.place = null;
        check(missesSoon(hearing, "de") && http.urls.size() == 6, "nor without a PC");
        PlanHearing.forgetAll();
    }

    private static boolean missesSoon(PlanHearing hearing, String language) {
        try { hearing.soon(WAV, language, 2_000); return false; } catch (PlanHearing.Missed expected) { return true; }
    }

    private static void refreshed() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc(NOW + 3_600_000);
        Http http = new Http().answer(401, "{\"detail\":\"Unauthorized\"}").answer(200, "{\"text\":\"after the refresh\"}");
        check("after the refresh".equals(new PlanHearing(pc, http, () -> NOW).hear(WAV, "audio/wav", "de")), "one fresh login, one more try");
        check(pc.asks.equals(List.of("de", "fresh de")), "the PC was asked for a fresh one");
        check("Bearer tok-2".equals(http.headers.get(1).get("Authorization")), "the fresh token went");
        Http redacted = new Http().answer(200, "{\"text\":\"said tok-2 aloud\"}");
        check("said [redacted] aloud".equals(new PlanHearing(pc, redacted, () -> NOW).hear(WAV, "audio/wav", "de")), "the token never comes back as words");
    }

    private static void rests() throws Exception {
        PlanHearing.forgetAll();
        Pc pc = new Pc(NOW + 3_600_000);
        Http http = new Http().answer(401, "").answer(401, "").answer(200, "{\"text\":\"later\"}");
        long[] now = { NOW };
        PlanHearing hearing = new PlanHearing(pc, http, () -> now[0]);
        try { hearing.hear(WAV, "audio/wav", "de"); check(false, "a second 401 is Missed"); }
        catch (PlanHearing.Missed missed) { check(!missed.getMessage().contains("tok"), "the reason names no token"); }
        check(http.urls.size() == 2, "one retry, no loop");
        try { hearing.hear(WAV, "audio/wav", "de"); check(false, "resting"); } catch (PlanHearing.Missed missed) { check(http.urls.size() == 2 && pc.asks.size() == 2, "the resting way asks nobody"); }
        Pc other = new Pc(NOW + 3_600_000);
        other.place = "http://company-2.localhost:4712";
        check("later".equals(new PlanHearing(other, http, () -> now[0]).hear(WAV, "audio/wav", "de")), "another PC's way does not rest");
        now[0] = NOW + PlanHearing.REST_MS;
        pc.expiresAt = now[0] + 3_600_000;
        Http back = new Http().answer(200, "{\"text\":\"back\"}");
        check("back".equals(new PlanHearing(pc, back, () -> now[0]).hear(WAV, "audio/wav", "de")), "after REST_MS it tries again");
    }

    private static void missed() throws Exception {
        PlanHearing.forgetAll();
        Pc refusing = new Pc(NOW + 3_600_000);
        refusing.refuse = true;
        expectMissed(new PlanHearing(refusing, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW), "audio/wav", "a PC without a plan login");
        expectMissed(new PlanHearing(new Pc(NOW + 30_000), new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW), "audio/wav", "a login about to expire");
        PlanHearing.forgetAll();
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), new Http().answer(500, "{}"), () -> NOW), "audio/wav", "a 500");
        PlanHearing.forgetAll();
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), new Http().answer(429, "{}"), () -> NOW), "audio/wav", "a limit");
        PlanHearing.forgetAll();
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), new Http().answer(200, "<html>"), () -> NOW), "audio/wav", "not JSON");
        PlanHearing.forgetAll();
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), new Http().answer(200, "{\"text\":5}"), () -> NOW), "audio/wav", "no text string");
        PlanHearing.forgetAll();
        Http down = new Http();
        down.down = true;
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), down, () -> NOW), "audio/wav", "no network");
        Http never = new Http();
        expectMissed(new PlanHearing(new Pc(NOW + 3_600_000), never, () -> NOW), "audio/webm", "a format the PC does not send");
        check(never.urls.isEmpty(), "nothing went out for it");
    }

    private static void proof() {
        byte[] seed = new byte[32];
        java.util.Arrays.fill(seed, (byte) 7);
        check("autark-plan-login\ndev_phone\n1800000000000".equals(PlanHearing.proofText("plan", "dev_phone", NOW)), "the signed text, as the PC's planProofText");
        Map<String, Object> params = PlanHearing.loginParams(seed, "dev_phone", NOW, "de", true);
        check("NHAmZpVGM9Iux17oMpmZVQhS8b6IzPZsrkIYi8qbOabNoAil2qgYaAbPepQM0xaOvJWGZBdlI9nJEHsyUQcjAg".equals(params.get("proof")), "the device key's signature: the PC test's vector");
        check(Long.valueOf(NOW).equals(params.get("at")) && "de".equals(params.get("language")) && Boolean.TRUE.equals(params.get("fresh")), "at, language and fresh go along");
        check(!PlanHearing.loginParams(seed, "dev_phone", NOW, null, false).containsKey("fresh"), "no fresh, no language: left out");
    }

    /** A fake keep: texts by place, every save/forget recorded; can throw. */
    private static final class Kept implements PlanHearing.Keep {
        final Map<String, String> texts = new LinkedHashMap<>();
        final List<String> saved = new ArrayList<>();
        final List<String> forgotten = new ArrayList<>();
        boolean throwing;
        /** The disk does not let the text go. */
        boolean stuck;
        /** Runs once, after the text was read and before the reader has it. */
        Runnable reading;
        @Override public String load(String place) {
            if (throwing) throw new IllegalStateException("keystore");
            String text = texts.get(place);
            Runnable once = reading;
            reading = null;
            if (once != null) once.run();
            return text;
        }
        @Override public void save(String place, String value) { if (throwing) throw new IllegalStateException("keystore"); texts.put(place, value); saved.add(place); }
        @Override public boolean forget(String place) {
            if (throwing) throw new IllegalStateException("keystore");
            forgotten.add(place);
            if (!stuck) texts.remove(place);
            return !stuck;
        }
    }

    private static String keptText(String asked, String token, long expires) {
        return "{\"asked\":" + (asked == null ? "null" : "\"" + asked + "\"") + ",\"token\":\"" + token + "\",\"account\":\"acct-kept\",\"language\":\"de\",\"expires\":" + expires + "}";
    }

    private static void keeping() throws Exception {
        // (a) a login from the PC is saved to the keep
        PlanHearing.forgetAll();
        Kept keep = new Kept();
        Pc pc = new Pc(NOW + 3_600_000);
        pc.place = "http://keep-a.localhost:1";
        Http http = new Http().answer(200, "{\"text\":\"a\"}");
        check("a".equals(new PlanHearing(pc, http, () -> NOW, keep).hear(WAV, "audio/wav", "de")), "heard with a keep");
        check(keep.saved.equals(List.of(pc.place)) && keep.texts.get(pc.place).contains("tok-1") && keep.texts.get(pc.place).contains("\"asked\":\"de\""), "the PC's login was saved to the keep");

        // (b) after a restart: a new place, the keep holds a valid login, the PC is gone
        PlanHearing.forgetAll();
        Kept holding = new Kept();
        String place = "http://keep-b-" + System.nanoTime() + ".localhost:2";
        holding.texts.put(place, keptText("de", "tok-kept", NOW + 3_600_000));
        Pc gone = new Pc(NOW + 3_600_000);
        gone.place = place;
        gone.refuse = true;
        Http viaKept = new Http().answer(200, "{\"text\":\"still here\"}");
        check("still here".equals(new PlanHearing(gone, viaKept, () -> NOW, holding).hear(WAV, "audio/wav", "de")), "heard over the kept login without the PC");
        check(gone.asks.isEmpty() && "Bearer tok-kept".equals(viaKept.headers.get(0).get("Authorization")) && "acct-kept".equals(viaKept.headers.get(0).get("ChatGPT-Account-Id")), "the PC was not asked; the kept token went");
        viaKept.answer(200, "{\"text\":\"again\"}");
        check("again".equals(new PlanHearing(gone, viaKept, () -> NOW, null).hear(WAV, "audio/wav", "de")) && gone.asks.isEmpty(), "the kept login is in memory afterwards");

        // (c) expired, or for another language: not used
        PlanHearing.forgetAll();
        Kept expired = new Kept();
        Pc ask = new Pc(NOW + 3_600_000);
        ask.place = "http://keep-c1.localhost:3";
        expired.texts.put(ask.place, keptText("de", "tok-old", NOW + PlanHearing.MARGIN_MS));
        Http fresh1 = new Http().answer(200, "{\"text\":\"c1\"}");
        check("c1".equals(new PlanHearing(ask, fresh1, () -> NOW, expired).hear(WAV, "audio/wav", "de")) && ask.asks.equals(List.of("de")), "an expired kept login: the PC is asked");
        check("Bearer tok-1".equals(fresh1.headers.get(0).get("Authorization")), "the PC's login went, not the expired one");
        PlanHearing.forgetAll();
        Kept other = new Kept();
        Pc ask2 = new Pc(NOW + 3_600_000);
        ask2.place = "http://keep-c2.localhost:4";
        other.texts.put(ask2.place, keptText("en", "tok-en", NOW + 3_600_000));
        Http fresh2 = new Http().answer(200, "{\"text\":\"c2\"}");
        check("c2".equals(new PlanHearing(ask2, fresh2, () -> NOW, other).hear(WAV, "audio/wav", "de")) && ask2.asks.equals(List.of("de")), "a kept login for another language: the PC is asked");
        check("Bearer tok-1".equals(fresh2.headers.get(0).get("Authorization")), "the other language's token did not go");

        // (d) a 401 forgets the kept login and asks the PC fresh
        PlanHearing.forgetAll();
        Kept rejected = new Kept();
        Pc pc4 = new Pc(NOW + 3_600_000);
        pc4.place = "http://keep-d.localhost:5";
        rejected.texts.put(pc4.place, keptText("de", "tok-rejected", NOW + 3_600_000));
        Http h4 = new Http().answer(401, "").answer(200, "{\"text\":\"d\"}");
        check("d".equals(new PlanHearing(pc4, h4, () -> NOW, rejected).hear(WAV, "audio/wav", "de")), "after the refused kept login: heard");
        check("Bearer tok-rejected".equals(h4.headers.get(0).get("Authorization")) && "Bearer tok-1".equals(h4.headers.get(1).get("Authorization")), "the kept token first, then the PC's");
        check(rejected.forgotten.contains(pc4.place) && pc4.asks.equals(List.of("fresh de")), "the 401 forgot the kept login; the PC was asked fresh");
        check(rejected.texts.get(pc4.place) != null && rejected.texts.get(pc4.place).contains("tok-1") && !rejected.texts.get(pc4.place).contains("tok-rejected"), "the fresh login replaced it in the keep");

        // (e) a keep that throws or holds garbage reads as none kept
        PlanHearing.forgetAll();
        Kept broken = new Kept();
        broken.throwing = true;
        Pc pc5 = new Pc(NOW + 3_600_000);
        pc5.place = "http://keep-e1.localhost:6";
        Http h5 = new Http().answer(200, "{\"text\":\"e1\"}");
        check("e1".equals(new PlanHearing(pc5, h5, () -> NOW, broken).hear(WAV, "audio/wav", "de")) && pc5.asks.equals(List.of("de")), "a throwing keep: none kept, the PC is asked, hearing works");
        PlanHearing.forgetAll();
        Pc pc6 = new Pc(NOW + 3_600_000);
        pc6.place = "http://keep-e2.localhost:7";
        for (String garbage : new String[] { "not json", "[1,2]", "{\"token\":5}", "{}", "" }) {
            PlanHearing.forgetAll();
            Kept bad = new Kept();
            bad.texts.put(pc6.place, garbage);
            pc6.asks.clear();
            Http h6 = new Http().answer(200, "{\"text\":\"e2\"}");
            check("e2".equals(new PlanHearing(pc6, h6, () -> NOW, bad).hear(WAV, "audio/wav", "de")) && pc6.asks.equals(List.of("de")), "garbage '" + garbage + "' reads as none kept");
        }
        PlanHearing.forgetAll();
    }

    /** 2.1.114: the better words from the plan's hearing model – the request, its answer, the same login rules, and all of it without the PC. */
    private static void best() throws Exception {
        PlanHearing.forgetAll();
        String said = "data: {\"type\":\"response.created\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Schreib dem \"}\n\n"
                + "data: {\"type\":\"response.output_text.delta\",\"delta\":\"\u27e6?Tomasz|70%\u27e7.\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{}}\n\n";
        Pc pc = new Pc(NOW + 3_600_000);
        pc.hears = true;
        pc.place = "http://best-1.localhost:1";
        Kept keep = new Kept();
        Http http = new Http().answer(200, "{\"text\":\"schreib dem thomas\"}").answer(200, said);
        PlanHearing hearing = new PlanHearing(pc, http, () -> NOW, keep);
        hearing.hear(WAV, "audio/wav", "de");
        check("Schreib dem \u27e6?Tomasz|70%\u27e7.".equals(hearing.best(WAV, "audio/wav", "Say \"it\"")), "the stream's words, marks and all");
        check(pc.asks.equals(List.of("de")), "one login for both ways of hearing, whatever the language");
        check(HearingModel.ENDPOINT.equals(http.urls.get(1)) && "application/json".equals(http.types.get(1)), "the plan's Responses endpoint");
        Map<String, String> head = http.headers.get(1);
        check("Bearer tok-1".equals(head.get("Authorization")) && "acct-test".equals(head.get("ChatGPT-Account-Id")) && "autark".equals(head.get("originator")), "the login in the headers");
        Map<String, Object> body = Json.object(http.sent.get(1));
        check("model-that-hears".equals(body.get("model")) && "The rules.\nNames: Tomasz".equals(body.get("instructions")), "the PC's model and rules");
        check(Boolean.FALSE.equals(body.get("store")) && Boolean.TRUE.equals(body.get("stream")) && ((List<?>) body.get("tools")).isEmpty(), "nothing stored, no tool");
        List<?> content = (List<?>) ((Map<?, ?>) ((List<?>) body.get("input")).get(0)).get("content");
        check("Say \"it\"".equals(((Map<?, ?>) content.get(0)).get("text")), "the page's prompt");
        check(("data:audio/wav;base64," + java.util.Base64.getEncoder().encodeToString(WAV)).equals(((Map<?, ?>) content.get(1)).get("audio_url")), "the take itself");

        // the app started anew and the PC is off: the kept login still names the model
        PlanHearing.forgetAll();
        pc.refuse = true;
        check("Ja.".equals(new PlanHearing(pc, new Http().answer(200, said.replace("Schreib dem ", "Ja").replace("\u27e6?Tomasz|70%\u27e7", "")), () -> NOW, keep).best(WAV, "audio/wav", "p")), "without the PC");
        check(pc.asks.size() == 1, "nobody asked it");

        // no words, a broken answer, another format, a login refused twice: the plain words stay
        for (String bad : new String[] { "", "data: {\"type\":\"response.failed\"}\n", "data: {\"type\":\"response.output_text.delta\",\"delta\":\"half\"}\n", "data: {\"type\":\"response.completed\"}\n" }) {
            try { new PlanHearing(pc, new Http().answer(200, bad), () -> NOW, keep).best(WAV, "audio/wav", "p"); check(false, "no whole answer: Missed"); }
            catch (PlanHearing.Missed missed) { check(true, "Missed"); }
        }
        // OpenAI's filter stopped it: said as such, with the filter's name and no word; the same code without a filter is an ordinary miss
        String half = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"half\"}\n";
        String filter = "data: {\"type\":\"response.metadata\",\"metadata\":{\"openai_chatgpt_moderation_metadata\":{\"generation\":{\"some_filter\":{\"outputs\":[{\"is_blocked\":true}]}}}}}\n";
        String code = "data: {\"type\":\"error\",\"error\":{\"code\":\"invalid_response\"}}\n";
        try { new PlanHearing(pc, new Http().answer(200, half + filter + code), () -> NOW, keep).best(WAV, "audio/wav", "p"); check(false, "stopped by a filter"); }
        catch (PlanHearing.Missed missed) { check(missed instanceof PlanHearing.Blocked && "blocked by generation.some_filter".equals(missed.getMessage()), "Blocked, with the filter's name"); }
        for (String other : new String[] { half + code, half + filter.replace("true", "false") + code, half + filter + code.replace("invalid_response", "server_error") }) {
            try { new PlanHearing(pc, new Http().answer(200, other), () -> NOW, keep).best(WAV, "audio/wav", "p"); check(false, "failed"); }
            catch (PlanHearing.Missed missed) { check(!(missed instanceof PlanHearing.Blocked), "an ordinary miss"); }
        }
        check("Ganz.".equals(HearingModel.read("data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"Ganz.\"}]}}\ndata: {\"type\":\"response.completed\"}\n")), "a stream without deltas says it in its item");
        try { new PlanHearing(pc, new Http(), () -> NOW, keep).best(WAV, "audio/ogg", "p"); check(false, "WAV only"); } catch (PlanHearing.Missed missed) { check(true, "Missed"); }

        // a login kept from before the PC named the model: used for the plain hearing, asked for once more afterwards
        PlanHearing.forgetAll();
        Pc old = new Pc(NOW + 10 * DAY);
        old.place = "http://best-2.localhost:2";
        Kept before = new Kept();
        Http plain = new Http().answer(200, "{\"text\":\"a\"}").answer(200, "{\"text\":\"b\"}").answer(200, said);
        PlanHearing again = new PlanHearing(old, plain, () -> NOW, before);
        again.hear(WAV, "audio/wav", "de");
        old.hears = true;
        again.upToDate();
        check(old.asks.equals(List.of("de", "de")) && before.texts.get(old.place).contains("model-that-hears"), "asked once more, and kept");
        again.hear(WAV, "audio/wav", "de");
        again.upToDate();
        check(old.asks.size() == 2, "never again");
        check(again.best(WAV, "audio/wav", "p").startsWith("Schreib"), "and the better words come");
        Pc none = new Pc(NOW + 3_600_000);
        none.place = "http://best-3.localhost:3";
        Http untouched = new Http();
        try { new PlanHearing(none, untouched, () -> NOW).best(WAV, "audio/wav", "p"); check(false, "no model hears"); }
        catch (PlanHearing.Missed missed) { check(untouched.urls.isEmpty(), "nothing is sent when the PC names no model"); }
        Http refused = new Http().answer(401, "").answer(401, "");
        try { new PlanHearing(old, refused, () -> NOW, before).best(WAV, "audio/wav", "p"); check(false, "refused twice"); }
        catch (PlanHearing.Missed missed) { check(refused.urls.size() == 2 && old.asks.get(2).equals("fresh de"), "one fresh login, one more try, then it rests"); }
        PlanHearing.forgetAll();
    }

    /** T62: while a PC answers, the login is made ready for the time without one. */
    private static void ready() throws Exception {
        // the whole story: dictated once, a week goes by, the app starts anew at a link to the PC, then the PC is off for nine days
        PlanHearing.forgetAll();
        long[] now = { NOW };
        Kept keep = new Kept();
        Pc pc = pc("a", NOW + 10 * DAY);
        pc.renewedUntil = NOW + 17 * DAY;
        Http http = new Http().answer(200, "{\"text\":\"a\"}").answer(200, "{\"text\":\"b\"}");
        new PlanHearing(pc, http, () -> now[0], keep).hear(WAV, "audio/wav", "de");
        now[0] = NOW + 7 * DAY;
        PlanHearing.forgetAll();
        new PlanHearing(pc, http, () -> now[0], keep).upToDate();
        check(pc.asks.equals(List.of("de", "de", "fresh de")), "the PC's own first, and only because that one is as old, one renewed there: " + pc.asks);
        check(keep.texts.get(pc.place).contains("tok-3"), "the renewed one outlives the app");
        pc.refuse = true;
        now[0] = NOW + 16 * DAY;
        PlanHearing.forgetAll();
        check("b".equals(new PlanHearing(pc, http, () -> now[0], keep).hear(WAV, "audio/wav", "de")) && "Bearer tok-3".equals(http.headers.get(1).get("Authorization")), "nine days without the PC: heard by the phone itself");
        check(pc.asks.size() == 3, "and nobody was asked for it");

        // enough left: nothing is asked; just under it: the PC's own is young, so nothing is renewed there
        Pc young = heard("b", NOW + PlanHearing.RENEW_MS);
        hearing(young, NOW).upToDate();
        check(young.asks.size() == 1, "five days left: nobody is asked");
        young.expiresAt = NOW + 9 * DAY;
        young.renewedUntil = NOW + 10 * DAY;
        hearing(young, NOW + 1).upToDate();
        check(young.asks.equals(List.of("de", "de")), "the PC's own is younger: taken as it is, no renewal");
        hearing(young, NOW + PlanHearing.RENEW_REST_MS + 1).upToDate();
        check(young.asks.size() == 2, "and it is the one that counts now");

        // a PC that gives none costs no time: the next link may be another PC of the company, with a good one
        Pc off = heard("c", NOW + 4 * DAY);
        off.refuse = true;
        hearing(off, NOW).upToDate();
        check(off.asks.equals(List.of("de", "de")), "it is not asked to renew what it does not have");
        Http still = new Http().answer(200, "{\"text\":\"still\"}");
        check("still".equals(new PlanHearing(off, still, () -> NOW).hear(WAV, "audio/wav", "de")) && "Bearer tok-1".equals(still.headers.get(0).get("Authorization")), "the known login goes on");
        off.refuse = false;
        off.expiresAt = NOW + 10 * DAY;
        hearing(off, NOW + 1).upToDate();
        hearing(off, NOW + 2).upToDate();
        check(off.asks.equals(List.of("de", "de", "de")), "the next link gets it, and then it is young");

        // a renewal is asked for once in half a day, whatever came of it; one that came too late for its answer is there at the next link
        Pc slow = heard("d", NOW + 4 * DAY);
        slow.renewedUntil = 0;
        hearing(slow, NOW + DAY).upToDate();
        hearing(slow, NOW + DAY + PlanHearing.RENEW_REST_MS - 1).upToDate();
        check(slow.asks.equals(List.of("de", "de", "fresh de", "de")), "no second renewal so soon: " + slow.asks);
        hearing(slow, NOW + DAY + PlanHearing.RENEW_REST_MS).upToDate();
        check(slow.asks.size() == 6, "half a day later there is");
        hearing(slow, NOW).upToDate();
        check(slow.asks.size() == 8, "a clock set back does not stop it");
        slow.expiresAt = NOW + 14 * DAY;
        hearing(slow, NOW + 1).upToDate();
        hearing(slow, NOW + 2).upToDate();
        check(slow.asks.size() == 9, "the late one is taken as the PC's own");

        // a dictation gets a newer login while the PC is asked: the older answer does not replace it, in memory or in the keep
        PlanHearing.forgetAll();
        Kept both = new Kept();
        Pc race = pc("h", NOW + 2 * DAY);
        new PlanHearing(race, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, both).hear(WAV, "audio/wav", "de");
        race.renewedUntil = NOW + 10 * DAY;
        race.meanwhile = () -> {
            race.meanwhile = null;
            check("y".equals(new PlanHearing(race, new Http().answer(401, "").answer(200, "{\"text\":\"y\"}"), () -> NOW, both).hear(WAV, "audio/wav", "de")), "refused, renewed, heard");
            race.expiresAt = NOW + 3 * DAY;
        };
        new PlanHearing(race, new Http(), () -> NOW, both).upToDate();
        Http newest = new Http().answer(200, "{\"text\":\"z\"}");
        new PlanHearing(race, newest, () -> NOW, both).hear(WAV, "audio/wav", "de");
        check(race.asks.equals(List.of("de", "fresh de", "de")) && "Bearer tok-2".equals(newest.headers.get(0).get("Authorization")) && both.texts.get(race.place).contains("tok-2"), "the newest stays: " + race.asks);

        // the other way round: a dictation is refused with the old login just after a new one came, and the new one stays kept
        PlanHearing.forgetAll();
        Kept late = new Kept();
        Pc turned = pc("i", NOW + 2 * DAY);
        new PlanHearing(turned, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, late).hear(WAV, "audio/wav", "de");
        turned.expiresAt = NOW + 10 * DAY;
        PlanHearing.Http refusing = (url, head, type, body, ms) -> {
            try { new PlanHearing(turned, new Http(), () -> NOW, late).upToDate(); } catch (InterruptedException stopped) { throw new IOException(stopped); }
            check(late.texts.get(turned.place).contains("tok-2"), "the new one came");
            turned.refuse = true;
            return new PlanHearing.Reply(401, "");
        };
        expectMissed(new PlanHearing(turned, refusing, () -> NOW, late), "audio/wav", "the old one is refused, and the PC is gone");
        check(String.valueOf(late.texts.get(turned.place)).contains("tok-2"), "the new one is still kept");

        // just after the app's start: a new one comes while a dictation reads the kept one, and the old one is not put back over it
        PlanHearing.forgetAll();
        Kept file = new Kept();
        Pc early = pc("m", NOW + 4 * DAY);
        new PlanHearing(early, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, file).hear(WAV, "audio/wav", "de");
        PlanHearing.forgetAll();
        early.expiresAt = NOW + 10 * DAY;
        Thread link = new Thread(() -> {
            try { new PlanHearing(early, new Http(), () -> NOW, file).upToDate(); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        });
        file.reading = () -> {
            link.start();
            try { link.join(300); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
        };
        new PlanHearing(early, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, file).hear(WAV, "audio/wav", "de");
        link.join();
        Http next = new Http().answer(200, "{\"text\":\"x\"}");
        new PlanHearing(early, next, () -> NOW, file).hear(WAV, "audio/wav", "de");
        check("Bearer tok-2".equals(next.headers.get(0).get("Authorization")) && file.texts.get(early.place).contains("tok-2"), "the new one is held and kept");

        // an older PC that names no hearing model renews the login, and one that names it has a shorter one: nothing good is lost
        Pc plainPc = heard("k", NOW + 4 * DAY);
        plainPc.hears = false;
        plainPc.expiresAt = NOW + 9 * DAY;
        hearing(plainPc, NOW).upToDate();
        Http rich = new Http().answer(200, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Gut.\"}\ndata: {\"type\":\"response.completed\"}\n");
        check("Gut.".equals(new PlanHearing(plainPc, rich, () -> NOW).best(WAV, "audio/wav", "p")) && "Bearer tok-2".equals(rich.headers.get(0).get("Authorization")), "the longer login, and the model known before");
        PlanHearing.forgetAll();
        Pc shorter = new Pc(NOW + 9 * DAY);
        shorter.place = "http://ready-l.localhost:1";
        new PlanHearing(shorter, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW).hear(WAV, "audio/wav", "de");
        shorter.refuse = true;
        hearing(shorter, NOW).upToDate();
        shorter.refuse = false;
        shorter.hears = true;
        shorter.expiresAt = NOW + 6 * DAY;
        hearing(shorter, NOW).upToDate();
        Http model = new Http().answer(200, "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Gut.\"}\ndata: {\"type\":\"response.completed\"}\n");
        check("Gut.".equals(new PlanHearing(shorter, model, () -> NOW).best(WAV, "audio/wav", "p")) && "Bearer tok-1".equals(model.headers.get(0).get("Authorization")), "asked again after a miss; the model comes, the longer login stays");

        // another PC of the company holds an older login, and cannot renew it: the phone keeps its own
        Pc older = heard("e", NOW + 4 * DAY);
        older.expiresAt = NOW + 2 * DAY;
        older.renewedUntil = 0;
        hearing(older, NOW).upToDate();
        Http own = new Http().answer(200, "{\"text\":\"own\"}");
        new PlanHearing(older, own, () -> NOW).hear(WAV, "audio/wav", "de");
        check(older.asks.equals(List.of("de", "de", "fresh de")) && "Bearer tok-1".equals(own.headers.get(0).get("Authorization")), "the one that lives longer stays");

        // back after weeks: the kept one is over, and is replaced at the link, before anybody speaks
        PlanHearing.forgetAll();
        Kept over = new Kept();
        Pc weeks = pc("f", NOW + 10 * DAY);
        over.texts.put(weeks.place, keptText("de", "tok-over", NOW - DAY));
        new PlanHearing(weeks, new Http(), () -> NOW, over).upToDate();
        check(weeks.asks.equals(List.of("de")) && over.texts.get(weeks.place).contains("tok-1"), "an expired one is replaced at the link");

        // a phone that never heard by itself gets no login, and without a PC there is nobody to ask
        PlanHearing.forgetAll();
        Pc never = pc("g", NOW + 10 * DAY);
        new PlanHearing(never, new Http(), () -> NOW, new Kept()).upToDate();
        never.place = null;
        new PlanHearing(never, new Http(), () -> NOW, new Kept()).upToDate();
        check(never.asks.isEmpty(), "no login here: none is fetched");
        PlanHearing.forgetAll();
    }

    /** 8.1.8: a Forget takes the company's login from memory and from the keep, whatever still runs. */
    private static void left() throws Exception {
        PlanHearing.forgetAll();
        Kept keep = new Kept();
        Pc gone = pc("left-a", NOW + 10 * DAY), stays = pc("left-b", NOW + 10 * DAY);
        for (Pc pc : List.of(gone, stays)) new PlanHearing(pc, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        check(PlanHearing.leave(gone.place, keep), "the Forget may end");
        check(!keep.texts.containsKey(gone.place) && keep.texts.get(stays.place).contains("tok-1"), "its login is off the disk, the other company's stays");
        Http other = new Http().answer(200, "{\"text\":\"b\"}");
        new PlanHearing(stays, other, () -> NOW, keep).hear(WAV, "audio/wav", "de");
        check(stays.asks.size() == 1 && "Bearer tok-1".equals(other.headers.get(0).get("Authorization")), "and goes on hearing");
        gone.refuse = true;
        Http silent = new Http().answer(200, "{\"text\":\"x\"}");
        expectMissed(new PlanHearing(gone, silent, () -> NOW, keep), "audio/wav", "nothing in memory either");
        check(silent.urls.isEmpty(), "no request with the login of a company the phone left");
        check(PlanHearing.leave(gone.place, keep) && PlanHearing.leave("http://left-never.localhost:1", keep) && PlanHearing.leave(gone.place, null), "nothing to delete is gone as well");

        // the phone leaves while the PC still answers a dictation: the words come, the login is held nowhere
        PlanHearing.forgetAll();
        Pc busy = pc("left-c", NOW + 10 * DAY);
        busy.meanwhile = () -> { busy.meanwhile = null; check(PlanHearing.leave(busy.place, keep), "left meanwhile"); };
        check("x".equals(new PlanHearing(busy, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep).hear(WAV, "audio/wav", "de")), "the dictation that ran ends well");
        check(!keep.texts.containsKey(busy.place), "its login did not come back to the disk");
        busy.refuse = true;
        expectMissed(new PlanHearing(busy, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep), "audio/wav", "nor to memory");
        // ... or while a link brings a younger one
        PlanHearing.forgetAll();
        Pc link = pc("left-d", NOW + 2 * DAY);
        new PlanHearing(link, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        link.expiresAt = NOW + 10 * DAY;
        link.meanwhile = () -> { link.meanwhile = null; PlanHearing.leave(link.place, keep); };
        new PlanHearing(link, new Http(), () -> NOW, keep).upToDate();
        check(link.asks.size() == 2 && !keep.texts.containsKey(link.place), "the younger one is not kept: " + link.asks);

        // the file stays although it was to go: the Forget stays open, this process does not use it, the next start deletes it
        for (boolean throwing : new boolean[] { false, true }) {
            PlanHearing.forgetAll();
            Kept held = new Kept();
            Pc pc = pc("left-e", NOW + 10 * DAY);
            held.texts.put(pc.place, keptText("de", "tok-kept", NOW + DAY));
            pc.refuse = true;
            held.stuck = !throwing;
            held.throwing = throwing;
            check(!PlanHearing.leave(pc.place, held), "not off the disk: the Forget does not end");
            held.throwing = false;
            Http unused = new Http().answer(200, "{\"text\":\"x\"}");
            expectMissed(new PlanHearing(pc, unused, () -> NOW, held), "audio/wav", "the file is not read again");
            check(unused.urls.isEmpty() && held.texts.containsKey(pc.place), "though it is still there");
            PlanHearing.forgetAll(); // the next start
            held.stuck = false;
            check(PlanHearing.leave(pc.place, held) && held.texts.isEmpty(), "the next start's Forget deletes it");
        }
        PlanHearing.forgetAll();
    }

    /** 8.1.8: the company removed the phone. The PC that gave the login turns it away, again and again: the login goes. */
    private static void removed() throws Exception {
        long gap = PlanHearing.AWAY_GAP_MS;
        Kept keep = new Kept();
        long[] now = { NOW };
        Pc pc = kept("removed-a", keep);
        PlanHearing hearing = new PlanHearing(pc, new Http(), () -> now[0], keep);
        for (int i = 0; i < 50; i++) { hearing.turnedAway("pc-a"); now[0] += 1_000; }
        check(keep.texts.containsKey(pc.place), "fifty tries in a minute are a PC that quits or starts, not a removal");
        now[0] = NOW + gap;
        hearing.turnedAway("pc-a");
        check(keep.texts.containsKey(pc.place), "twice: not yet");
        now[0] = NOW + 2 * gap;
        hearing.turnedAway("pc-a");
        check(!keep.texts.containsKey(pc.place), "the third time in a row: off the disk");
        pc.refuse = true;
        expectMissed(new PlanHearing(pc, new Http().answer(200, "{\"text\":\"x\"}"), () -> now[0], keep), "audio/wav", "and out of memory");
        pc.refuse = false;
        new PlanHearing(pc, new Http().answer(200, "{\"text\":\"x\"}"), () -> now[0], keep).hear(WAV, "audio/wav", "de");
        check(keep.texts.containsKey(pc.place), "paired again there after all: a new login is held as ever");

        // the app started anew in between: the kept login still says whose it is
        Pc anew = kept("removed-b", keep);
        PlanHearing.forgetAll();
        away(anew, keep, "pc-a", NOW, NOW + gap, NOW + 2 * gap);
        check(!keep.texts.containsKey(anew.place), "also one read from the disk");

        // another PC, or no PC known: it stays
        Pc second = kept("removed-c", keep);
        away(second, keep, "pc-b", NOW, NOW + gap, NOW + 2 * gap, NOW + 3 * gap);
        away(second, keep, null, NOW, NOW + gap, NOW + 2 * gap, NOW + 3 * gap);
        check(keep.texts.containsKey(second.place), "a PC that did not give it may just not know this phone yet");
        Pc before = pc("removed-d", NOW + 10 * DAY);
        keep.texts.put(before.place, keptText("de", "tok-before", NOW + DAY));
        away(before, keep, "pc-a", NOW, NOW + gap, NOW + 2 * gap, NOW + 3 * gap);
        check(keep.texts.containsKey(before.place), "a login from before the giver was kept runs out by itself");
        PlanHearing.forgetAll();
        Pc moved = pc("removed-e", NOW + 10 * DAY);
        moved.meanwhile = () -> { moved.meanwhile = null; moved.id = "pc-b"; };
        new PlanHearing(moved, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        away(moved, keep, "pc-a", NOW, NOW + gap, NOW + 2 * gap);
        away(moved, keep, "pc-b", NOW, NOW + gap, NOW + 2 * gap);
        check(keep.texts.containsKey(moved.place), "the link moved to another PC during the ask: nobody is named as its giver");

        // not in a row: the PC lets the phone in again, or a long time lies between
        Pc back = kept("removed-f", keep);
        away(back, keep, "pc-a", NOW, NOW + gap);
        new PlanHearing(back, new Http(), () -> NOW + gap + 1, keep).upToDate();
        away(back, keep, "pc-a", NOW + 2 * gap, NOW + 3 * gap);
        check(back.asks.size() == 1 && keep.texts.containsKey(back.place), "a link to it starts the count anew");
        Pc other = kept("removed-g", keep);
        away(other, keep, "pc-a", NOW, NOW + gap);
        other.id = "pc-b";
        new PlanHearing(other, new Http(), () -> NOW + gap + 1, keep).upToDate();
        away(other, keep, "pc-a", NOW + 2 * gap);
        check(!keep.texts.containsKey(other.place), "a link to another PC does not: that one may not know of the removal yet");
        Pc evenings = kept("removed-h", keep);
        for (int day = 0; day < 9; day++) away(evenings, keep, "pc-a", NOW + day * DAY);
        check(keep.texts.containsKey(evenings.place), "a PC that quits every evening never adds up");
        Pc clock = kept("removed-i", keep);
        away(clock, keep, "pc-a", NOW, NOW + gap, NOW - DAY);
        check(keep.texts.containsKey(clock.place), "a clock set back starts anew, too");
        away(clock, keep, "pc-a", NOW - DAY + gap, NOW - DAY + 2 * gap);
        check(!keep.texts.containsKey(clock.place), "and does not stop it");

        // the disk does not let it go: the next tries of the link go on trying
        Pc stuck = kept("removed-k", keep);
        keep.stuck = true;
        away(stuck, keep, "pc-a", NOW, NOW + gap, NOW + 2 * gap);
        check(keep.texts.containsKey(stuck.place), "still there");
        keep.stuck = false;
        away(stuck, keep, "pc-a", NOW + 3 * gap, NOW + 4 * gap, NOW + 5 * gap);
        check(!keep.texts.containsKey(stuck.place), "gone three tries later");
        Pc nowhere = pc("removed-l", NOW + 10 * DAY);
        nowhere.place = null;
        away(nowhere, keep, "pc-a", NOW, NOW + gap, NOW + 2 * gap);
        PlanHearing.forgetAll();
    }

    /** 8.1.8: a PC of the company says that it removed this phone: the login goes at once, and nothing that still runs brings it back. */
    private static void told() throws Exception {
        String words = "{\"text\":\"x\"}";
        Kept keep = new Kept();
        Pc pc = kept("told-a", keep), stays = pc("told-b", NOW + 10 * DAY);
        new PlanHearing(stays, new Http().answer(200, words), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        pc.id = "pc-b";
        new PlanHearing(pc, new Http(), () -> NOW, keep).removed();
        check(!keep.texts.containsKey(pc.place), "off the disk, whichever PC of the company gave it");
        check(keep.texts.get(stays.place).contains("tok-1"), "the other company's stays");
        pc.refuse = true;
        Http silent = new Http().answer(200, words);
        expectMissed(new PlanHearing(pc, silent, () -> NOW, keep), "audio/wav", "and out of memory");
        check(silent.urls.isEmpty(), "no request with the login of a company that removed the phone");
        pc.refuse = false;
        new PlanHearing(pc, new Http().answer(200, words), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        check(keep.texts.containsKey(pc.place), "taken back by the company: a new login is held as ever");

        // the app started anew in between: only the disk has it
        Pc anew = kept("told-c", keep);
        PlanHearing.forgetAll();
        new PlanHearing(anew, new Http(), () -> NOW, keep).removed();
        check(!keep.texts.containsKey(anew.place), "also one this process never read");
        Pc nowhere = pc("told-d", NOW + 10 * DAY);
        nowhere.place = null;
        new PlanHearing(nowhere, new Http(), () -> NOW, keep).removed();

        // paired again: the old row goes first, so the phone hears it was removed. The login is back at the next link, before any dictation
        for (boolean told : new boolean[] { true, false }) {
            Pc again = kept("told-again-" + told, keep);
            if (told) new PlanHearing(again, new Http(), () -> NOW, keep).removed();
            else away(again, keep, "pc-a", NOW, NOW + 2 * 60_000L, NOW + 4 * 60_000L);
            check(!keep.texts.containsKey(again.place), "its access ended: the login is gone");
            again.refuse = true;
            new PlanHearing(again, new Http(), () -> NOW, keep).upToDate();
            check(!keep.texts.containsKey(again.place), "a PC that gives none leaves it so");
            again.refuse = false;
            new PlanHearing(again, new Http(), () -> NOW, keep).upToDate();
            check(keep.texts.containsKey(again.place) && "de".equals(again.asks.get(again.asks.size() - 1)), "the next link brings it, for the language it was for: " + again.asks);
            int asked = again.asks.size();
            Http alone = new Http().answer(200, words);
            check("x".equals(new PlanHearing(again, alone, () -> NOW, keep).hear(WAV, "audio/wav", "de")) && again.asks.size() == asked, "so the phone hears by itself, with the PC off");
        }
        // but not where the person took the phone out, nor where it never had one
        Pc forgot = kept("told-forgot", keep);
        new PlanHearing(forgot, new Http(), () -> NOW, keep).removed();
        PlanHearing.leave(forgot.place, keep);
        int before = forgot.asks.size();
        new PlanHearing(forgot, new Http(), () -> NOW, keep).upToDate();
        Pc never = pc("told-never", NOW + 10 * DAY);
        new PlanHearing(never, new Http(), () -> NOW, keep).removed();
        new PlanHearing(never, new Http(), () -> NOW, keep).upToDate();
        check(forgot.asks.size() == before && never.asks.isEmpty(), "no login is fetched for them");

        // removed while the PC still answers a dictation: the words come, the login is held nowhere
        PlanHearing.forgetAll();
        Pc busy = pc("told-e", NOW + 10 * DAY);
        busy.meanwhile = () -> { busy.meanwhile = null; new PlanHearing(busy, new Http(), () -> NOW, keep).removed(); };
        check("x".equals(new PlanHearing(busy, new Http().answer(200, words), () -> NOW, keep).hear(WAV, "audio/wav", "de")), "the dictation that ran ends well");
        check(!keep.texts.containsKey(busy.place), "its login did not come back to the disk");
        busy.refuse = true;
        expectMissed(new PlanHearing(busy, new Http().answer(200, words), () -> NOW, keep), "audio/wav", "nor to memory");

        // removed while a link asks for a younger login, or for one that names the hearing model but lives shorter than the one held
        for (boolean younger : new boolean[] { true, false }) {
            PlanHearing.forgetAll();
            Pc link = pc("told-f-" + younger, NOW + 2 * DAY);
            link.hears = younger;
            new PlanHearing(link, new Http().answer(200, words), () -> NOW, keep).hear(WAV, "audio/wav", "de");
            check(keep.texts.containsKey(link.place), "held");
            link.hears = true;
            link.expiresAt = younger ? NOW + 10 * DAY : NOW + DAY;
            link.meanwhile = () -> { link.meanwhile = null; new PlanHearing(link, new Http(), () -> NOW, keep).removed(); };
            new PlanHearing(link, new Http(), () -> NOW, keep).upToDate();
            check(link.meanwhile == null && !keep.texts.containsKey(link.place), "neither the asked one nor the one from before comes back: " + link.asks);
            link.refuse = true;
            expectMissed(new PlanHearing(link, new Http().answer(200, words), () -> NOW, keep), "audio/wav", "not in memory either");
        }
        PlanHearing.forgetAll();
    }

    /** A PC of its own ("pc-a") whose login tok-1 this phone holds, in memory and in `keep`. */
    private static Pc kept(String name, Kept keep) throws Exception {
        PlanHearing.forgetAll();
        Pc pc = pc(name, NOW + 10 * DAY);
        new PlanHearing(pc, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW, keep).hear(WAV, "audio/wav", "de");
        check(keep.texts.get(pc.place).contains("tok-1"), "held");
        return pc;
    }

    /** PC `id` turns the phone away at each of these times. */
    private static void away(Pc pc, Kept keep, String id, long... times) {
        for (long at : times) new PlanHearing(pc, new Http(), () -> at, keep).turnedAway(id);
    }

    /** A PC of its own whose login names the hearing model. */
    private static Pc pc(String name, long expiresAt) {
        Pc pc = new Pc(expiresAt);
        pc.hears = true;
        pc.place = "http://ready-" + name + ".localhost:1";
        return pc;
    }

    /** The same, and this phone heard with its login tok-1 already. */
    private static Pc heard(String name, long expiresAt) throws Exception {
        PlanHearing.forgetAll();
        Pc pc = pc(name, expiresAt);
        new PlanHearing(pc, new Http().answer(200, "{\"text\":\"x\"}"), () -> NOW).hear(WAV, "audio/wav", "de");
        return pc;
    }

    private static PlanHearing hearing(Pc pc, long now) { return new PlanHearing(pc, new Http(), () -> now); }
    /** The plan's dictation writes the login's own name for a pause; it goes before and after the words (26.12.2026). */
    private static void accountName() throws Exception {
        PlanHearing.forgetAll();
        Kept keep = new Kept();
        Pc pc = pc("name", NOW + 10 * DAY);
        pc.names = null;
        String[] written = { "Muster Lernraum. Und diese Liste bitte.", "Und diese Liste bitte. Muster Lernraum.",
                "Schick das an Muster Lernraum.", "Muster Lernraum?", "Ist das fertig? Muster Lernraum. Dann weiter.",
                "Muster.", "Wir fragen Dr. Muster Lernraum.", "Muster Lernraum.",
                "Ja. Muster Lernraum.", "Mein Name ist:\nMuster Lernraum" };
        Http http = new Http().answer(200, Json.write(Json.map("text", written[0])));
        for (String words : written) http.answer(200, Json.write(Json.map("text", words)));
        PlanHearing hearing = new PlanHearing(pc, http, () -> NOW, keep);
        check(written[0].equals(hearing.hear(WAV, "audio/wav", "de")), "a PC from before: the words as written");
        pc.names = List.of("lernraummuster");
        hearing.upToDate();
        hearing.upToDate();
        check(pc.asks.size() == 2, "a login without the names is asked for once more");
        String[] meant = { "Und diese Liste bitte.", "Und diese Liste bitte.", written[2], written[3], written[4], written[5], written[6], "", "Ja.", written[9] };
        for (int i = 0; i < written.length; i++) {
            String text = hearing.hear(WAV, "audio/wav", "de");
            check(meant[i].equals(text), written[i] + " -> " + text);
        }
        PlanHearing.forgetAll();
        Http later = new Http().answer(200, Json.write(Json.map("text", written[0])));
        check(meant[0].equals(new PlanHearing(pc, later, () -> NOW, keep).hear(WAV, "audio/wav", "de")) && pc.asks.size() == 2, "the names are kept with the login");
        PlanHearing.forgetAll();
    }

    private static void expectMissed(PlanHearing hearing, String mime, String what) throws InterruptedException {
        try { hearing.hear(WAV, mime, "de"); check(false, what + ": Missed"); }
        catch (PlanHearing.Missed missed) { check(true, what); }
    }
}
