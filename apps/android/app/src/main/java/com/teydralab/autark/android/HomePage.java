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
        /** It did not stand in time for the first time: once more. */
        void homeAgain();
        void termsAccepted();
        boolean linked();
        /** A company on this phone itself: the question first, then the pairing levels while it is made. */
        void newCompanyFromHome(int slot, String name, String company);
        void chooseFromHome(int slot);
        void doneFromHome(boolean chosen);
        boolean hasCompany(int slot);
        /** The app's own feedback form over the page. */
        void feedbackFromHome();
    }

    private static boolean silent;
    /** The code of a link that waits until the person's page asks for the company. Static: a switch between light and dark makes the screen,
     *  and with it this object, anew. Never in a file. */
    private static String code;

    private final Context app;
    private final Host host;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable late = this::late;
    private FirstUser user;
    private final SharedPreferences people;
    private boolean adding, picking = true, creating, returnMenu;
    private int previous, stood = HomeRule.NOBODY;
    private String begin;
    /** The terms the person accepted, read once and after each change. */
    private int accepted;
    private Entrance entrance;
    private boolean ready, behind, retried;
    private long ended = HomeRule.NEVER;

    HomePage(Context context, Host host) {
        this.app = context.getApplicationContext();
        this.host = host;
        this.people = app.getSharedPreferences("people", Context.MODE_PRIVATE);
        this.user = user(app, Start.selected());
        this.accepted = user.terms();
    }

    private static FirstUser user(Context app, int slot) { return FirstUser.in(new File(Start.folder(app, slot), FirstUser.FOLDER)); }

    /** A normal start asks who, even after a saved choice. Only an unfinished action reopens
     *  that exact slot. Paired phones call this on +, not on their way into the company. */
    int enter(boolean adding, String link) {
        this.adding = adding;
        code = link;
        int current = adding ? Start.selected() : people.getInt("selected", 0);
        int slot = people.getInt("pending", current);
        previous = people.getInt("previous", current);
        begin = people.getString("begin", null);
        creating = people.getBoolean("creating", false);
        picking = people.contains("pending") ? people.getBoolean("picking", false) : adding || !HomeRule.stays(stood, slot, known(slot));
        returnMenu = false;
        if (link != null) {
            // A company link is never consent to start a new company.
            creating = false;
            if (picking && !known(current) && people.getInt("last", 0) == 0) {
                slot = 0;
                begin = "new";
                picking = false;
            }
            remember(people.edit(), slot).apply();
        }
        return slot;
    }

    /** The user who stands in the menu; NOBODY while the page asks who, or for a name or My ID (that waits on the disk). */
    int menu() { return picking || begin != null ? HomeRule.NOBODY : Start.selected(); }

    /** While Android makes the screen anew: menu() of the screen before. */
    void back(int slot) { stood = slot; }

    void selected() {
        user = user(app, Start.selected());
        accepted = user.terms();
    }

    private boolean known(int slot) {
        return user(app, slot).shown() != null || people.getBoolean("linked" + slot, false) || host.hasCompany(slot);
    }

    /** Navigation and its owner are one preferences transaction. The saved user is independent
     *  of the folder where a name or a My ID proof is still being collected. */
    private SharedPreferences.Editor remember(SharedPreferences.Editor edit, int slot) {
        if (begin == null && !creating)
            return edit.remove("pending").remove("begin").remove("previous").remove("creating").remove("picking");
        return edit.putInt("pending", slot).putString("begin", begin).putInt("previous", previous)
            .putBoolean("creating", creating).putBoolean("picking", picking);
    }

    private void savedUser(SharedPreferences.Editor edit) {
        begin = null;
        int slot = Start.selected();
        remember(edit.putInt("selected", slot).remove("spare"), slot).apply();
    }

    /** Only an actual My ID answer can establish a linked user, even before the name arrives. */
    void linkedUser() {
        int slot = Start.selected();
        String key = "linked" + slot;
        if (!picking && begin != null) savedUser(people.edit().putBoolean(key, true));
        else if (!people.getBoolean(key, false)) people.edit().putBoolean(key, true).apply();
    }

    private void navigate(String call, JSONObject in, Consumer<JSONObject> answer, String id) {
        int slot = Start.selected();
        int last = people.getInt("last", 0);
        SharedPreferences.Editor edit = people.edit();
        if ("choose".equals(call)) {
            int chosen = in.optInt("slot", -1);
            String action = in.optString("begin", "");
            if (!picking) { end(answer, id, "error", HomeRule.NOT_HERE); return; }
            if (chosen == -1 && ("new".equals(action) || "connect".equals(action))) {
                previous = slot;
                slot = people.getInt("spare", last == 0 && !known(0) ? 0 : last + 1);
                if (known(slot)) slot = last + 1;
                edit.putInt("last", Math.max(last, slot)).remove("spare");
                begin = action;
            } else if (chosen >= 0 && chosen <= last && action.isEmpty() && known(chosen)) {
                slot = chosen;
                edit.putInt("selected", slot);
                begin = null;
            } else { end(answer, id, "error", HomeRule.NOT_HERE); return; }
            picking = false;
        } else if ("pick".equals(call)) {
            if (begin != null) {
                if (!known(slot)) edit.putInt("spare", slot);
                slot = previous;
                begin = null;
            } else if (!picking) returnMenu = true;
            picking = true;
            creating = in.optBoolean("creating") && code == null;
        } else {
            if (!known(slot)) { end(answer, id, "error", HomeRule.NOT_HERE); return; }
            picking = false;
            creating = "setup".equals(call) && code == null;
        }
        if (!remember(edit, slot).commit()) { end(answer, id, "error", "Could not save your choice."); return; }
        if (slot == Start.selected()) look(answer, id);
        else {
            end(answer, id, "result", new JSONObject()); // a fresh page reads the new slot
            host.chooseFromHome(slot);
        }
    }

    void startedCompany() {
        creating = false;
        remember(people.edit(), Start.selected()).apply();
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
    String newUser(String name, String picture) {
        if (person() == null || picking || !"new".equals(begin)) return HomeRule.NOT_HERE;
        String no = saved(() -> user.begin(name, picture));
        if (no == null) savedUser(people.edit());
        return no;
    }

    private String saved(Runnable step) {
        String no = FirstUser.tried(step);
        accepted = user.terms();
        return no;
    }

    static boolean silent() { return silent; }

    /** The link a screen made anew goes on with; null when none waits. */
    static String waiting() { return code; }

    /** The page's origin behind a fresh entrance for `gate`; null when no port is free. An entrance that stood goes first. */
    String open(String code, String gate) {
        close();
        if (code != null) HomePage.code = code;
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
        if (retried) { giveUp(); return; }
        retried = true;
        host.homeAgain();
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
                retried = false;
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
            case "look": look(answer, id); break;
            case "accept": {
                int version = params(in).optInt("version");
                String no = version < 1 || version > 1_000_000 ? "unknown terms" : saved(() -> user.accept(version));
                if (no == null) { look(answer, id); host.termsAccepted(); } else end(answer, id, "error", no);
                break;
            }
            case "rename": {
                JSONObject given = params(in);
                String name = given.optString("name", ""), picture = given.isNull("picture") ? null : given.optString("picture", null);
                String no = saved(() -> user.rename(name, picture));
                if (no == null) look(answer, id); else end(answer, id, "error", no);
                break;
            }
            case "choose": case "pick": case "menu": case "setup":
                navigate(in.optString("call"), params(in), answer, id);
                break;
            case "done":
                end(answer, id, "result", new JSONObject());
                host.doneFromHome(!picking && begin == null);
                break;
            case "newCompany": {
                int slot = Start.selected();
                FirstUser.Shown shown = user.shown();
                String company = params(in).optString("company", "").trim();
                if (picking || begin != null || !creating || shown == null || !shown.name.equals(params(in).optString("name", "")) || PhonePc.creation(app, slot) == null) {
                    end(answer, id, "error", "Check the selected user and try again.");
                    break;
                }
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
                if (one != null || host.hasCompany(i) || people.getBoolean("linked" + i, false))
                    users.put(new JSONObject().put("slot", i).put("name", one == null ? "My ID on this phone" : one.name));
            }
            all.put("users", users).put("slot", slot).put("adding", adding).put("picking", picking)
                .put("creating", creating).put("begin", begin).put("returnMenu", returnMenu).put("paired", host.hasCompany(slot)).put("creation", PhonePc.creation(app, slot));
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
