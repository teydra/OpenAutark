// The person's Moonwalk calls from this phone, to the PC that is linked now: start a job, say more into it, stop it.
// Owns: the calls and what a refusal means in plain words. Never: queues a phone job for later, or decides what is said (MoonTalk).
package com.teydralab.autark.android.phoneuse;

import android.os.Handler;
import com.teydralab.autark.android.relay.Json;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class BubbleMoon implements MoonTalk.Calls {
    static final String UPDATE = "Update Autark on your PC to use Moonwalk.";
    private static final MoonTalk.Reply NOBODY = (state, problem, code) -> {}; // the job's own state says what came of it

    private static final long HEARD_MAX = 600_000; // the PC takes no more (rpc/handlers/moonwalk.ts)

    private final UseLink link;
    private final Handler main;
    /** This phone's apps, as they stood when the session began. */
    private volatile List<String[]> icons = List.of();

    BubbleMoon(UseLink link, Handler main) {
        this.link = link;
        this.main = main;
    }

    /** `earlier` (also when empty) tells the PC that this session shows the answer itself: no notice then. */
    @Override public void start(String job, List<String> earlier, MoonTalk.Reply reply) {
        call("moonwalk.start", Json.map("phone", true, "job", job, "earlier", earlier), reply);
    }

    @Override public void say(String id, String words, MoonTalk.Reply reply) { call("moonwalk.say", Json.map("id", id, "text", words), reply); }

    @Override public void stop(String id) { call("moonwalk.stop", Json.map("id", id), NOBODY); }

    /** Only for the log: an older PC does not know it, and nobody is told. */
    @Override public void heard(String id, MoonEar.How how, long ago) {
        Map<String, Object> told = Json.map("id", id, "way", how.way, "ago", Math.min(ago, HEARD_MAX));
        if (how.read != null) told.put("read", how.read);
        if (how.firm >= 0) told.put("firm", Math.min(how.firm, HEARD_MAX));
        if (how.late >= 0) told.put("late", how.late);
        call("moonwalk.heard", told, NOBODY);
    }

    /** Tells the names under this phone's icons, so that an app is known while its name is being said. */
    void apps() {
        UseService service = UseService.current();
        if (service == null) return;
        new Thread(() -> {
            icons = service.clearApps();
            List<String> names = new ArrayList<>();
            for (String[] icon : icons) names.add(icon[0].trim());
            if (!names.isEmpty()) link.moonWarm(Json.map("apps", names), answer(MoonWay.WARM, NOBODY)); // an older PC refuses them and opens the app with the job
        }, "autark-apps").start();
    }

    @Override public void ahead(String words, MoonTalk.Reply reply) {
        if (icons.isEmpty()) reply.done(null, null, null);
        else link.moonWarm(Json.map("words", words), answer(MoonWay.WARM, reply));
    }

    @Override public void ends(String words, MoonTalk.Reply reply) { link.moonWarm(Json.map("words", words, "ends", true), answer(MoonWay.WARM, reply)); }

    @Override public void open(String app) {
        UseService service = UseService.current();
        String[] icon = AppNames.match(icons, app);
        if (service != null && icon != null) new Thread(() -> service.openAhead(icon), "autark-open").start(); // reading what is in front may take a moment
    }

    /** What all jobs do now, for a session that heard nothing for a while (the link was away). */
    void look(MoonTalk.Reply reply) { call("moonwalk.state", Json.map(), reply); }

    private void call(String method, Map<String, Object> params, MoonTalk.Reply reply) {
        link.callCurrentAsync(method, params, answer(method, reply));
    }

    private UseLink.Answer answer(String method, MoonTalk.Reply reply) {
        return new UseLink.Answer() {
            @Override public void result(Object state) { main.post(() -> reply.done(state, null, null)); }
            @Override public void error(String message) { error(message, null); }
            @Override public void error(String message, String code) { main.post(() -> reply.done(null, plain(method, message, code), code)); }
        };
    }

    /** An older PC knows no session: it has no `moonwalk.say`, and refuses a start with `earlier`. */
    static String plain(String method, String message, String code) {
        if ("Unknown method.".equals(message) || "moonwalk.start".equals(method) && "bad_request".equals(code)) return UPDATE;
        return message == null || message.isEmpty() ? "Moonwalk did not answer." : message;
    }
}
