// Owns: the phone's own hearing of a dictation piece (STIMME 21.11.2026, owner: "transcribing via Codex does not have to
// go over the PC"): the piece goes from the phone straight to the person's ChatGPT plan dictation endpoint – the PC's
// runtime/voice/plan-transcribe.ts request (one multipart POST: the file as it is, named dictation.<wav|ogg>, and the
// language hint the PC would send) – with the plan login the PC hands to this paired phone (voice.planLogin: access
// token, account id, expiry, hint). The PC hands it only to this app's native side: each ask carries `at` and `proof`,
// the phone's Ed25519 device key's signature of proofText (the page shares the device token but never the key). A page cannot make that request (chatgpt.com refuses other origins' preflight,
// measured 21.11.2026), so the app does it for the page (NativePort 'hear') and for the bubble's dictation (Dictation).
// The login stays in this process's memory, one per PC origin, until it expires (or the language asked changes); a 401
// asks the PC once for a fresh one (Codex refreshes it there) and tries again; a fresh login rejected too rests the
// direct way of that PC for REST_MS. Every other failure is Missed: the caller sends the piece the PC's way as before.
// Einfach-Runde 29.11.2026 (owner: the bubble said "PC not connected" while the plan could hear it): the login is also
// kept between process starts (Keep – KeptLogins, encrypted with a key of the Android Keystore), so a phone whose app
// Android restarted hears at its plan without its PC until the token expires; a rejected login leaves the keep too.
// 2.1.114: best() asks the same plan's hearing model for a take's better words (HearingModel's request) with the same login
// and the same rules; the model and its system text come from the PC with the login and are kept with it, so this works while
// the PC is off. A login kept from before that is asked for once more (upToDate).
// T62: a login lives ten days and Codex renews it only in its last minutes, so a PC that went off late in them left the phone
// without its own hearing soon after. While a PC answers, one with less than RENEW_MS left is replaced: at every link to the PC
// (UseLink.attach) and after a hearing.
// 8.1.8: the login goes when the phone leaves its company: with every Forget (leave); when a PC of the company says that this
// phone has no access any more (removed); and, for a phone that was off at that moment, when the PC that gave it turned this
// phone away AWAY_TIMES times in a row (turnedAway). After the last two the pairing stays until the person taps it away, and a phone
// the company takes back (paired again: its old row goes first) gets a login at its next link (returned).
// Pure Java (the PC, HTTP and the keep behind interfaces), so a host test pins it (test/phoneuse/PlanHearingTest.java).
// 3.1.71: line() opens the live line with the same login (MoonLine: words while they are spoken), at api.openai.com.
// 18.1.15: with a Deepgram key on the PC that line runs there first, with a pass of a few minutes (FluxPass).
// Never: logs or shows a token or an account id, or stores one on disk other than through Keep; sends the audio or the
// token anywhere but OpenAI's endpoints named here and in HearingModel and MoonLine, or the live line's sound to the address of a FluxPass; follows a redirect; refreshes a token itself.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.WebSocketClient;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.function.LongSupplier;

public final class PlanHearing {
    public static final String ENDPOINT = "https://chatgpt.com/backend-api/transcribe";
    /** One request's limit, as the PC's (PLAN_TRANSCRIBE_MS). */
    static final int REQUEST_MS = 45_000;
    /** The hearing model may think that long before its answer goes on (the PC's LISTEN_TIMEOUT_MS). */
    static final int BEST_MS = 120_000;
    /** The PC's answer with a login; a fresh one waits for Codex's refresh there (up to 20 s). */
    static final long LOGIN_MS = 15_000;
    static final long FRESH_MS = 30_000;
    /** After a fresh login was rejected too, the direct way of that PC rests this long. */
    static final long REST_MS = 60 * 60_000;
    /** A login this close to its expiry is asked again. */
    static final long MARGIN_MS = 60_000;
    /** While a PC answers, a login with less than this left is replaced. Once that worked, the phone hears by itself at least this long after the last PC went. */
    static final long RENEW_MS = 5 * 24 * 60 * 60_000L;
    /** A renewal at a PC is asked for once in this long, whatever came of it: it turns the login over there. The login a PC has anyway is asked for at every link. */
    static final long RENEW_REST_MS = 12 * 60 * 60_000L;
    /** The PC that gave the login ended this many handshakes in a row while it was online: it removed this phone. One is no proof, a PC
     *  that quits or starts looks the same. They count when at least AWAY_GAP_MS and at most AWAY_ROW_MS lie between two of them. */
    static final int AWAY_TIMES = 3;
    static final long AWAY_GAP_MS = 60_000L;
    static final long AWAY_ROW_MS = 10 * 60_000L;
    /** The endpoint takes 25 MB; the answer is read up to 4 MiB (an event stream has an event per word), a text up to 100 000 chars (as the PC). */
    static final int MAX_AUDIO = 25 * 1024 * 1024;
    private static final int MAX_ANSWER = 4 * 1024 * 1024;
    private static final int MAX_TEXT = 100_000;

