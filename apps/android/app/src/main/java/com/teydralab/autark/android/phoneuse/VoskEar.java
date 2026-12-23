// Owns: the live ear's recognizer: Vosk with one small model of one language, all of it on the phone. It writes freely and CommandWords
// looks for the orders in what it wrote. Held to the command words alone it catches a few more and takes ordinary talk for an order
// 9 to 39 times a minute; writing freely that is about once at most (measured in eight languages, 23.12.2026).
// The model takes some 300 MB of memory while it listens, so it is loaded with the take, let go with it, and never there twice.
// Never: a network, the model's way onto the phone (EarModels), or a thread of its own (LiveEar's).
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.function.Supplier;
import org.vosk.Model;
import org.vosk.Recognizer;

final class VoskEar implements LiveEar.Model {
    /** A take that follows at once waits here until the one before has let its model go; its sound waits in LiveEar meanwhile. */
    private static final Semaphore ONE = new Semaphore(1);

    private final Supplier<File> folder;
    private LiveEar.Told told;
    private Model model;
    private Recognizer ear;
    private String line = "";
    private boolean mine;

    /** `folder`: the unpacked model, null when this phone has none; asked on the ear's thread. */
    VoskEar(Supplier<File> folder) { this.folder = folder; }

    @Override public boolean begin(LiveEar.Told answers) throws Exception {
        File files = folder.get();
        if (files == null) return false;
        ONE.acquire();
        mine = true;
        told = answers;
        line = "";
        model = new Model(files.getPath());
        ear = new Recognizer(model, 16_000);
        return true;
    }

    @Override public void sound(short[] block, int count) {
        if (ear.acceptWaveForm(block, count)) {
            line = "";
            told.closed(said(ear.getResult(), "text"));
            return;
        }
        String now = said(ear.getPartialResult(), "partial");
        if (now.equals(line)) return;
        line = now;
        told.line(now);
    }

    @Override public void end() {
        try {
            if (ear != null) ear.close();
            if (model != null) model.close();
        } finally {
            ear = null;
            model = null;
            if (mine) ONE.release();
            mine = false;
        }
    }

    /** Vosk answers with a small piece of JSON: {"partial" : "ruf bitte"}. */
    static String said(String answer, String key) {
        Object text = Json.parse(answer) instanceof Map<?, ?> all ? all.get(key) : null;
        return text instanceof String ? (String) text : "";
    }
}
