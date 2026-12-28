"""Runs LoadedCompaniesTest: the real LoadedCompanies.java and relay/ over stand-ins for the phone's company list, which needs Android."""
from argparse import ArgumentParser
from os import pathsep
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

parser = ArgumentParser(description=__doc__)
parser.add_argument("--java", required=True)
parser.add_argument("--javac", required=True)
parser.add_argument("--libs", required=True, help="BouncyCastle's jar")
args = parser.parse_args()

here = Path(__file__).resolve().parent
package = "com.teydralab.autark.android"
app = here.parents[2] / "app/src/main/java"

stubs = {
    "android.content.Context": "",
    package + ".person.Start": """
        public interface Shelf {
            boolean person(android.content.Context app, com.teydralab.autark.android.person.Profile said, String picture, int slot);
            int count(android.content.Context app);
            java.util.Collection<String> held(android.content.Context app);
            void store(android.content.Context app, int slot, Object grant, String company, byte[] seed, String ref, java.util.function.Consumer<String> stored);
        }
    """,
    package + ".HomeRule": "static boolean on() { return true; }",
    package + ".HomePage": "static boolean adopt(android.content.Context app, com.teydralab.autark.android.person.Profile said, String picture, int slot, boolean companies) { return false; }",
    package + ".CompanyLink": """
        static java.util.List<String> companies(android.content.Context app) { return new java.util.ArrayList<>(); }
        static Object wishes(android.content.Context app) { return null; }
    """,
    package + ".HeldCompanies": "static java.util.List<String> keys(java.util.List<String> companies, Object wishes) { return companies; }",
    package + ".CompanyOffers": """
        static com.teydralab.autark.android.relay.PhoneConnection.Paired got;
        static void loaded(android.content.Context app, int slot, String key, com.teydralab.autark.android.relay.PhoneConnection.Paired paired, java.util.function.Consumer<String> stored) {
            if (slot != 3) throw new AssertionError();
            got = paired;
            stored.accept("c-1");
        }
    """,
}

with TemporaryDirectory() as out:
    sources = [here / "LoadedCompaniesTest.java", app / "com/teydralab/autark/android/LoadedCompanies.java"]
    for name, body in stubs.items():
        namespace, _, cls = name.rpartition(".")
        source = Path(out) / (cls + ".java")
        source.write_text(f"package {namespace}; public class {cls} {{\n{body}\n}}", encoding="utf-8")
        sources.append(source)
    path = out + pathsep + args.libs
    run([args.javac, "-encoding", "UTF-8", "-nowarn", "-J-Xmx256m", "-cp", path, "-sourcepath", str(app), "-d", out, *sources], check=True)
    run([args.java, "-cp", path, package + ".LoadedCompaniesTest"], check=True, timeout=30)