    /** The piece was not heard here: the PC's way follows. The message is a short reason, never a value. */
    public static class Missed extends Exception {
        private static final long serialVersionUID = 1L;
        Missed(String why) { super(why); }
    }

    /** OpenAI's filter stopped the hearing model's answer: the page asks for the words alone instead of the same again (best-direct.ts). */
    public static final class Blocked extends Missed {
        private static final long serialVersionUID = 1L;
        Blocked(String filter) { super("blocked by " + filter); }
    }

    /** The PC: its voice.planLogin answer (a map) for `language` (a tag or null), or Missed; which company it is of (`place`), and
     *  which of its PCs the link is on now (`id`: its fingerprint, or null). */
    interface Pc {
        Map<String, Object> login(String language, boolean fresh) throws Missed, InterruptedException;
        String place();
        String id();
        /** Its voice.liveLogin answer: {url, token, expiresAt} for a line at Deepgram. */
        default Map<String, Object> live(String language) throws Missed, InterruptedException { throw new Missed("no live login"); }
    }

    /** One POST and its answer. */
    interface Http { Reply post(String url, Map<String, String> headers, String contentType, byte[] body, int timeoutMs) throws IOException; }

    /** Where a PC's login outlives this process (one opaque text per PC origin); every failure reads as "none kept". */
    interface Keep {
        String load(String place);
        void save(String place, String value);
        /** True once nothing of this place is stored any more (also when nothing was). */
        boolean forget(String place);
    }

    static final class Reply {
        final int status;
        final String body;
        Reply(int status, String body) { this.status = status; this.body = body; }
    }

    private static final class Login {
        final String place, asked, token, account, language;
        /** The PC that gave it (its fingerprint); null: not known, or the login is from before that was kept. */
        final String from;
        /** The plan's hearing model and its whole system text; null: hearing again is off there, or the login is from before. */
        final Map<String, Object> hearing;
        final long expires;
        /** What names its account (AccountFill takes that off what the plan wrote); null: the login is from before. */
        final Object names;
        /** How often this place's login had gone (drops) when this one was asked for or read. */
        final int drop;
        Login(String place, String asked, String token, String account, String language, Object hearing, long expires, String from, Object names, int drop) {
            this.place = place; this.asked = asked; this.token = token; this.account = account; this.language = language; this.expires = expires; this.from = from; this.names = names; this.drop = drop;
            @SuppressWarnings("unchecked") Map<String, Object> named = hearing instanceof Map ? (Map<String, Object>) hearing : null;
            this.hearing = named != null && Json.str(named, "model") != null && Json.str(named, "system") != null ? named : null;
        }
    }

    /** Guarded by PlanHearing.class: the logins by PC origin, and until when a PC's direct way rests. */
    private static final Map<String, Login> logins = new LinkedHashMap<>();
    private static final Map<String, Long> resting = new LinkedHashMap<>();
    /** The PCs asked once more in this process because the kept login named no hearing model. */
    private static final Set<String> renewed = new HashSet<>();
    /** When this process last asked a PC to renew an ageing login. */
    private static final Map<String, Long> tried = new LinkedHashMap<>();
    /** How often in a row the PC that gave the login turned this phone away, and when last: {times, at}. */
    private static final Map<String, long[]> away = new LinkedHashMap<>();
    /** The places this phone left in this process: nothing is held for one again (a new company gets a new place). */
    private static final Set<String> left = new HashSet<>();
    /** How often a place's login went in this process because the phone left or was removed: one from before the last time is not held. */
    private static final Map<String, Integer> drops = new LinkedHashMap<>();
    /** The places whose login went because a PC ended this phone's access, with the language it was for. */
    private static final Map<String, String> ended = new LinkedHashMap<>();

