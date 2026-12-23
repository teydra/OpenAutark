// Owns: writes the app's own word list for a recognizer (its rows, with the parts of phrases that stand apart) for each given language as one JSON object.
package com.teydralab.autark.android.phoneuse;

import java.io.PrintStream;
import java.util.LinkedHashSet;
import java.util.Set;

public final class Listen {
    private static Set<String> words(String language) {
        Set<String> all = new LinkedHashSet<>();
        for (String[] row : CommandWords.rows()) if (row[0].equals(language)) for (String phrase : row[2].split(",")) {
            for (String part : phrase.split("…")) {
                String plain = part.replaceAll("(^|\\s)-\\S+", " ").trim();
                if (!plain.isEmpty() && !plain.contains("*")) all.add(plain);
            }
        }
        return all;
    }

    public static void main(String[] languages) throws Exception {
        StringBuilder all = new StringBuilder("{");
        for (String language : languages) {
            if (all.length() > 1) all.append(",\n");
            all.append('"').append(language).append("\": [");
            boolean first = true;
            for (String word : words(language)) {
                all.append(first ? "" : ", ").append('"').append(word.replace("\"", "")).append('"');
                first = false;
            }
            all.append(']');
        }
        new PrintStream(System.out, true, "UTF-8").println(all + "}");
    }
}