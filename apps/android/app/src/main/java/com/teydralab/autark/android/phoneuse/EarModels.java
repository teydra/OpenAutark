// Owns: the live ear's models: which small Vosk model belongs to a language, where it comes from, and its way onto the phone. A
// download is pinned by size and SHA-256 (as the PC pins its own, shared/model/local-speech-models.ts), unpacked beside its place and
// moved there whole, so a folder under its name is a finished one. One language is 32 to 87 MB to fetch and about twice that unpacked,
// so only the person's language is fetched, never all.
// Pure Java (EarModelsTest); when to fetch is LiveEars' business.
// Never: runs what it fetched, keeps a file that differs from its pin, writes outside its folder, or runs on the main thread.
//
// Another language: a row in ALL, once a spoken sentence in it was caught by this very model, and its words in CommandWords.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.UpdateFetch;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.NoSuchAlgorithmException;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

final class EarModels {
    /** One model: `bytes` and `sha256` of the zip, `unpacked` of all its files together. */
    static final class Pack {
        final String language, name, sha256;
        final long bytes, unpacked;
        Pack(String language, String name, long bytes, String sha256, long unpacked) {
            this.language = language; this.name = name; this.bytes = bytes; this.sha256 = sha256; this.unpacked = unpacked;
        }
    }

    static final String FROM = "https://alphacephei.com/vosk/models/";
    static final List<Pack> ALL = Collections.unmodifiableList(java.util.Arrays.asList(
        new Pack("de", "vosk-model-small-de-0.15", 46_499_967, "0000000000000000000000000000000000000000000000000000000000000000", 95_621_761L),
        new Pack("en", "vosk-model-small-en-us-0.15", 41_205_931, "0000000000000000000000000000000000000000000000000000000000000000", 70_898_967L),
        new Pack("es", "vosk-model-small-es-0.42", 39_817_833, "0000000000000000000000000000000000000000000000000000000000000000", 60_286_598L),
        new Pack("fr", "vosk-model-small-fr-0.22", 42_233_323, "0000000000000000000000000000000000000000000000000000000000000000", 68_483_807L),
        new Pack("it", "vosk-model-small-it-0.22", 49_665_141, "0000000000000000000000000000000000000000000000000000000000000000", 91_299_150L),
        new Pack("pl", "vosk-model-small-pl-0.22", 52_979_372, "0000000000000000000000000000000000000000000000000000000000000000", 95_652_517L),
        new Pack("tr", "vosk-model-small-tr-0.3", 36_855_784, "0000000000000000000000000000000000000000000000000000000000000000", 58_767_995L),
        new Pack("ru", "vosk-model-small-ru-0.22", 46_236_750, "0000000000000000000000000000000000000000000000000000000000000000", 91_289_240L)
        ));

    /** What stays free on the phone beside the model. */
    private static final long SPARE = 300L * 1024 * 1024;
    private static final String NEW = ".new";

    private final File base;
    private final String from;

    /** `base`: a folder of its own, outside backups. */
    EarModels(File base) { this(base, FROM); }
    EarModels(File base, String from) { this.base = base; this.from = from; }

    /** The model for a language as the profile or the phone names it ("de", "de-AT", "en_US"); null: there is none. */
    static Pack of(String tag) {
        String language = tag == null ? "" : tag.trim().split("[-_]", 2)[0].toLowerCase(Locale.ROOT);
        for (Pack pack : ALL) if (pack.language.equals(language)) return pack;
        return null;
    }

    /** The finished model's folder, null when it is not (whole) on the phone. */
    File ready(Pack pack) {
        File place = new File(base, pack.name);
        return size(place) == pack.unpacked ? place : null;
    }

    /** Whether the zip, what is in it, and some room to live fit on the phone. */
    boolean fits(Pack pack) {
        base.mkdirs();
        return base.getUsableSpace() > pack.bytes + pack.unpacked + SPARE;
    }

    /** Fetches, checks, unpacks and puts it in its place; waits out a broken connection until the thread is interrupted. One at a time. */
    void fetch(Pack pack, UpdateFetch.Steps steps) throws IOException, NoSuchAlgorithmException {
        File fresh = new File(base, NEW), zip = new File(fresh, "zip"), files = new File(fresh, "files"), place = new File(base, pack.name);
        clear(fresh); // what a try before left
        if (!files.mkdirs()) throw new IOException("no folder for the model");
        try {
            String sha256;
            try (FileOutputStream out = new FileOutputStream(zip)) { sha256 = new UpdateFetch(from + pack.name + ".zip", pack.bytes, Again.SEND, steps).into(out); }
            if (!sha256.equals(pack.sha256)) throw new UpdateFetch.Refused("the model is not the one that was checked");
            try (InputStream in = new FileInputStream(zip)) { unpack(in, pack, files); }
            clear(place);
            if (!files.renameTo(place)) throw new IOException("the model could not be put in its place");
        } finally { clear(fresh); }
    }

    /** All files lie in one folder of the pack's name; that name goes. */
    private static void unpack(InputStream from, Pack pack, File to) throws IOException {
        String top = pack.name + "/", home = to.getCanonicalPath() + File.separator;
        byte[] part = new byte[64 * 1024];
        long left = pack.unpacked;
        try (ZipInputStream zip = new ZipInputStream(from)) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null; ) {
                if (entry.isDirectory()) continue;
                String name = entry.getName();
                File file = name.startsWith(top) ? new File(to, name.substring(top.length())) : null;
                if (file == null || !file.getCanonicalPath().startsWith(home)) throw new UpdateFetch.Refused("the model holds a file that is none of its own");
                File folder = file.getParentFile();
                if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("no folder for the model");
                try (FileOutputStream out = new FileOutputStream(file)) {
                    for (int count; (count = zip.read(part)) > 0; left -= count) {
                        if (count > left) throw new UpdateFetch.Refused("the model is larger than it was");
                        out.write(part, 0, count);
                    }
                    out.getFD().sync(); // the folder's new name may outlive a flat battery, its files must too
                }
            }
        }
        if (left != 0) throw new UpdateFetch.Refused("the model is smaller than it was");
    }

    private static long size(File file) {
        File[] inside = file.listFiles();
        if (inside == null) return file.length();
        long all = 0;
        for (File one : inside) all += size(one);
        return all;
    }

    private static void clear(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) clear(one);
        file.delete();
    }
}
