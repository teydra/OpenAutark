// The person's Moonwalk calls from this phone, to the PC that is linked now: start a job, say more into it, let it go on, stop it.
// Owns: the calls and what a refusal means in plain words. Never: queues a phone job for later, or decides what is said (MoonTalk).
package com.teydralab.autark.android.phoneuse;

import android.os.Handler;
import com.teydralab.autark.android.relay.Json;
import java.util.List;
import java.util.Map;

final class BubbleMoon implements MoonTalk.Calls {
    static final String UPDATE = "Update Autark on your PC to use Moonwalk.";
    private static final MoonTalk.Reply NOBODY = (state, problem, code) -> {}; // the job's own state says what came of it

    private final UseLink link;
    private final Handler main;

    BubbleMoon(UseLink link, Handler main) {
        this.link = link;
        this.main = main;
    }

    /** `earlier` (also when empty) tells the PC that this session shows the answer itself: no notice then. */
    @Override public void start(String job, List<String> earlier, MoonTalk.Reply reply) {
        call("moonwalk.start", Json.map("phone", true, "job", job, "earlier", earlier), reply);
    }

    @Override public void say(String id, String words, MoonTalk.Reply reply) { call("moonwalk.say", Json.map("id", id, "text", words), reply); }

    @Override public void go(String id) { call("moonwalk.go", Json.map("id", id), NOBODY); }

    @Override public void stop(String id) { call("moonwalk.stop", Json.map("id", id), NOBODY); }

    /** What all jobs do now, for a session that heard nothing for a while (the link was away). */
    void look(MoonTalk.Reply reply) { call("moonwalk.state", Json.map(), reply); }

    private void call(String method, Map<String, Object> params, MoonTalk.Reply reply) {
        link.callCurrentAsync(method, params, new UseLink.Answer() {
            @Override public void result(Object state) { main.post(() -> reply.done(state, null, null)); }
            @Override public void error(String message) { error(message, null); }
            @Override public void error(String message, String code) { main.post(() -> reply.done(null, plain(method, message, code), code)); }
        });
    }

    /** An older PC knows no session: it has no `moonwalk.say`, and refuses a start with `earlier`. */
    static String plain(String method, String message, String code) {
        if ("Unknown method.".equals(message) || "moonwalk.start".equals(method) && "bad_request".equals(code)) return UPDATE;
        return message == null || message.isEmpty() ? "Moonwalk did not answer." : message;
    }
}
