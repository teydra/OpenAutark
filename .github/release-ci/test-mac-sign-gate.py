import pathlib, unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
class WorkflowGate(unittest.TestCase):
    def test_static_gates_and_secret_scope(self):
        text = (ROOT / '.github/workflows/mac-release-staging.yml').read_text()
        verify = text.split('  verify:', 1)[1].split('  extract-test:', 1)[0]
        extract = text.split('  extract-test:', 1)[1].split('  sign-test:', 1)[0]
        sign = text.split('  sign-test:', 1)[1]
        self.assertIn('if [[ -n "$NEGATIVE_ID" ]]; then', verify)
        for job in (extract, sign):
            for requirement in ('needs: [preflight, verify]', "needs.verify.result == 'success'", "inputs.negative_wrong_run_artifact_id == ''", "github.run_attempt == '1'", 'needs.verify.outputs.artifact-id', 'needs.verify.outputs.artifact-digest', 'RETAIN_VERIFIED_ARCHIVE', 'mac_verified_extract.py'):
                self.assertIn(requirement, job)
        self.assertNotIn('secrets.', extract)
        self.assertNotIn('environment:', extract)
        self.assertIn('status="$(spctl --status 2>&1)"', extract)
        self.assertIn('environment: mac-release', sign)
        early = sign.split('      - name: Sign and notarize', 1)[0]
        self.assertNotIn('secrets.', text.split('  sign-test:', 1)[0])
        self.assertEqual(early.count('secrets.'), 1)
        decrypt = early.split('      - name: Decrypt only the internal handoff', 1)[1].split('      - name:', 1)[0]
        self.assertIn("if: inputs.release_tag == 'internal-mac-836f74bdf'", decrypt)
        self.assertIn('MAC_QA_UNSIGNED_AGE_IDENTITY_836F74BDF: ${{ secrets.MAC_QA_UNSIGNED_AGE_IDENTITY_836F74BDF }}', decrypt)
        self.assertIn('run: python3 -I .github/release-ci/mac_internal_age.py decrypt', decrypt)
        self.assertLess(early.index('mac-artifact-caller.py'), early.index('mac_internal_age.py prepare'))
        self.assertLess(early.index('mac_internal_age.py prepare'), early.index('secrets.'))
        self.assertLess(early.index('mac_internal_age.py decrypt'), early.index('mac_verified_extract.py'))
        self.assertIn("if: inputs.release_tag != 'internal-mac-836f74bdf'\n        id: upload", text)
        self.assertIn('path: ${{ runner.temp }}/mac-sealed/autark-staging.zip.age', text)
        self.assertIn('!inputs.extraction_test', sign)
        self.assertIn('!inputs.signed_test', extract)
        self.assertEqual(sign.count('mac-ci-sign.sh'), 1)
    def test_retention_after_verification(self):
        caller = (ROOT / '.github/release-ci/mac-artifact-caller.py').read_text()
        self.assertLess(caller.index('module.verify_archive('), caller.index("if retain == '1':"))
        self.assertIn("open(target, 'xb')", caller)
        self.assertIn('shutil.rmtree(destination)', caller)

if __name__ == '__main__': unittest.main()
