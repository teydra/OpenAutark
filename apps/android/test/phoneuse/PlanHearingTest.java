// Owns: host checks of the phone's own dictation hearing (PlanHearing, STIMME 21.11.2026): the request is the PC's
// (POST the endpoint, Bearer + ChatGPT-Account-Id, multipart file named dictation.<wav|ogg> with its type, then the PC's
// language hint), the login is asked once and kept per PC until it nears its expiry or the language changes, a 401 asks
// the PC for a fresh login once and tries again, a second 401 rests that PC's direct way for REST_MS, every other failure
// is Missed (a PC without a login, a 500, a broken answer, a format the endpoint is not sent), no words is "", and the
// token never appears in a text or a reason. The PC's login is asked with the device key's proof: the same signature the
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

    /** A fake PC: hands out logins tok-1, tok-2, … (or refuses), counts the asks. */
    private static final class Pc implements PlanHearing.Pc {
        final List<String> asks = new ArrayList<>();
        String place = "http://company-1.localhost:4711";
        boolean refuse;
        boolean hears;
        long expiresAt;
        Pc(long expiresAt) { this.expiresAt = expiresAt; }
        @Override public Map<String, Object> login(String language, boolean fresh) throws PlanHearing.Missed {
            asks.add((fresh ? "fresh " : "") + language);
            if (refuse) throw new PlanHearing.Missed("the PC gives no plan login");
            Map<String, Object> answer = new LinkedHashMap<>();
            answer.put("token", "tok-" + asks.size());
            answer.put("accountId", "acct-test");
            answer.put("expiresAt", (double) expiresAt);
            if (language != null) answer.put("language", language.substring(0, 2));
            if (hears) answer.put("hearing", Json.map("model", "model-that-hears", "system", "The rules.\nNames: Tomasz"));
            return answer;
        }
        @Override public String place() { return place; }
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
        check("autark-plan-login\ndev_phone\n1800000000000".equals(PlanHearing.proofText("dev_phone", NOW)), "the signed text, as the PC's planProofText");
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
        @Override public String load(String place) { if (throwing) throw new IllegalStateException("keystore"); return texts.get(place); }
        @Override public void save(String place, String value) { if (throwing) throw new IllegalStateException("keystore"); texts.put(place, value); saved.add(place); }
        @Override public void forget(String place) { if (throwing) throw new IllegalStateException("keystore"); texts.remove(place); forgotten.add(place); }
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
        check("Ganz.".equals(HearingModel.read("data: {\"type\":\"response.output_item.done\",\"item\":{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"Ganz.\"}]}}\ndata: {\"type\":\"response.completed\"}\n")), "a stream without deltas says it in its item");
        try { new PlanHearing(pc, new Http(), () -> NOW, keep).best(WAV, "audio/ogg", "p"); check(false, "WAV only"); } catch (PlanHearing.Missed missed) { check(true, "Missed"); }

        // a login kept from before the PC named the model: used for the plain hearing, asked for once more afterwards
        PlanHearing.forgetAll();
        Pc old = new Pc(NOW + 3_600_000);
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

    private static void expectMissed(PlanHearing hearing, String mime, String what) throws InterruptedException {
        try { hearing.hear(WAV, mime, "de"); check(false, what + ": Missed"); }
        catch (PlanHearing.Missed missed) { check(true, what); }
    }
}