    private final Pc pc;
    private final Http http;
    private final LongSupplier clock;
    /** Null: the login lives in memory only. */
    private final Keep keep;

    PlanHearing(Pc pc, Http http, LongSupplier clock) { this(pc, http, clock, null); }

    PlanHearing(Pc pc, Http http, LongSupplier clock, Keep keep) { this.pc = pc; this.http = http; this.clock = clock; this.keep = keep; }

    /** The real endpoint and clock for the PC `pc` (UseLink.hearing: the phone's link to its PC), its login kept in `keep`. */
    static PlanHearing of(Pc pc, Keep keep) { return new PlanHearing(pc, PlanHearing::https, System::currentTimeMillis, keep); }

    /** The piece's text ("" when no words were heard), heard by the plan from this phone; Missed otherwise. Not the main thread. */
    public String hear(byte[] audio, String mime, String language) throws Missed, InterruptedException {
        String name = "audio/ogg".equals(mime) ? "dictation.ogg" : "audio/wav".equals(mime) ? "dictation.wav" : null;
        if (name == null || audio == null || audio.length == 0 || audio.length > MAX_AUDIO) throw new Missed("not a dictation piece");
        return ask(SpeechLang.valid(language), false, (login) -> AccountFill.without(text(send(login, audio, mime, name, REQUEST_MS), login.token), login.names));
    }

    /** The same for a sound that is worth hearing only at once: with the login this phone already has, and the plan's answer within
     *  `timeoutMs`. Missed otherwise; the PC is not asked for anything. Not the main thread. */
    public String soon(byte[] audio, String language, int timeoutMs) throws Missed {
        String place = pc.place();
        Login login = place == null ? null : held(place, SpeechLang.valid(language), false, clock.getAsLong());
        if (login == null) throw new Missed("no login at hand"); // nor is there one while the direct way rests (ask)
        return AccountFill.without(text(send(login, audio, "audio/wav", "dictation.wav", timeoutMs), login.token), login.names);
    }

    /** The live line: at Deepgram with a pass from the PC, else dialled with the login this phone already has. Missed otherwise, and nothing
     *  else changes by it: whether the login still counts is for the sentences to find out, which are read by hear() anyway. Not the main thread. */
    MoonLine.Open line(String language, WebSocketClient.Listener listener) throws Missed, InterruptedException {
        String place = pc.place(), asked = SpeechLang.valid(language);
        MoonLine.Open flux = place == null ? null : flux(place, asked, listener);
        if (flux != null) return flux;
        Login login = place == null ? null : held(place, asked, false, clock.getAsLong());
        if (login == null) throw new Missed("no login at hand");
        StringBuilder headers = new StringBuilder();
        for (Map.Entry<String, String> header : authorized(login).entrySet()) headers.append(header.getKey()).append(": ").append(header.getValue()).append("\r\n");
        WebSocketClient socket = null;
        try {
            socket = WebSocketClient.connect(MoonLine.URL, listener, headers.toString());
            socket.sendText(MoonLine.hello(login.language));
            return new MoonLine.Open(socket, null);
        } catch (IOException failed) {
            if (socket != null) socket.close();
            throw new Missed("the live line was not reached");
        }
    }

    /** The line at Deepgram; null: no pass, or it was not let in. */
    private MoonLine.Open flux(String place, String asked, WebSocketClient.Listener listener) throws InterruptedException {
        synchronized (PlanHearing.class) { if (left.contains(place)) return null; }
        FluxPass pass = FluxPass.of(pc, place, asked, clock.getAsLong());
        if (pass == null) return null;
        Runnable lost = () -> FluxPass.rest(place, clock.getAsLong());
        try { return new MoonLine.Open(WebSocketClient.connect(pass.url, listener, "Authorization: Bearer " + pass.token + "\r\n"), lost); }
        catch (IOException | RuntimeException refused) {
            lost.run();
            return null;
        }
    }

