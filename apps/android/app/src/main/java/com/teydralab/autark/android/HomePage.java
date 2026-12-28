// Owns: the app's own page of the person while the phone has no company (28.12.2026) – its entrance on this phone, how long it may take
// to stand, the code of a link that arrived while nobody was there, and its calls ({t:'home', id?, call, params?}, answered {t:'home', id,
// result} or {t:'home', id, error}). HomeRule says when it stands and who may ask. The page's files are the app's own (assets), never a
// newer list fetched for a company's page. A page that stays silent is left for the pairing screen, for as long as this process lives.
// Never: a company's link, what My ID does (person/), a second entrance beside a company's.
package com.teydralab.autark.android;

import android.content.Context;
import android.content.SharedPreferences;
import com.teydralab.autark.android.person.Start;
import org.json.JSONArray;
import android.content.res.AssetManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import com.teydralab.autark.android.person.FirstUser;
import com.teydralab.autark.android.person.Profile;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.relay.Entrance;
import com.teydralab.autark.android.relay.UiFiles;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

final class HomePage {
    /** What only the app's main screen can do for the page. */
    interface Host {
        /** The pairing levels, with the link's code when one waits; Back there comes home. */
        void pairFromHome(String code);
        /** The page did not stand in time. */
        void homeSilent(String code);
        boolean linked();
        /** A company on this phone itself: the question first, then the pairing levels while it is made. */
        void newCompanyFromHome(int slot, String name, String company);
        void chooseFromHome(int slot);
        void doneFromHome();
        /** The app's own feedback form over the page. */
        void feedbackFromHome();
    }

    private static boolean silent;

    private final Context app;
    private final Host host;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable late = this::late;
    private FirstUser user;
    private final SharedPreferences people;
    private boolean adding, picking, creating;
    private String begin;
    /** The terms the person accepted, read once and after each change. */
    private int accepted;
    private Entrance entrance;
    private String code;
    private boolean ready, behind;
    private long ended = HomeRule.NEVER;

    HomePage(Context context, Host host) {
        this.app = context.getApplicationContext();
        this.host = host;
        this.people = app.getSharedPreferences("people", Context.MODE_PRIVATE);
        this.user = user(app, Start.selected());
        this.accepted = user.terms();
    }

    private static FirstUser user(Context app, int slot) { return FirstUser.in(new File(Start.folder(app, slot), FirstUser.FOLDER)); }

    /** Only the native home may pick a different My ID. Never reuse a former user's directory for a new one. */
    void enter(boolean adding, boolean picking) {
        this.adding = adding;
        this.picking = picking;
        creating = false;
        begin = null;
    }

    int lastUser() { return people.getInt("selected", 0); }

    void selected() {
        user = user(app, Start.selected());
        accepted = user.terms();
    }

    private void choose(JSONObject in, Consumer<JSONObject> answer, String id) {
        int last = people.getInt("last", 0);
        int slot = in.optInt("slot", -1);
        String action = in.optString("begin", "");
        if (slot == -1 && ("new".equals(action) || "connect".equals(action))) {
            slot = last + 1;
            if (!people.edit().putInt("last", slot).commit()) { end(answer, id, "error", "Could not save this user."); return; }
        } else if (slot < 0 || slot > last || !action.isEmpty()) { end(answer, id, "error", HomeRule.NOT_HERE); return; }
        if (!people.edit().putInt("selected", slot).commit()) { end(answer, id, "error", "Could not select this user."); return; }
        begin = action;
        creating = in.optBoolean("creating");
        picking = false;
        end(answer, id, "result", new JSONObject());
        host.chooseFromHome(slot);
    }

    /** On My ID's thread, with or without a page: the person as another of their devices says them (FirstUser.adopt). A phone that has companies
     *  and nobody here yet stays as it is. */
    static boolean adopt(Context app, Profile said, String picture, int slot, boolean companies) {
        FirstUser user = user(app, slot);
        if (companies && user.shown() == null) return false;
        boolean[] wanted = {false};
        String no = FirstUser.tried(() -> wanted[0] = user.adopt(said, picture));
        if (no != null) Log.w("Autark", "home: the person was not taken over: " + no);
        return wanted[0];
    }

    /** Prefer this user's local name when requesting a place in another company. */
    static String name(Context app, int slot) {
        FirstUser.Shown shown = user(app, slot).shown();
        return shown == null ? null : shown.name;
    }

    /** The version of the terms the person accepted here; 0: none. */
    int accepted() { return accepted; }

    /** For My ID's answers while the home stands: {name?}; null when it does not. */
    Map<String, Object> person() {
        if (entrance == null || host.linked()) return null;
        FirstUser.Shown shown = user.shown();
        return shown == null ? new HashMap<>() : new HashMap<>(Collections.singletonMap("name", shown.name));
    }

    /** Null: saved. */
    String newUser(String name, String picture) { return person() == null ? HomeRule.NOT_HERE : saved(() -> user.begin(name, picture)); }

    private String saved(Runnable step) {
        String no = FirstUser.tried(step);
        accepted = user.terms();
        return no;
    }

    static boolean silent() { return silent; }

    /** The page's origin behind a fresh entrance for `gate`; null when no port is free. An entrance that stood goes first. */
    String open(String code, String gate) {
        close();
        if (code != null) this.code = code;
        UiFiles files = new UiFiles(asset(app.getAssets()));
        try { entrance = new Entrance(HomeRule.PORT, gate, files); }
        catch (IOException taken) {
            try { entrance = new Entrance(0, gate, files); }
            catch (IOException none) { Log.w("Autark", "home: no port on this phone"); return null; }
        }
        ready = false;
        return entrance.origin();
    }

