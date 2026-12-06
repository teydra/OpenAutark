import base64
import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent
load = runpy.run_path(str(ROOT / "mac-feed-manifest.py"))


class MacFeed(unittest.TestCase):
    def test_hash_and_size_come_from_the_final_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, load["ASSET"])
            signed_bytes = b"fixture signed zip bytes"
            path.write_bytes(signed_bytes)
            text = load["manifest"]("1.2.3", path, "2026-12-06T00:00:00.000Z")
            digest = base64.b64encode(hashlib.sha512(signed_bytes).digest()).decode()
            self.assertEqual(text.count(f"sha512: {digest}\n"), 2)
            self.assertIn(f'size: {len(signed_bytes)}\n', text)
            self.assertIn(f'url: {path.name}\n', text)
            self.assertIn(f'path: {path.name}\n', text)
            self.assertIn('version: "1.2.3"\n', text)

    def test_does_not_generate_metadata_for_old_or_empty_assets(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, load["ASSET"])
            path.touch()
            with self.assertRaises(ValueError):
                load["manifest"]("1.2.3", path, "")
            path.write_bytes(b"fixture")
            with self.assertRaises(ValueError):
                load["manifest"]("v1.2.3", path, "")
            with self.assertRaises(ValueError):
                load["manifest"]("1.2.3", path.with_name("adhoc.zip"), "")

    def test_gatekeeper_packager_pins_the_same_requirement_as_the_installer(self):
        updater = ROOT.parents[1] / "apps/desktop/src/main/updates/mac-self-update.ts"
        requirement = updater.read_text(encoding="utf-8").split("RELEASE_SIGNING_REQUIREMENT = '", 1)[1].split("'", 1)[0]
        self.assertIn(requirement, (ROOT / "mac-signed-feed.sh").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