    /**
     * 2.1.114: the answer of the plan's hearing model to a take, as it came (the page reads words and notes from it); Missed when it gave
     * none (Blocked: a filter stopped it), or when nothing here says which model hears. `prompt`: the context and the ask, written by the page. Not the main thread.
     */
    public String best(byte[] audio, String mime, String prompt) throws Missed, InterruptedException {
        if (!"audio/wav".equals(mime) || audio == null || audio.length == 0 || audio.length > MAX_AUDIO || prompt == null || prompt.isEmpty()) throw new Missed("not a take");
        return ask(null, true, (login) -> {
            Map<String, String> headers = authorized(login);
            headers.put("Accept", "text/event-stream");
            headers.put("originator", "autark");
            Reply reply = post(HearingModel.ENDPOINT, headers, "application/json",
                    HearingModel.body(Json.str(login.hearing, "model"), Json.str(login.hearing, "system"), prompt, audio, mime), BEST_MS);
            answered(reply);
            String stream = reply.body == null ? "" : reply.body;
            String text = HearingModel.read(stream);
            String filter = text == null ? HearingModel.blockedBy(stream) : null;
            if (filter != null) throw new Blocked(filter);
            if (text == null) throw new Missed("the hearing model gave no text");
            return clean(text, login.token);
        });
    }

    /** One request with a login: its text, or Unauthorized when the plan refused that login. */
    private interface Request { String with(Login login) throws Missed; }

    private static final class Unauthorized extends Missed {
        private static final long serialVersionUID = 1L;
        Unauthorized() { super("the plan refused the login"); }
    }

    /** `request` with this PC's login; a refused one is refreshed by the PC once, and a second refusal rests the direct way. */
    private String ask(String asked, boolean listens, Request request) throws Missed, InterruptedException {
        String place = pc.place();
        if (place == null) throw new Missed("no PC");
        long now = clock.getAsLong();
        synchronized (PlanHearing.class) {
            Long until = resting.get(place);
            if (until != null && now < until) throw new Missed("resting");
        }
        Login login = login(place, asked, listens, now);
        try { return request.with(login); } catch (Unauthorized first) { forget(login); }
        login = fetch(place, login.asked, true, now);
        if (listens && login.hearing == null) throw new Missed("no model of the plan hears");
        try { return request.with(login); }
        catch (Unauthorized again) {
            forget(login);
            synchronized (PlanHearing.class) { resting.put(place, now + REST_MS); }
            throw again;
        }
    }

    /**
     * While a PC answers: the login this phone has is made ready for the time without one. With less than RENEW_MS left it is
     * replaced by the PC's own, and when that is as old, by one Codex refreshes there. One kept from before the PC named its hearing
     * model or the account's names is asked for once more (one time per process), so that both are there too. A phone that never heard by
     * itself has no login and gets none here; one whose login went with its access does (returned). Whatever does not come leaves the known one as it is. Not the main thread.
     */
    public void upToDate() throws InterruptedException {
        String place = pc.place();
        if (place == null) return;
        Login known;
        synchronized (PlanHearing.class) { known = logins.get(place); }
        if (known == null) known = kept(place);
        if (known == null) { returned(place); return; }
        if (known.from != null && known.from.equals(pc.id())) synchronized (PlanHearing.class) { away.remove(place); } // it lets this phone in
        long now = clock.getAsLong();
        boolean silent;
        synchronized (PlanHearing.class) { silent = (known.hearing == null || known.names == null) && renewed.add(place); }
        if (!silent && !ageing(known, now)) return;
        try { known = better(known, given(place, known.asked, false, now)); }
        catch (Missed none) { // the known one goes on, and the next link asks again: it may be another PC of the company
            if (silent) synchronized (PlanHearing.class) { renewed.remove(place); }
            return;
        }
        if (!ageing(known, now)) return;
        synchronized (PlanHearing.class) {
            Long last = tried.get(place);
            if (last != null && now >= last && now - last < RENEW_REST_MS) return;
            tried.put(place, now);
        }
        try { better(known, given(place, known.asked, true, now)); } catch (Missed none) { /* the known one goes on */ }
    }

    /** A PC lets this phone in whose access had ended in this process: the company took it back, and the login that went then comes
     *  again now, not only with the next dictation – by then the PC may be off. */
    private void returned(String place) throws InterruptedException {
        String asked;
        synchronized (PlanHearing.class) {
            if (!ended.containsKey(place)) return;
            asked = ended.get(place);
        }
        try { fetch(place, asked, false, clock.getAsLong()); } catch (Missed none) { /* the next link asks again */ }
    }

    /** This phone leaves the company at `place`: its login goes from memory and `keep`, and a dictation still running brings none back.
     *  True once nothing of it is stored any more; false: the Forget stays open and asks again at the next start. */
    static boolean leave(String place, Keep keep) {
        synchronized (PlanHearing.class) {
            left.add(place);
            ended.remove(place);
            return drop(place, keep);
        }
    }

