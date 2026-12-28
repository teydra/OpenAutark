// Owns: asking the PC to read the words after "Hey Autark" (calls.said), also a PC from before one of the questions. It refuses
// a parameter it does not know, at once, and is asked again without. What it could not be asked is never taken for a yes: from
// before `locked` it cannot say what is risky, so the words wait (`hold`); from before `doubt` its answer has no `meant`, so a
// doubt stays one; from before `after` it cannot say whether the words are for Autark, so they are not; from before `places`
// it still calls and stops; from before `amid` it takes words cut off in running talk for finished ones, so no call or meeting comes
// of them before the pause; from before `called` it reads words with a bent name at their start as they stand. A link that is only away is no such refusal: that is no answer (SpokenTurn).
// Pure, so a host test runs it. Never: opens a link, or reads the words itself.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.util.HashMap;
import java.util.Map;

final class SpokenRead {
    private static final java.util.List<String> RINGS = java.util.Arrays.asList("call", "join");

    private SpokenRead() {}

    /** The PC's answer; null: none (the link is away, or it took too long). */
    interface Pc { Object ask(Map<String, Object> params) throws Unknown, InterruptedException; }

    /** The PC does not know something it was asked with. */
    static final class Unknown extends Exception {
        private static final long serialVersionUID = 1;
    }

    static Object said(Pc pc, Map<String, Object> params) throws Unknown, InterruptedException {
        try { return pc.ask(params); }
        catch (Unknown older) {
            if (params.remove("moonwalk") != null) {
                Object read = said(pc, params);
                // Older PCs send an implicit Moonwalk note to Tasks. Keep it instead of sending it behind the person's back.
                if (read instanceof Map) {
                    Map<?, ?> result = (Map<?, ?>) read;
                    if ("note".equals(result.get("kind")) && Boolean.TRUE.equals(result.get("tasks"))
                            && String.valueOf(result.get("text")).matches("(?isu).*\\b(moon|mun|muhn|mond)\\W*(walk|work|wok|werk|wolk)s?\\b.*")) {
                        return Json.map("kind", "request", "text", params.get("words"), "updateMoonwalk", true);
                    }
                }
                return read;
            }
            // A PC just before Tasks knows all the other fields, including "amid". Keep their safeguards.
            if (params.remove("tasksDestination") != null) return said(pc, params);
            boolean called = params.remove("called") != null, amid = params.remove("amid") != null;
            if (called || amid) { // the newest ones: they go first, and together cost one more question at most
                Object read = said(pc, params);
                return amid && read instanceof Map && RINGS.contains(((Map<?, ?>) read).get("kind")) ? Json.map("kind", "more") : read;
            }
            boolean locked = params.remove("locked") != null, doubt = params.remove("doubt") != null;
            if (locked || doubt) {
                Object read = said(pc, params);
                return locked && read instanceof Map ? held((Map<?, ?>) read) : read;
            }
            if (params.containsKey("after")) return Json.map("kind", "other");
            if (params.remove("places") == null) throw older;
            return pc.ask(params);
        }
    }

    /** Whether these words wait for the person: the PC says so, or something that is no answer to it. Only false, or nothing at all,
     *  lets them out (a PC too old to say it never comes this far: `held`, Outbox.holds). */
    static boolean holds(Map<?, ?> read) { return read.containsKey("hold") && !Boolean.FALSE.equals(read.get("hold")); }

    private static Map<Object, Object> held(Map<?, ?> read) {
        Map<Object, Object> out = new HashMap<>(read);
        out.put("hold", true);
        return out;
    }
}
