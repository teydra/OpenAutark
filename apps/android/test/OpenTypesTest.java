// Owns: the types a saved file is offered under (OpenTypes). Never: which apps a phone has.
package com.teydralab.autark.android;

import java.util.Arrays;

public final class OpenTypesTest {
    private static int assertions;

    public static void main(String[] args) {
        is("application/zip", "application/zip", "application/zip");
        is("application/octet-stream", "application/vnd.ms-excel", "application/vnd.ms-excel");
        is(null, null, "application/octet-stream");
        is("", "application/pdf", "application/pdf");
        is("Text/Markdown; charset=utf-8", null, "text/markdown", "text/plain");
        is("text/plain", "text/csv", "text/plain", "text/csv");
        is("application/zip", "application/epub+zip", "application/zip", "application/epub+zip");
        is("*/*", "image/*", "application/octet-stream");
        System.out.println(assertions + " open type assertions passed.");
    }

    private static void is(String said, String named, String... want) {
        assertions++;
        if (!OpenTypes.of(said, named).equals(Arrays.asList(want))) throw new AssertionError(said + " + " + named + " -> " + OpenTypes.of(said, named));
    }
}