    /** A PC of the company said that this phone has no access there any more: the login goes now, whichever PC gave it. One the
     *  company gives after that is held as ever (it may take the phone back). Any thread but the main one. */
    public void removed() {
        String place = pc.place();
        if (place == null) return;
        synchronized (PlanHearing.class) {
            Login held = logins.get(place);
            if (held == null) held = kept(place);
            if (held != null) ended.put(place, held.asked);
            drop(place, keep);
        }
    }

    /** The PC `id` was online and ended the handshake with this phone. The login it gave goes with the AWAY_TIMES-th time in a row
     *  (AWAY_GAP_MS); another PC's stays, for `id` may just not know this phone yet. Any thread but the main one. */
    public void turnedAway(String id) {
        String place = pc.place();
        if (place == null || id == null) return;
        long now = clock.getAsLong();
        synchronized (PlanHearing.class) {
            Login held = logins.get(place);
            if (held == null && (held = kept(place)) != null) logins.put(place, held); // read once, not at every try of the link
            if (held == null || !id.equals(held.from)) return;
            long[] before = away.get(place);
            long since = before == null ? -1 : now - before[1];
            if (since >= 0 && since < AWAY_GAP_MS) return;
            long times = since >= 0 && since <= AWAY_ROW_MS ? before[0] + 1 : 1;
            if (times < AWAY_TIMES) { away.put(place, new long[] { times, now }); return; }
            ended.put(place, held.asked);
            drop(place, keep);
        }
    }

    /** Nothing of `place` is known here any more; true once its keep holds nothing either. Called with the lock. */
    private static boolean drop(String place, Keep keep) {
        logins.remove(place); resting.remove(place); renewed.remove(place); tried.remove(place); away.remove(place);
        FluxPass.forget(place);
        drops.merge(place, 1, Integer::sum);
        try { return keep == null || keep.forget(place); } catch (RuntimeException stays) { return false; }
    }

    private static boolean ageing(Login login, long now) { return login.expires - now < RENEW_MS; }

    /** The one that goes on, and then it is held: of `given` and the one held by now (a dictation may have fetched one while the PC
     *  was asked; `known` when there is none) the one that lives longer, with the hearing model either of them names. Another PC of
     *  the company may hand out an older login, or be too old to name the model. A `known` that went meanwhile does not come back. */
    private Login better(Login known, Login given) {
        synchronized (PlanHearing.class) {
            Login held = logins.get(known.place);
            if (held == null && known.drop == dropsOf(known.place)) held = known;
            if (held == null) return given; // removed while the PC was asked: a phone without a login gets none here (upToDate)
            Login longer = given.expires > held.expires ? given : held;
            Map<String, Object> hearing = longer.hearing != null ? longer.hearing : longer == given ? held.hearing : given.hearing;
            Object names = longer.names != null ? longer.names : longer == given ? held.names : given.names;
            if (longer == held && hearing == held.hearing && names == held.names) return held;
            return hold(new Login(longer.place, longer.asked, longer.token, longer.account, longer.language, hearing, longer.expires, longer.from, names, longer.drop));
        }
    }

    /** The cached login of this PC (memory, then the keep) for this language – `listens`: one that names the hearing model, in
     *  whatever language –, or a new one from the PC. */
    private Login login(String place, String asked, boolean listens, long now) throws Missed, InterruptedException {
        Login held = held(place, asked, listens, now);
        if (held != null) return held;
        Login before;
        synchronized (PlanHearing.class) {
            before = logins.get(place);
            if (before == null) before = kept(place);
        }
        // the hearing model takes any language: the one asked for so far stays
        Login login = fetch(place, listens && before != null ? before.asked : asked, false, now);
        if (listens && login.hearing == null) throw new Missed("no model of the plan hears");
        return login;
    }

    /** The usable one of those this phone already has, or null. */
    private Login held(String place, String asked, boolean listens, long now) {
        synchronized (PlanHearing.class) { // the keep is read under the lock too: a login that comes meanwhile is not replaced by an older one
            Login known = logins.get(place);
            if (usable(known, asked, listens, now)) return known;
            Login kept = kept(place);
            if (!usable(kept, asked, listens, now)) return null;
            logins.put(place, kept);
            return kept;
        }
    }