    /** From here the page has READY_MS; behind another app it waits, since Android rests the page there. */
    void loading() {
        main.removeCallbacks(late);
        if (entrance != null && !ready && !behind) main.postDelayed(late, HomeRule.READY_MS);
    }

    void front(boolean front) {
        behind = !front;
        loading();
    }

    private void late() {
        if (entrance == null || ready) return;
        Log.w("Autark", "home: the page did not stand in time");
        giveUp();
    }

    private void giveUp() {
        silent = true;
        host.homeSilent(code);
    }

    /** The page's process ended: whether the page opens again. One that ended before it stood, or twice within a minute, is given up. */
    boolean again(long now) {
        if (HomeRule.again(ready, now, ended)) { ended = now; return true; }
        Log.w("Autark", "home: the page ended again");
        giveUp();
        return false;
    }

    boolean stands(String origin) { return HomeRule.stands(entrance == null ? null : entrance.origin(), host.linked(), origin); }

    /** Before a company's link, another screen or the end of this one. */
    void close() {
        main.removeCallbacks(late);
        if (entrance != null) entrance.close();
        entrance = null;
    }

    /** What 'status' says to the home's page. */
    JSONObject status() throws JSONException {
        return new JSONObject().put("t", "status").put("connected", false).put("home", true).put("offers", true).put("link", code != null);
    }

    /** One call of the page; one without an id wants no answer. Main thread. */
    void heard(JSONObject in, String origin, Consumer<JSONObject> answer) {
        String id = in.optString("id", "");
        if (!stands(origin)) { end(answer, id, "error", HomeRule.NOT_HERE); return; }
        switch (in.optString("call")) {
            case "ready":
                ready = true;
                main.removeCallbacks(late);
                end(answer, id, "result", new JSONObject());
                break;
            case "company": {
                String waits = code;
                code = null; // used: it does not come back with the next page
                end(answer, id, "result", new JSONObject());
                host.pairFromHome(waits);
                break;
            }
            case "linked":
                people.edit().putBoolean("linked" + Start.selected(), true).apply();
                end(answer, id, "result", new JSONObject());
                break;
            case "look": look(answer, id); break;
            case "accept": {
                int version = params(in).optInt("version");
                String no = version < 1 || version > 1_000_000 ? "unknown terms" : saved(() -> user.accept(version));
                if (no == null) look(answer, id); else end(answer, id, "error", no);
                break;
            }
            case "rename": {
                JSONObject given = params(in);
                String name = given.optString("name", ""), picture = given.isNull("picture") ? null : given.optString("picture", null);
                String no = saved(() -> user.rename(name, picture));
                if (no == null) look(answer, id); else end(answer, id, "error", no);
                break;
            }
            case "choose": choose(params(in), answer, id); break;
            case "done":
                end(answer, id, "result", new JSONObject());
                host.doneFromHome();
                break;
            case "newCompany": {
                int slot = Start.selected();
                FirstUser.Shown shown = user.shown();
                String company = params(in).optString("company", "").trim();
                if (shown == null || !shown.name.equals(params(in).optString("name", "")) || PhonePc.creation(app, slot) == null) {
                    end(answer, id, "error", "Check the selected user and try again.");
                    break;
                }
                creating = false;
                end(answer, id, "result", new JSONObject());
                host.newCompanyFromHome(slot, shown.name, company);
                break;
            }
            case "feedback":
                end(answer, id, "result", new JSONObject());
                host.feedbackFromHome();
                break;
            default: end(answer, id, "error", "unknown call");
        }
    }

    private static JSONObject params(JSONObject in) {
        JSONObject params = in.optJSONObject("params");
        return params == null ? new JSONObject() : params;
    }

    /** {accepted, app, own, name?, picture?}; `own`: this phone can make a company itself. */
    private void look(Consumer<JSONObject> answer, String id) {
        try {
            JSONObject all = new JSONObject().put("accepted", accepted).put("app", UpdateCheck.installedName(app)).put("own", PhonePc.offer(app, false) != null);
            int slot = Start.selected();
            JSONArray users = new JSONArray();
            for (int i = 0; i <= people.getInt("last", 0); i++) {
                FirstUser.Shown one = user(app, i).shown();
                if (one != null || i == 0 && adding || people.getBoolean("linked" + i, false))
                    users.put(new JSONObject().put("slot", i).put("name", one == null ? "My ID on this phone" : one.name));
            }
            all.put("users", users).put("slot", slot).put("adding", adding).put("picking", picking)
                .put("creating", creating).put("begin", begin).put("creation", PhonePc.creation(app, slot));
            FirstUser.Shown shown = user.shown();
            if (shown != null) all.put("name", shown.name).put("picture", shown.picture); // a null picture leaves it out
            end(answer, id, "result", all);
        } catch (JSONException ignored) { /* never for these values */ }
    }

    /** The answer to a home's call from a page that is not one. */
    static void refuse(JSONObject in, Consumer<JSONObject> answer) { end(answer, in.optString("id", ""), "error", HomeRule.NOT_HERE); }

    private static void end(Consumer<JSONObject> answer, String id, String what, Object value) {
        if (id.isEmpty()) return;
        try { answer.accept(new JSONObject().put("t", "home").put("id", id).put(what, value)); } catch (JSONException ignored) { /* never for these values */ }
    }

    private static UiFiles.Source asset(AssetManager assets) {
        return path -> {
            try (InputStream in = assets.open("ui/" + path)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[64 * 1024];
                for (int read; (read = in.read(buffer)) > 0; ) out.write(buffer, 0, read);
                return out.toByteArray();
            } catch (FileNotFoundException missing) { return null; }
        };
    }
}