    /** A login from the PC, held from now on. */
    private Login fetch(String place, String asked, boolean fresh, long now) throws Missed, InterruptedException { return hold(given(place, asked, fresh, now)); }

    /** A usable login from the PC (`fresh`: Codex refreshes it there first), held nowhere yet. */
    private Login given(String place, String asked, boolean fresh, long now) throws Missed, InterruptedException {
        String from = pc.id();
        int drop = dropsOf(place);
        Map<String, Object> answer = pc.login(asked, fresh);
        if (from != null && !from.equals(pc.id())) from = null; // the link moved meanwhile: either may have answered
        String token = Json.str(answer, "token");
        long expires = Json.num(answer, "expiresAt", -1);
        if (token == null || token.isEmpty() || !token.trim().equals(token) || token.matches(".*\\s.*") || expires - now <= MARGIN_MS) throw new Missed("no usable login");
        return new Login(place, asked, token, Json.str(answer, "accountId"), Json.str(answer, "language"), answer.get("hearing"), expires, from, answer.get("names"), drop);
    }

    /** `login` is its PC's from now on, in memory and in the keep: both under the lock, so that the two never hold different ones. For a
     *  place this phone left, or whose login went while the PC was asked, it is held nowhere. */
    private Login hold(Login login) {
        synchronized (PlanHearing.class) {
            if (left.contains(login.place) || login.drop != dropsOf(login.place)) return login;
            away.remove(login.place); ended.remove(login.place);
            logins.put(login.place, login);
            if (keep != null) {
                try { keep.save(login.place, Json.write(Json.map("asked", login.asked, "token", login.token, "account", login.account, "language", login.language, "hearing", login.hearing, "expires", login.expires, "from", login.from, "names", login.names))); }
                catch (RuntimeException unkept) { /* memory still has it */ }
            }
        }
        return login;
    }

    private static int dropsOf(String place) { synchronized (PlanHearing.class) { return drops.getOrDefault(place, 0); } }

    private static boolean usable(Login login, String asked, boolean listens, long now) {
        return login != null && login.expires - now > MARGIN_MS && (listens ? login.hearing != null : same(login.asked, asked));
    }

    /** The keep's login of this PC, or null (none, unreadable, or no keep). */
    private Login kept(String place) {
        if (keep == null) return null;
        synchronized (PlanHearing.class) { if (left.contains(place)) return null; } // its file may still be there: the next start deletes it
        int drop = dropsOf(place);
        try {
            String text = keep.load(place);
            if (text == null) return null;
            Map<String, Object> map = Json.object(text);
            String token = Json.str(map, "token");
            if (token == null || token.isEmpty()) return null;
            return new Login(place, Json.str(map, "asked"), token, Json.str(map, "account"), Json.str(map, "language"), map.get("hearing"), Json.num(map, "expires", -1), Json.str(map, "from"), map.get("names"), drop);
        } catch (RuntimeException unreadable) {
            return null;
        }
    }

    /** The plan refused `login`: it goes from memory and the keep, unless a newer one took its place meanwhile. */
    private void forget(Login login) {
        synchronized (PlanHearing.class) {
            Login held = logins.get(login.place);
            if (held != null && !held.token.equals(login.token)) return;
            logins.remove(login.place);
            if (keep != null) {
                try { keep.forget(login.place); } catch (RuntimeException ignored) { /* it is refused again next time */ }
            }
        }
    }

    private Reply send(Login login, byte[] audio, String mime, String name, int timeoutMs) throws Missed {
        String boundary = "autark" + Long.toHexString(new SecureRandom().nextLong() & Long.MAX_VALUE);
        return post(ENDPOINT, authorized(login), "multipart/form-data; boundary=" + boundary, multipart(boundary, audio, mime, name, login.language), timeoutMs);
    }

    private static Map<String, String> authorized(Login login) {
        Map<String, String> headers = new LinkedHashMap<>();
        headers.put("Authorization", "Bearer " + login.token);
        if (login.account != null && !login.account.isEmpty()) headers.put("ChatGPT-Account-Id", login.account);
        return headers;
    }

    private Reply post(String url, Map<String, String> headers, String type, byte[] body, int timeoutMs) throws Missed {
        try { return http.post(url, headers, type, body, timeoutMs); } catch (IOException failed) { throw new Missed("the plan was not reached"); }
    }

    /** The form the PC's FormData sends: the file, then the language when there is one. */
    static byte[] multipart(String boundary, byte[] audio, String mime, String name, String language) {
        ByteArrayOutputStream out = new ByteArrayOutputStream(audio.length + 512);
        write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + name + "\"\r\nContent-Type: " + mime + "\r\n\r\n");
        out.write(audio, 0, audio.length);
        write(out, "\r\n");
        if (language != null && !language.isEmpty()) write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\n" + language + "\r\n");
        write(out, "--" + boundary + "--\r\n");
        return out.toByteArray();
    }

    /** The answer's text, as the PC reads it: {text: string}; blank is ''. */
    static String text(Reply reply, String token) throws Missed {
        answered(reply);
        Object text;
        try { text = Json.object(reply.body == null ? "" : reply.body).get("text"); } catch (IllegalArgumentException notJson) { throw new Missed("not an answer"); }
        if (!(text instanceof String)) throw new Missed("no text");
        return clean(((String) text).trim(), token);
    }

    private static void answered(Reply reply) throws Missed {
        if (reply.status == 401) throw new Unauthorized();
        if (reply.status < 200 || reply.status > 299) throw new Missed("the plan answered " + reply.status);
    }

    /** Words that may go on: none too long, and never the token among them. */
    private static String clean(String value, String token) throws Missed {
        if (value.length() > MAX_TEXT || value.indexOf('\0') >= 0) throw new Missed("no usable text");
        return token == null || token.isEmpty() ? value : value.replace(token, "[redacted]");
    }

    /** What the device key signs for voice.planLogin and voice.liveLogin (runtime/rpc/handlers/voice-plan.ts planProofText). */
    static String proofText(String login, String deviceId, long at) { return "autark-" + login + "-login\n" + deviceId + "\n" + at; }

    /** voice.planLogin's params: the language tag, fresh, and the device key's proof for `at`. */
    static Map<String, Object> loginParams(byte[] seed, String deviceId, long at, String language, boolean fresh) {
        Map<String, Object> params = proven(seed, "plan", deviceId, at, language);
        if (fresh) params.put("fresh", true);
        return params;
    }

    /** voice.liveLogin's: a proof for the one login is none for the other. */
    static Map<String, Object> liveParams(byte[] seed, String deviceId, long at, String language) { return proven(seed, "live", deviceId, at, language); }

    private static Map<String, Object> proven(byte[] seed, String login, String deviceId, long at, String language) {
        Map<String, Object> params = new LinkedHashMap<>();
        if (language != null) params.put("language", language);
        params.put("at", at);
        params.put("proof", Crypto.b64url(Crypto.sign(seed, Crypto.utf8(proofText(login, deviceId, at)))));
        return params;
    }

    /** Tests: forget every login and rest. */
    static void forgetAll() {
        synchronized (PlanHearing.class) { logins.clear(); resting.clear(); renewed.clear(); tried.clear(); away.clear(); left.clear(); drops.clear(); ended.clear(); }
        FluxPass.forget(null);
    }

    private static boolean same(String a, String b) { return a == null ? b == null : a.equals(b); }

    private static void write(ByteArrayOutputStream out, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        out.write(bytes, 0, bytes.length);
    }

    /** The real request: HTTPS, no redirects, the answer read up to MAX_ANSWER. */
    private static Reply https(String url, Map<String, String> headers, String contentType, byte[] body, int timeoutMs) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(Math.min(timeoutMs, 15_000));
            connection.setReadTimeout(timeoutMs);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            connection.setRequestProperty("Content-Type", contentType);
            for (Map.Entry<String, String> header : headers.entrySet()) connection.setRequestProperty(header.getKey(), header.getValue());
            try (OutputStream out = connection.getOutputStream()) { out.write(body); }
            int status = connection.getResponseCode();
            InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            if (in == null) return new Reply(status, "");
            try (InputStream stream = in) {
                ByteArrayOutputStream answer = new ByteArrayOutputStream();
                byte[] chunk = new byte[16 * 1024];
                for (int read; (read = stream.read(chunk)) >= 0;) {
                    if (answer.size() + read > MAX_ANSWER) throw new IOException("answer too large");
                    answer.write(chunk, 0, read);
                }
                return new Reply(status, answer.toString("UTF-8"));
            }
        } finally {
            connection.disconnect();
        }
    }
}
